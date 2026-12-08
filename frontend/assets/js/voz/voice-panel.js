import { commandKeys } from '../control/command-catalog.js';
import { WakeVoice } from './wake-voice.js';

const normalize = text => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  .replace(/[.!?¡¿]/g, '').trim().replace(/\s+/g, ' ');

export function mount(host, bridge) {
  host.innerHTML = `<h2>Voz</h2>
    <p class="muted">Di «Ruki» seguido de una orden clara, como «avanzar» o «detener».</p>
    <button type="button">Activar micrófono</button>
    <p class="muted input-status" role="status"></p>
    <output aria-label="Transcripción"></output>`;
  const status = host.querySelector('[role=status]');
  const button = host.querySelector('button');
  const output = host.querySelector('output');
  const voice = new WakeVoice({
    onStatus(text) {
      status.textContent = text;
      button.textContent = voice.enabled ? 'Desactivar micrófono' : 'Activar micrófono';
    },
    onCommand(text) {
      const key = normalize(text);
      output.textContent = text;
      if (!Object.hasOwn(commandKeys.voice, key)) {
        status.textContent = 'Orden no reconocida.';
        return;
      }
      if (key === 'detener') bridge.stop();
      else if (bridge.canPropose(key)) bridge.dispatch(key);
      else status.textContent = 'Orden reconocida. El control físico está bloqueado.';
    },
    onError(text) {
      bridge.stop();
      status.textContent = text;
    },
  });

  button.addEventListener('click', () => {
    if (voice.enabled) {
      bridge.stop();
      voice.stop();
    } else void voice.start();
  });
  return { deactivate: () => voice.stop() };
}
