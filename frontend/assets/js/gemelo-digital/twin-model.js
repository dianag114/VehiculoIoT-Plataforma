import * as THREE from '../../vendor/three/three.module.js';
import {dimensions as d,palette as p} from './twin-dimensions.js';
// Geometría 5.4 de dianag114/practica_5.4@bd51589, en metros. Frente +X, vertical +Y.
export function createTwinModel(){
 const root=new THREE.Group();root.name='excavator_970_top';
 const group=(parent,name,x=0,y=0,z=0)=>{const g=new THREE.Group();g.name=name;g.position.set(x,y,z);parent.add(g);return g;};
 const mat=(color,metalness=.12,roughness=.46)=>new THREE.MeshStandardMaterial({color,metalness,roughness});
 const yellow=mat(p.body),orange=mat(0xf68a13),grey=mat(p.chassis,.5),black=mat(p.track, .08, .83),white=mat(p.cab),glass=mat(p.glass,.38,.24),silver=mat(p.bucket,.48,.36);
 const mesh=(parent,geometry,material,x=0,y=0,z=0)=>{const m=new THREE.Mesh(geometry,material);m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;};
 const box=(g,w,h,l,m,x=0,y=0,z=0)=>mesh(g,new THREE.BoxGeometry(w,h,l),m,x,y,z);
 const pin=(g,r,w,x,y,z)=>{const m=mesh(g,new THREE.CylinderGeometry(r,r,w,20),silver,x,y,z);m.rotation.x=Math.PI/2;return m;};
 const chassis=group(root,'chassis');
 box(chassis,.048,.009,.026,grey,0,.012,0);
 const tracks=[];
 for(const sign of [-1,1]){
 const t=group(chassis,sign===-1?'track_left':'track_right',0,.009,sign*(d.totalWidth-d.trackWidth)/2);tracks.push(t);
 const radius=.008,half=d.trackLength/2-radius;
 const shape=new THREE.Shape();shape.moveTo(-half,-radius);shape.lineTo(half,-radius);shape.absarc(half,0,radius,-Math.PI/2,Math.PI/2,false);shape.lineTo(-half,radius);shape.absarc(-half,0,radius,Math.PI/2,Math.PI*1.5,false);
 const belt=mesh(t,new THREE.ExtrudeGeometry(shape,{depth:d.trackWidth,bevelEnabled:false,curveSegments:16}),black,0,0,-d.trackWidth/2);
 box(t,.042,.009,d.trackWidth+.0006,grey,0,0,0);
 for(let i=0;i<7;i++)pin(t,i===0||i===6?.006:.0035,d.trackWidth+.0008,-half+i*2*half/6,0,0);
 for(let i=0;i<15;i++)for(const s of [-1,1])box(t,.002,.001,d.trackWidth+.0003,grey,-half+i*2*half/14,s*radius,0);
 }
 const turret=group(chassis,'turret_pivot',0,.019,0);
 mesh(turret,new THREE.CylinderGeometry(.012,.012,.004,32),grey);
 box(turret,d.bodyLength,.004,.036,grey,0,.004,0);
 box(turret,.034,.019,.034,yellow,-.0105,.015,0);
 box(turret,.030,.003,.0342,orange,-.012,.022,0);
 box(turret,.019,.004,.022,black,-.016,.026,0);
 for(let i=0;i<7;i++)box(turret,.001,.0006,.014,grey,-.024+i*.0025,.0283,0);
 box(turret,.019,.025,.014,white,.013,.0185,-.010);
 for(const z of [-.0172,-.0028])box(turret,.013,.014,.0005,glass,.014,.022,z);
 box(turret,.0005,.016,.010,glass,.0227,.022,-.010);
 box(turret,.020,.001,.015,white,.013,d.cabRoofHeight-.019-.0005,-.010);
 for(let i=0;i<5;i++)box(turret,.001,.021,.001,grey,.0235,.019,-.016+i*.003);
 function label(text,w,h,x,y,z,rotation=0){const c=document.createElement('canvas');c.width=256;c.height=128;const ctx=c.getContext('2d');ctx.clearRect(0,0,256,128);ctx.fillStyle='#222';ctx.font='bold 70px sans-serif';ctx.textAlign='center';ctx.fillText(text,128,82);const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;const m=mesh(turret,new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({map:tex,transparent:true,depthWrite:false}),x,y,z);m.castShadow=false;m.rotation.y=rotation;}
 label('970 TOP',.020,.009,-.010,.017,.0171);label('970 TOP',.020,.009,-.010,.017,-.0171,Math.PI);
 for(const z of [-.012,.012])box(turret,.001,.004,.004,mat(0xb81a20),-.0276,.015,z);
 const lampMaterial = new THREE.MeshStandardMaterial({ color: 0x66727d, emissive: 0xffdda4, emissiveIntensity: 0 });
 const workLights = group(turret, 'work_lights');
 const beams = [];
 for (const z of [-.014, .014]) {
   box(workLights, .002, .004, .005, black, .027, .008, z);
   box(workLights, .001, .0026, .0036, lampMaterial, .0282, .008, z);
   const beam = new THREE.SpotLight(0xffe0a9, .035, .18, .33, .8);
   beam.position.set(.029, .008, z);
   beam.target.position.set(.099, -.018, z);
   beam.visible = false;
   workLights.add(beam, beam.target);
   beams.push(beam);
 }
 function setLights(enabled) {
   lampMaterial.emissiveIntensity = enabled ? 2.5 : 0;
   for (const beam of beams) beam.visible = enabled;
 }
 const boom=group(turret,'boom_pivot',.016,.011,.007);
 function arm(g,length,width){const shape=new THREE.Shape();shape.moveTo(0,-width/2);shape.lineTo(length*.30,-width*.75);shape.lineTo(length,-width*.35);shape.lineTo(length,width*.35);shape.lineTo(length*.30,width*.55);shape.lineTo(0,width/2);shape.closePath();mesh(g,new THREE.ExtrudeGeometry(shape,{depth:.006,bevelEnabled:false}),yellow,0,0,-.003);pin(g,.003,.008,0,0,0);pin(g,.0025,.008,length,0,0);}
 arm(boom,d.boomLength,.009);boom.rotation.z=.85;
 const stick=group(boom,'stick_pivot',d.boomLength,0,0);arm(stick,d.stickLength,.006);stick.rotation.z=-1.5;
 const bucket=group(stick,'bucket_pivot',d.stickLength,0,0);bucket.rotation.z=-.55;
 const profile=new THREE.Shape();profile.moveTo(0,0);profile.lineTo(.012,0);profile.quadraticCurveTo(.017,-.012,.006,-.017);profile.lineTo(-.004,-.017);profile.closePath();
 mesh(bucket,new THREE.ExtrudeGeometry(profile,{depth:d.bucketWidth,bevelEnabled:false,curveSegments:16}),silver,0,0,-d.bucketWidth/2);
 for(let i=0;i<5;i++)box(bucket,.004,.003,.0025,silver,-.003,-.0185,-.008+i*.004);
 return {root,chassis,tracks,turret,boom,stick,bucket,setLights};
}
