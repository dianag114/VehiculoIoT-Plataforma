import {createHandTracker} from './hand-tracker.js';
import {calibrateNeutral,interpret,stableNeutral,averageNeutral} from './gesture-engine.js';
export async function startVision(video,canvas,{signal,onCommand,onStatus,onError}){
 let stream,tracker;const close=()=>{stream?.getTracks().forEach(t=>t.stop());tracker?.close();video.srcObject=null;};
 signal.addEventListener('abort',close,{once:true});
 try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:640,height:480},audio:false});if(signal.aborted){close();signal.throwIfAborted();}video.srcObject=stream;await video.play();
 let neutral=null,samples=[],candidate=null,since=0,active=null;
 tracker=await createHandTracker(video,{signal,onError:e=>{onCommand(9);close();onError(e);},onFrame(hands,connections){
 const w=video.videoWidth,h=video.videoHeight;if(!w||!h)return;if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}const ctx=canvas.getContext('2d');ctx.clearRect(0,0,w,h);ctx.strokeStyle='#22e6e8';ctx.fillStyle='#b5ff39';ctx.lineWidth=3;
 for(const hand of hands){for(const edge of connections){const a=hand.landmarks[edge.start],b=hand.landmarks[edge.end];if(!a||!b)continue;ctx.beginPath();ctx.moveTo(a.x*w,a.y*h);ctx.lineTo(b.x*w,b.y*h);ctx.stroke();}for(const p of hand.landmarks){ctx.beginPath();ctx.arc(p.x*w,p.y*h,3,0,Math.PI*2);ctx.fill();}}
 const options={aspectRatio:w/h,mode:'orugas'};
 if(!neutral){const sample=calibrateNeutral(hands,options);if(!sample){samples=[];onStatus('Muestra una sola palma abierta y recta');return;}if(samples.length&&!stableNeutral(samples[0],sample))samples=[];samples.push(sample);if(samples.length>=12){neutral=averageNeutral(samples);onStatus('Calibración completada');}return;}
 const result=interpret(hands,{...options,neutral});const map={ADELANTE:1,'ATRÁS':2,ORUGAS_IZQUIERDA:3,ORUGAS_DERECHA:4};
 const code=result.kind==='gesture'?map[result.gesture]||9:9;onStatus(result.reason+(code!==9?' · '+result.gesture:''));
 const t=performance.now();if(code!==candidate){candidate=code;since=t;}if(code===9){if(active!==9){active=9;onCommand(9);}return;}if(t-since>=250&&active!==code){active=code;onCommand(code);}
 }});if(signal.aborted){close();signal.throwIfAborted();}return close;
 }catch(e){close();throw e;}
}