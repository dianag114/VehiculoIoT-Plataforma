import { PHYSICAL_MAP } from '../control/command-catalog.js?v=mapa-v2';
import {API_BASE,endpoints,operationOrigin,websocketEnabled,monitoringEnabled} from './config.js?v=diana-historial-20261210';

export function controlChannel(id, onStatus = ()=>{}) {
  if(!websocketEnabled || !operationOrigin || location.origin !== API_BASE) throw new Error('Abre la plataforma en el dominio HTTPS del servidor');
  if(!Number.isSafeInteger(Number(id)) || Number(id)<1) throw new Error('Unidad inválida');
  const socket=new WebSocket(endpoints.control(id));
  const pending=new Map();
  let ready=false;
  let closed=false;
  const openingTimeout=setTimeout(()=>socket.close(),9000);
  const fail=()=>{ready=false;for(const p of pending.values()){clearTimeout(p.timer);p.reject(new Error('WSS cerrado; resultado no confirmado'));}pending.clear();};
  socket.addEventListener('open',()=>{if(!closed)onStatus('Verificando enlace');});
  socket.addEventListener('close',()=>{clearTimeout(openingTimeout);fail();if(!closed)onStatus('Desconectado');});
  socket.addEventListener('error',()=>{if(!closed)onStatus('Error WSS');});
  socket.addEventListener('message',e=>{
    let data;try{data=JSON.parse(e.data);}catch{return;}
    if(data?.tipo==='proxy_listo' && Number(data.id_vehiculo)===Number(id) && !closed && !ready){
      clearTimeout(openingTimeout);ready=true;onStatus('Conectado');return;
    }
    const p=pending.get(data?.request_id);if(!p)return;
    pending.delete(data.request_id);clearTimeout(p.timer);
    if(data.tipo==='error')p.reject(new Error(data.detalle || 'Solicitud WSS rechazada'));else p.resolve(data);
  });
  function request(message){
    if(!ready || socket.readyState!==WebSocket.OPEN)return Promise.reject(new Error('WSS no disponible'));
    const request_id=crypto.randomUUID();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(request_id);reject(new Error('Sin respuesta WSS; no repetir automáticamente'));},5000);
      pending.set(request_id,{resolve,reject,timer});
      try{socket.send(JSON.stringify({...message,mapa_fisico:PHYSICAL_MAP,request_id}));}catch(e){clearTimeout(timer);pending.delete(request_id);reject(e);}
    });
  }
  return {catalog:()=>request({tipo:'catalogo'}),deviceStatus:()=>request({tipo:'estado_control'}),status:id=>request({tipo:'estado',id}),
    order:(command,operationId,csrf,key=crypto.randomUUID(),modalidad)=>request({
      tipo:'orden',id_comando:command,operation_id:operationId,csrf,clave:key,modalidad
    }),
    stop:(csrf,key=crypto.randomUUID(),modalidad)=>request({tipo:'detener',csrf,clave:key,modalidad}),
    bankPulse:(code,stop,csrf)=>request({tipo:'banco_pulso',codigo:code,
      parada_id:stop,armado_local:true,csrf}),
    startContinuous:(id, command, operationId, csrf, modality)=>request({
      tipo:'movimiento_inicio',id,id_comando:command,operation_id:operationId,csrf,modalidad:modality
    }),
    renewContinuous:(id, operationId, csrf)=>request({
      tipo:'movimiento_renovar',id,operation_id:operationId,csrf
    }),
    endContinuous:(id, csrf)=>request({tipo:'movimiento_fin',id,csrf}),
    requestOperation:csrf=>request({
      tipo:'operacion_solicitar',csrf
    }),

    operationStatus:csrf=>request({
      tipo:'operacion_estado',csrf
    }),

    renewOperation:(operationId,csrf)=>request({
      tipo:'operacion_renovar',
      operation_id:operationId,csrf
    }),

    revokeOperation:csrf=>request({
      tipo:'operacion_revocar',csrf
    }),

    close:()=>{closed=true;clearTimeout(openingTimeout);fail();socket.close();},isReady:()=>ready};
}

export function monitorChannel(id,onEvent,onStatus=()=>{}){
  if(!monitoringEnabled || !operationOrigin || location.origin!==API_BASE)throw new Error('Origen no autorizado');
  const socket=new WebSocket(endpoints.monitor(id));
  const openingTimeout=setTimeout(()=>socket.close(),9000);
  socket.onopen=()=>onStatus('Verificando enlace');
  socket.onmessage=e=>{try{const data=JSON.parse(e.data);if(Number(data.id_vehiculo)===Number(id)){
    if(data.tipo==='conexion' && data.solo_lectura===true){clearTimeout(openingTimeout);onStatus('Conectado');}
    onEvent(data);
  }}catch{}};
  socket.onclose = event => {
    clearTimeout(openingTimeout);
    onStatus(event.code === 1008 ? 'No autorizado' : 'Desconectado');
  };
  return () => {
    clearTimeout(openingTimeout);
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    socket.close();
  };
}
