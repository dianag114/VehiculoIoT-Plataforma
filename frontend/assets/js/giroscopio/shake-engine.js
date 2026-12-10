import {worldUp} from "./orientation-engine.js";

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const magnitudeOf = ({x, y, z}) => Math.hypot(x, y, z);
const difference = (a, b) => ({x: a.x - b.x, y: a.y - b.y, z: a.z - b.z});
const multiply = ({x, y, z}, factor) => ({x: x * factor, y: y * factor, z: z * factor});
const plausibleGravity = magnitude => magnitude >= 7.8 && magnitude <= 11.8;

export function verticalAcceleration(acceleration, orientation) {
  return dot(acceleration, worldUp(orientation));
}

export function calibrateBucket(frames, orientation) {
  if (frames.length < 4 || frames.at(-1).time - frames[0].time < 260) return null;
  const up = orientation ? worldUp(orientation) : null;
  const linearAtRest = frames.every(frame => frame.linear && magnitudeOf(frame.linear) < 1.6);
  let gravity = null;
  let weight = null;
  let polarity = null;
  if (frames.every(frame => frame.gravity)) {
    const sum = frames.reduce((total, {gravity: g}) =>
      ({x: total.x + g.x, y: total.y + g.y, z: total.z + g.z}), {x: 0, y: 0, z: 0});
    const mean = multiply(sum, 1 / frames.length);
    const norm = magnitudeOf(mean);
    if (plausibleGravity(norm) && frames.every(frame => magnitudeOf(difference(frame.gravity, mean)) < 1.3)) {
      gravity = mean;
      weight = norm;
      const alignment = up ? dot(gravity, up) : 0;
      if (Math.abs(alignment) >= weight * 0.8) polarity = Math.sign(alignment);
    }
  }
  const linearOnlyAtRest = linearAtRest && up && frames.every(frame => !frame.gravity);
  return gravity || linearOnlyAtRest ? {gravity, weight, polarity, up} : null;
}

export function bucketSample(motion, orientation, reference) {
  const length = motion.linear ? magnitudeOf(motion.linear) : 0;
  const up = orientation ? worldUp(orientation) : null;
  if (motion.linear && (length > 0.08 || !motion.gravity || !reference.gravity)) {
    const sensorGravity = motion.gravity && difference(motion.gravity, motion.linear);
    const weight = sensorGravity ? magnitudeOf(sensorGravity) : 0;
    const axis = plausibleGravity(weight) ? multiply(sensorGravity, 1 / weight)
      : up ?? (reference.gravity ? multiply(reference.gravity, 1 / reference.weight) : reference.up);
    return axis ? {vertical: dot(motion.linear, axis), length, estimated: false} : null;
  }
  if (!motion.gravity || !reference.gravity) return null;
  if (up && reference.polarity) {
    const axis = multiply(up, reference.polarity);
    const linear = difference(motion.gravity, multiply(axis, reference.weight));
    return {vertical: dot(linear, axis), length: magnitudeOf(linear), estimated: true};
  }
  return {
    vertical: magnitudeOf(motion.gravity) - reference.weight,
    length: magnitudeOf(difference(motion.gravity, reference.gravity)),
    estimated: true
  };
}

const maxPhaseMs = 400;
const confirmationMs = 9;
const launchWindowMs = 155;

export class ShakeEngine {
  phase = null;
  blockedUntil = 0;
  quietSince = null;

  expire(time) {
    if (!this.phase || time - this.phase.time <= (this.phase.confirmed ? maxPhaseMs : launchWindowMs)) return false;
    const {confirmed} = this.phase;
    this.phase = null;
    if (!confirmed) return false;
    this.blockedUntil = time + 800;
    this.quietSince = null;
    return true;
  }

  update(value, time, {length = Math.abs(value), estimated = false} = {}, virtual = false) {
    if (this.blockedUntil) {
      this.quietSince = length < 2 ? (this.quietSince ?? time) : null;
      if (time < this.blockedUntil || this.quietSince === null || time - this.quietSince < 120) return {busy: false};
      this.blockedUntil = 0;
    }
    if (this.expire(time)) return {busy: false, expired: true};
    const launchThreshold = estimated ? 3.7 : 3.1;
    const magnitude = Math.abs(value);
    const sign = Math.sign(value);
    const strongLaunch = magnitude >= launchThreshold && magnitude >= length * 0.5;
    if (!this.phase) {
      if (strongLaunch) this.phase = {sign, time, confirmed: false};
      return {busy: Boolean(this.phase)};
    }
    const elapsed = time - this.phase.time;
    // Con muestras espaciadas la primera cresta puede ocupar un solo evento.
    const sparseRebound = virtual && sign !== this.phase.sign && elapsed >= 30 &&
      magnitude >= 2.1 && magnitude >= length * 0.55;
    if (!this.phase.confirmed && !sparseRebound) {
      if (sign === this.phase.sign && magnitude >= launchThreshold * 0.7 &&
          magnitude >= length * 0.5 && elapsed >= confirmationMs) {
        this.phase.confirmed = true;
      } else if (sign !== this.phase.sign && strongLaunch) {
        this.phase = {sign, time, confirmed: false};
      }
      return {busy: true};
    }
    if (sign === this.phase.sign || elapsed < 30 || !(magnitude >= 1.7 && magnitude >= length * 0.42)) {
      return {busy: true};
    }
    const key = this.phase.sign > 0 ? "up" : "down";
    this.phase = null;
    this.blockedUntil = time + 800;
    this.quietSince = null;
    return {busy: false, key};
  }
}
