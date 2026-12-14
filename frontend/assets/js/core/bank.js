import { isPhysicalMovement } from '../control/command-catalog.js?v=mapa-v2';

const STOP_WINDOW_MS = 15000;

export function mountBank({ eligible, ready, pulse }) {
  const panel = document.getElementById('bench');
  const code = document.getElementById('bench-code');
  const armedLocally = document.getElementById('bench-ready');
  const submit = document.getElementById('bench-pulse');
  const status = document.getElementById('bench-status');
  let confirmedStop;
  let expiresAt;
  let expiryTimer;
  let inFlight = false;

  function sync() {
    panel.hidden = !eligible();
    submit.disabled = !ready() || !confirmedStop || performance.now() >= expiresAt ||
      !armedLocally.checked || inFlight;
  }

  function reset(message = 'Pulsa DETENER y espera la confirmación.') {
    confirmedStop = undefined;
    armedLocally.checked = false;
    clearTimeout(expiryTimer);
    status.textContent = message;
    sync();
  }

  function confirm(id) {
    if (!eligible() || typeof id !== 'string') return;
    confirmedStop = id;
    expiresAt = performance.now() + STOP_WINDOW_MS;
    armedLocally.checked = false;
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => reset('La parada venció. Confirma una nueva.'), STOP_WINDOW_MS);
    status.textContent = 'Parada confirmada. Ejecuta ARM ONE en el monitor serial y confirma el banco.';
    sync();
  }

  armedLocally.addEventListener('change', sync);
  submit.addEventListener('click', async () => {
    sync();
    if (submit.disabled) return;
    const stop = confirmedStop;
    inFlight = true;
    reset('Pulso solicitado. Esperando ACK.');
    try {
      const confirmed = await pulse(Number(code.value), stop);
      if (!confirmedStop) {
        status.textContent = confirmed ? 'Pulso confirmado. Pulsa DETENER antes de otra prueba.'
          : 'Pulso sin confirmación. Confirma otra parada antes de repetir.';
      }
    } finally {
      inFlight = false;
      sync();
    }
  });

  function canSelect() {
    return eligible() && ready() &&
      !inFlight && !armedLocally.checked &&
      !document.hidden;
  }

  function select(value) {
    if (!canSelect()) return false;
    const number = Number(value);

    if (!Number.isInteger(number) || !isPhysicalMovement(number)) return false;

    if (![...code.options].some(
        option => Number(option.value) === number
    )) return false;

    code.value = String(number);
    return Number(code.value) === number;
  }

  return { sync, confirm, reset, select, canSelect, inProgress: () => inFlight };
}
