import { isPhysicalMovement, PHYSICAL_MAP } from '../control/command-catalog.js?v=mapa-v2';

const STOP_WINDOW_MS = 15000;
const MAX_PULSE_MS = 200;
const levels = ['bajo', 'alto'];

export function mountBank({ eligible, ready, allowsCode, vehicleId, pulse }) {
  const $ = id => document.getElementById(id);
  const panel = $('bench');
  const code = $('bench-code');
  const armedLocally = $('bench-ready');
  const submit = $('bench-pulse');
  const status = $('bench-status');
  const form = $('bench-measurement');
  const recovery = $('bench-recovery');
  const report = $('bench-export');
  const measurements = new Map();
  let confirmedStop;
  let expiresAt;
  let expiryTimer;
  let inFlight = false;
  let measuredVehicle;
  let receipt;

  function sync() {
    const id = vehicleId();
    if (id !== measuredVehicle) {
      measuredVehicle = id;
      receipt = undefined;
      measurements.clear();
      form.hidden = true;
      recovery.checked = false;
    }
    panel.hidden = !eligible();
    for (const option of code.options) option.disabled = !allowsCode(Number(option.value));
    submit.disabled = !ready() || !allowsCode(Number(code.value)) || !confirmedStop ||
      performance.now() >= expiresAt || !armedLocally.checked || inFlight;
    report.disabled = measurements.size === 0;
    const valid = [...measurements.values()].filter(entry => entry.cumple_limites).length;
    $('bench-summary').textContent = measurements.size
      ? valid + ' de 8 salidas con medición dentro del límite. Descarga el informe antes de cerrar el panel.'
      : 'Sin mediciones en esta sesión.';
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
    status.textContent = 'DETENER confirmado · ' + id + '. Ejecuta ARM ONE en el monitor serie y confirma el banco.';
    sync();
  }

  armedLocally.addEventListener('change', sync);
  code.addEventListener('change', sync);
  submit.addEventListener('click', async () => {
    sync();
    if (submit.disabled) return;
    const stop = confirmedStop;
    const id = vehicleId();
    const logical = Number(code.value);
    const output = code.selectedOptions[0].textContent.split(' · ')[0];
    let execution;
    receipt = undefined;
    form.hidden = true;
    inFlight = true;
    reset('Pulso solicitado. Esperando ACK.');
    try {
      const confirmed = await pulse(logical, stop, orderId => {
        execution = orderId;
        if (vehicleId() === id && !confirmedStop) status.textContent = 'Ejecución ' + execution + ' · esperando ACK.';
      });
      if (vehicleId() !== id || confirmedStop) return;
      if (confirmed && execution) {
        receipt = { codigo: logical, salida: output, id_ejecucion: execution, id_parada: stop };
        form.reset();
        $('bench-execution').textContent = output + ' · ACK ' + execution + '. Registra la medición de este pulso.';
        form.hidden = false;
        status.textContent = 'Pulso confirmado. Pulsa DETENER antes de otra prueba.';
      } else {
        status.textContent = 'Pulso sin ACK' + (execution ? ' · ' + execution : '') + '. Confirma otra parada antes de repetir.';
      }
    } finally {
      inFlight = false;
      sync();
    }
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!receipt || vehicleId() !== measuredVehicle) return;
    const idle = $('bench-idle').value;
    const active = $('bench-active').value;
    const duration = Number($('bench-duration').value);
    const returned = $('bench-returned').checked;
    if (![idle, active].every(level => levels.includes(level)) || !Number.isFinite(duration) || duration <= 0) return;
    measurements.set(receipt.codigo, {
      ...receipt, reposo: idle, activo: active, duracion_ms: duration,
      regreso_a_reposo: returned, cumple_limites: idle !== active && duration <= MAX_PULSE_MS && returned,
      registrada_en: new Date().toISOString(),
    });
    receipt = undefined;
    form.hidden = true;
    sync();
  });

  report.addEventListener('click', () => {
    sync();
    if (!measurements.size) return;
    const rows = [...measurements.values()];
    const data = {
      vehiculo: vehicleId(), mapa_fisico: PHYSICAL_MAP,
      recuperacion_comprobada_por_operadora: recovery.checked,
      candidatos_para_revision: recovery.checked ? rows.filter(entry => entry.cumple_limites).map(entry => entry.codigo) : [],
      mediciones_de_operadora: rows,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'banco-vehiculo-' + vehicleId() + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  function canSelect() {
    return eligible() && ready() && !inFlight && !armedLocally.checked && !document.hidden;
  }

  function select(value) {
    const number = Number(value);
    if (!canSelect() || !Number.isInteger(number) || !isPhysicalMovement(number) || !allowsCode(number)) return false;
    if (![...code.options].some(option => Number(option.value) === number)) return false;
    code.value = String(number);
    sync();
    return Number(code.value) === number;
  }

  return { sync, confirm, reset, select, canSelect, inProgress: () => inFlight };
}
