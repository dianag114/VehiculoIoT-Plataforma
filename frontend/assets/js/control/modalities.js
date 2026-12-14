import { createJoystick } from './joystick.js?v=diana-final-20261210';
import { commandKeys, labels, virtualCabinLabels } from './command-catalog.js';

const views = { manual: 'control', vision: 'gestos', sensor: 'giroscopio', voice: 'voz' };
const assets = new URL('../../', import.meta.url);
const release = '?v=mandos-20261214';

function icons(root) {
  globalThis.lucide?.createIcons({ root, attrs: { 'aria-hidden': 'true' } });
}

const loaders = {
  vision: () => import('../gestos/camera-panel.js?v=mandos-20261214'),
  sensor: () => import('../giroscopio/sensor-panel.js?v=validacion-20261214'),
  voice: () => import('../voz/voice-panel.js?v=mandos-20261214'),
};

const movementButtons = {
  forward: 'Avanzar', reverse: 'Retroceder', tracksLeft: 'Girar izquierda',
  tracksRight: 'Girar derecha', raise: 'Subir brazo', lower: 'Bajar brazo',
  openBucket: 'Abrir pala', closeBucket: 'Cerrar pala',
};

function mountAccessories(root, bridge) {
  const group = document.createElement('fieldset');
  group.className = 'mt-3';
  const legend = document.createElement('legend');
  legend.className = 'h6 text-uppercase';
  const grid = document.createElement('div');
  grid.className = 'button-grid';
  legend.textContent = 'Accesorios';
  group.append(legend, grid);
  const controls = ['luz', 'sonido'].map((key, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button soft';
    button.setAttribute('aria-label', index === 0 ? 'Luz' : 'Música');
    button.addEventListener('click', () => {
      const state = bridge.accessoryState();
      if (state) bridge.dispatch((state[key] ? 'apagar ' : 'encender ') + key);
    });
    const icon = document.createElement('i');
    icon.dataset.lucide = index === 0 ? 'lightbulb' : 'music';
    const text = document.createElement('span');
    button.append(icon, text);
    grid.append(button);
    return { key, button, text, label: index === 0 ? 'Luz' : 'Música' };
  });
  root.getElementById('motion-buttons').after(group);
  return () => {
    const state = bridge.accessoryState();
    for (const { key, button, text, label } of controls) {
      button.disabled = !state || !bridge.canPropose('encender ' + key);
      if (state) button.setAttribute('aria-pressed', String(state[key]));
      else button.removeAttribute('aria-pressed');
      text.textContent = label + (state ? (state[key] ? ' · encendida' : ' · apagada') : ' · pendiente de verificar');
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
  if (module) {
    const panel = module.mount(root, bridge);
    icons(root);
    return panel;
  }
  root.getElementById('open-demos')?.addEventListener('click', bridge.openDemos);
  const stick = root.getElementById('joystick');
  const stickStatus = root.getElementById('stick-state');
  const movementStatus = root.getElementById('movement-status');
  function movementLabel(key) {
    if (!bridge.isVirtual() && bridge.hasCabinMapping()) {
      if (key === 'tracksLeft') return 'Girar cabina izquierda';
      if (key === 'tracksRight') return 'Girar cabina derecha';
    }
    return movementButtons[key];
  }
  const joystick = createJoystick(stick, root.getElementById('knob'), key => {
    stickStatus.textContent = movementLabel(key) ?? 'Neutral';
    if (key) {
      if (!bridge.moveJoystick(key) && bridge.canPropose(key)) bridge.dispatch(key);
    } else {
      bridge.stop();
    }
  });
  const buttons = Object.keys(movementButtons).map(key => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'button soft';
    element.dataset.command = key;
    element.style.touchAction = 'none';
    const icon = document.createElement('i');
    const arrows = { forward: 'arrow-up', reverse: 'arrow-down', tracksLeft: 'arrow-left',
      tracksRight: 'arrow-right', raise: 'chevron-up', lower: 'chevron-down',
      openBucket: 'move-horizontal', closeBucket: 'minimize-2' };
    icon.dataset.lucide = arrows[key];
    const text = document.createElement('span');
    text.textContent = movementLabel(key);
    element.append(icon, text);
    let pointer;
    let keyboard;
    function release() {
      if (pointer === undefined && keyboard === undefined) return;
      pointer = keyboard = undefined;
      if (!bridge.isVirtual()) bridge.stop();
      element.disabled = !bridge.canPropose(key);
    }
    element.addEventListener('pointerdown', event => {
      if (event.button !== 0 || pointer !== undefined || keyboard !== undefined) return;
      event.preventDefault();
      pointer = event.pointerId;
      if (bridge.dispatch(key)) element.setPointerCapture(pointer);
      else pointer = undefined;
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      element.addEventListener(type, event => { if (event.pointerId === pointer) release(); });
    }
    element.addEventListener('keydown', event => {
      if (![' ', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      if (event.repeat || pointer !== undefined || keyboard !== undefined) return;
      keyboard = event.key;
      if (!bridge.dispatch(key)) keyboard = undefined;
    });
    element.addEventListener('keyup', event => { if (event.key === keyboard) release(); });
    element.addEventListener('blur', release);
    element.addEventListener('contextmenu', event => event.preventDefault());
    return { key, element, text, holding: () => pointer !== undefined || keyboard !== undefined };
  });
  root.getElementById('motion-buttons').replaceChildren(...buttons.map(({ element }) => element));
  const refreshAccessories = mountAccessories(root, bridge);

  icons(root);
  return {
    deactivate() { joystick.reset(false); stickStatus.textContent = 'Neutral'; },
    update(telemetry) {
      refreshAccessories();
      for (const { key, element, text, holding } of buttons) {
        element.disabled = !holding() && !bridge.canPropose(key);
        const label = movementLabel(key);
        if (text.textContent !== label) text.textContent = label;
        const code = commandKeys.manual[key];
        const requested = !bridge.isVirtual() && bridge.hasCabinMapping() && (code === 3 || code === 4)
          ? virtualCabinLabels[code + 7] : labels[code];
        element.classList.toggle('command-selected', telemetry?.requested === requested);
      }
      const movement = buttons.find(({ element }) => element.classList.contains('command-selected'));
      const message = movement ? telemetry.result : '';
      if (movementStatus.textContent !== message) movementStatus.textContent = message;
    },
  };
}
