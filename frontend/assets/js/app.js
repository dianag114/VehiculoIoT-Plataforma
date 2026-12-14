import { mountDashboard } from './administracion/dashboard.js';
import { createOperationSession } from './core/operation-session.js?v=diana-flash-local';
import { readableCommand, readableDate } from './monitoreo/format.js';
import { api } from './core/api-client.js?v=mandos-20261214';
import { operationOrigin, websocketEnabled, monitoringEnabled, bankPulseEnabled, physicalMotionEnabled } from './core/config.js?v=diana-historial-20261210';
import { hasBankContract, hasVerifiedSafetyContract } from './core/physical-release.js?v=continuo-operativo';
import { monitorChannel, controlChannel } from './core/ws-client.js?v=continuo-operativo';
import { mountBank } from './core/bank.js?v=continuo-operativo';
import { accessoryCodes, commandKeys, isAccessoryCode, isPhysicalCode, isPhysicalMovement, labels, PHYSICAL_MAP } from './control/command-catalog.js?v=mapa-v2';
import { mountPractice } from './control/modalities.js?v=continuo-operativo';
import { mountResources } from './administracion/resources.js?v=diana-continuo';
import { mountLogin } from './auth/login.js';
import { mountNavigation } from './core/router.js?v=diana-controles-20261210';
import { loadCatalog, renderCards } from './catalogo/catalog.js';

