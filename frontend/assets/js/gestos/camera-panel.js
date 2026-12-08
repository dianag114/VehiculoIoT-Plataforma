import { startVision } from './vision-input.js';

export function mount(host, bridge) {
  host.innerHTML = `<h2>Gestos</h2>
    <p class="muted">Muestra una palma abierta y recta para calibrar.</p>
    <div class="camera-frame" hidden>
      <video muted playsinline aria-label="Cámara de detección de manos"></video>
      <canvas aria-hidden="true"></canvas>
    </div>
    <button type="button">Activar cámara</button>
    <p class="muted input-status" role="status"></p>`;
  const button = host.querySelector('button');
  const frame = host.querySelector('.camera-frame');
  const status = host.querySelector('[role=status]');
  let run;

  function deactivate() {
    run?.abort();
    run = undefined;
    frame.hidden = true;
    button.textContent = 'Activar cámara';
    status.textContent = 'Cámara apagada';
  }

  button.addEventListener('click', async () => {
    if (run) {
      bridge.stop();
      deactivate();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      status.textContent = 'La cámara requiere un navegador compatible y HTTPS.';
      return;
    }
    const controller = new AbortController();
    run = controller;
    frame.hidden = false;
    button.textContent = 'Desactivar cámara';
    status.textContent = 'Iniciando cámara…';
    try {
      await startVision(host.querySelector('video'), host.querySelector('canvas'), {
        signal: controller.signal,
        onCommand: code => {
          if (code === 9) bridge.stop();
          else if (bridge.canPropose(code)) bridge.dispatch(code);
        },
        onStatus: text => { if (run === controller) status.textContent = text; },
        onError: error => {
          if (run !== controller) return;
          bridge.stop();
          deactivate();
          status.textContent = error.message;
        },
      });
    } catch (error) {
      if (run !== controller) return;
      deactivate();
      status.textContent = error.name === 'NotAllowedError' ? 'Permiso de cámara denegado.' : error.message;
    }
  });
  return { deactivate };
}
