import { SensorManager } from './sensor-manager.js';
import { calibrate, orientation } from './orientation-engine.js';
import { bucketSample, calibrateBucket, ShakeEngine } from './shake-engine.js';
import { settings } from './config.js';

export function mount(host, bridge) {
  host.innerHTML = `<h2>Giroscopio</h2>
    <p class="muted">Sostén el teléfono en posición vertical y mantenlo quieto para calibrar.</p>
    <button type="button">Activar sensores</button>
    <p class="muted input-status" role="status"></p>
    <output aria-label="Inclinación" class="muted"></output>`;
  const button = host.querySelector('button');
  const output = host.querySelector('output');
  const status = host.querySelector('[role=status]');
  let run;
  let watchdog;

  function deactivate(text = 'Sensores apagados') {
    run?.abort();
    run = undefined;
    clearInterval(watchdog);
    button.textContent = 'Activar sensores';
    status.textContent = text;
    output.textContent = '';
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
    const shake = new ShakeEngine();
    let neutral, filtered, sample, bucketReference;
    let candidate = 'stop';
    let active = 'stop';
    let candidateSince = 0;
    let lastReading = performance.now();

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
      if (bridge.canPropose(key)) bridge.dispatch(key);
    }

    const manager = new SensorManager(reading => {
      if (!reading) return;
      sample = reading;
      lastReading = reading.time;
      if (!neutral) {
        calibration.push(reading);
        while (reading.time - calibration[0].time > 650) calibration.shift();
        neutral = calibrate(calibration);
        if (neutral) status.textContent = 'Sensores calibrados';
        return;
      }
      const result = orientation(reading, neutral, filtered, active);
      filtered = result.filtered;
      const front = filtered.beta?.toFixed(1) ?? '—';
      const lateral = filtered.gamma?.toFixed(1) ?? '—';
      output.textContent = 'Frontal ' + front + '° · Lateral ' + lateral + '°';
      const key = result.key === 'cabinLeft' || result.key === 'cabinRight' ? 'stop' : result.key;
      if (active !== 'up' && active !== 'down') propose(key, reading.time);
    }, motion => {
      if (!neutral || !sample || motion.time - sample.time > settings.freshness) return;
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
      if (bridge.canPropose(key)) bridge.dispatch(key);
      setTimeout(() => {
        if (run !== controller || active !== key) return;
        bridge.stop();
        active = 'stop';
      }, settings.pulse);
    });

    controller.signal.addEventListener('abort', () => manager.stop(), { once: true });
    button.textContent = 'Desactivar sensores';
    status.textContent = 'Esperando permiso y datos del dispositivo…';
    try {
      await manager.start(controller.signal);
      if (run !== controller) return;
      lastReading = performance.now();
      watchdog = setInterval(() => {
        if (performance.now() - lastReading < (neutral ? settings.freshness : 2200)) return;
        bridge.stop();
        deactivate('No se reciben datos de orientación. Usa un dispositivo con sensores compatibles.');
      }, 150);
    } catch (error) {
      if (run === controller) deactivate(error.message);
    }
  });

  return { deactivate };
}