const $ = id => document.getElementById(id);
const mounted = new Map();
const modalityNames = Object.freeze({
  manual: 'Manual', vision: 'Gestos', sensor: 'Giroscopio', voice: 'Ruki',
  demo: 'Demo', banco: 'Banco de pruebas',
});
const virtualHistory = [];
let virtualMovement = false;
function recordVirtual(code, modality) {
  virtualHistory.unshift({
    comando: virtualLabels[code] ?? accessoryLabels[code],
    modalidad: modalityNames[modality] ?? '—',
    fecha_hora: readableDate(new Date().toISOString()),
    estado: 'Ejecutado en el gemelo',
  });
  virtualHistory.splice(10);
  rows('virtual-history', virtualHistory, ['comando', 'modalidad', 'fecha_hora', 'estado']);
  $('virtual-history-empty').textContent = '';
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let user, selected, twin, closeMonitor, monitorTimer, reconnectTimer;
let method = 'manual';
let epoch = 0;
let connectionEpoch = 0;
let changeEpoch = 0;
let accessCheck;
let checkingAccess = false;
let refreshing;
let refreshQueued = false;
let historicId = null;
let historyCursor = null;
let historyRequest = 0;
const physicalReplays = [];
let replayTimer;
const virtualAccessories = { luz: false, sonido: false };
const accessoryLabels = Object.freeze({
  'encender luz': 'Encender luz', 'apagar luz': 'Apagar luz',
  'encender sonido': 'Encender música', 'apagar sonido': 'Apagar música',
});
let channel, commands = new Map(), activeOrder, stopOrder;
let controlRetryTimer;
let controlRetryAttempts = 0;
let armed = false;
let arming = false;
let armingStatus;
let armAttempt = 0;
let lastSafetyStop;

const operationSession = createOperationSession({
  onExpired: reason => { void emergencyStop(reason); },
});
let deviceReady = false;
let deviceControl;
let deviceControlRequest;
let presenceRevision = 0;
let serverAllowsReal = false;
let releaseConfiguration;
let lastSend = -Infinity;
let releaseLock;
let physicalDeadline;
let physicalNeedsStop = false;
let physicalSequence = 0;
let transition = false;
let switchingMethod = false;
let lockedSession = false;
let preview, selectedDemo, demoRun;
let virtualMode = false;
let monitorForbidden = false;
let virtualSequence = 0;
const hasCabinMapping = () => releaseConfiguration?.mapa_fisico === PHYSICAL_MAP &&
  Number(selected?.id_vehiculo) === 1;
const hasTrackTurnMapping = hasCabinMapping;
const physicalLabel = code => labels[code];
const virtualLabels = { ...labels, 15: 'EXCAVAR CON LA PALA · DEMO', 16: 'DESCARGAR LA PALA' };
const physicalAccessories = { luz: null, sonido: null };
const accessoryReports = { 12: ['luz', true], 13: ['luz', false], 14: ['sonido', true], 15: ['sonido', false] };
const physicalPulseMs = 200;
let continuousInput, continuousFrame, continuousFrameTimer, queuedHold;
// Sondeo del ESP8266 (500 ms), recepción (1200 ms), pulso (200 ms) y consulta del ACK.
const physicalAckTimeoutMs = 2200; // La orden aún caduca a los 3000 ms en el servidor.
const movementIntervalMs = 350;
const bank = mountBank({
  eligible: () => !virtualMode && eligible() && hasBankContract(releaseConfiguration, selected?.id_vehiculo),
  ready: () => bankPulseEnabled && deviceControl?.banco_disponible === true && deviceReady && commands.has(9) && stopAvailable() && !transition && !stopOrder && !armed && !arming && !preview && !virtualMode && !document.hidden &&
    releaseConfiguration?.banco_vehiculo === Number(selected.id_vehiculo),
  allowsCode: code => commands.has(code) && deviceControl?.pulsos_banco?.includes(code),
  vehicleId: () => selected?.id_vehiculo,
  pulse(code, stopId, onReceipt) {
    ++physicalSequence;
    update({ requested: physicalLabel(code) });
    return sendPhysical(code, channel, undefined, user.csrf, stopId, undefined, onReceipt);
  },
});

const telemetry = {
  requested: '—', result: '—', confirmed: '—',
  unit: '—', api: 'Verificando', rds: 'Sin verificar', wss: 'Desconectado',
};
const connectionIndicators = new Set(['api', 'rds', 'wss']);
const connectionTone = {
  Disponible: 'ok', Conectado: 'ok', 'No disponible': 'error', Error: 'error',
  Desconectado: 'neutral', 'No autorizado': 'error',
};
const cells = {
  requested: 'requested', result: 'control-wss', confirmed: 'last',
  unit: 'monitored-unit', api: 'api-status', rds: 'db-status', wss: 'socket',
};

function update(values) {
  Object.assign(telemetry, values);
  for (const [key, id] of Object.entries(cells)) {
    const element = $(id);
    element.textContent = telemetry[key];
    if (connectionIndicators.has(key)) element.dataset.tone = connectionTone[telemetry[key]] ?? 'neutral';
  }
  for (const key of ['requested', 'wss', 'confirmed']) $('summary-' + key).textContent = telemetry[key];
  mounted.get(method)?.update?.(telemetry);
}

const notice = message => { $('notice').textContent = message; };
const resources = mountResources({
  selected: () => selected, user: () => user, refresh: loadUnits,
  preview: previewDemo,
  playStoredDemo,
  currentPage: () => navigation.current,
  canPrepareOperation: () => eligible() && hasVerifiedSafetyContract(releaseConfiguration),
  prepareOperation: preparePhysicalDemo,
  onDenied(error, unit) {
    if (error.status === 401) expireSession();
    if (error.status === 403 && !lockedSession && unit === selected) void verifyAccess(true);
  },
});

const dashboard = mountDashboard($('admin'), { selected: () => selected });

function rows(target, items, fields) {
  $(target).replaceChildren(...items.map(item => {
    const row = document.createElement('tr');
    for (const key of fields) {
      const cell = row.insertCell();
      cell.textContent = item[key] ?? '—';
    }
    return row;
  }));
}

function assignedUnit(profile, unit) {
  return Boolean(unit && Array.isArray(profile?.unidades_control) &&
    profile.unidades_control.some(id => Number(id) === Number(unit.id_vehiculo)));
}

function grantsUnit(profile, unit) {
  return profile?.control_habilitado === true && assignedUnit(profile, unit);
}

function eligible() {
  return !lockedSession && !monitorForbidden && websocketEnabled && operationOrigin && serverAllowsReal &&
    grantsUnit(user, selected) && grantsUnit(releaseConfiguration, selected);
}

function ready() {
  return physicalMotionEnabled && !preview && !virtualMode && !bank.inProgress() && hasVerifiedSafetyContract(releaseConfiguration) && eligible() && deviceReady && deviceControl?.mapa_compatible === true &&
    deviceControl.liberacion_normal === true && deviceControl.movimientos_fisicos?.some(physicalCodeAllowed) && channel?.isReady() && commands.has(9) &&
    typeof user.csrf === 'string' && Boolean(user.csrf) && !document.hidden && document.hasFocus();
}

function stopAvailable() {
  return releaseConfiguration?.parada_habilitada === true && eligible() &&
    channel?.isReady() === true && typeof user.csrf === 'string' && Boolean(user.csrf);
}

function refreshControls() {
  $('unit').disabled = transition || !units.length;
  $('logout').disabled = transition;
  $('arm').disabled = transition || (!armed && !arming && (checkingAccess || !ready() || Boolean(stopOrder)));
  $('arm').textContent = arming
    ? 'Cancelar autorización'
    : armed
      ? 'Apagado'
      : 'Encendido';
  $('arm').dataset.armed = String(armed);
  const bankConfigured = selected && eligible() && hasBankContract(releaseConfiguration, selected.id_vehiculo);
  $('mode-label').textContent = virtualMode || preview ? 'Simulación local' :
    armed ? 'Habilitado' : bankConfigured ? 'Banco de pruebas' : 'Bloqueado';
  const blockers = [];
  if (!selected) blockers.push('Selecciona una unidad');
  else if (!assignedUnit(user, selected)) blockers.push('Tu cuenta no tiene asignación física para esta unidad');
  else if (!eligible()) blockers.push('El servidor no autoriza el control WSS para esta unidad');
  else if (!channel?.isReady()) blockers.push('Canal de control sin conexión. Cierra otros paneles de control e inténtalo de nuevo');
  else if (!deviceControl) blockers.push('FastAPI aún no confirmó la identidad y el mapa del ESP8266');
  else if (!deviceControl.conectado) blockers.push('ESP8266 desconectado del servidor');
  else if (!deviceControl.mapa_compatible) blockers.push('ESP8266 autenticado con mapa físico incompatible');
  else if (!commands.has(9)) blockers.push('DETENER falta en el catálogo físico autorizado');
  if (bankConfigured && !bankPulseEnabled) blockers.push('Pulsos de banco pendientes de validar el ESP8266 y el circuito');
  else if (bankConfigured) blockers.push(deviceControl && !deviceControl.pulsos_banco?.length
    ? 'Banco sin salidas con límite de pulso verificado'
    : 'Encendido bloqueado durante el banco. Usa DETENER y abre Banco de pruebas');
  else if (!physicalMotionEnabled) blockers.push('Liberacion de movimiento pendiente de validar');
  else if (!hasVerifiedSafetyContract(releaseConfiguration)) blockers.push('El servidor no ha liberado la operación normal');
  else if (deviceControl && !deviceControl.movimientos_fisicos?.some(physicalCodeAllowed))
    blockers.push('La unidad no anuncia una salida disponible con el perfil aprobado');
  notice(virtualMode || preview ?
    (bankConfigured ? 'Demostración activa. Sal para abrir el banco de la unidad.' :
      ['ADMINISTRADOR', 'USUARIO'].includes(user?.rol) && blockers.length
        ? 'Demostración activa · ' + blockers[0] + '.' : 'Demostración activa.') :
    armed ? 'Control habilitado.' : arming && armingStatus ? armingStatus :
    blockers.length ? blockers.join(' · ') + '.' : lastSafetyStop ?? 'Control desarmado.');
  const capability = deviceControl;
  $('physical-device-status').textContent = !capability ? 'ESP8266: estado autenticado sin verificar' :
    !capability.conectado ? 'ESP8266: desconectado' :
    !capability.mapa_compatible ? 'ESP8266: conectado y autenticado · mapa incompatible' :
    'ESP8266: conectado y autenticado · mapa compatible · ' +
    (capability.operacion_autorizada ? 'sesión física autorizada' :
      capability.banco_disponible ? 'disponible para banco' :
      capability.liberacion_normal && capability.movimientos_fisicos?.some(physicalCodeAllowed)
        ? 'pendiente de consentimiento presencial' :
      'operación física bloqueada');
  $('physical-capabilities').textContent = !capability?.mapa_compatible ? '' :
    ['Luz', 'Música'].map((label, index) => {
      const codes = index ? [14, 15] : [12, 13];
      const reported = codes.every(code => capability.accesorios_dispositivo?.includes(code));
      const allowed = codes.every(code => capability.movimientos_fisicos?.includes(code));
      return label + ': ' + (allowed ? 'autorizada' : reported ? 'anunciada por ESP8266, pendiente de liberación' : 'deshabilitada en ESP8266');
    }).join(' · ');
  $('virtual-mode').disabled = transition || armed || arming || Boolean(stopOrder || activeOrder || demoRun) ||
    physicalNeedsStop || bank.inProgress();
  $('virtual-mode').setAttribute('aria-pressed', String(virtualMode));
  $('virtual-mode').textContent = virtualMode ? 'Salir de demostración virtual' : 'Demostración virtual';
  const stopPhysical = !transition && deviceReady && stopAvailable() && !stopOrder;
  $('stop').disabled = transition || (!(virtualMode || preview) && !stopPhysical);
  $('physical-stop').hidden = !((virtualMode || preview) && eligible() && releaseConfiguration?.parada_habilitada);
  $('physical-stop').disabled = !stopPhysical;
  $('physical-stop').title = deviceReady ? (stopAvailable() ? '' : 'Canal de control sin conexión') : 'ESP8266 desconectado';
  $('run-demo').disabled = !readyForDemo() || Boolean(demoRun);
  $('control-stored-demos').hidden = !armed || virtualMode;
  bank.sync();
  mounted.get(method)?.update?.(telemetry);
}

function disarm() {
  queuedHold = undefined;
  endContinuousInput();
  armAttempt += 1;
  interruptDemo();
  armed = false;
  arming = false;
  if (!virtualMode && !preview) {
    mounted.get('voice')?.invalidate?.();
  }
  void operationSession.revoke();
  const unlock = releaseLock;
  releaseLock = undefined;
  if (unlock) {
    if (stopOrder) void stopOrder.finally(unlock);
    else unlock();
  }
  refreshControls();
}

async function health() {
  try {
    const report = await api.health();
    update({
      api: report.api === 'disponible' ? 'Disponible' : 'Sin verificar',
      rds: report.rds === 'conectado' ? 'Conectado' : report.rds === 'error' ? 'Error' : 'Sin verificar',
    });
  } catch {
    update({ api: 'No disponible', rds: 'Sin verificar' });
  }
}

function stopPhysicalReplay() {
  clearTimeout(continuousFrameTimer);
  continuousFrame = undefined;
  clearTimeout(replayTimer);
  replayTimer = undefined;
  physicalReplays.length = 0;
}

function nextPhysicalReplay(generation) {
  if (generation !== epoch || virtualMode || preview || !physicalReplays.length) {
    stopPhysicalReplay();
    return;
  }
  twin.move(physicalReplays.shift(), physicalPulseMs);
  replayTimer = setTimeout(() => nextPhysicalReplay(generation), physicalPulseMs);
}

function replayConfirmedMotion(code) {
  if (!labels[code] || code === 9 || virtualMode || preview || continuousFrame || canUseContinuous(code)) return;
  const generation = epoch;
  physicalReplays.push(code);
  if (replayTimer !== undefined) return;
  if (twin) {
    nextPhysicalReplay(generation);
    return;
  }
  replayTimer = null;
  void loadTwin().then(() => {
    if (generation !== epoch || replayTimer !== null) return;
    if (twin) nextPhysicalReplay(generation);
    else stopPhysicalReplay();
  });
}

function closeMonitoring() {
  resetHistoryBrowser();
  stopPhysicalReplay();
  clearTimeout(reconnectTimer);
  clearInterval(monitorTimer);
  closeMonitor?.();
  closeMonitor = undefined;
}

function deactivateMethod() {
  switchingMethod = true;
  try { mounted.get(method)?.deactivate(); }
  finally { switchingMethod = false; }
}

function expireSession() {
  clearDemoSelection();
  if (lockedSession) return;
  lockedSession = true;
  changeEpoch += 1;
  epoch += 1;
  void emergencyStop();
  deactivateMethod();
  closeMonitoring();
  closeControl();
  user = selected = undefined;
  putUnits([]);
  resources.clear();
  $('admin').hidden = $('demos-area').hidden = $('logout').hidden = true;
  rows('inventory', [], []);
  rows('history', [], []);
  update({ unit: '—', requested: '—', result: '—', confirmed: '—', wss: '—' });
  location.replace('./?sesion=expirada');
}

async function verifyAccess(checkUnits = false) {
  if (lockedSession || !user) return false;
  if (accessCheck) {
    const allowed = await accessCheck;
    return allowed && (!checkUnits || (await verifyUnits()));
  }
  checkingAccess = true;
  refreshControls();
  accessCheck = (async () => {
    try {
      const profile = await api.me();
      if (lockedSession) return false;
      if (profile.rol !== user.rol ||
          (profile.id != null && user.id != null && profile.id !== user.id)) {
        expireSession();
        return false;
      }
      if ((armed || arming || physicalNeedsStop) && !grantsUnit(profile, selected)) {
        void emergencyStop();
        deactivateMethod();
      }
      user = profile;
      return true;
    } catch (error) {
      if (error.status === 401 || error.status === 403) expireSession();
      else if (armed) {
        void emergencyStop();
        deactivateMethod();
      }
      return false;
    }
  })().finally(() => {
    accessCheck = undefined;
    checkingAccess = false;
    refreshControls();
  });
  const allowed = await accessCheck;
  return allowed && (!checkUnits || (await verifyUnits()));
}

async function verifyUnits() {
  if (lockedSession || !user) return false;
  try {
    const authorized = await api.vehicles();
    if (lockedSession) return false;
    const previousId = selected?.id_vehiculo;
    const allowed = authorized.some(unit => String(unit.id_vehiculo) === String(previousId));
    if (allowed) return true;
    putUnits(authorized);
    if (user.rol === 'ADMINISTRADOR') rows('inventory', authorized, ['id_vehiculo', 'nombre', 'modelo', 'microcontrolador']);
    await selectUnit(authorized[0]);
    return false;
  } catch (error) {
    if (error.status === 401) expireSession();
    return false;
  }
}

function isDeviceAck(item) {
  return item?.origen === 'ESP8266_ACK' || (typeof item?.origen === 'string' && item.origen.startsWith('ESP8266_ACK:'));
}

function renderPhysicalHistory(history, target = 'history') {
  rows(target, history.map(item => ({
    comando: readableCommand(item.comando ?? physicalLabel(Number(item.codigo))),
    modalidad: modalityNames[item.modalidad ?? item.origen.split(':')[1]] ?? '—',
    fecha_hora: [item.fecha_hora_utc ?? item.fecha_hora, item.fecha_fin_utc]
      .filter(Boolean).map(readableDate).join(' → '),
    estado: ({ CONTINUO_ACTIVO: 'En movimiento', CONTINUO_FINALIZADO: 'Reposo confirmado',
      CONTINUO_INTERRUMPIDO: 'Interrumpido' })[item.estado] ?? 'Confirmado',
    confirmacion: 'ESP8266 · ACK',
  })), ['comando', 'modalidad', 'fecha_hora', 'estado', 'confirmacion']);
  if (target === 'history') $('empty').textContent = history.length ? '' : 'Sin movimientos físicos confirmados';
}

function resetHistoryBrowser() {
  historyRequest += 1;
  historyCursor = null;
  $('physical-history').hidden = true;
  $('history-open').disabled = false;
  $('history-next').disabled = true;
  rows('history-page', [], []);
}

async function loadPhysicalHistory(before = null) {
  if (!selected || transition || monitorForbidden || !operationOrigin) return;
  const request = ++historyRequest;
  const current = epoch;
  $('physical-history').hidden = false;
  $('history-open').disabled = $('history-next').disabled = true;
  $('history-page-status').textContent = 'Consultando historial…';
  try {
    const page = await api.physicalHistory(selected.id_vehiculo, before);
    if (request !== historyRequest || current !== epoch) return;
    if (!Array.isArray(page.movimientos)) throw new Error('Respuesta de historial no válida');
    const movements = page.movimientos.filter(isDeviceAck);
    renderPhysicalHistory(movements, 'history-page');
    historyCursor = page.siguiente;
    $('history-page-status').textContent = movements.length
      ? (historyCursor ? 'Hay movimientos anteriores.' : 'Última página disponible.')
      : 'Sin movimientos físicos confirmados.';
  } catch (error) {
    if (request !== historyRequest || current !== epoch) return;
    if (error.status === 401) {
      expireSession();
      return;
    }
    if (error.status === 403) {
      resetHistoryBrowser();
      void refreshMonitor();
      return;
    }
    $('history-page-status').textContent = error.status === 404
      ? 'El servidor aún no ofrece el historial paginado.' : error.message;
  } finally {
    if (request === historyRequest && current === epoch) {
      $('history-open').disabled = false;
      $('history-next').disabled = !historyCursor;
    }
  }
}

$('history-open').addEventListener('click', () => void loadPhysicalHistory());
$('history-next').addEventListener('click', () => {
  if (historyCursor) void loadPhysicalHistory(historyCursor);
});

function presentContinuousState(entries) {
  const live = entries.find(item => item.estado === 'CONTINUO_ACTIVO' && item.confirmado === true);
  const ended = continuousInput && entries.find(item => item.id === continuousInput.id && item.fin);
  if (ended) {
    const normalEnd = ended.estado === 'CONTINUO_FINALIZADO';
    settleContinuousInput(continuousInput, normalEnd);
    if (!normalEnd && armed) {
      void emergencyStop('El ESP8266 interrumpió el movimiento.');
    }
  }
  // WSS emite instantáneas. Una animación sin actualizaciones caduca localmente.
  if (!live || virtualMode || preview || !deviceReady) {
    if (continuousFrame) {
      clearTimeout(continuousFrameTimer);
      continuousFrame = undefined;
      twin?.stop();
    }
    return;
  }
  continuousFrame = live.id;
  clearTimeout(continuousFrameTimer);
  const generation = epoch;
  const render = () => {
    if (generation === epoch && continuousFrame === live.id) twin?.continueMotion(Number(live.codigo));
  };
  if (twin) render();
  else void loadTwin().then(render);
  continuousFrameTimer = setTimeout(() => {
    if (continuousFrame === live.id) {
      continuousFrame = undefined;
      twin?.stop();
    }
  }, 1800);
}

async function refreshMonitor(generation = epoch) {
  if (generation !== epoch || lockedSession || !selected || monitorForbidden) return;
  if (refreshing === generation) {
    refreshQueued = true;
    return;
  }
  refreshing = generation;
  const id = selected.id_vehiculo;
  const requestedPresence = presenceRevision;
  try {
    const [stateResult, historyResult] = await Promise.allSettled([api.state(id), api.history(id)]);
    if (generation !== epoch) return;
    void refreshDeviceControl();
    if (requestedPresence === presenceRevision) {
      applyDevicePresence(stateResult.status === 'fulfilled' ? stateResult.value.conectado : null);
    }
    if (stateResult.status === 'fulfilled') {
      $('updated').textContent = readableDate(stateResult.value.fecha_actualizacion);
    } else if ([401, 403].includes(stateResult.reason.status)) {
      throw stateResult.reason;
    }
    if (historyResult.status === 'rejected') throw historyResult.reason;
    const history = historyResult.value;
    const confirmedHistory = history.filter(isDeviceAck);
    renderPhysicalHistory(confirmedHistory.slice(0, 10));
    const acknowledgments = confirmedHistory.filter(item => Number.isSafeInteger(Number(item.id_historial)))
      .sort((a, b) => Number(b.id_historial) - Number(a.id_historial));
    const latest = acknowledgments[0];
    if (latest) {
      const confirmedLabel = latest.comando ?? physicalLabel(Number(latest.codigo));
      update({ confirmed: confirmedLabel });
      const id = Number(latest.id_historial);
      if (historicId !== null && id > historicId) {
        $('reported').textContent = confirmedLabel + ' · ESP8266_ACK';
        for (const item of acknowledgments.slice().reverse()) {
          if (Number(item.id_historial) <= historicId) continue;
          const code = Number(item.codigo);
          if (isAccessoryCode(code) && Number(item.codigo_catalogo) >= 112) recordPhysicalAccessory(code);
          else if (code === 9) stopPhysicalReplay();
          else if (isPhysicalMovement(code)) {
            // Los giros genéricos del catálogo anterior no certifican el mapa v2.
            if (![3, 4].includes(code) || /^GIRAR_ORUGAS_/.test(item.comando ?? '')) replayConfirmedMotion(code);
          }
        }
      }
      historicId = Math.max(historicId ?? 0, id);
    } else if (historicId === null) {
      historicId = 0;
    }
    refreshControls();
  } catch (error) {
    if (generation !== epoch) return;
    if (!$('history').children.length) $('empty').textContent = error.message;
    if (error.status === 401) {
      expireSession();
      return;
    }
    if (error.status === 403) {
      monitorForbidden = true;
      resetHistoryBrowser();
      $('reported').textContent = '—';
      $('updated').textContent = 'Sin acceso';
      rows('history', [], []);
      setHardware('Monitoreo restringido');
      update({ confirmed: '—', requested: '—', result: 'Monitoreo restringido para esta unidad', wss: 'Restringido por permisos' });
      closeMonitoring();
      closeControl();
      refreshQueued = false;
      void verifyAccess(true);
    }
    refreshControls();
  } finally {
    if (refreshing === generation) refreshing = undefined;
    if (generation === epoch && refreshQueued) {
      refreshQueued = false;
      void refreshMonitor(generation);
    }
  }
}

function monitor(generation) {
  if (!monitoringEnabled) { update({wss:'Monitoreo pendiente de habilitar'}); return; }
  if (generation !== epoch || !selected || !operationOrigin || monitorForbidden) return;
  let delay = 1000;
  update({ wss: 'Reconectando' });
  const connect = () => {
    if (generation !== epoch || lockedSession || !selected || monitorForbidden) return;
    update({ wss: 'Reconectando' });
    closeMonitor = monitorChannel(selected.id_vehiculo, event => {
      if (generation !== epoch) return;
      if (typeof event.conectado_wss === 'boolean') {
        presenceRevision += 1;
        applyDevicePresence(event.conectado_wss);
        refreshControls();
      }
      if (Array.isArray(event.ejecuciones)) presentContinuousState(event.ejecuciones);
      if (event.tipo === 'conexion' || event.tipo === 'historial_actualizado') {
        void refreshMonitor(generation);
      }
      if (event.tipo === 'latido') update({ wss: 'Conectado' });
    }, state => {
      if (generation !== epoch) return;
      update({ wss: state });
      if (state === 'Conectado') delay = 1000;
      if (state === 'Desconectado') {
        void refreshMonitor(generation);
        reconnectTimer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 15000);
      }
    });
  };
  connect();
}

