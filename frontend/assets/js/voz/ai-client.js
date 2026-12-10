import { commandKeys, virtualVoiceCodes } from '../control/command-catalog.js?v=diana-sensores-20261210';
import { turnVerb, unsafeWords, voiceLimits, voicePatterns, wakeWord } from './config.js?v=diana-monitor-20261210';

const directTurn = new RegExp('^' + turnVerb +
  '(?:(?:a|hacia|para) )?(?:(?:la|el lado) )?(izquierda|derecha|izquierdo|derecho)$');
const oppositeTurn = new RegExp('^' + turnVerb +
  '(?:(?:al|hacia el|en el|el) (?:lado|sentido) |(?:a la|hacia la|en la|la) direccion |(?:a |hacia )?(?:lo )?)(?:contrari[oa]|opuest[oa]) (?:de la |del |a la |al |de |a )?(izquierda|derecha|izquierdo|derecho)$');
const prefixes = /^(?:por favor |puedes |podrias |quisiera que |quiero que )+/;
const qualifiers = /\b(?:un poco|despacio|lentamente|lento|levemente|por favor)\b/g;

export function normalizeSpeech(text) {
  return text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function inferDirection(instruction) {
  // «derecho» sin verbo ni referencia lateral significa continuar de frente.
  if (instruction === 'derecho') return null;
  const opposite = instruction.match(oppositeTurn)?.[1];
  const direction = opposite ?? instruction.match(directTurn)?.[1];
  if (!direction) return null;
  const left = direction.startsWith('izquierd');
  return left !== Boolean(opposite) ? 'girar izquierda' : 'girar derecha';
}

export function interpretLocally(raw) {
  const transcription = typeof raw === 'string' ? raw.trim() : '';
  if (!transcription || transcription.length > voiceLimits.phraseLength) return null;
  const speech = normalizeSpeech(transcription).replace(wakeWord, '');
  if (!speech || unsafeWords.test(speech)) return null;
  const instruction = speech.replace(prefixes, '').replace(qualifiers, ' ').replace(/ +/g, ' ').trim();
  const candidates = Object.entries(voicePatterns)
    .filter(([, pattern]) => pattern.test(instruction)).map(([key]) => key);
  const turn = inferDirection(instruction);
  if (turn) candidates.push(turn);
  if (candidates.length !== 1) return null;
  const [key] = candidates;
  return Object.freeze({ transcription, key, code: commandKeys.voice[key] ?? virtualVoiceCodes[key] ?? key });
}
