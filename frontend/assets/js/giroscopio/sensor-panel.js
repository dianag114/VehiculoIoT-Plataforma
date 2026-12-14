import { SensorManager } from './sensor-manager.js?v=diana-sensores-20261210';
import { calibrate, orientation, calibrateCabin, cabinOrientation, calibrateFlat, flatOrientation } from './orientation-engine.js?v=diana-posturas';
import { bucketSample, calibrateBucket, ShakeEngine } from './shake-engine.js';
import { settings } from './config.js?v=diana-posturas';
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
  let resetIntent = () => {};
  let pausedVirtual = false;
  let recalibrate = false;
  let calibrationStarted = 0;
  function release() {
    if (held) {
      bridge.stop();
      gesture.textContent = 'DETENER · habilitación liberada';
      requested.textContent = 'DETENER';
    }
    held = false;
    resetIntent();
    enable.dataset.held = 'false';
  }
  enable.addEventListener('pointerdown', event => {
    if (bridge.isVirtual() || event.button !== 0) return;
    if (!held) resetIntent();
    held = true;
    enable.dataset.held = 'true';
    enable.setPointerCapture(event.pointerId);
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
    enable.addEventListener(event, release);
  }
  enable.addEventListener('keydown', event => {
    if (bridge.isVirtual() || (event.key !== ' ' && event.key !== 'Enter')) return;
    event.preventDefault();
    if (!held) resetIntent();
    held = true;
    enable.dataset.held = 'true';
  });
  enable.addEventListener('keyup', release);
  enable.addEventListener('click', () => {
    if (!bridge.isVirtual() || !run) return;
    pausedVirtual = !pausedVirtual;
    if (pausedVirtual) {
      bridge.stop();
      gesture.textContent = requested.textContent = 'DETENER';
    } else requestCalibration();
    update();
  });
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
  let waitingForData = false;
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

  function update() {
    $('enable-label').textContent = bridge.isVirtual()
      ? pausedVirtual ? 'Reanudar simulación' : 'Pausar simulación'
      : 'Mantener para habilitar';
    $('control-hint').textContent = bridge.isVirtual()
      ? 'La simulación responde al calibrar los sensores.'
      : 'Mantén pulsado para habilitar el control autorizado.';
  }

  button.addEventListener('click', async () => {
    if (run) {
      bridge.stop();
      deactivate();
      return;
    }

    const controller = new AbortController();
    run = controller;
    pausedVirtual = false;
    update();
    const calibration = [];
    const motionFrames = [];
    let shake = new ShakeEngine();
    let neutral, filtered, sample, bucketReference, latestMotion;
    let candidate = 'stop';
    let active = 'stop';
    let candidateSince = 0;
    resetIntent = () => { active = candidate = 'stop'; };
    let lastReading = performance.now();
    let lastMotion = lastReading;
    let permissions;
    let angle;

    function resetCalibration() {
      clearTimeout(pulseTimer);
      shake = new ShakeEngine();
      neutral = filtered = bucketReference = undefined;
      active = candidate = 'stop';
      calibration.length = motionFrames.length = 0;
      recalibrate = false;
    }

    function showCommand(key) {
      const cabin = { cabinLeft: 'GIRAR CABINA IZQUIERDA', cabinRight: 'GIRAR CABINA DERECHA' };
      const trackTurn = mode.value === 'drive' && (key === 'left' || key === 'right');
      if (trackTurn && !bridge.isVirtual() && !bridge.hasTrackTurnMapping()) {
        gesture.textContent = bridge.hasCabinMapping()
          ? 'Las salidas laterales de esta unidad están mapeadas a la cabina'
          : 'Giro físico de orugas pendiente de verificación';
        return;
      }
      const label = labels[commandKeys.sensor[key]] || (bridge.isVirtual() || bridge.hasCabinMapping() ? cabin[key] : undefined);
      gesture.textContent = label ?? 'Giro de cabina sin comando en la unidad';
      const enabled = bridge.isVirtual() ? !pausedVirtual : held;
      if (label && enabled && (bridge.hold(key) || (bridge.canPropose(key) && bridge.dispatch(key)))) requested.textContent = label;
    }

    function propose(key, time) {
      if (!bridge.isVirtual() && !held) return;
      if (key !== candidate) {
        candidate = key;
        candidateSince = time;
      }
      if (key === 'stop' || key === 'conflict') {
        if (active !== 'stop') {
          bridge.stop();
          if (key === 'stop') requested.textContent = 'DETENER';
        }
        gesture.textContent = key === 'stop' ? 'DETENER · posición neutral' : 'Inclinaciones en conflicto';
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
      if (angle !== undefined && angle !== reading.screenAngle) {
        bridge.stop();
        requestCalibration();
      }
      angle = reading.screenAngle;
      if (recalibrate) resetCalibration();
      sample = reading;
      for (const field of fields.slice(0, 3)) showReading(field, reading[field], '°');
      $('phone').style.transform = 'rotateX(' + -reading.beta + 'deg) rotateZ(' + reading.gamma + 'deg)';
      if (Number.isFinite(reading.alpha)) $('dial').style.transform = 'rotate(' + reading.alpha + 'deg)';
      lastReading = reading.time;
      if (mode.value === 'bucket') return;
      if (!neutral) {
        calibration.push(reading);
        while (reading.time - calibration[0].time > 650) calibration.shift();
        neutral = calibrateFlat(calibration) ??
          (mode.value === 'cabin' ? calibrateCabin(calibration) : calibrate(calibration));
        if (neutral) {
          if (mode.value === 'cabin') neutral.threshold = bridge.isVirtual() ? 7 : Math.min(neutral.threshold, settings.yawThreshold);
          calibrationStatus.textContent = 'Sensores calibrados';
        }
        return;
      }
      const result = neutral.angles
        ? flatOrientation(reading, neutral, filtered, active, mode.value, latestMotion)
        : mode.value === 'cabin'
          ? cabinOrientation(reading, neutral, filtered, active)
          : orientation(reading, neutral, filtered, active, true, bridge.isVirtual());
      filtered = result.filtered;
      if (active !== 'up' && active !== 'down') propose(result.key, reading.time);
    }, motion => {
      latestMotion = motion;
      for (const axis of ['x', 'y', 'z']) {
        showReading(axis, motion.linear?.[axis], ' m/s²');
        showReading('g' + axis, motion.gravity?.[axis], ' m/s²');
      }
      if (!motion.linear && !motion.gravity) return;
      lastMotion = motion.time;
      if (mode.value !== 'bucket') return;
      if (recalibrate) resetCalibration();
      const orientationFresh = sample && motion.time - sample.time <= settings.freshness;
      if (!bucketReference) {
        motionFrames.push(motion);
        while (motion.time - motionFrames[0].time > 650) motionFrames.shift();
        bucketReference = calibrateBucket(motionFrames, orientationFresh ? sample : null);
        if (bucketReference) calibrationStatus.textContent = 'Sensores calibrados';
        return;
      }
      if (!orientationFresh && !bucketReference.gravity && !bridge.isVirtual()) return;
      const acceleration = bucketSample(motion, orientationFresh ? sample : null, bucketReference);
      if (!acceleration) return;
      const { key } = shake.update(acceleration.vertical, motion.time, acceleration, bridge.isVirtual());
      if (!key || active !== 'stop') return;
      active = key;
      showCommand(key);
      pulseTimer = setTimeout(() => {
        if (run !== controller || active !== key) return;
        bridge.stop();
        active = 'stop';
        gesture.textContent = 'DETENER · posición neutral';
        requested.textContent = 'DETENER';
      }, settings.pulse);
    });

    controller.signal.addEventListener('abort', () => manager.stop(), { once: true });
    button.disabled = true;
    $('deactivate').disabled = false;
    status.textContent = 'Esperando permiso y datos del dispositivo…';
    try {
      permissions = await manager.start(controller.signal);
      if (run !== controller) return;
      lastReading = performance.now();
      lastMotion = lastReading;
      calibrationStarted = lastReading;
      waitingForData = false;
      $('calibrate').disabled = enable.disabled = false;
      status.textContent = 'Sensores activos';
      watchdog = setInterval(() => {
        const now = performance.now();
        const bucket = mode.value === 'bucket';
        if (bucket ? !permissions.motionAllowed : !permissions.orientationAllowed) {
          if (!waitingForData) release();
          waitingForData = true;
          status.textContent = bucket ? 'Pala requiere permiso de movimiento.' : 'Este modo requiere permiso de orientación.';
          return;
        }
        const calibrated = bucket ? bucketReference : neutral;
        if (now - calibrationStarted < 2200 && !calibrated) return;
        const freshness = calibrated ? settings.freshness : 2200;
        const last = bucket ? lastMotion : lastReading;
        if (now - last < freshness) {
          if (waitingForData) {
            waitingForData = false;
            status.textContent = 'Sensores activos';
          }
          return;
        }
        if (waitingForData) return;
        waitingForData = true;
        if (active !== 'stop') bridge.stop();
        release();
        requestCalibration();
        status.textContent = 'Esperando lecturas del sensor. Verifica los permisos y la compatibilidad.';
      }, 150);
    } catch (error) {
      if (run === controller) deactivate(error.message);
    }
  });

  update();
  return { deactivate, update };
}