function closeControl() {
  deviceControl = undefined;
  physicalAccessories.luz = physicalAccessories.sonido = null;
  syncVirtualAccessories();
  connectionEpoch += 1;
  clearTimeout(controlRetryTimer);
  controlRetryAttempts = 0;
  clearTimeout(physicalDeadline);
  physicalNeedsStop = false;
  disarm();
  channel?.close();
  channel = undefined;
  commands = new Map();
  bank.reset();
}

async function refreshDeviceControl() {
  const socket = channel;
  if (!socket?.isReady() || deviceControlRequest === socket) return;
  deviceControlRequest = socket;
  try {
    const status = await socket.deviceStatus();
    if (channel !== socket || Number(status.id_vehiculo) !== Number(selected?.id_vehiculo)) return;
    deviceControl = status.tipo === 'estado_control' ? status : undefined;
    if (deviceControl) {
      if (releaseConfiguration?.mapa_fisico === PHYSICAL_MAP && typeof status.banco_configurado === 'boolean') {
        releaseConfiguration = {
          ...releaseConfiguration,
          movimiento_habilitado: status.liberacion_normal,
          banco_vehiculo: status.banco_configurado ? status.id_vehiculo : null,
          movimientos_fisicos: status.movimientos_fisicos,
          continuo_configurado: status.continuo_configurado,
          movimientos_continuos_configurados: status.movimientos_continuos_configurados,
          movimientos_continuos: status.movimientos_continuos,
        };
      }
      presenceRevision += 1;
      applyDevicePresence(deviceControl.conectado);
    }
  } catch {
    if (channel === socket) {
      deviceControl = undefined;
      if (armed || arming) void emergencyStop('El servidor dejó de confirmar el estado físico.');
    }
  } finally {
    if (deviceControlRequest === socket) deviceControlRequest = undefined;
    if (channel === socket) refreshControls();
  }
}

