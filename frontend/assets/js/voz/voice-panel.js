import { commandKeys, labels } from '../control/command-catalog.js';
import { WakeVoice } from './wake-voice.js';

const normalize = text => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  .replace(/[.!?¡¿]/g, '').trim().replace(/\s+/g, ' ');

export function mount(root, bridge) {
  const $ = id => root.getElementById(id);
  const voiceStage = $('voice-stage');
  const mic = $('mic');
  const wakeSwitch = $('wake-switch');
  const confirm = $('confirm');
  let proposal;
  let recording;
  let clock;
  let aiRequest;

  function update() {
    confirm.disabled = !proposal || !bridge.canPropose(proposal);
  }

  function abortAi() {
    aiRequest?.abort();
    aiRequest = undefined;
    $('interpret-gemini').disabled = false;
  }

  function interpret(text, spoken = false) {
    abortAi();
    const key = normalize(text);
    $('transcript').textContent = text;
    $('transcript').dataset.recognized = text;
    proposal = Object.hasOwn(commandKeys.voice, key) ? key : undefined;
    $('proposal-tag').textContent = proposal ? 'Reconocida' : 'Revisar frase';
    $('proposal-display').textContent = proposal
      ? labels[commandKeys.voice[proposal]]
      : 'Usa una orden exacta de la guía.';
    if (spoken && proposal === 'detener') {
      const allowed = bridge.canPropose(proposal);
      bridge.stop();
      proposal = undefined;
      $('control-message').textContent = allowed ? 'Se solicitó DETENER al control central.'
        : 'DETENER reconocido · envío físico bloqueado.';
    } else {
      $('control-message').textContent = proposal
        ? 'La orden requiere confirmación y autorización.'
        : 'Espera una instrucción válida.';
    }
    update();
  }

  const voice = new WakeVoice({
    onStatus(text) {
      $('voice-caption').textContent = text;
      $('wake-status').textContent = text;
      voiceStage.dataset.listening = String(voice.enabled);
      wakeSwitch.setAttribute('aria-checked', String(voice.enabled));
      mic.setAttribute('aria-pressed', String(voice.enabled));
      $('wake-switch-label').textContent = voice.enabled ? 'Desactivar' : 'Activar';
    },
    onCommand: text => interpret(text, true),
    onError(text) {
      bridge.stop();
      $('voice-error').hidden = false;
      $('voice-error').textContent = text;
    },
  });

  function recordingState(active) {
    $('record').disabled = active;
    $('finish').disabled = $('cancel').disabled = !active;
    mic.disabled = wakeSwitch.disabled = active;
    voiceStage.dataset.listening = String(active);
    if (!active) clearInterval(clock);
  }

  function clearProposal() {
    abortAi();
    proposal = undefined;
    delete $('transcript').dataset.recognized;
    $('transcript').textContent = 'La instrucción reconocida aparecerá aquí.';
    $('proposal-tag').textContent = 'Sin propuesta';
    $('proposal-display').textContent = 'Esperando una instrucción.';
    $('control-message').textContent = 'Selecciona una instrucción. Los movimientos requieren autorización.';
    update();
  }

  function cancelRecording() {
    const session = recording;
    recording = undefined;
    try { session?.abort(); } finally { recordingState(false); }
  }

  $('record').addEventListener('click', () => {
    const SpeechRecognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      $('voice-error').hidden = false;
      $('voice-error').textContent = 'Este navegador no ofrece reconocimiento de voz.';
      return;
    }
    voice.stop();
    clearProposal();
    $('voice-error').hidden = true;
    const session = new SpeechRecognition();
    session.lang = 'es-MX';
    session.continuous = false;
    session.interimResults = false;
    session.onresult = event => {
      if (recording === session) interpret(event.results[0][0].transcript);
    };
    session.onend = () => {
      if (recording !== session) return;
      recording = undefined;
      recordingState(false);
      $('voice-caption').textContent = 'Escucha finalizada';
    };
    session.onerror = event => {
      if (recording !== session) return;
      $('voice-error').hidden = false;
      $('voice-error').textContent = event.error === 'not-allowed'
        ? 'El navegador bloqueó el acceso al micrófono.'
        : 'El navegador no pudo reconocer la instrucción.';
      cancelRecording();
    };
    recording = session;
    try { session.start(); } catch {
      cancelRecording();
      $('voice-error').hidden = false;
      $('voice-error').textContent = 'No se pudo iniciar el reconocimiento de voz.';
      return;
    }
    recordingState(true);
    $('voice-caption').textContent = 'Escuchando…';
    $('timer').textContent = '00:00 / 00:08';
    let seconds = 0;
    clock = setInterval(() => {
      seconds += 1;
      $('timer').textContent = '00:0' + seconds + ' / 00:08';
      if (seconds >= 8) {
        clearInterval(clock);
        session.stop();
      }
    }, 1000);
  });
  $('finish').addEventListener('click', () => {
    clearInterval(clock);
    recording?.stop();
  });
  $('cancel').addEventListener('click', () => {
    cancelRecording();
    $('voice-caption').textContent = 'Escucha cancelada';
  });

  function toggle() {
    $('voice-error').hidden = true;
    if (voice.enabled) {
      bridge.stop();
      voice.stop();
    } else { clearProposal(); void voice.start(); }
  }
  mic.addEventListener('click', toggle);
  wakeSwitch.addEventListener('click', toggle);
  $('text-form').addEventListener('submit', event => {
    event.preventDefault();
    interpret($('test-phrase').value);
  });
  $('interpret-gemini').addEventListener('click', async () => {
    const phrase = $('test-phrase').value.trim() || $('transcript').dataset.recognized;
    if (!phrase || aiRequest) return;
    const query = new AbortController();
    aiRequest = query;
    $('interpret-gemini').disabled = true;
    proposal = undefined;
    update();
    $('transcript').textContent = phrase;
    $('proposal-display').textContent = 'Consultando Gemini…';
    $('proposal-tag').textContent = 'Interpretando';
    try {
      const result = await bridge.interpretVoice(phrase, query.signal);
      if (aiRequest !== query) return;
      const key = typeof result?.comando === 'string' ? normalize(result.comando.replaceAll('_', ' ')) : '';
      proposal = Object.hasOwn(commandKeys.voice, key) && commandKeys.voice[key] === result?.codigo ? key : undefined;
      $('proposal-display').textContent = proposal ? labels[result.codigo] : 'Gemini no propuso una orden válida.';
      $('proposal-tag').textContent = proposal ? 'Propuesta de Gemini' : 'Sin propuesta';
      $('control-message').textContent = proposal
        ? 'Revisa la propuesta y confirma si el control está autorizado.' : 'Prueba con una sola acción.';
    } catch (error) {
      if (aiRequest !== query) return;
      $('proposal-tag').textContent = 'Sin propuesta';
      $('proposal-display').textContent = error.status === 404 ? 'Gemini aún no está disponible en este servidor.' : error.message;
      $('control-message').textContent = 'Puedes usar las órdenes exactas de la guía.';
    } finally {
      if (aiRequest === query) {
        abortAi();
        update();
      }
    }
  });
  for (const phrase of Object.keys(commandKeys.voice)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'outline';
    button.textContent = phrase;
    button.addEventListener('click', () => {
      $('test-phrase').value = phrase;
      interpret(phrase);
    });
    $('phrases').append(button);
  }
  confirm.addEventListener('click', () => {
    if (!proposal || !bridge.canPropose(proposal)) return;
    const accepted = bridge.dispatch(proposal);
    $('control-message').textContent = accepted ? 'Solicitud enviada al control central.' : 'La orden no se pudo enviar.';
    proposal = undefined;
    update();
  });
  return { update, deactivate() { voice.stop(); cancelRecording(); clearProposal(); } };
}
