import { SensorManager } from './sensor-manager.js';
import { calibrate, orientation, calibrateCabin, cabinOrientation } from './orientation-engine.js';
import { bucketSample, calibrateBucket, ShakeEngine } from './shake-engine.js';
import { settings } from './config.js';
import { commandKeys, labels } from '../control/command-catalog.js';

export function mount(host, bridge) {
  const $ = id => host.getElementById(id);
  const button = $('activate');
  const status = $('sensor');
  const mode = $('sensor-mode');
  const enable = $('enable');
  const calibrationStatus = $('calibration');
  const gesture = $('gesture');
  const requested = $('requested');
  const fields = ['alpha', 'beta', 'gamma', 'x', 'y', 'z', 'gx', 'gy', 'gz'];
  function showReading(field, value, unit) {
    $('reading-' + field).textContent = Number.isFinite(value) ? value.toFixed(1) + unit : '—';
  }
  let held = false;
  let recalibrate = false;
  let calibrationStarted = 0;
  function release() {
    if (held) bridge.stop();
    held = false;
    enable.dataset.held = 'false';
  }
  enable.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    held = true;
    enable.dataset.held = 'true';
    enable.setPointerCapture(event.pointerId);
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
    enable.addEventListener(event, release);
  }
  enable.addEventListener('keydown', event => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    held = true;
    enable.dataset.held = 'true';
  });
  enable.addEventListener('keyup', release);
  function requestCalibration() {
    release();
    recalibrate = true;
    calibrationStarted = performance.now();
    calibrationStatus.textContent = 'Esperando una postura estable…';
  }
  $('calibrate').addEventListener('click', requestCalibration);
  mode.addEventListener('change', requestCalibration);
  $('deactivate').addEventListener('click', () => { bridge.stop(); deactivate(); });
  let run;
  let watchdog;
  let pulseTimer;
  enable.disabled = true;

  function deactivate(text = 'Sensores apagados') {
    run?.abort();
    run = undefined;
    clearInterval(watchdog);
    clearTimeout(pulseTimer);
    release();
    button.disabled = false;
    $('calibrate').disabled = $('deactivate').disabled = enable.disabled = true;
    status.textContent = text;
    calibrationStatus.textContent = 'Postura sin calibrar';
    for (const field of fields) showReading(field);
    $('phone').style.transform = '';
    $('dial').style.transform = '';
    gesture.textContent = requested.textContent = '—';
  }

  button.addEventListener('click', async () => {
    if (run) {
      bridge.stop();
      deactivate();
      return;
    }

    const controller = new AbortController();
    run = controller;
    const calibration = [];
    const motionFrames = [];
    let shake = new ShakeEngine();
    let neutral, filtered, sample, bucketReference;
    let candidate = 'stop';
    let active = 'stop';
    let candidateSince = 0;
    let lastReading = performance.now();
    let lastMotion = lastReading;

    function showCommand(key) {
      const label = labels[commandKeys.sensor[key]];
      gesture.textContent = label ?? 'Giro de cabina sin comando en la unidad';
      if (label && held && bridge.canPropose(key) && bridge.dispatch(key)) requested.textContent = label;
    }

    function propose(key, time) {
      if (key !== candidate) {
        candidate = key;
        candidateSince = time;
      }
      if (key === 'stop' || key === 'conflict') {
        if (active !== 'stop') bridge.stop();
        active = 'stop';
        return;
      }
      if (active === key || time - candidateSince < settings.stability) return;
      if (active !== 'stop') bridge.stop();
      active = key;
      showCommand(key);
    }

    const manager = new SensorManager(reading => {
      if (!reading) return;
      if (recalibrate) {
        clearTimeout(pulseTimer);
        shake = new ShakeEngine();
        neutral = filtered = bucketReference = undefined;
        active = candidate = 'stop';
        calibration.length = motionFrames.length = 0;
        recalibrate = false;
      }
      sample = reading;
      for (const field of fields.slice(0, 3)) showReading(field, reading[field], '°');
      $('phone').style.transform = 'rotateX(' + -reading.beta + 'deg) rotateZ(' + reading.gamma + 'deg)';
      if (Number.isFinite(reading.alpha)) $('dial').style.transform = 'rotate(' + reading.alpha + 'deg)';
      lastReading = reading.time;
      if (!neutral) {
        calibration.push(reading);
        while (reading.time - calibration[0].time > 650) calibration.shift();
        neutral = mode.value === 'cabin' ? calibrateCabin(calibration) : calibrate(calibration);
        if (neutral) calibrationStatus.textContent = 'Sensores calibrados';
        return;
      }
      if (mode.value === 'bucket') return;
      const result = mode.value === 'cabin'
        ? cabinOrientation(reading, neutral, filtered, active)
        : orientation(reading, neutral, filtered, active);
      filtered = result.filtered;
      if (active !== 'up' && active !== 'down') propose(result.key, reading.time);
    }, motion => {
      lastMotion = motion.time;
      for (const axis of ['x', 'y', 'z']) {
        showReading(axis, motion.linear?.[axis], ' m/s²');
        showReading('g' + axis, motion.gravity?.[axis], ' m/s²');
      }
      if (mode.value !== 'bucket' || !neutral || !sample || motion.time - sample.time > settings.freshness) return;
      if (!bucketReference) {
        motionFrames.push(motion);
        while (motionFrames.length > 30) motionFrames.shift();
        bucketReference = calibrateBucket(motionFrames, sample);
        return;
      }
      const acceleration = bucketSample(motion, sample, bucketReference);
      if (!acceleration) return;
      const { key } = shake.update(acceleration.vertical, motion.time, acceleration);
      if (!key || active !== 'stop') return;
      active = key;
      showCommand(key);
      pulseTimer = setTimeout(() => {
        if (run !== controller || active !== key) return;
        bridge.stop();
        active = 'stop';
      }, settings.pulse);
    });

    controller.signal.addEventListener('abort', () => manager.stop(), { once: true });
    button.disabled = true;
    $('deactivate').disabled = false;
    status.textContent = 'Esperando permiso y datos del dispositivo…';
    try {
      await manager.start(controller.signal);
      if (run !== controller) return;
      lastReading = performance.now();
      lastMotion = lastReading;
      calibrationStarted = lastReading;
      $('calibrate').disabled = enable.disabled = false;
      status.textContent = 'Sensores activos';
      watchdog = setInterval(() => {
        const now = performance.now();
        if (now - calibrationStarted < 2200 && (!neutral || (mode.value === 'bucket' && !bucketReference))) return;
        const freshness = neutral ? settings.freshness : 2200;
        const last = mode.value === 'bucket' ? Math.min(lastReading, lastMotion) : lastReading;
        if (now - last < freshness) return;
        bridge.stop();
        deactivate('Se interrumpieron las lecturas de los sensores. Verifica los permisos y la compatibilidad.');
      }, 150);
    } catch (error) {
      if (run === controller) deactivate(error.message);
    }
  });

  return { deactivate };
}