async function connectControl() {
  if (!eligible() || channel) return;
  const current = ++connectionEpoch;
  const id = selected.id_vehiculo;
  const retry = () => {
    if (current !== connectionEpoch || controlRetryAttempts >= 5 || !eligible()) return;
    const delay = 1000 * 2 ** controlRetryAttempts++;
    controlRetryTimer = setTimeout(() => {
      if (current === connectionEpoch) void connectControl();
    }, delay);
  };
  try {
    const socket = controlChannel(id, status => {
      if (channel !== socket) return;
      update({ result: status });
      if (status !== 'Conectado') {
        if (status === 'Desconectado') {
          channel = undefined;
          deviceControl = undefined;
          commands = new Map();
          bank.reset();
          clearTimeout(physicalDeadline);
          disarm();
          if (!virtualMode && !preview) deactivateMethod();
          retry();
        } else if (armed) {
          void emergencyStop();
          deactivateMethod();
        }
        return;
      }
      controlRetryAttempts = 0;
      void refreshDeviceControl();
      refreshControls();
      Promise.all([socket.catalog(), api.commands(id)]).then(([result, rest]) => {
        if (channel !== socket) return;
        if (result.mapa_fisico !== PHYSICAL_MAP || !Array.isArray(result.comandos) || !Array.isArray(rest)) throw new Error('Catálogo de control no disponible.');
        const remoteCatalog = result.comandos.map(item => ({
          id: Number(item.id_comando), code: Number(item.codigo), stored: Number(item.codigo_catalogo),
        }));
        const activeCatalog = rest.filter(item => Number(item.activo) === 1);
        commands = new Map(remoteCatalog.filter(({ id: commandId, code, stored }) =>
          isPhysicalCode(code) && Number.isSafeInteger(commandId) && commandId > 0 &&
          remoteCatalog.filter(item => item.code === code).length === 1 &&
          activeCatalog.some(item => Number(item.id_comando) === commandId && Number(item.codigo) === stored)
        ).map(({ code, id: commandId }) => [code, commandId]));
        controlRetryAttempts = 0;
        update({ result: 'Catálogo WSS · ' + commands.size + ' comandos' });
        refreshControls();
      }).catch(error => {
        if (channel !== socket) return;
        commands = new Map();
        update({ result: error.message });
        refreshControls();
      });
    });
    channel = socket;
  } catch (error) {
    if (current !== connectionEpoch) return;
    if (error.status === 401) expireSession();
    else if (error.status === 403) void verifyAccess(true);
    else retry();
    update({ result: error.message });
  }
}

async function sendPhysical(code, socket, commandId, csrf, bankStopId, modality, onReceipt) {
  const current = connectionEpoch;
  const sequence = physicalSequence;
  const stillCurrent = () => current === connectionEpoch && socket === channel && sequence === physicalSequence;
  const report = text => { if (stillCurrent()) update({ result: text }); };
  report('Solicitud WSS · ' + physicalLabel(code));
  try {
    let result;
    if (code === 9) result = await socket.stop(csrf, undefined, modality);
    else if (bankStopId) result = await socket.bankPulse(code, bankStopId, csrf);
    else {
      const authorization = operationSession.orderId();
      if (!authorization) return false;
      result = await socket.order(commandId, authorization, csrf, undefined, modality);
    }
    const id = result.id;
    if (id && stillCurrent()) onReceipt?.(id);
    report(result.estado ?? 'Respuesta WSS recibida');
    for (let attempt = 0; id && ['ACEPTADO', 'ENVIADO'].includes(result.estado) && attempt < 15; attempt++) {
      await pause(220);
      if (!stillCurrent()) return false;
      result = await socket.status(id);
      report(result.estado);
    }
    if (id && result.id === id && result.estado === 'CONFIRMADO' && result.confirmado === true) {
      if (!stillCurrent()) return false;
      if (code === 9) bank.confirm(id);
      if (isAccessoryCode(code)) recordPhysicalAccessory(code);
      void refreshMonitor();
      return true;
    }
    report('Sin confirmación del dispositivo · ' + (result.estado ?? 'sin estado'));
  } catch (error) {
    report(error.message);
  }
  return false;
}

