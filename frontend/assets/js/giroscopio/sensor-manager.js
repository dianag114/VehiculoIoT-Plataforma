const xyz = sample => ["x", "y", "z"].every(axis => Number.isFinite(sample?.[axis]))
  ? {x: sample.x, y: sample.y, z: sample.z} : null;

function permission(eventType) {
  if (!eventType) return Promise.resolve(false);
  try {
    return Promise.resolve(typeof eventType.requestPermission === "function" ? eventType.requestPermission() : "granted")
      .then(value => value === "granted", () => false);
  } catch {
    return Promise.resolve(false);
  }
}

export class SensorManager {
  constructor(onOrientation, onMotion) {
    this.orientation = event => {
      const {alpha, beta, gamma} = event;
      const valid = Number.isFinite(beta) && Number.isFinite(gamma) &&
        Math.abs(beta) <= 180 && Math.abs(gamma) <= 90;
      const heading = Number.isFinite(alpha) && alpha >= 0 && alpha <= 360 ? alpha : null;
      onOrientation(valid ? {alpha: heading, beta, gamma, time: performance.now()} : null);
    };
    this.motion = event => onMotion({
      linear: xyz(event.acceleration), gravity: xyz(event.accelerationIncludingGravity),
      time: performance.now()
    });
  }

  async start(signal) {
    if (!window.isSecureContext) throw new Error("Abre la página mediante HTTPS.");
    const {DeviceOrientationEvent, DeviceMotionEvent} = window;
    if (!DeviceOrientationEvent && !DeviceMotionEvent) throw new Error("Sensores no disponibles en este navegador.");
    const [orientationAllowed, motionAllowed] = await Promise.all([
      permission(DeviceOrientationEvent), permission(DeviceMotionEvent)
    ]);
    signal?.throwIfAborted();
    if (!orientationAllowed && !motionAllowed) throw new Error("Permiso de sensores denegado.");
    if (orientationAllowed) window.addEventListener("deviceorientation", this.orientation);
    if (motionAllowed) window.addEventListener("devicemotion", this.motion);
    return { orientationAllowed, motionAllowed };
  }

  stop() {
    window.removeEventListener("deviceorientation", this.orientation);
    window.removeEventListener("devicemotion", this.motion);
  }
}
