const directions = {
  ArrowUp: { command: 'forward', x: 0, y: -1 },
  ArrowDown: { command: 'reverse', x: 0, y: 1 },
  ArrowLeft: { command: 'tracksLeft', x: -1, y: 0 },
  ArrowRight: { command: 'tracksRight', x: 1, y: 0 },
};

export function directionAt(x, y) {
  if (Math.hypot(x, y) < .24) return null;
  if (Math.abs(y) >= Math.abs(x)) return y < 0 ? 'forward' : 'reverse';
  return x < 0 ? 'tracksLeft' : 'tracksRight';
}

export function createJoystick(stick, knob, onChange) {
  let pointer = null;
  let heldKey = null;
  let active = null;
  let enabled = true;

  function update(command, x = 0, y = 0, notify = true) {
    const scale = 0.27 * stick.clientWidth / Math.max(1, Math.hypot(x, y));
    knob.style.transform = `translate(${x * scale}px, ${y * scale}px)`;
    stick.dataset.active = Boolean(command);
    if (command === active) return;
    active = command;
    if (notify) onChange(command);
  }

  function reset(notify = true) {
    const id = pointer;
    pointer = heldKey = null;
    stick.dataset.tracking = 'false';
    if (id !== null && stick.hasPointerCapture(id)) stick.releasePointerCapture(id);
    update(null, 0, 0, notify);
  }

  function move(event) {
    const box = stick.getBoundingClientRect();
    const x = (event.clientX - box.left) / (box.width / 2) - 1;
    const y = (event.clientY - box.top) / (box.height / 2) - 1;
    const command = directionAt(x, y);
    update(command, x, y);
  }

  stick.addEventListener('pointerdown', (event) => {
    if (!enabled || pointer !== null || heldKey || event.button !== 0) return;
    event.preventDefault();
    stick.focus({ preventScroll: true });
    pointer = event.pointerId;
    stick.setPointerCapture(pointer);
    stick.dataset.tracking = 'true';
    move(event);
  });
  stick.addEventListener('pointermove', (event) => {
    if (event.pointerId === pointer) move(event);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stick.addEventListener(type, (event) => {
      if (event.pointerId === pointer) reset();
    });
  }
  stick.addEventListener('keydown', (event) => {
    const direction = directions[event.key];
    if (!enabled || !direction || pointer !== null) return;
    event.preventDefault();
    if (event.repeat) return;
    heldKey = event.key;
    update(direction.command, direction.x, direction.y);
  });
  stick.addEventListener('keyup', (event) => {
    if (event.key === heldKey) {
      event.preventDefault();
      reset();
    }
  });
  stick.addEventListener('blur', () => {
    if (heldKey || pointer !== null) reset();
  });

  return {
    reset,
    enable(value) {
      enabled = value;
      stick.setAttribute('aria-disabled', String(!value));
      stick.tabIndex = value ? 0 : -1;
      if (!value) reset(false);
    },
  };
}