function issueStop(force = false, modality) {
  interruptDemo();
  endContinuousInput();
  cancelDemoPreview();
  // El gemelo físico solo reproduce pulsos ya ejecutados y confirmados.
  // DETENER corta el hardware sin borrar una confirmación que acaba de llegar.
  if (virtualMode) twin?.stop();
  clearTimeout(physicalDeadline);
  if (stopOrder) return stopOrder;
  if ((!physicalNeedsStop && !force) || !stopAvailable()) return Promise.resolve(false);
  bank.reset();
  update({ requested: labels[9] });
  const connection = connectionEpoch;
  physicalNeedsStop = false;
  physicalSequence += 1;
  stopOrder = sendPhysical(9, channel, undefined, user.csrf, undefined, modality).then(confirmed => {
    if (!confirmed && connection === connectionEpoch) {
      physicalNeedsStop = true;
      disarm();
    }
    return confirmed;
  }).finally(() => {
    stopOrder = undefined;
    refreshControls();
  });
  refreshControls();
  return stopOrder;
}

function requestStop(force = true, modality) {
  return issueStop(force, modality);
}

function emergencyStop(reason) {
  if (reason && (armed || arming)) {
    lastSafetyStop = reason;
    console.info('[Vehículo IoT] Desarmado:', reason);
  }
  const result = requestStop(armed || arming);
  disarm();
  return result;
}

function dispatch(origin, key, { held = false } = {}) {
  if (origin !== method || transition || switchingMethod || lockedSession || document.hidden ||
      navigation.current !== 'control') return false;
  if (virtualMode && Object.hasOwn(accessoryLabels, key)) return playVirtualAccessory(origin, key);
  const code = commandFor(origin, key);
  if (!code) return false;
  if (virtualMode) return playVirtual(code, origin);
  if (code === 9) {
    if (!stopAvailable()) return false;
    void requestStop(true, origin);
    disarm();
    return true;
  }
  if (preview || demoRun || !isPhysicalCode(code)) return false;
  if (!hasVerifiedSafetyContract(releaseConfiguration)) {
    if (activeOrder || stopOrder || physicalNeedsStop ||
        !bank.select(code)) return false;

    update({
      requested: physicalLabel(code),
      result: 'Seleccionado para banco. Confirma el pulso manualmente.'
    });

    return true;
  }
  if (requiresContinuous(code)) {
    if (!canUseContinuous(code)) {
      update({ requested: physicalLabel(code), result: 'El ESP8266 aún no anunció control continuo' });
      return false;
    }
    return startContinuousInput(code, origin, origin === 'voice' && !held ? 500 : undefined);
  }
  return Boolean(dispatchMovement(code, origin));
}

function commandFor(origin, key) {
  return commandKeys[origin]?.[key] ?? accessoryCodes[key];
}

function requiresContinuous(code) {
  return Number(selected?.id_vehiculo) === 1 && releaseConfiguration?.continuo_configurado === true &&
    releaseConfiguration.movimientos_continuos_configurados?.includes(code);
}

function canUseContinuous(code) {
  return Number(selected?.id_vehiculo) === 1 && releaseConfiguration?.movimientos_continuos?.includes(code);
}

function physicalCodeAllowed(code) {
  const allowed = releaseConfiguration?.movimientos_fisicos;
  return hasCabinMapping() && Array.isArray(allowed) && allowed.includes(code) &&
    (isAccessoryCode(code) || (requiresContinuous(code) ? canUseContinuous(code) :
      deviceControl?.pulsos_fisicos?.includes(code)));
}

function settleContinuousInput(input, safeToContinue) {
  if (input !== continuousInput) return;
  clearTimeout(input.finishTimeout);
  clearInterval(input.renewal);
  clearTimeout(input.duration);
  continuousInput = undefined;
  const queued = queuedHold;
  queuedHold = undefined;
  if (safeToContinue && queued && method === queued.origin && navigation.current === 'control' && canUseContinuous(queued.code)) {
    startContinuousInput(queued.code, queued.origin);
  }
  refreshControls();
}

function endContinuousInput() {
  const input = continuousInput;
  if (!input || input.ending) return;
  input.ending = true;
  clearInterval(input.renewal);
  clearTimeout(input.duration);
  void input.socket.endContinuous(input.id, input.csrf).then(result => {
    if (result.id === input.id && result.sin_inicio === true) settleContinuousInput(input, true);
  }).catch(() => {
    // El ESP8266 también deja vencer su autorización si falla este envío.
    if (input === continuousInput && armed) void emergencyStop();
  });
  input.finishTimeout = setTimeout(() => {
    if (input !== continuousInput) return;
    continuousInput = undefined;
    if (armed) void emergencyStop();
    refreshControls();
  }, 1800);
}

function startContinuousInput(code, modality, duration) {
  const authorization = operationSession.orderId();
  if (continuousInput || activeOrder || stopOrder || physicalNeedsStop ||
      !armed || !ready() || !authorization || !commands.has(code) || !physicalCodeAllowed(code)) return false;
  const input = continuousInput = { code, id: crypto.randomUUID(), socket: channel, csrf: user.csrf, ending: false };
  update({ requested: physicalLabel(code), result: 'Esperando confirmación del ESP8266' });

  const renew = () => {
    if (input !== continuousInput || input.ending) return;
    if (!armed || !ready() || operationSession.orderId() !== authorization) {
      endContinuousInput();
      return;
    }
    // Preserve the send cadence even when a previous response is delayed.
    if ((input.pendingRenewals ?? 0) >= 2) return;
    input.pendingRenewals = (input.pendingRenewals ?? 0) + 1;
    void input.socket.renewContinuous(input.id, authorization, input.csrf).then(result => {
      if (result.tipo !== 'movimiento_renovado' || result.id !== input.id) throw new Error('Renovación física inválida');
    }).catch(() => {
      if (input === continuousInput && !input.ending) void emergencyStop();
    }).finally(() => { input.pendingRenewals -= 1; });
  };
  const startedAt = performance.now();
  void input.socket.startContinuous(input.id, commands.get(code), authorization, input.csrf, modality)
    .then(result => {
      if (result.tipo !== 'movimiento_iniciado' || result.id !== input.id) throw new Error('Inicio físico inválido');
      if (!input.ending && input === continuousInput) {
        input.renewal = setTimeout(() => {
          if (input.ending || input !== continuousInput) return;
          input.renewal = setInterval(renew, 250);
          renew();
        }, Math.max(0, 250 - (performance.now() - startedAt)));
      }
    })
    .catch(error => {
      if (input !== continuousInput) return;
      clearTimeout(input.duration);
      clearTimeout(input.finishTimeout);
      continuousInput = undefined;
      // La solicitud pudo llegar aunque su respuesta se haya perdido.
      void emergencyStop(error.message);
      update({ result: error.message });
      refreshControls();
    });
  if (duration) input.duration = setTimeout(endContinuousInput, duration);
  return true;
}

function dispatchMovement(code, modality) {

  if (continuousInput || physicalNeedsStop || activeOrder || stopOrder) {
    update({ result: 'Orden en curso. Espera DETENER antes de otro movimiento.' });
    return false;
  }
  if (!armed || !operationSession.valid() || !ready() || !commands.has(code) || !physicalCodeAllowed(code) ||
      performance.now() - lastSend < movementIntervalMs) {
    update({ result: 'Orden bloqueada. Verifica la habilitación y el catálogo.' });
    return false;
  }
  lastSend = performance.now();
  physicalNeedsStop = true;
  update({ requested: physicalLabel(code) });
  const connection = connectionEpoch;
  const sequence = ++physicalSequence;
  clearTimeout(physicalDeadline);
  physicalDeadline = setTimeout(() => {
    if (connection === connectionEpoch && armed) {
      void emergencyStop();
    }
  }, physicalAckTimeoutMs);
  activeOrder = sendPhysical(
    code, channel, commands.get(code), user.csrf, undefined, modality
  ).then(confirmed => {

    if (sequence !== physicalSequence ||
        connection !== connectionEpoch) return false;

    if (!confirmed ||
        !armed ||
        !operationSession.valid()) {
      void emergencyStop();
      return false;
    }

    clearTimeout(physicalDeadline);
    physicalNeedsStop = false;

    update({
      result: isAccessoryCode(code) ? 'Accesorio confirmado por el ESP8266.' : 'Pulso confirmado. Dispositivo en reposo.'
    });
    return true;

  }).finally(() => {
    activeOrder = undefined;
    refreshControls();
  });
  return activeOrder;
}

