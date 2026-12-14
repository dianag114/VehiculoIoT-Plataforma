'use strict';
const {createServer}=require('node:http');
const {randomUUID}=require('node:crypto');
const {WebSocket,WebSocketServer}=require('ws');
const {settings,wsRoute,channelAllowed,controlMessageAllowed}=require('../server/proxy-policy.cjs');
const server=createServer((req,res)=>{res.writeHead(426,{'Cache-Control':'no-store'});res.end();});
const wss=new WebSocketServer({server,path:'/api/ws',maxPayload:16384,perMessageDeflate:false});
wss.on('connection',(client,req)=>{
  const cfg=settings();
  const query=new URL(req.url,'http://localhost').searchParams;
  const channel=query.get('channel'),id=query.get('vehicle');
  const path=wsRoute(channel,id);
  const check=channel==='control' && query.get('diagnostic')==='1' && query.getAll('diagnostic').length===1;
  const allowed=check ? cfg?.controlCheck===true && id==='1' : !query.has('diagnostic') && channelAllowed(cfg,channel);
  if(!allowed || !path || query.getAll('channel').length!==1 || query.getAll('vehicle').length!==1){
    client.close(1008,'Canal no habilitado');return;
  }
  const headers={};
  if(channel==='dispositivo'){
    if(req.headers.origin || !/^Bearer [!-~]{32,128}$/.test(req.headers.authorization||'')){
      client.close(1008,'Credencial requerida');return;
    }
    headers.authorization=req.headers.authorization;
  }else{
    if(req.headers.origin!==cfg.origin || !req.headers.cookie){
      client.close(1008,'Sesión y origen requeridos');return;
    }
    headers.origin=req.headers.origin;headers.cookie=req.headers.cookie;
  }
  // FastAPI autentica y autoriza cada sesión; no se emiten órdenes ni ACK en el proxy.
  const target=new URL(path,cfg.upstream);target.protocol='wss:';
  const upstream=new WebSocket(target,{headers,handshakeTimeout:8000,maxPayload:16384,perMessageDeflate:false});
  let closed=false;
  function closeBoth(code=1011,reason='Enlace cerrado'){
    if(closed)return;closed=true;
    for(const socket of [client,upstream]){
      if(socket.readyState===WebSocket.OPEN)socket.close(code,reason);
      else if(socket.readyState===WebSocket.CONNECTING)socket.terminate();
    }
  }
  function forward(to,data,binary){
    // Nunca acumular ni reproducir órdenes que llegaron antes del enlace.
    if(closed)return;
    if(binary || to.readyState!==WebSocket.OPEN || to.bufferedAmount>32768){
      closeBoth(1011,'Enlace no disponible');return;
    }
    to.send(data,{binary:false},err=>{if(err)closeBoth();});
  }
  client.on('message',(data,binary)=>{
    if(check || channel==='monitoreo'){closeBoth(1008,'Canal de solo lectura');return;}
    if(channel==='control'){
      let message;try{if(binary)throw Error();message=JSON.parse(data.toString());}catch{closeBoth(1008,'Trama invalida');return;}
      if(!controlMessageAllowed(cfg,message?.tipo)){closeBoth(1008,'Operacion no habilitada');return;}
    }
    forward(upstream,data,binary);
  });
  if(check){
    const request_id=randomUUID();
    const timer=setTimeout(()=>closeBoth(1011,'Diagnostico sin respuesta'),12000);
    upstream.once('open',()=>{if(!closed)upstream.send(JSON.stringify({tipo:'estado_control',request_id}),err=>{if(err)closeBoth();});});
    upstream.on('message',(data,binary)=>{
      if(closed)return;
      let result;try{if(binary)throw Error();result=JSON.parse(data.toString());}catch{closeBoth(1011,'Respuesta invalida');return;}
      if(result.request_id!==request_id || !['estado_control','error'].includes(result.tipo)){closeBoth(1011,'Respuesta inesperada');return;}
      client.send(JSON.stringify(result),err=>closeBoth(err?1011:1000,'Diagnostico terminado'));
    });
    client.once('close',()=>clearTimeout(timer));
  }else{
    // El panel no puede enviar solicitudes hasta que FastAPI acepte el enlace.
    if(channel==='control')upstream.once('open',()=>{
      if(!closed && client.readyState===WebSocket.OPEN)client.send(JSON.stringify({tipo:'proxy_listo',id_vehiculo:Number(id)}),err=>{if(err)closeBoth();});
    });
    upstream.on('message',(data,binary)=>forward(client,data,binary));
  }
  client.on('close',()=>closeBoth(1000,'Cliente cerrado'));
  upstream.on('close',code=>closeBoth(code===1008?1008:1011,'Backend cerrado'));
  client.on('error',()=>closeBoth());
  upstream.on('error',()=>closeBoth());
});
module.exports=server;
