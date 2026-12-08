import { createJoystick } from './joystick.js';
import { commandKeys } from './command-catalog.js';

const loaders = {
  vision: () => import('../gestos/camera-panel.js'),
  sensor: () => import('../giroscopio/sensor-panel.js'),
  voice: () => import('../voz/voice-panel.js'),
};

const movementButtons = {
  forward: 'Avanzar', reverse: 'Retroceder', tracksLeft: 'Girar izquierda',
  tracksRight: 'Girar derecha', raise: 'Subir brazo', lower: 'Bajar brazo',
  openBucket: 'Abrir pala', closeBucket: 'Cerrar pala',
};

export async function mountPractice(method, host, bridge) {
  host.classList.add('panel', 'input-panel');
  if (method !== 'manual') {
    const { mount } = await loaders[method]();
    return mount(host, bridge);
  }

  host.innerHTML = `<h2>Joystick</h2>
    <p class="muted">Mantén pulsado para dar una orden. Al soltar, se solicita DETENER.</p>
    <div class="joystick" tabindex="0" role="group" aria-label="Joystick de orugas. Usa las flechas del teclado.">
      <span aria-hidden="true">▲</span><i aria-hidden="true"></i><span aria-hidden="true">▼</span>
    </div>
    <div class="movement-grid"></div>`;
  const stick = host.querySelector('.joystick');
  const joystick = createJoystick(stick, stick.querySelector('i'), key => {
    if (key && bridge.canPropose(key)) bridge.dispatch(key);
    else bridge.stop();
  });
  const buttons = Object.entries(movementButtons).map(([key, text]) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    let pointer;
    let keyboard;
    function release() {
      if (pointer === undefined && keyboard === undefined) return;
      pointer = keyboard = undefined;
      bridge.stop();
    }
    element.addEventListener('pointerdown', event => {
      if (event.button !== 0 || pointer !== undefined || !bridge.dispatch(key)) return;
      pointer = event.pointerId;
      element.setPointerCapture(pointer);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      element.addEventListener(type, event => { if (event.pointerId === pointer) release(); });
    }
    element.addEventListener('keydown', event => {
      if (![' ', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      if (!event.repeat && bridge.dispatch(key)) keyboard = event.key;
    });
    element.addEventListener('keyup', event => { if (event.key === keyboard) release(); });
    element.addEventListener('blur', release);
    return { key, element };
  });
  host.querySelector('.movement-grid').replaceChildren(...buttons.map(({ element }) => element));

  return {
    deactivate: () => joystick.reset(false),
    update() {
      for (const { key, element } of buttons) element.disabled = !bridge.canPropose(key);
      joystick.enable(Object.keys(commandKeys.manual).slice(0, 4).some(key => bridge.canPropose(key)));
    },
  };
}
