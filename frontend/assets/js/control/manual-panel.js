import { createJoystick } from './joystick.js';
import { commandKeys } from './command-catalog.js';

const movements = {
  forward: ['Avanzar', 'arrow-up'],
  reverse: ['Retroceder', 'arrow-down'],
  tracksLeft: ['Girar izquierda', 'arrow-left'],
  tracksRight: ['Girar derecha', 'arrow-right'],
  raise: ['Subir brazo', 'chevron-up'],
  lower: ['Bajar brazo', 'chevron-down'],
  openBucket: ['Abrir pala', 'move-horizontal'],
  closeBucket: ['Cerrar pala', 'minimize-2'],
};

export function mount(root, bridge) {
  const stick = root.getElementById('joystick');
  const direction = root.getElementById('stick-state');
  const feedback = root.getElementById('manual-feedback');
  const availability = root.getElementById('manual-availability');
  const buttons = new Map();
  let source;
  let buttonHold;
  let sent = false;
  let physicalGesture = false;

  function resetFeedback() {
    direction.textContent = 'Neutral';
    feedback.textContent = 'Sin entrada de movimiento.';
    physicalGesture = false;
  }

  function release() {
    const wasSent = sent;
    sent = false;
    source = undefined;
    resetFeedback();
    if (wasSent) {
      bridge.stop();
      feedback.textContent = 'Se solicitó DETENER al control central.';
    }
  }

  function propose(key, origin) {
    if (source && source !== origin) return;
    if (!source) {
      source = origin;
      physicalGesture = bridge.canPropose(key);
    }
    direction.textContent = movements[key][0];
    if (sent) {
      sent = false;
      physicalGesture = false;
      bridge.stop();
      feedback.textContent = 'Se solicitó DETENER al cambiar de dirección. Suelta el mando antes de iniciar otro movimiento.';
      return;
    }
    if (!physicalGesture || !bridge.canPropose(key)) {
      physicalGesture = false;
      feedback.textContent = 'Entrada interpretada · código ' + commandKeys.manual[key] + ' · no enviada.';
      return;
    }
    sent = bridge.dispatch(key);
    if (!sent) physicalGesture = false;
    feedback.textContent = sent
      ? 'Solicitud entregada al control central. Consulta Actividad e historial.'
      : 'La solicitud no fue aceptada por el control central.';
  }

  const joystick = createJoystick(stick, root.getElementById('knob'), (key, holding) => {
    if (key) propose(key, stick);
    else if (source === stick) {
      release();
      if (holding) source = stick;
    }
  });

  function endButton() {
    const hold = buttonHold;
    if (!hold) return;
    buttonHold = undefined;
    hold.button.dataset.pressed = 'false';
    if (hold.pointer !== undefined && hold.button.hasPointerCapture(hold.pointer)) {
      hold.button.releasePointerCapture(hold.pointer);
    }
    if (source === hold.button) release();
  }

  for (const [key, [text, iconName]] of Object.entries(movements)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'control-button';
    const icon = document.createElement('i');
    icon.dataset.lucide = iconName;
    button.append(icon, text);
    buttons.set(key, button);

    function begin(event) {
      if (source || buttonHold || joystick.holding()) return;
      buttonHold = { button };
      if (event.type === 'pointerdown') {
        buttonHold.pointer = event.pointerId;
        button.setPointerCapture(event.pointerId);
      } else buttonHold.key = event.key;
      button.dataset.pressed = 'true';
      propose(key, button);
    }

    button.addEventListener('pointerdown', event => {
      if (event.button === 0 && event.isPrimary) begin(event);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, event => {
        if (buttonHold?.button === button && event.pointerId === buttonHold.pointer) endButton();
      });
    }
    button.addEventListener('keydown', event => {
      if (![' ', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      if (!event.repeat) begin(event);
    });
    button.addEventListener('keyup', event => {
      if (buttonHold?.button === button && event.key === buttonHold.key) endButton();
    });
    button.addEventListener('blur', () => { if (buttonHold?.button === button) endButton(); });
  }
  root.getElementById('motion-buttons').replaceChildren(...buttons.values());
  root.getElementById('open-demos').addEventListener('click', bridge.openDemos);

  return {
    deactivate() {
      endButton();
      joystick.reset(false);
      release();
    },
    update() {
      const allowed = [...buttons.keys()].some(key => bridge.canPropose(key));
      availability.textContent = allowed ? 'Órdenes físicas habilitadas para los comandos autorizados.'
        : 'Entrada disponible · envío físico bloqueado.';
      if (!allowed) physicalGesture = false;
    },
  };
}
