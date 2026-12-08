// Metros; medidas físicas proporcionadas por la propietaria.
export const dimensions = Object.freeze({trackLength:0.065,cabRoofHeight:0.05,boomLength:0.065,stickLength:0.045,bucketHeight:0.02,totalWidth:0.04,trackWidth:0.007,bucketWidth:0.02,bodyLength:0.055});
export const palette = Object.freeze({body:0xefa611,cab:0xe9e9e9,glass:0x626b73,track:0x242424,chassis:0x82868c,bucket:0xbfc3ca});
// Parámetros editables de animación. No representan mediciones del dispositivo.
export const animationCalibration = Object.freeze({
  travelPerSecond: .035,
  yawPerSecond: 1.4,
  boomPerSecond: .75,
  bucketPerSecond: 1.1,
  turretPerSecond: 1.8,
  stickPerSecond: .8,
  travelBounds: Object.freeze([-.125, .125]),
  boomBounds: Object.freeze([.43, 1.14]),
  stickBounds: Object.freeze([-1.9, -1.12]),
  bucketBounds: Object.freeze([-1.45, .38]),
});
