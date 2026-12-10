import { startVision } from './vision-input.js?v=diana-cabina-fisica-20261210';
import { sensitivity } from './gesture-config.js';

export function mount(root, bridge) {
  const $ = id => root.getElementById(id);
  const start = $('start-camera');
  const close = $('close-camera');
  const calibrate = $('capture-neutral');
  const framing = $('calibrate');
  const accessoryMode = $('accessory-gestures');
  const video = $('camera-video');
  const canvas = $('camera-overlay');
  const status = $('tracking-status');
  const error = $('camera-error');
  let run;
  let calibrationRequested = false;

  function deactivate() {
    run?.abort();
    run = undefined;
    calibrationRequested = false;
    start.disabled = false;
    close.disabled = calibrate.disabled = framing.disabled = true;
    video.hidden = canvas.hidden = true;
    $('camera-placeholder').hidden = false;
    $('left-hand').textContent = $('right-hand').textContent = '—';
    $('gesture-candidate').textContent = 'La detección aparecerá aquí.';
    $('calibration-status').textContent = 'Postura sin calibrar';
    status.textContent = 'Detección inactiva';
  }

  accessoryMode.addEventListener('change', () => {
    bridge.stop();
    calibrationRequested = true;
  });

  function stop() {
    bridge.stop();
    deactivate();
  }
  close.addEventListener('click', stop);
  calibrate.addEventListener('click', () => {
    bridge.stop();
    calibrationRequested = true;
    $('calibration-status').textContent = 'Capturando postura neutra…';
  });
  framing.addEventListener('click', () => {
    const open = framing.getAttribute('aria-pressed') !== 'true';
    framing.setAttribute('aria-pressed', String(open));
    root.querySelector('.viewfinder-frame').classList.toggle('visible', open);
  });
  for (const id of ['sensitivity', 'control-mode']) {
    $(id).addEventListener('change', () => {
      bridge.stop();
      calibrationRequested = true;
      $('calibration-status').textContent = 'Calibrando la postura para el ajuste elegido…';
    });
  }

  start.addEventListener('click', async () => {
    if (run) return;
    const controller = new AbortController();
    run = controller;
    start.disabled = true;
    close.disabled = false;
    video.hidden = false;
    $('camera-placeholder').hidden = true;
    error.hidden = true;
    status.textContent = 'Cargando detector de manos…';
    function fail(reason) {
      if (run !== controller) return;
      stop();
      error.hidden = false;
      error.textContent = reason.name === 'NotAllowedError'
        ? 'El navegador bloqueó el acceso a la cámara.'
        : 'No se pudo iniciar el detector. Recarga la página y comprueba el permiso de cámara.';
      console.warn('Detector de manos:', reason.message);
    }
    try {
      await startVision(video, canvas, {
        signal: controller.signal,
        options: () => ({
          virtual: bridge.isVirtual(),
          physicalCabin: bridge.hasCabinMapping(),
          accessories: accessoryMode.checked,
          mode: $('control-mode').value,
          sensitivity: sensitivity[$('sensitivity').value],
          recalibrate: calibrationRequested,
        }),
        onReset: () => { calibrationRequested = false; },
        onFrame(hands) {
          for (const [side, name] of [['left', 'Izquierda'], ['right', 'Derecha']]) {
            $(side + '-hand').textContent = hands.some(hand => hand.side === (name === "Izquierda" ? "Left" : "Right")) ? 'Detectada' : '—';
          }
        },
        onCommand: key => {
          if (!key) bridge.stop();
          else if (bridge.canPropose(key)) bridge.dispatch(key);
        },
        onStatus(text, calibrated) {
          $('gesture-candidate').textContent = text;
          if (calibrated) $('calibration-status').textContent = 'Postura calibrada';
        },
        onError: fail,
      });
      if (run !== controller) return;
      $('camera-placeholder').hidden = true;
      video.hidden = canvas.hidden = false;
      calibrate.disabled = framing.disabled = false;
      status.textContent = 'Detector activo';
    } catch (reason) { fail(reason); }
  });
  return { deactivate, update() {
    accessoryMode.disabled = !bridge.isVirtual();
    if (accessoryMode.disabled) accessoryMode.checked = false;
  } };
}
