import { createHandTracker } from './hand-tracker.js';
import { calibrateNeutral, interpret, stableNeutral, averageNeutral } from './gesture-engine.js?v=mandos-20261214';
import { gestureNames, gestureTiming } from './gesture-config.js?v=mandos-20261214';

const commands = {
  ADELANTE: 1, 'ATRÁS': 2, ORUGAS_IZQUIERDA: 3, ORUGAS_DERECHA: 4,
  SUBIR_BRAZO: 5, BAJAR_BRAZO: 6, ABRIR_PALA: 7, CERRAR_PALA: 8,
};
const cabinCommands = { TORRETA_IZQUIERDA: 10, TORRETA_DERECHA: 11 };

function draw(canvas, video, hands, connections) {
  const { videoWidth: width, videoHeight: height } = video;
  if (!width || !height) return;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = '#22e6e8';
  ctx.fillStyle = '#b5ff39';
  ctx.lineWidth = 3;
  for (const { landmarks } of hands) {
    for (const edge of connections) {
      const start = landmarks[edge.start], end = landmarks[edge.end];
      if (!start || !end) continue;
      ctx.beginPath();
      ctx.moveTo(start.x * width, start.y * height);
      ctx.lineTo(end.x * width, end.y * height);
      ctx.stroke();
    }
    for (const point of landmarks) {
      ctx.beginPath();
      ctx.arc(point.x * width, point.y * height, 3, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
}

export async function startVision(video, canvas, { signal, options, onReset, onFrame, onCommand, onStatus, onError }) {
  let stream, tracker, frameTimeout;
  function close() {
    clearTimeout(frameTimeout);
    stream?.getTracks().forEach(track => track.stop());
    tracker?.close();
    if (video.srcObject === stream) video.srcObject = null;
  }
  signal.addEventListener('abort', close, { once: true });
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false,
    });
    signal.throwIfAborted();
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    signal.throwIfAborted();
    let neutral, samples = [], candidate, candidateSince = 0, active, stopped = false;
    tracker = await createHandTracker(video, {
      signal,
      onError(error) { close(); onError(error); },
      onFrame(hands, connections) {
        clearTimeout(frameTimeout);
        frameTimeout = setTimeout(() => {
          if (active) onCommand(null);
          active = candidate = undefined;
          samples = [];
          onStatus('La cámara dejó de enviar imágenes. Vuelve a la postura neutra.', false);
          neutral = undefined;
        }, gestureTiming.lossMs);
        draw(canvas, video, hands, connections);
        onFrame(hands);
        const state = options();
        const settings = { aspectRatio: video.videoWidth / video.videoHeight, profile: state.sensitivity };
        if (state.recalibrate) {
          neutral = candidate = active = undefined;
          samples = [];
          onReset();
        }
        const result = interpret(hands, { ...settings, neutral, previous: candidate, active });
        if (result.kind === 'stop') {
          if (!stopped) onCommand(9);
          active = candidate = undefined;
          stopped = true;
          samples = [];
          onStatus(result.reason, Boolean(neutral));
          return;
        }
        stopped = false;
        if (!neutral) {
          const sample = calibrateNeutral(hands, settings);
          if (!sample) {
            samples = [];
            onStatus('Muestra una sola palma abierta y recta.', false);
            return;
          }
          if (samples.length && !stableNeutral(samples[0], sample)) samples = [];
          samples.push(sample);
          if (samples.length >= 12) neutral = averageNeutral(samples);
          onStatus(neutral ? 'Postura neutra reconocida.' : 'Mantén la palma quieta.', Boolean(neutral));
          return;
        }
        if (active && (result.kind === 'lost' || result.kind === 'ambiguous')) {
          onCommand(null);
          active = candidate = neutral = undefined;
          samples = [];
          onStatus(result.reason, false);
          return;
        }
        const key = result.kind === 'gesture' ? result.gesture : undefined;
        const simulationCode = state.virtual ? cabinCommands[key] : undefined;
        const code = commands[key] ?? ((state.virtual || state.physicalCabin) ? cabinCommands[key] : undefined);
        onStatus(key ? gestureNames[key] + (simulationCode ? ' · virtual' : code ? '' : ' · sin comando autorizado') : result.reason, true);
        if (key !== candidate) {
          candidate = key;
          candidateSince = performance.now();
          if (active && active !== key) {
            onCommand(null);
            active = undefined;
          }
        }
        if (!code) {
          if (active) onCommand(null);
          active = undefined;
          return;
        }
        if (performance.now() - candidateSince < state.sensitivity.confirmMs || active === key) return;
        active = key;
        onCommand(code);
      },
    });
    signal.throwIfAborted();
  } catch (error) {
    close();
    throw error;
  }
}
