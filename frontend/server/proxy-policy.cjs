'use strict';
// Un destino propio, fijo y HTTPS. No usar la IP ni las credenciales de otro proyecto.
function settings(env=process.env) {
  try {
    const upstream=new URL(env.IOT_UPSTREAM_HTTPS);
    const origin=new URL(env.IOT_PUBLIC_ORIGIN);
    if (upstream.protocol!=='https:' || upstream.username || upstream.password ||
        upstream.pathname!=='/' || upstream.search || upstream.hash ||
        upstream.hostname.endsWith('.duckdns.org') ||
        origin.protocol!=='https:' || !origin.hostname.endsWith('.vercel.app') ||
        origin.origin!==env.IOT_PUBLIC_ORIGIN || upstream.origin===origin.origin) return null;
    return {upstream:upstream.origin,origin:origin.origin,
      privateAccess:env.IOT_PROXY_ENABLE_PRIVATE==='1',
      monitoring:env.IOT_PROXY_ENABLE_PRIVATE==='1' && (env.IOT_PROXY_ENABLE_MONITOR==='1' || env.IOT_PROXY_ENABLE_WSS==='1'),
      device:env.IOT_PROXY_ENABLE_DEVICE==='1' && env.IOT_PROXY_ENABLE_PRIVATE==='1',
      controlCheck:env.IOT_PROXY_ENABLE_PRIVATE==='1' && env.IOT_PROXY_ENABLE_CONTROL_CHECK==='1',
      websocket:env.IOT_PROXY_ENABLE_PRIVATE==='1' && env.IOT_PROXY_ENABLE_WSS==='1'};
  } catch {return null;}
}
function restRoute(route,method,privateAccess) {
  if(typeof route!=='string') return false;
  if (['/health','/api/catalogo'].includes(route)) return ['GET','HEAD'].includes(method);
  if (!privateAccess) return false;
  if (['/api/auth/login','/api/auth/logout'].includes(route)) return method==='POST';
  return method==='GET' && (/^\/api\/(me|vehiculos|control\/modo)$/.test(route) ||
    /^\/api\/vehiculos\/[1-9]\d{0,9}\/(comandos|estado|historial|historial\/fisico)$/.test(route));
}
function wsRoute(channel,id) {
  if(typeof id!=='string' || !/^[1-9]\d{0,9}$/.test(id) ||
     !['control','monitoreo','dispositivo'].includes(channel)) return null;
  return '/ws/'+channel+'/'+id;
}
function channelAllowed(cfg,channel) {
  return channel==='monitoreo' ? cfg?.monitoring===true : channel==='dispositivo' ? cfg?.device===true : channel==='control' && cfg?.websocket===true;
}
module.exports={settings,restRoute,wsRoute,channelAllowed};
