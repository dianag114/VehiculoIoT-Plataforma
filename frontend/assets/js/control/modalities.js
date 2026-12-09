import { createJoystick } from './joystick.js';
import { commandKeys } from './command-catalog.js';

const views = { manual: 'control', vision: 'gestos', sensor: 'giroscopio', voice: 'voz' };
const assets = new URL('../../', import.meta.url);

function icons(root) {
  globalThis.lucide?.createIcons({ root, attrs: { 'aria-hidden': 'true' } });
}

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
  const name = views[method];
  const response = await fetch(new URL('views/' + name + '.html', assets));
  if (!response.ok) throw new Error('No se pudo cargar la vista de ' + name);
  const template = document.createElement('template');
  template.innerHTML = await response.text();
  const root = host.attachShadow({ mode: 'open' });
  for (const path of ['vendor/bootstrap.min.css', 'css/' + name + '.css', 'css/practicas.css']) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL(path, assets).href;
    root.append(link);
  }
  root.append(template.content);
  if (method !== 'manual') {
    const { mount } = await loaders[method]();
    const panel = mount(root, bridge);
    icons(root);
    return panel;
  }
  root.getElementById('open-demos')?.addEventListener('click', bridge.openDemos);
  const stick = root.getElementById('joystick');
  const stickStatus = root.getElementById('stick-state');
  const joystick = createJoystick(stick, root.getElementById('knob'), key => {
    stickStatus.textContent = movementButtons[key] ?? 'Neutral';
    if (key && bridge.canPropose(key)) bridge.dispatch(key);
    else bridge.stop();
  });
  const buttons = Object.entries(movementButtons).map(([key, text]) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'button soft';
    const icon = document.createElement('i');
    const arrows = { forward: 'arrow-up', reverse: 'arrow-down', tracksLeft: 'arrow-left',
      tracksRight: 'arrow-right', raise: 'chevron-up', lower: 'chevron-down',
      openBucket: 'move-horizontal', closeBucket: 'minimize-2' };
    icon.dataset.lucide = arrows[key];
    element.append(icon, text);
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
  root.getElementById('motion-buttons').replaceChildren(...buttons.map(({ element }) => element));

  icons(root);
  return {
    deactivate() { joystick.reset(false); stickStatus.textContent = 'Neutral'; },
    update() {
      for (const { key, element } of buttons) element.disabled = !bridge.canPropose(key);
      joystick.enable(Object.keys(commandKeys.manual).slice(0, 4).some(key => bridge.canPropose(key)));
    },
  };
}
