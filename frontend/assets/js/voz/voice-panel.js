import { commandKeys, labels, virtualCabinLabels } from '../control/command-catalog.js?v=diana-sensores-20261210';
import { WakeVoice } from './wake-voice.js?v=diana-controles-20261210';
import { AudioManager } from './audio-manager.js?v=diana-controles-20261210';
import { interpretLocally } from './ai-client.js?v=diana-monitor-20261210';
import { voiceLimits } from './config.js';
import { microphoneHelp, queryMicrophonePermission } from './microphone.js?v=diana-final-20261210';

export function mount(root, bridge) {
  const $ = id => root.getElementById(id);
  const voiceStage = $('voice-stage');
  const mic = $('mic');
  const wakeSwitch = $('wake-switch');
  const confirm = $('confirm');
  const audio = new AudioManager();
  let proposal;
  let expires;
  let permission;
  let permissionGeneration = 0;

  function clearProposal() {
    proposal = undefined;
    clearTimeout(expires);
    confirm.disabled = true;
  }

  function update() {
    confirm.disabled = !proposal || !bridge.canPropose(proposal.key);
  }

  function showError(text) {
    $('voice-error').hidden = false;
    $('voice-error').textContent = text;
  }

  function interpret(text, spoken = false) {
    clearProposal();
    const result = interpretLocally(text);
    $('voice-error').hidden = true;
    $('transcript').textContent = text;
    $('proposal-tag').textContent = result ? 'Reconocida' : 'Revisar frase';
    $('proposal-display').textContent = result
      ? (labels[result.code] ?? (virtualCabinLabels[result.code] ?
          virtualCabinLabels[result.code] + (bridge.hasCabinMapping() ? '' : ' · solo virtual') :
          result.key.replace('sonido', 'música') + ' · solo virtual')) : 'Reformula la frase como una sola instrucción.';
    if (!result || (!spoken && !bridge.isVirtual())) {
      $('control-message').textContent = result
        ? 'Diagnóstico por texto. No se enviará ninguna orden.'
        : 'Espera una instrucción válida.';
    } else if (typeof result.code === 'string' && !bridge.isVirtual()) {
      $('control-message').textContent = 'Accesorio reconocido. Pendiente de verificar la salida física.';
    } else if (result.code === 9 && spoken) {
      const accepted = bridge.dispatch(result.key);
      $('control-message').textContent = accepted
        ? bridge.isVirtual() ? 'Gemelo detenido.' : 'Se solicitó DETENER. Revisa la confirmación en Control.'
        : 'DETENER requiere un canal de control autorizado.';
    } else {
      proposal = result;
      expires = setTimeout(() => {
        clearProposal();
        $('proposal-tag').textContent = 'Caducada';
        $('control-message').textContent = 'Di nuevamente el movimiento.';
      }, voiceLimits.proposalMs);
      $('control-message').textContent = bridge.isVirtual()
        ? 'Confirma para mover el gemelo en simulación.'
        : 'La orden requiere confirmación y autorización.';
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
      deactivate();
      bridge.stop();
      showError(text);
    },
  });

  function recordingState(active) {
    $('record').disabled = active;
    $('finish').disabled = $('cancel').disabled = !active;
    mic.disabled = wakeSwitch.disabled = active;
    voiceStage.dataset.listening = String(active);
    if (!active) $('mic-level').hidden = true;
  }

  function deactivate(message = 'Escucha apagada') {
    ++permissionGeneration;
    permission?.removeEventListener('change', permissionChanged);
    permission = undefined;
    voice.stop();
    audio.cancel();
    clearProposal();
    recordingState(false);
    $('voice-caption').textContent = message;
    $('wake-status').textContent = 'Escucha apagada';
    $('proposal-tag').textContent = 'Sin propuesta';
    $('proposal-display').textContent = 'Esperando una instrucción.';
    $('control-message').textContent = 'Los movimientos requieren autorización.';
  }

  function permissionChanged() {
    if (permission.state !== 'denied') return;
    deactivate();
    bridge.stop();
    showError(microphoneHelp.denied);
  }

  async function watchPermission() {
    const generation = ++permissionGeneration;
    permission?.removeEventListener('change', permissionChanged);
    const current = await queryMicrophonePermission();
    if (generation !== permissionGeneration || !current) return;
    permission = current;
    permission.addEventListener('change', permissionChanged);
    permissionChanged();
  }

  $('record').addEventListener('click', async () => {
    deactivate();
    $('voice-error').hidden = true;
    recordingState(true);
    $('finish').disabled = true;
    $('voice-caption').textContent = 'Activando micrófono…';
    $('timer').textContent = '00:00 / 00:08';
    try {
      const active = await audio.start({
        onTranscript: text => interpret(text, true),
        onElapsed: seconds => { $('timer').textContent = '00:0' + seconds + ' / 00:08'; },
        onLevel(level) {
          const meter = $('mic-level');
          meter.hidden = false;
          meter.value = level;
        },
        onEnd(recognized) {
          recordingState(false);
          $('voice-caption').textContent = recognized ? 'Escucha finalizada' : 'Escucha finalizada sin voz reconocida';
        },
        onError(text) {
          deactivate();
          showError(text);
        },
      });
      if (!active) return;
      $('finish').disabled = false;
      $('voice-caption').textContent = 'Escuchando…';
      void watchPermission();
    } catch (error) {
      recordingState(false);
      showError(error.message);
    }
  });
  $('finish').addEventListener('click', () => audio.finish());
  $('cancel').addEventListener('click', () => deactivate('Escucha cancelada'));

  function toggle() {
    $('voice-error').hidden = true;
    if (voice.enabled) {
      deactivate();
      bridge.stop();
    } else {
      clearProposal();
      void voice.start();
      if (voice.enabled) void watchPermission();
    }
  }
  mic.addEventListener('click', toggle);
  wakeSwitch.addEventListener('click', toggle);
  $('text-form').addEventListener('submit', event => {
    event.preventDefault();
    interpret($('test-phrase').value);
  });
  $('phrases').replaceChildren();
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
    if (!proposal || !bridge.canPropose(proposal.key)) return;
    const accepted = bridge.dispatch(proposal.key);
    $('control-message').textContent = accepted ? 'Solicitud aceptada. Revisa el resultado en Control.' : 'La orden no se pudo enviar.';
    clearProposal();
  });
  $('voice-error').hidden = true;
  return { update, invalidate: clearProposal, deactivate: () => deactivate() };
}
