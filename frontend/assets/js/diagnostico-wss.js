'use strict';
const button=document.getElementById('check'), result=document.getElementById('result');
button.addEventListener('click',()=>{
  button.disabled=true;result.textContent='Verificando enlace autorizado...';
  let received=false;
  const url=new URL('/api/ws?channel=control&vehicle=1&diagnostic=1',location.href);url.protocol='wss:';
  const ws=new WebSocket(url);const timer=setTimeout(()=>ws.close(),15000);
  ws.onmessage=e=>{received=true;try{result.textContent=JSON.stringify(JSON.parse(e.data),null,2);}catch{result.textContent='Respuesta no válida';}};
  ws.onclose=e=>{clearTimeout(timer);button.disabled=false;if(!received)result.textContent='Sin respuesta del backend. Cierre '+e.code;};
  ws.onerror=()=>{if(!received)result.textContent='Error de conexión WSS';};
});
