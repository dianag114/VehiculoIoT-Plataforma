'use strict';
const {settings,restRoute}=require('../server/proxy-policy.cjs');
module.exports=async function(req,res){
  res.setHeader('Cache-Control','no-store');
  const fail=(status,detail)=>res.status(status).json({detail});
  const cfg=settings();
  if(!cfg)return fail(503,'Backend propio no configurado');
  const route=req.query?.route;
  if(!restRoute(route,req.method,cfg.privateAccess))return fail(403,'Ruta no habilitada');
  const isPublic=['/health','/api/catalogo'].includes(route);
  if(!isPublic && req.headers.origin && req.headers.origin!==cfg.origin)return fail(403,'Origen no autorizado');
  if(req.method==='POST' && req.headers.origin!==cfg.origin)return fail(403,'Origen requerido');
  const url=new URL(route,cfg.upstream);
  if(route.endsWith('/historial') || route.endsWith('/historial/fisico')){
    for(const key of ['limite','fisico','antes']){
      const value=req.query[key];if(typeof value==='string' && value.length<=128)url.searchParams.set(key,value);
    }
  }
  const headers={accept:'application/json'};
  if(!isPublic){
    for(const key of ['cookie','origin','x-csrf-token']){
      if(typeof req.headers[key]==='string')headers[key]=req.headers[key];
    }
  }
  let body;
  if(req.method==='POST'){
    if(!String(req.headers['content-type']||'').startsWith('application/json'))return fail(415,'JSON requerido');
    body=typeof req.body==='string'?req.body:JSON.stringify(req.body??{});
    if(Buffer.byteLength(body)>8192)return fail(413,'Solicitud demasiado grande');
    headers['content-type']='application/json';
  }
  try {
    const upstream=await fetch(url,{method:req.method,headers,body,redirect:'manual',signal:AbortSignal.timeout(8000)});
    if(upstream.status>=300 && upstream.status<400)return fail(502,'Redirección upstream no permitida');
    const cookies=upstream.headers.getSetCookie().map(c=>{
      // Una expiración explícita no crea sesión. Conservar la baja host-only y exigir Secure.
      if(route==='/api/auth/logout' && !/;\s*domain=/i.test(c) && /;\s*max-age=0\s*(?:;|$)/i.test(c) && !/(?:^|;)\s*secure\s*(?:;|$)/i.test(c))return c+'; Secure';
      return c;
    });
    // Las cookies deben ser host-only y Secure; no debilitar atributos del backend.
    if(cookies.some(c=>/;\s*domain=/i.test(c)||!/(?:^|;)\s*secure\s*(?:;|$)/i.test(c)))return fail(502,'Cookies upstream incompatibles');
    if(!isPublic && cookies.length)res.setHeader('Set-Cookie',cookies);
    const type=upstream.headers.get('content-type')||'';
    if(req.method==='HEAD'||[204,205].includes(upstream.status))return res.status(upstream.status).end();
    if(!type.includes('application/json'))return fail(502,'Respuesta upstream no JSON');
    const data=await upstream.json();
    return res.status(upstream.status).json(data);
  } catch {return fail(502,'Backend no disponible');}
};