function createBridge(name) {
  return {
    dispatch: key => dispatch(name, key),
    canHold: key => !virtualMode && canUseContinuous(commandFor(name, key)),
    hold(key) {
      if (virtualMode || name !== method || switchingMethod || transition || lockedSession ||
          document.hidden || navigation.current !== 'control') return false;
      const code = commandFor(name, key);
      if (continuousInput) {
        if (code === continuousInput.code && !continuousInput.ending) return true;
        queuedHold = armed && ready() && !stopOrder && !demoRun && commands.has(code) &&
          physicalCodeAllowed(code) && canUseContinuous(code) ? { code, origin: name } : undefined;
        endContinuousInput();
        return Boolean(queuedHold);
      }
      return canUseContinuous(code) && dispatch(name, key, { held: true });
    },
    isVirtual: () => virtualMode,
    hasCabinMapping,
    hasTrackTurnMapping,
    accessoryState: () => ({ ...(virtualMode ? virtualAccessories : physicalAccessories) }),
    openDemos: () => navigation.go('demos'),
    canPropose(key) {
      if (method !== name || preview || transition ||
          switchingMethod || lockedSession ||
          document.hidden ||
          navigation.current !== 'control') return false;

      if (virtualMode) return Boolean(commandFor(name, key));
      const code = commandFor(name, key);

      if (!hasVerifiedSafetyContract(releaseConfiguration)) {
        if (code === 9) return stopAvailable();
        return isPhysicalMovement(code) &&
          !activeOrder && !stopOrder &&
          !physicalNeedsStop && bank.canSelect();
      }

      if (code === 9) return stopAvailable();

      return !demoRun && armed &&
        operationSession.valid() &&
        ready() &&
        !continuousInput &&
        !activeOrder &&
        !stopOrder &&
        !physicalNeedsStop &&
        commands.has(code) && physicalCodeAllowed(code);
    },
    stop: () => {
      if (method !== name || switchingMethod) return;
      if (virtualMode) {
        stopVirtual(name);
        return;
      }

      queuedHold = undefined;
      if (continuousInput) {
        endContinuousInput();
      } else if (physicalNeedsStop) {
        void emergencyStop();
      } else {
        void requestStop(false);
      }
    },
  };
}

async function showMethod(next) {
  if (method !== next) {
    if (virtualMode) stopVirtual();
    else void emergencyStop();
    deactivateMethod();
  }
  method = next;
  $('practice-error').hidden = true;
  for (const tab of document.querySelectorAll('[data-method]')) {
    const active = tab.dataset.method === next;
    tab.setAttribute('aria-pressed', String(active));
    $('panel-' + tab.dataset.method).hidden = !active;
  }
  const panel = $('panel-' + next);
  if (!mounted.has(next) && !panel.dataset.loading) {
    panel.dataset.loading = 'true';
    try {
      const app = await mountPractice(next, panel, createBridge(next));
      mounted.set(next, app);
      app.update?.(telemetry);
    } catch (error) {
      console.error(error);
      if (method === next) {
        $('practice-error').textContent = 'No se pudo cargar el panel. Selecciona el método para volver a intentarlo.';
        $('practice-error').hidden = false;
      }
    } finally {
      delete panel.dataset.loading;
    }
  }
  update({});
}

async function selectUnit(unit) {
  const previous = ++epoch;
  transition = true;
  const change = ++changeEpoch;
  refreshControls();
  await emergencyStop();
  if (previous !== epoch || change !== changeEpoch) return;
  if (virtualMode) stopVirtual();
  deactivateMethod();
  clearDemoSelection();
  closeControl();
  closeMonitoring();
  resources.clear();
  selected = unit;
  monitorForbidden = false;
  if (user?.rol === 'ADMINISTRADOR') dashboard.unitChanged();
  historicId = null;
  deviceReady = false;
  refreshQueued = false;
  update({ unit: unit?.nombre ?? '—', requested: '—', confirmed: '—', result: '—',
    wss: unit ? 'Reconectando' : 'Desconectado' });
  setHardware('Sin verificar');
  $('twin-unit').textContent = unit?.nombre ?? 'Sin unidad seleccionada';
  $('updated').textContent = 'Sin consulta';
  $('reported').textContent = '—';
  $('physical-stop-result').hidden = true;
  $('empty').textContent = 'Sin registros consultados';
  rows('history', [], []);
  twin?.resetPose();
  transition = false;
  refreshControls();
  if (unit) {
    void refreshMonitor();
    monitor(epoch);
    monitorTimer = setInterval(async () => {
      if (await verifyAccess() && previous === epoch) void refreshMonitor();
      void health();
    }, 12000);
    void connectControl();
    void resources.demos();
  }
}

async function loadUnits() {
  const data = await api.vehicles();
  if (lockedSession || !user) return;
  const id = selected?.id_vehiculo;
  putUnits(data);
  if (user.rol === 'ADMINISTRADOR') {
    rows('inventory', data, ['id_vehiculo', 'nombre', 'modelo', 'microcontrolador']);
    void dashboard.summary(data);
  }
  const unit = data.find(item => item.id_vehiculo === id) ?? data[0];
  if (unit) $('unit').value = unit.id_vehiculo;
  if (selected && unit && String(selected.id_vehiculo) === String(unit.id_vehiculo)) {
    selected = unit;
    return;
  }
  await selectUnit(unit);
}

let units = [];
function putUnits(data) {
  if (!Array.isArray(data)) throw new Error('La API no devolvió una lista de unidades.');
  units = data;
  renderCards($('my-vehicles'), data, 'Tu cuenta todavía no tiene unidades disponibles.', {
    onOperate(unit, target) {
      $('unit').value = unit.id_vehiculo;
      if (String(selected?.id_vehiculo) !== String(unit.id_vehiculo)) void selectUnit(unit);
      navigation.go(target);
    },
  });
  $('unit').replaceChildren(...data.map(unit => new Option(unit.nombre, unit.id_vehiculo)));
  refreshControls();
}

function setHardware(status) {
  $('hardware-status').textContent = status;
  $('hardware-status').dataset.tone = status === 'Conectado según backend' ? 'ok' : 'neutral';
  $('connected').textContent = status;
}

function applyDevicePresence(connected) {
  deviceReady = [1, '1', true].includes(connected);
  if (!deviceReady) {
    physicalAccessories.luz = physicalAccessories.sonido = null;
    syncVirtualAccessories();
    bank.reset();
    if (!virtualMode && !preview) {
      mounted.get('voice')?.invalidate?.();
    }
    if (armed || arming) void emergencyStop();
  }
  setHardware(deviceReady ? 'Conectado según backend' :
    [0, '0', false].includes(connected) ? 'Desconectado' : 'Sin verificar');
}

const navigation = mountNavigation({
  onLeaveControl: suspend,
  onPage: page => { if (page === 'control') refreshControls(); },
});

function showPublicCatalog() {
  navigation.show(null, 'catalog');
  $('identity').textContent = 'Catálogo público';
  void health();
  void loadCatalog();
}

async function startSession(profile) {
  user = profile;
  $('identity').textContent = [user.nombre, user.rol].filter(Boolean).join(' · ');
  $('logout').hidden = false;
  $('demos-title').textContent = user.rol === 'ADMINISTRADOR' ? 'Demostraciones comerciales' : 'Mis demostraciones';
  navigation.show(user.rol, user.rol === 'ADMINISTRADOR' ? 'administration' : 'vehicles');
  $('home-message').textContent = 'Selecciona una unidad para consultar su estado y sus demostraciones.';
  refreshControls();
  void showMethod('manual');
  void loadCatalog();
  void health();
  try {
    const configuration = await api.mode().catch(() => null);
    releaseConfiguration = configuration;
    serverAllowsReal = configuration?.modo === 'wss';
    setVirtualMode(!configuration?.control_habilitado ||
      (!hasVerifiedSafetyContract(configuration) && !hasBankContract(configuration)));
    await loadUnits();
  } catch (error) {
    if (error.status === 401) expireSession();
    else $('empty').textContent = error.message;
  }
}

