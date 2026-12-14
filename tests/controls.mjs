import assert from 'node:assert/strict';
import { accessoryCodes, commandKeys, isPhysicalCode, movementOutputs } from '../frontend/assets/js/control/command-catalog.js';
import { directionAt } from '../frontend/assets/js/control/joystick.js';
import { calibrateNeutral, interpret } from '../frontend/assets/js/gestos/gesture-engine.js';
import { calibrateFlat, flatOrientation } from '../frontend/assets/js/giroscopio/orientation-engine.js';
import { ShakeEngine } from '../frontend/assets/js/giroscopio/shake-engine.js';
import { interpretLocally } from '../frontend/assets/js/voz/ai-client.js';

const phrases = new Map([
  [1, ['avanza', 'mueve la excavadora hacia adelante', 'sigue de frente', 've derecho']],
  [2, ['échate para atrás', 'da marcha atrás', 'no avances, mejor retrocede']],
  [3, ['dirígete al lado izquierdo', 'gira al lado opuesto de la derecha']],
  [4, ['ve hacia la derecha', 'gira al lado contrario de la izquierda']],
  [5, ['levanta la pluma', 'mueve el brazo hacia arriba']],
  [6, ['desciende el brazo', 'mueve el brazo hacia abajo']],
  [7, ['abre el cucharón']],
  [8, ['cierra la pala']],
  [9, ['no avances', 'no te muevas', 'frena']],
  [10, ['gira la cabina hacia la izquierda']],
  [11, ['gira la cabina hacia la derecha', 'gira solamente la cabina hacia la derecha', 'gira la torreta al lado contrario de la izquierda']],
  [12, ['prende las luces']], [13, ['apaga la luz']],
  [14, ['pon música']], [15, ['deja de reproducir música']],
  [undefined, ['no gires a la izquierda', '¿cómo funciona el movimiento de avance?',
    'muévete hacia algún lado', 'avanza o retrocede', 'no avances, mejor retrocede y gira']],
]);
for (const [code, examples] of phrases) {
  for (const example of examples) {
    assert.equal(interpretLocally('Oye, Ruki, ' + example)?.code, code, example);
  }
}

assert.equal(directionAt(0.16, -0.16), null);
assert.equal(directionAt(0.4, -0.8), 'forward');
assert.equal(directionAt(0, 1), 'reverse');
assert.equal(directionAt(-0.8, 0.4), 'tracksLeft');
assert.equal(directionAt(0.8, 0.4), 'tracksRight');

function hand(side, pose, roll = 0) {
  const points = [[0, 0]];
  for (const [index, x] of [-0.085, -0.045, 0, 0.04, 0.07].entries()) {
    const base = index ? -0.12 : -0.04;
    const isLongFinger = index > 0;
    const extended = pose === 'open' || (index === 1 && ['up', 'down', 'v', 'pinch'].includes(pose))
      || (index === 2 && pose === 'v');
    const sign = pose === 'down' ? 1 : -1;
    const delta = pose === 'v' && index === 1 ? -0.018 : pose === 'v' && index === 2 ? 0.019 : 0;
    points.push([x, base]);
    if (isLongFinger && extended) {
      for (let joint = 1; joint <= 3; joint++) points.push([x + delta * joint, base + sign * joint * 0.035]);
    } else {
      points.push([x, base - 0.035], [x + 0.018, base - 0.04], [x + 0.018, base - 0.009]);
    }
  }
  if (pose === 'pinch') {
    points[2] = [-0.115, -0.12];
    points[3] = [-0.085, -0.18];
    points[4] = [-0.045, -0.225];
  }
  const cosine = Math.cos(roll);
  const sine = Math.sin(roll);
  return { side, sideScore: 0.99, landmarks: points.map(([x, y]) => ({
    x: 0.5 + x * cosine - y * sine, y: 0.6 + x * sine + y * cosine, z: 0,
  })) };
}
const neutral = calibrateNeutral([hand('Left', 'open'), hand('Right', 'open')]);
assert.ok(neutral);
for (const [side, pose, roll, gesture] of [
  ['Left', 'up', 0, 'ADELANTE'], ['Left', 'down', 0, 'ATRÁS'],
  ['Left', 'open', 0.5, 'ORUGAS_IZQUIERDA'], ['Left', 'open', -0.5, 'ORUGAS_DERECHA'],
  ['Right', 'up', 0, 'SUBIR_BRAZO'], ['Right', 'down', 0, 'BAJAR_BRAZO'],
  ['Right', 'open', 0.5, 'TORRETA_IZQUIERDA'], ['Right', 'open', -0.5, 'TORRETA_DERECHA'],
  ['Right', 'v', 0, null], ['Right', 'pinch', 0, null],
]) {
  assert.equal(interpret([hand(side, pose, roll)], { neutral }).gesture, gesture, pose);
}
assert.equal(interpret([hand('Left', 'up'), hand('Right', 'fist')], { neutral }).kind, 'stop');
assert.equal(interpret([hand('Left', 'up'), hand('Right', 'up')], { neutral }).kind, 'ambiguous');
assert.equal(interpret([hand('Left', 'open')], { neutral, active: 'SUBIR_BRAZO' }).kind, 'lost');
assert.equal(interpret([hand('Right', 'open')], { neutral }).kind, 'neutral');
assert.equal(interpret([hand('Left', 'v')], { neutral }).kind, 'neutral');
assert.deepEqual(Object.values(commandKeys.vision), [1, 2, 3, 4, 5, 6, 9, 10, 11]);
assert.deepEqual(movementOutputs, {1:'Q0', 2:'Q1', 3:'Q6', 4:'Q7', 5:'Q4', 6:'Q5', 10:'Q2', 11:'Q3'});
assert.deepEqual(Object.values(accessoryCodes), [12, 13, 14, 15]);
assert.equal(isPhysicalCode(7), false);
assert.equal(isPhysicalCode(8), false);
assert.equal(interpretLocally('no avances, mejor retrocede').requiresStop, true);

const reference = { beta: 3.6, gamma: -1.5, screenAngle: 0 };
const level = calibrateFlat(Array.from({ length: 6 }, (_, i) => ({ ...reference, time: i * 100 })));
assert.ok(level);
for (const [beta, gamma, mode, key] of [
  [3.6, -1.5, 'drive', 'stop'], [-15, -2, 'drive', 'forward'],
  [50, -2, 'drive', 'reverse'], [40, -28, 'drive', 'left'], [43, 25, 'drive', 'right'],
  [-0.5, -75, 'cabin', 'cabinLeft'], [0.1, 76, 'cabin', 'cabinRight'],
]) {
  assert.equal(flatOrientation({ beta, gamma }, level, null, 'stop', mode).key, key);
}
for (const [sign, expected] of [[1, 'up'], [-1, 'down']]) {
  const shake = new ShakeEngine();
  assert.equal(shake.update(sign * 4, 0).key, undefined);
  assert.equal(shake.update(sign * 4, 20).key, undefined);
  assert.equal(shake.update(-sign * 3, 65).key, expected);
  assert.equal(shake.update(sign * 4, 100).key, undefined);
}
console.log('APROBADAS frases de Ruki, zona muerta, gestos, perfiles de orientación y sacudidas sintéticas');
