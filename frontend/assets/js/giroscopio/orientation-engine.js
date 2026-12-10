import {settings} from "./config.js";

const radians = Math.PI / 180;
export const wrap = degrees => ((degrees + 180) % 360 + 360) % 360 - 180;

// Eje vertical del mundo expresado en los ejes físicos del teléfono.
export function worldUp({beta, gamma}) {
  const b = beta * radians;
  const g = gamma * radians;
  return {x: -Math.cos(b) * Math.sin(g), y: Math.sin(b), z: Math.cos(b) * Math.cos(g)};
}

function screenUp(sample) {
  const up = worldUp(sample);
  const angle = (sample.screenAngle || 0) * radians;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return {x: up.x * cosine + up.y * sine, y: up.y * cosine - up.x * sine, z: up.z};
}

export function phonePose(sample) {
  if (!sample || !Number.isFinite(sample.beta) || !Number.isFinite(sample.gamma)) return null;
  const up = screenUp(sample);
  if (up.y < 0.3) return null;

  // Proyectar la normal de la pantalla elimina el efecto de girar el teléfono como un volante.
  const g = sample.gamma * radians;
  const azimuth = Math.atan2(-up.y * Math.cos(g), Math.sin(g)) / radians;
  return {
    alpha: Number.isFinite(sample.alpha) ? wrap(azimuth + sample.alpha) : null,
    beta: Math.atan2(up.z, Math.hypot(up.x, up.y)) / radians,
    gamma: -Math.atan2(up.x, up.y) / radians
  };
}

export function calibrate(samples) {
  if (samples.length < 5 || samples.at(-1).time - samples[0].time < 350) return null;
  if (samples.some(sample => screenUp(sample).y < 0.5)) return null;
  const poses = samples.map(phonePose);
  if (poses.some(pose => !pose)) return null;

  const neutral = {};
  for (const axis of ["alpha", "beta", "gamma"]) {
    if (poses.some(pose => pose[axis] === null)) {
      neutral[axis] = null;
      continue;
    }
    const first = poses[0][axis];
    const offsets = poses.map(pose => wrap(pose[axis] - first));
    if (Math.max(...offsets) - Math.min(...offsets) > 5) return null;
    neutral[axis] = wrap(first + offsets.reduce((sum, value) => sum + value, 0) / offsets.length);
  }
  return neutral;
}

const definitions = [
  ["alpha", settings.yawThreshold, "cabinRight", "cabinLeft"],
  ["beta", settings.tiltThreshold, "forward", "reverse"],
  ["gamma", settings.tiltThreshold, "right", "left"]
];

export function orientation(sample, neutral, previous, active, tracksOnly = false, virtual = false) {
  const pose = phonePose(sample);
  if (!pose) return {filtered: {}, key: "conflict"};

  const filtered = {};
  const candidates = [];
  for (const [axis, threshold, positive, negative] of definitions) {
    if (tracksOnly && axis === "alpha") continue;
    if (pose[axis] === null || neutral[axis] === null) continue;
    // El rumbo matemático aumenta en sentido contrario al giro hacia la derecha.
    const offset = axis === "alpha" ? neutral[axis] - pose[axis] : pose[axis] - neutral[axis];
    const value = wrap(offset);
    const prior = previous?.[axis] ?? value;
    filtered[axis] = wrap(prior + 0.44 * wrap(value - prior));
    const key = filtered[axis] >= 0 ? positive : negative;
    const entry = virtual && key === "forward" ? 5.5 : threshold;
    if (Math.abs(filtered[axis]) >= entry - (active === key ? settings.hysteresis : 0)) {
      candidates.push({key, strength: Math.abs(filtered[axis]) / threshold});
    }
  }

  candidates.sort((first, second) => second.strength - first.strength);
  const [strongest, second] = candidates;
  const conflict = second && strongest.strength < second.strength * 1.4;
  return {filtered, key: conflict ? "conflict" : strongest?.key ?? "stop"};
}

export function cabinRoll(sample) {
  if (!sample) return null;
  const up = screenUp(sample);
  if (!(Math.hypot(up.x, up.y) >= 0.60)) return null;
  return -Math.atan2(up.x, up.y) / radians;
}

export function calibrateCabin(samples) {
  if (samples.length < 5 || samples.at(-1).time - samples[0].time < 350) return null;
  const rotations = samples.map(cabinRoll);
  if (rotations.some(rotation => rotation === null)) return null;
  const offsets = rotations.map(rotation => wrap(rotation - rotations[0]));
  if (Math.max(...offsets) - Math.min(...offsets) > 5) return null;
  const roll = wrap(rotations[0] + offsets.reduce((sum, value) => sum + value, 0) / offsets.length);
  return {roll, threshold: Math.abs(roll) <= 30 ? 50 : settings.yawThreshold};
}

export function cabinOrientation(sample, neutral, previous, active) {
  const roll = cabinRoll(sample);
  if (roll === null) return {filtered: {}, key: "conflict"};

  const offset = wrap(roll - neutral.roll);
  const prior = previous?.alpha ?? offset;
  const angle = Math.abs(offset) <= 3 ? offset : wrap(prior + 0.44 * wrap(offset - prior));
  const key = angle > 0 ? "cabinRight" : "cabinLeft";
  const threshold = neutral.threshold - (active === key ? settings.hysteresis : 0);
  return {filtered: {alpha: angle}, key: Math.abs(angle) >= threshold ? key : "stop"};
}