for (const tab of document.querySelectorAll('[data-method]')) {
  tab.addEventListener('click', () => { void showMethod(tab.dataset.method); });
}
$('unit').addEventListener('change', () => {
  void selectUnit(units.find(unit => String(unit.id_vehiculo) === $('unit').value));
});
$('arm').addEventListener('click', async () => {
  if (armed || arming) {
    deactivateMethod();
    return void emergencyStop();
  }
  if (!ready() || checkingAccess || transition) return;
  const current = connectionEpoch;
  if (!await verifyAccess() || current !== connectionEpoch || !ready() || transition) return;
  const id = selected.id_vehiculo;
  const requestedPresence = presenceRevision;
  try {
    const [configuration, state] = await Promise.all([api.mode(), api.state(id)]);
    if (current !== connectionEpoch || transition) return;
    releaseConfiguration = configuration;
    serverAllowsReal = configuration?.modo === 'wss';
    if (requestedPresence === presenceRevision) applyDevicePresence(state?.conectado);
    refreshControls();
    if (!ready()) return;
  } catch (error) {
    if (current !== connectionEpoch) return;
    if (error.status === 401) expireSession();
    else if (error.status === 403) void verifyAccess(true);
    else notice('No se pudo verificar el estado actual de la unidad.');
    return;
  }
  if (!navigator.locks) {
    notice('El navegador no permite reservar el control de esta unidad.');
    return;
  }
  void navigator.locks.request('vehiculo-iot-control-' + id, { ifAvailable: true }, lock => {
    if (!lock) return notice('Otra pestaña tiene el control de esta unidad.');
    if (current !== connectionEpoch || !ready() || armed || arming || transition) return;
    return new Promise(resolve => {
      releaseLock = resolve;
      arming = true;
      armingStatus = 'Confirmando parada inicial...';
      const attempt = ++armAttempt;
      lastSafetyStop = undefined;

      const socket = channel;
      const csrf = user.csrf;

      refreshControls();

      void (async () => {
        try {
          notice(armingStatus);

          const stopped = await requestStop(true);

          if (attempt !== armAttempt) return;
          if (!stopped || !arming ||
              current !== connectionEpoch ||
              socket !== channel || !ready()) {
            throw new Error('No se confirmó la parada inicial.');
          }

          let authorizationError;
          const authorized = await operationSession.start(socket, csrf, message => {
            if (attempt !== armAttempt) return;
            authorizationError = message;
            armingStatus = message;
            notice(message);
          });

          if (attempt !== armAttempt) return;

          if (!authorized || !arming ||
              current !== connectionEpoch ||
              socket !== channel || !ready() ||
              !operationSession.valid()) {
            throw new Error(authorizationError || 'Autorización no completada.');
          }

          arming = false;
          armed = true;

          refreshControls();

          notice('Control autorizado temporalmente.');

        } catch (error) {
          if (attempt !== armAttempt) return;
          lastSafetyStop = error.message;
          disarm();
          notice(error.message);
        }
      })();
    });
  });
});
async function stopDeviceFromPanel() {
  if (transition || !deviceReady || !stopAvailable() || stopOrder) return;
  const generation = epoch;
  const status = $('physical-stop-result');
  status.hidden = false;
  status.textContent = 'Solicitando DETENER al ESP8266…';
  if (virtualMode) stopVirtual();
  const pending = requestStop(true, 'manual');
  deactivateMethod();
  disarm();
  const confirmed = await pending;
  if (generation !== epoch || lockedSession) return;
  status.textContent = confirmed ? 'DETENER confirmado por ESP8266.' : 'DETENER sin confirmación del ESP8266.';
}

$('physical-stop').addEventListener('click', stopDeviceFromPanel);
$('stop').addEventListener('click', () => {
  if (virtualMode || preview) {
    cancelDemoPreview('Simulación detenida');
    stopVirtual(method);
    return;
  }
  void stopDeviceFromPanel();
});
$('virtual-mode').addEventListener('click', async () => {
  if ($('virtual-mode').disabled) return;
  if (!virtualMode || !user) {
    setVirtualMode(!virtualMode);
    return;
  }
  const current = epoch;
  const configuration = await api.mode().catch(() => null);
  if (lockedSession || current !== epoch || !virtualMode || $('virtual-mode').disabled) return;
  if (configuration) {
    releaseConfiguration = configuration;
    serverAllowsReal = configuration.modo === 'wss';
  }
  setVirtualMode(false);
  if (eligible() && !channel?.isReady()) void connectControl();
});

function setVirtualMode(enabled) {
  if (enabled === virtualMode) return;
  cancelDemoPreview();
  deactivateMethod();
  bank.reset();
  virtualMode = enabled;
  stopPhysicalReplay();
  virtualAccessories.luz = virtualAccessories.sonido = false;
  syncVirtualAccessories();
  stopVirtual();
  twin?.resetPose();
  $('pose').textContent = virtualMode ? 'Demostración virtual · sin hardware' : 'Pose estimada';
  if (virtualMode && navigation.current === 'control') void loadTwin();
  else $('preview-status').textContent = '';
  refreshControls();
}
$('presentation-demo').addEventListener('click', () => {
  const demonstration = [1, 3, 5, 7, 8, 6, 9].map(code => ({ code, duration: code === 9 ? 0 : 720, pause: 180 }));
  if (!previewDemo('Secuencia virtual de presentación', demonstration)) {
    $('demo-result').textContent = 'Detén la operación física antes de iniciar la vista previa.';
  }
});
$('reset-pose').addEventListener('click', () => twin?.resetView());
$('cancel-preview').addEventListener('click', () => cancelDemoPreview('Vista previa cancelada'));
$('run-demo').addEventListener('click', () => void runPhysicalDemo());
$('logout').addEventListener('click', async () => {
  if (transition) return;
  const change = ++changeEpoch;
  transition = true;
  refreshControls();
  await emergencyStop();
  if (change !== changeEpoch) return;
  deactivateMethod();
  closeControl();
  try {
    await api.logout();
    lockedSession = true;
    epoch += 1;
    closeMonitoring();
    resources.clear();
    location.replace('./');
  } catch (error) {
    if (error.status === 401) return expireSession();
    transition = false;
    refreshControls();
    notice(error.message);
  }
});

function suspend(reason) {
  if (virtualMode || preview) {
    cancelDemoPreview();
    stopVirtual();
  } else void emergencyStop(reason);
  deactivateMethod();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspend("Control desarmado: la pestaña quedó oculta.");
  else void verifyAccess().then(allowed => { if (allowed) void refreshMonitor(); });
});
window.addEventListener('blur', () => {
  if (armed || arming || preview || virtualMode) suspend('Control desarmado: el panel perdió el foco.');
});
window.addEventListener('focus', refreshControls);
window.addEventListener('offline', () => suspend('Control desarmado: se perdió la conexión a Internet.'));
window.addEventListener('pagehide', event => {
  suspend('Control desarmado: se abandonó la página.');
  if (event.persisted) return;
  closeMonitoring();
  twin?.dispose();
});

let twinLoading;
function loadTwin() {
  twinLoading ??= import('./gemelo-digital/twin-motion.js?v=diana-continuo').then(module => {
    twin = module.mountTwin($('scene'));
    $('fallback').hidden = true;
    syncVirtualAccessories();
  }).catch(error => {
    console.warn(error.message);
    $('pose').textContent = 'Vista de referencia · WebGL no disponible';
  });
  return twinLoading;
}

function recordPhysicalAccessory(code) {
  const [key, state] = accessoryReports[code];
  physicalAccessories[key] = state;
  syncVirtualAccessories();
}

function syncVirtualAccessories() {
  twin?.setLights?.((virtualMode ? virtualAccessories.luz : physicalAccessories.luz) === true);
  const status = state => state === null ? 'sin confirmación actual' : state ? 'encendida' : 'apagada';
  $('twin-accessories').textContent = virtualMode ?
    (virtualAccessories.luz ? 'Luz encendida' : 'Luz apagada') + ' · ' +
    (virtualAccessories.sonido ? 'Música encendida' : 'Música apagada') :
    'Luz ' + status(physicalAccessories.luz) + ' · Música ' + status(physicalAccessories.sonido);
}

