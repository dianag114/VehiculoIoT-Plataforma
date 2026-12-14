import { commandKeys, virtualVoiceCodes } from '../control/command-catalog.js?v=mapa-v2';
import { turnVerb, unsafeWords, voiceLimits, voicePatterns, wakeWord } from './config.js?v=mapa-v2';

const directTurn = new RegExp('^' + turnVerb +
  '(?:(?:a|hacia|para) (?:(?:la|el lado) )?|al lado )?(izquierda|derecha|izquierdo|derecho)$');
const oppositeTurn = new RegExp('^' + turnVerb +
  '(?:(?:al|hacia el|en el|el) (?:lado|sentido) |(?:a la|hacia la|en la|la) direccion |(?:a |hacia )?(?:lo )?)(?:contrari[oa]|opuest[oa]) (?:de la |del |a la |al |de |a )?(izquierda|derecha|izquierdo|derecho)$');
const prefixes = /^(?:por favor |puedes |podrias |quisiera que |quiero que )+/;
const qualifiers = /\b(?:un poco|despacio|lentamente|lento|levemente|por favor)\b/g;

export function normalizeSpeech(text) {
  return text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function inferDirection(instruction) {
  const cabin = /\b(?:cabina|torreta)\b/.test(instruction);
  if (cabin) {
    const match = instruction.match(/^(gira(?:r)?|rota(?:r)?|vira(?:r)?|mueve|voltea) (?:solamente |solo )?(?:la )?(?:cabina|torreta) (.+)$/);
    if (!match) return null;
    instruction = 'gira ' + match[2];
  }
  // «derecho» sin verbo ni referencia lateral significa continuar de frente.
  if (voicePatterns.avanzar.test(instruction)) return null;
  const opposite = instruction.match(oppositeTurn)?.[1];
  const direction = opposite ?? instruction.match(directTurn)?.[1];
  if (!direction) return null;
  const left = direction.startsWith('izquierd');
  return 'girar ' + (cabin ? 'cabina ' : '') + (left !== Boolean(opposite) ? 'izquierda' : 'derecha');
}

const negativeStop = /^no (?:avances|retrocedas|te muevas|muevas la excavadora|sigas|continues)$/;
const negativeCorrection = /^(no (?:avances|retrocedas|te muevas|muevas la excavadora|sigas|continues|gires(?: (?:a|hacia) la (?:izquierda|derecha))?)) mejor (.+)$/;

function inferCommand(instruction) {
  if (unsafeWords.test(instruction)) return null;
  const candidates = Object.entries(voicePatterns)
    .filter(([, pattern]) => pattern.test(instruction)).map(([key]) => key);
  const turn = inferDirection(instruction);
  if (turn && !candidates.includes(turn)) candidates.push(turn);
  return candidates.length === 1 ? candidates[0] : null;
}

export function interpretLocally(raw) {
  const transcription = typeof raw === 'string' ? raw.trim() : '';
  if (!transcription || transcription.length > voiceLimits.phraseLength) return null;
  const instruction = normalizeSpeech(transcription).replace(wakeWord, '').replace(prefixes, '')
    .replace(qualifiers, ' ').replace(/ +/g, ' ').trim();
  const correction = instruction.match(negativeCorrection);
  let key = negativeStop.test(instruction) ? 'detener' : inferCommand(correction?.[2] ?? instruction);
  if (correction && !(key && Object.hasOwn(commandKeys.voice, key))) key = null;
  if (!key) return null;
  return Object.freeze({ transcription, key, requiresStop: Boolean(correction), code: commandKeys.voice[key] ?? virtualVoiceCodes[key] ?? key });
}
