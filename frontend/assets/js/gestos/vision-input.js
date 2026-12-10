import { createHandTracker } from './hand-tracker.js';
import { calibrateNeutral, interpret, stableNeutral, averageNeutral } from './gesture-engine.js?v=diana-sensores-20261210';
import { gestureNames } from './gesture-config.js';

const commands = { ADELANTE: 1, 'ATRÁS': 2, ORUGAS_IZQUIERDA: 3, ORUGAS_DERECHA: 4 };
const virtualCommands = { TORRETA_IZQUIERDA: 10, TORRETA_DERECHA: 11, EXCAVAR: 15, DESCARGAR: 16 };

const accessoryGestures = [null, 'encender luz', 'apagar luz', 'encender sonido', 'apagar sonido'];

function accessoryGesture(hands) {
  if (hands.length !== 1) return null;
  const points = hands[0].landmarks;
  if (points?.length !== 21) return null;
  const wrist = points[0];
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
  const palm = distance(wrist, points[9]);
  if (palm < 0.04 || distance(points[4], points[5]) >= palm * 0.7) return null;
  const fingers = [5, 9, 13, 17].map(base =>
    distance(wrist, points[base + 3]) - distance(wrist, points[base + 1]) > palm * 0.18);
  const count = fingers.filter(Boolean).length;
  return fingers.every((extended, index) => extended === (index < count)) ? accessoryGestures[count] : null;
}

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
  let stream, tracker;
  function close() {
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
    let accessoryCandidate, accessorySince, accessoryLatched = false, neutralSince = null;
    tracker = await createHandTracker(video, {
      signal,
      onError(error) { close(); onError(error); },
      onFrame(hands, connections) {
        draw(canvas, video, hands, connections);
        onFrame(hands);
        const state = options();
        const settings = { aspectRatio: video.videoWidth / video.videoHeight, mode: state.mode, profile: state.sensitivity };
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
        if (state.accessories && state.virtual) {
          const key = accessoryGesture(hands);
          const time = performance.now();
          if (!key) {
            neutralSince ??= time;
            if (time - neutralSince >= 300) accessoryLatched = false;
          } else neutralSince = null;
          if (key !== accessoryCandidate) {
            accessoryCandidate = key;
            accessorySince = time;
          }
          if (key && !accessoryLatched && time - accessorySince >= 500) {
            accessoryLatched = true;
            onCommand(key);
          }
          onStatus(key ? key.replace('sonido', 'música') : 'Muestra una mano con el pulgar recogido.', false);
          return;
        }
        accessoryCandidate = undefined;
        accessoryLatched = false;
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
        const key = result.kind === 'gesture' ? result.gesture : undefined;
        const simulationCode = state.virtual ? virtualCommands[key] : undefined;
        const physicalCabin = state.physicalCabin && (key === 'TORRETA_IZQUIERDA' || key === 'TORRETA_DERECHA')
          ? virtualCommands[key] : undefined;
        const code = commands[key] ?? simulationCode ?? physicalCabin;
        onStatus(key ? gestureNames[key] + (simulationCode ? ' · virtual' : code ? '' : ' · sin comando autorizado') : result.reason, true);
        if (key !== candidate) {
          candidate = key;
          candidateSince = performance.now();
        }
        if (!code) {
          if (active) onCommand(null);
          active = undefined;
          return;
        }
        if (performance.now() - candidateSince < state.sensitivity.confirmMs || active === key) return;
        if (active) onCommand(null);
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
