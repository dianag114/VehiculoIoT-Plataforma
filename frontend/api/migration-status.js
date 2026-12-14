const {settings}=require('../server/proxy-policy.cjs');
module.exports=function(req,res){
  res.setHeader('Cache-Control','no-store');
  if(!['GET','HEAD'].includes(req.method))return res.status(405).end();
  const cfg=settings();
  const ready=Boolean(cfg?.privateAccess);
  res.status(200);
  if(req.method==='HEAD')return res.end();
  return res.json({privateAccess:ready,monitoring:Boolean(cfg?.monitoring),controlCheck:Boolean(cfg?.controlCheck),device:Boolean(cfg?.device),bankPulse:Boolean(cfg?.bankPulse),physicalMotion:Boolean(cfg?.physicalMotion),websocket:Boolean(cfg?.websocket),origin:cfg?.origin||null});
};
