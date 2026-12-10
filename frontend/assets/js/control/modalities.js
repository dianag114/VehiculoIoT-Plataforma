import { createJoystick } from './joystick.js?v=diana-final-20261210';
import { commandKeys, labels } from './command-catalog.js';

const views = { manual: 'control', vision: 'gestos', sensor: 'giroscopio', voice: 'voz' };
const assets = new URL('../../', import.meta.url);
const release = '?v=diana-monitor-20261210';

function icons(root) {
  globalThis.lucide?.createIcons({ root, attrs: { 'aria-hidden': 'true' } });
}

const loaders = {
  vision: () => import('../gestos/camera-panel.js?v=diana-cabina-fisica-20261210'),
  sensor: () => import('../giroscopio/sensor-panel.js?v=diana-cabina-20261210'),
  voice: () => import('../voz/voice-panel.js?v=diana-monitor-20261210'),
};

const movementButtons = {
  forward: 'Avanzar', reverse: 'Retroceder', tracksLeft: 'Girar izquierda',
  tracksRight: 'Girar derecha', raise: 'Subir brazo', lower: 'Bajar brazo',
  openBucket: 'Abrir pala', closeBucket: 'Cerrar pala',
};

function mountAccessories(root, bridge) {
  const group = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = 'Accesorios';
  group.append(legend);
  const controls = ['luz', 'sonido'].map((key, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button soft';
    button.setAttribute('aria-label', index === 0 ? 'Luz' : 'Música');
    button.addEventListener('click', () => {
      const state = bridge.accessoryState();
      if (state) bridge.dispatch((state[key] ? 'apagar ' : 'encender ') + key);
    });
    group.append(button);
    return { key, button, label: index === 0 ? 'Luz' : 'Música' };
  });
  root.append(group);
  return () => {
    const state = bridge.accessoryState();
    for (const { key, button, label } of controls) {
      button.disabled = !state || !bridge.canPropose('encender ' + key);
      button.setAttribute('aria-pressed', String(Boolean(state?.[key])));
      button.textContent = label + (state ? (state[key] ? ' · encendida' : ' · apagada') : ' · sin verificación física');
    }
  };
}

export async function mountPractice(method, host, bridge) {
  const name = views[method];
  const response = await fetch(new URL('views/' + name + '.html' + release, assets));
  if (!response.ok) throw new Error('No se pudo cargar la vista de ' + name);
  const template = document.createElement('template');
  template.innerHTML = await response.text();
  const module = method === 'manual' ? null : await loaders[method]();
  const root = host.attachShadow({ mode: 'open' });
  for (const path of ['vendor/bootstrap.min.css', 'css/' + name + '.css' + release, 'css/practicas.css']) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL(path, assets).href;
    root.append(link);
  }
  root.append(template.content);
  const refreshAccessories = mountAccessories(root, bridge);
  if (module) {
    const panel = module.mount(root, bridge);
    icons(root);
    return { ...panel, update(telemetry) { panel.update?.(telemetry); refreshAccessories(); } };
  }
  root.getElementById('open-demos')?.addEventListener('click', bridge.openDemos);
  const stick = root.getElementById('joystick');
  const stickStatus = root.getElementById('stick-state');
  const movementStatus = root.getElementById('movement-status');
  const joystick = createJoystick(stick, root.getElementById('knob'), key => {
    stickStatus.textContent = movementButtons[key] ?? 'Neutral';
    if (key) {
      if (bridge.canPropose(key)) bridge.dispatch(key);
    } else bridge.stop();
  });
  const buttons = Object.entries(movementButtons).map(([key, text]) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'button soft';
    element.dataset.command = key;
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
      if (!bridge.isVirtual()) bridge.stop();
    }
    element.addEventListener('pointerdown', event => {
      if (event.button !== 0 || pointer !== undefined || keyboard !== undefined || !bridge.dispatch(key)) return;
      pointer = event.pointerId;
      element.setPointerCapture(pointer);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      element.addEventListener(type, event => { if (event.pointerId === pointer) release(); });
    }
    element.addEventListener('keydown', event => {
      if (![' ', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      if (!event.repeat && pointer === undefined && keyboard === undefined && bridge.dispatch(key)) keyboard = event.key;
    });
    element.addEventListener('keyup', event => { if (event.key === keyboard) release(); });
    element.addEventListener('blur', release);
    return { key, element };
  });
  root.getElementById('motion-buttons').replaceChildren(...buttons.map(({ element }) => element));

  icons(root);
  return {
    deactivate() { joystick.reset(false); stickStatus.textContent = 'Neutral'; },
    update(telemetry) {
      refreshAccessories();
      for (const { key, element } of buttons) {
        element.disabled = !bridge.canPropose(key);
        const selected = telemetry?.requested === labels[commandKeys.manual[key]];
        element.classList.toggle('command-selected', selected);
      }
      const movement = buttons.find(({ element }) => element.classList.contains('command-selected'));
      const message = movement ? telemetry.result : '';
      if (movementStatus.textContent !== message) movementStatus.textContent = message;
    },
  };
}