function playVirtualAccessory(modality, key) {
  if (!virtualMode || preview) return false;
  const [action, accessory] = key.split(' ');
  const enabled = action === 'encender';
  if (virtualAccessories[accessory] === enabled) return true;
  virtualAccessories[accessory] = enabled;
  syncVirtualAccessories();
  recordVirtual(key, modality);
  update({});
  return true;
}

function stopVirtual(modality, explicit = false) {
  virtualSequence += 1;
  twin?.stop();
  if (twin && modality && (virtualMovement || explicit)) recordVirtual(9, modality);
  virtualMovement = false;
  if (virtualMode) $('preview-status').textContent = 'Simulación · DETENER';
}

function playVirtual(code, modality) {
  if (!virtualLabels[code] || preview) return false;
  if (code === 9) {
    stopVirtual(modality, true);
    return true;
  }
  const sequence = ++virtualSequence;
  $('preview-status').textContent = 'Simulación · ' + virtualLabels[code];
  void loadTwin().then(() => {
    if (!virtualMode || preview || sequence !== virtualSequence) return;
    if (!twin) {
      $('preview-status').textContent = 'Simulación no disponible: el navegador no pudo abrir el modelo 3D.';
      return;
    }
    twin.move(code, 650);
    virtualMovement = true;
    recordVirtual(code, modality);
  });
  return true;
}

function cancelDemoPreview(message = 'Vista previa cancelada') {
  if (!preview) return;
  clearTimeout(preview.timer);
  preview = undefined;
  twin?.resetPose();
  syncVirtualAccessories();
  $('pose').textContent = virtualMode ? 'Demostración virtual · sin hardware' : twin ? 'Pose estimada' : 'Vista de referencia';
  $('preview-status').textContent = message;
  $('cancel-preview').hidden = true;
  refreshControls();
}

function previewDemo(name, steps) {
  if (armed || arming || activeOrder || stopOrder || physicalNeedsStop || transition || bank.inProgress() ||
      !user || document.hidden) return false;
  cancelDemoPreview();
  deactivateMethod();
  bank.reset();
  const session = { timer: undefined, index: 0 };
  preview = session;
  navigation.go('control');
  $('pose').textContent = 'Vista previa · simulación';
  $('preview-status').textContent = name + ' · Cargando gemelo…';
  $('cancel-preview').hidden = false;
  refreshControls();
  void loadTwin().then(() => {
    if (preview !== session) return;
    if (!twin) {
      cancelDemoPreview('Vista previa no disponible en este navegador');
      return;
    }
    twin.resetPose();
    function next() {
      if (preview !== session) return;
      const step = steps[session.index++];
      if (!step) {
        cancelDemoPreview('Vista previa finalizada');
        return;
      }
      $('preview-status').textContent = name + ' · ' + session.index + '/' + steps.length + ' · ' + virtualLabels[step.code];
      twin.move(step.code, step.duration);
      recordVirtual(step.code, 'demo');
      session.timer = setTimeout(next, step.duration + step.pause);
    }
    next();
  });
  return true;
}

function clearDemoSelection() {
  selectedDemo = undefined;
  $('physical-demo').hidden = true;
}

function interruptDemo() {
  if (!demoRun) return;
  demoRun.abort();
  demoRun = undefined;
  $('physical-demo-status').textContent = 'Demo interrumpida';
}

function preparePhysicalDemo(name, unit, steps) {
  if (!eligible() || !hasVerifiedSafetyContract(releaseConfiguration) ||
      Number(selected.id_vehiculo) !== Number(unit) || armed || arming || demoRun) return false;
  selectedDemo = { unit, steps };
  $('physical-demo-name').textContent = name;
  $('physical-demo-status').textContent = 'Habilita la sesión de control antes de iniciar.';
  $('physical-demo').hidden = false;
  navigation.go('control');
  refreshControls();
  return true;
}

function playStoredDemo(name, unit, steps) {
  const compatible = steps.some(step => step.code !== 9) && steps.every((step, index) =>
    step.code === 9 ? index === steps.length - 1 : step.duration === physicalPulseMs);
  if (!virtualMode && compatible && !demoRun && operationSession.valid() && armed &&
      !activeOrder && !stopOrder && !physicalNeedsStop && ready() && navigation.current === 'control' &&
      Number(selected?.id_vehiculo) === Number(unit) &&
      steps.every(({ code, commandId }) => commands.get(code) === commandId)) {
    selectedDemo = { unit, steps };
    $('physical-demo').hidden = false;
    $('physical-demo-name').textContent = name;
    void runPhysicalDemo();
    return true;
  }
  return previewDemo(name, steps);
}
function readyForDemo() {
  return selectedDemo && Number(selected?.id_vehiculo) === Number(selectedDemo.unit) &&
    !continuousInput && !activeOrder && !stopOrder && !physicalNeedsStop && !transition && !switchingMethod &&
    navigation.current === 'control' && armed && operationSession.valid() && ready() &&
    selectedDemo.steps.every(({ code, commandId }) => commands.get(code) === commandId);
}

function waitBetweenSteps(ms, signal) {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    function stopWaiting() {
      clearTimeout(timer);
      signal.removeEventListener('abort', stopWaiting);
      resolve();
    }
    const timer = setTimeout(stopWaiting, ms);
    signal.addEventListener('abort', stopWaiting, { once: true });
  });
}

async function runPhysicalDemo() {
  if (demoRun || !readyForDemo()) return;
  const { steps } = selectedDemo;
  const session = new AbortController();
  deactivateMethod();
  if (!readyForDemo()) return;
  demoRun = session;
  refreshControls();
  const status = $('physical-demo-status');
  const wait = lastSend + movementIntervalMs - performance.now();
  if (wait > 0) await waitBetweenSteps(wait, session.signal);
  for (const [index, step] of steps.entries()) {
    if (demoRun !== session) return;
    if (!readyForDemo()) {
      void emergencyStop();
      return;
    }
    if (step.code === 9) break;
    status.textContent = 'Paso ' + (index + 1) + '/' + steps.length + ' · ' + physicalLabel(step.code);
    if (requiresContinuous(step.code)) {
      if (!canUseContinuous(step.code)) {
        status.textContent = 'El ESP8266 aún no anunció control continuo';
        void emergencyStop();
        return;
      }
      const duration = step.configuredDuration ?? step.duration;
      if (!startContinuousInput(step.code, 'demo', duration)) {
        void emergencyStop();
        return;
      }
      const operation = continuousInput;
      await waitBetweenSteps(duration, session.signal);
      if (demoRun !== session) return;
      endContinuousInput();
      const finishBy = performance.now() + 1900;
      while (continuousInput === operation && demoRun === session && performance.now() < finishBy) {
        await waitBetweenSteps(100, session.signal);
      }
      if (demoRun !== session) return;
      if (continuousInput === operation || !armed) {
        void emergencyStop();
        return;
      }
      await waitBetweenSteps(step.pause, session.signal);
    } else {
      const outcome = dispatchMovement(step.code, 'demo');
      if (!outcome || !await outcome) {
        if (demoRun === session) void emergencyStop();
        return;
      }
      const interval = Math.max(movementIntervalMs, step.duration + step.pause);
      await waitBetweenSteps(Math.max(0, lastSend + interval - performance.now()), session.signal);
    }
  }
  if (demoRun !== session) return;
  demoRun = undefined;
  status.textContent = 'Confirmando DETENER…';
  const confirmed = await emergencyStop();
  status.textContent = confirmed ? 'Demo finalizada. DETENER confirmado.' : 'Demo finalizada sin confirmación de DETENER.';
}

const observeTwin = new IntersectionObserver(entries => {
  if (!entries.some(entry => entry.isIntersecting)) return;
  void loadTwin();
  observeTwin.disconnect();
});
observeTwin.observe($('scene'));

mountLogin({ loggedIn: startSession, showCatalog: showPublicCatalog });
if (operationOrigin) {
  void api.me().then(profile => {
    if (!user && $('platform').hidden && ['ADMINISTRADOR', 'USUARIO'].includes(profile?.rol)) {
      return startSession(profile);
    }
  }).catch(() => {});
}
if (globalThis.lucide) globalThis.lucide.createIcons();
else $('icons-script').addEventListener('load', () => globalThis.lucide?.createIcons(), { once: true });
