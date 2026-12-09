import { mountDashboard } from './administracion/dashboard.js';
import { readableCommand, readableDate, readableOrigin } from './monitoreo/format.js';
import { api, request } from './core/api-client.js';
import { operationOrigin } from './core/config.js';
import { hasVerifiedSafetyContract } from './core/physical-release.js';
import { monitorChannel, controlChannel } from './core/ws-client.js';
import { commandKeys, labels } from './control/command-catalog.js';
import { mountPractice } from './control/modalities.js';
import { mountResources } from './administracion/resources.js';
import { mountLogin } from './auth/login.js';
import { mountNavigation } from './core/router.js';
import { loadCatalog, renderCards } from './catalogo/catalog.js';

const $ = id => document.getElementById(id);
const mounted = new Map();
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
let channel, commands = new Map(), activeOrder, stopOrder;
let controlRetryTimer;
let controlRetryAttempts = 0;
let armed = false;
let deviceReady = false;
let serverAllowsReal = false;
let lastSend = -Infinity;
let releaseLock;
let physicalDeadline;
let physicalNeedsStop = false;
let physicalSequence = 0;
let transition = false;
let switchingMethod = false;
let lockedSession = false;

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
  mounted.get(method)?.update?.();
}

const notice = message => { $('notice').textContent = message; };
const resources = mountResources({
  selected: () => selected, user: () => user, refresh: loadUnits,
  demoAvailable: () => armed && ready() && !activeOrder && !stopOrder,
  demoStart: id => channel.demoStart(id, user.csrf),
  demoStatus: id => channel.demoStatus(id),
  demoCancel: id => channel.demoCancel(id, user.csrf),
  onDenied(error, unit) {
    if (error.status === 401) expireSession();
    if (error.status === 403 && !lockedSession && unit === selected) void verifyAccess(true);
  },
});

const dashboard = mountDashboard($('admin'), { selected: () => selected, user: () => user });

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

function eligible() {
  return !lockedSession && operationOrigin && serverAllowsReal && selected && ['USUARIO', 'ADMINISTRADOR'].includes(user?.rol) &&
    user.control_habilitado === true && Array.isArray(user.unidades_control) &&
    user.unidades_control.some(id => Number(id) === Number(selected.id_vehiculo));
}

function ready() {
  return hasVerifiedSafetyContract() && eligible() && deviceReady && channel?.isReady() && commands.has(9) &&
    typeof user.csrf === 'string' && Boolean(user.csrf) && !document.hidden;
}

function refreshControls() {
  $('unit').disabled = transition || !units.length;
  $('logout').disabled = transition;
  $('arm').disabled = transition || checkingAccess || (!armed && !ready()) || Boolean(stopOrder);
  $('arm').textContent = armed ? 'Deshabilitar órdenes reales' : 'Habilitar órdenes reales';
  $('arm').dataset.armed = String(armed);
  $('mode-label').textContent = armed ? 'Habilitado' : 'Bloqueado';
  const blockers = [];
  if (!selected) blockers.push('Selecciona una unidad');
  else if (!deviceReady) blockers.push('Comprueba la conexión del dispositivo');
  if (!hasVerifiedSafetyContract()) blockers.push('Falta verificar parada autónoma, caducidad y exclusividad');
  if (selected && deviceReady && !eligible()) blockers.push('La sesión o unidad no autoriza el control');
  else if (selected && deviceReady && !channel?.isReady()) blockers.push('Canal de control sin conexión');
  notice(armed ? 'Control habilitado.' : blockers.length ? blockers.join(' · ') + '.' : 'Control desarmado.');
  $('stop').disabled = !armed && !physicalNeedsStop;
  mounted.get(method)?.update?.();
  resources.updateDemoButtons();
}

function disarm() {
  armed = false;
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

function closeMonitoring() {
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
          (profile.id_usuario != null && user.id_usuario != null && profile.id_usuario !== user.id_usuario)) {
        expireSession();
        return false;
      }
      if ((armed || physicalNeedsStop) && selected && (profile.control_habilitado !== true ||
          !Array.isArray(profile.unidades_control) ||
          !profile.unidades_control.some(id => Number(id) === Number(selected.id_vehiculo)))) {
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

async function refreshMonitor(generation = epoch) {
  if (generation !== epoch || lockedSession || !selected) return;
  if (refreshing === generation) {
    refreshQueued = true;
    return;
  }
  refreshing = generation;
  const id = selected.id_vehiculo;
  try {
    const [state, history] = await Promise.all([api.state(id), api.history(id)]);
    if (generation !== epoch) return;
    deviceReady = [1, '1', true].includes(state.conectado);
    if (!deviceReady && armed) emergencyStop();
    setHardware(deviceReady ? 'Conectado según backend' :
      [0, '0', false].includes(state.conectado) ? 'Desconectado' : 'Sin verificar');
    $('updated').textContent = readableDate(state.fecha_actualizacion);
    rows('history', history.slice(0, 10).map(item => ({
      ...item, comando: readableCommand(item.comando), fecha_hora: readableDate(item.fecha_hora),
      origen: readableOrigin(item.origen),
    })), ['codigo', 'comando', 'fecha_hora', 'origen']);
    $('empty').textContent = history.length ? '' : 'Sin movimientos registrados';
    const acknowledgments = history
      .filter(item => item.origen === 'ESP8266_ACK' && Number.isSafeInteger(Number(item.id_historial)))
      .sort((a, b) => Number(a.id_historial) - Number(b.id_historial));
    const latest = acknowledgments.at(-1);
    if (latest) {
      update({ confirmed: latest.comando ?? labels[latest.codigo] });
      const id = Number(latest.id_historial);
      if (historicId !== null && id > historicId &&
          Number.isInteger(Number(latest.codigo)) && Number(latest.codigo) >= 1 && Number(latest.codigo) <= 9) {
        $('reported').textContent = (latest.comando ?? labels[latest.codigo]) + ' · ESP8266_ACK';
        twin?.move(Number(latest.codigo), Number(latest.codigo) === 9 ? 0 : 200);
      }
      historicId = Math.max(historicId ?? 0, id);
    } else if (historicId === null) {
      historicId = 0;
    }
    refreshControls();
  } catch (error) {
    if (generation !== epoch) return;
    deviceReady = false;
    if (armed) emergencyStop();
    setHardware('Sin verificar');
    $('empty').textContent = error.message;
    if (error.status === 401) {
      expireSession();
      return;
    }
    if (error.status === 403) {
      serverAllowsReal = false;
      twin?.resetPose();
      $('reported').textContent = '—';
      $('updated').textContent = 'Sin acceso';
      rows('history', [], []);
      update({ confirmed: '—', requested: '—', result: 'Acceso revocado', wss: 'Sin acceso' });
      closeMonitoring();
      closeControl();
      resources.clear();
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
  if (generation !== epoch || !selected || !operationOrigin) return;
  let delay = 1000;
  update({ wss: 'Reconectando' });
  const connect = () => {
    if (generation !== epoch || lockedSession || !selected) return;
    update({ wss: 'Reconectando' });
    closeMonitor = monitorChannel(selected.id_vehiculo, event => {
      if (generation !== epoch) return;
      if (event.tipo === 'conexion' || event.tipo === 'historial_actualizado') void refreshMonitor(generation);
      if (event.tipo === 'latido') update({ wss: 'Conectado' });
    }, state => {
      if (generation !== epoch) return;
      update({ wss: state });
      if (state === 'Conectado') delay = 1000;
      if (state === 'Desconectado') {
        reconnectTimer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 15000);
      }
    });
  };
  connect();
}

function closeControl() {
  connectionEpoch += 1;
  clearTimeout(controlRetryTimer);
  controlRetryAttempts = 0;
  clearTimeout(physicalDeadline);
  physicalNeedsStop = false;
  disarm();
  channel?.close();
  channel = undefined;
  commands = new Map();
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
    const rest = await api.commands(id);
    if (current !== connectionEpoch || !eligible()) return;
    const socket = controlChannel(id, status => {
      if (channel !== socket) return;
      update({ result: status });
      if (status !== 'Conectado') {
        if (status === 'Desconectado') {
          channel = undefined;
          commands = new Map();
          clearTimeout(physicalDeadline);
          const controlWasActive = armed || physicalNeedsStop;
          disarm();
          if (controlWasActive) deactivateMethod();
          retry();
        } else if (armed) {
          void emergencyStop();
          deactivateMethod();
        }
        return;
      }
      socket.catalog().then(result => {
        if (channel !== socket) return;
        if (!Array.isArray(result.comandos) || !Array.isArray(rest)) throw new Error('Catálogo de control no disponible.');
        const remoteCatalog = result.comandos
          .filter(item => item != null)
          .map(item => ({ id: Number(item.id_comando), code: item.codigo == null ? null : Number(item.codigo) }));
        const catalog = rest.filter(item => Number(item.activo) === 1)
          .map(item => ({ code: Number(item.codigo), id: Number(item.id_comando) }))
          .filter(item => Number.isInteger(item.code) && item.code >= 1 && item.code <= 9 &&
            Number.isSafeInteger(item.id) && item.id > 0);
        commands = new Map(catalog.filter(item => {
          const matches = remoteCatalog.filter(entry => entry.id === item.id);
          return matches.length === 1 && (matches[0].code === null || matches[0].code === item.code) &&
            catalog.filter(entry => entry.code === item.code || entry.id === item.id).length === 1;
        }).map(item => [item.code, item.id]));
        controlRetryAttempts = 0;
        update({ result: 'Catálogo WSS · ' + commands.size + ' comandos' });
        refreshControls();
      }).catch(error => {
        if (channel !== socket) return;
        channel = undefined;
        commands = new Map();
        socket.close();
        update({ result: error.message });
        refreshControls();
        retry();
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

async function sendPhysical(code, socket, commandId, csrf) {
  const current = connectionEpoch;
  const sequence = physicalSequence;
  const stillCurrent = () => current === connectionEpoch && socket === channel && sequence === physicalSequence;
  const report = text => { if (stillCurrent()) update({ result: text }); };
  report('Solicitud WSS · ' + labels[code]);
  try {
    let result = await socket.order(commandId, csrf);
    const id = result.id;
    report(result.estado ?? 'Respuesta WSS recibida');
    for (let attempt = 0; id && ['ACEPTADO', 'ENVIADO'].includes(result.estado) && attempt < 15; attempt++) {
      await pause(220);
      if (!stillCurrent()) return false;
      result = await socket.status(id);
      report(result.estado);
    }
    if (result.estado === 'CONFIRMADO' && result.confirmado === true) {
      if (stillCurrent()) void refreshMonitor();
      return true;
    }
    report('Sin confirmación del dispositivo · ' + (result.estado ?? 'sin estado'));
  } catch (error) {
    report(error.message);
  }
  return false;
}

function issueStop(force = false) {
  clearTimeout(physicalDeadline);
  if (stopOrder) return stopOrder;
  if ((!physicalNeedsStop && !force) || !armed || !channel?.isReady() || !commands.has(9)) return Promise.resolve(false);
  update({ requested: labels[9] });
  const connection = connectionEpoch;
  physicalNeedsStop = false;
  physicalSequence += 1;
  stopOrder = sendPhysical(9, channel, commands.get(9), user.csrf).then(confirmed => {
    if (!confirmed && connection === connectionEpoch) {
      physicalNeedsStop = true;
      disarm();
    }
    return confirmed;
  }).finally(() => {
    stopOrder = undefined;
    refreshControls();
  });
  return stopOrder;
}

function requestStop(force = true) {
  return issueStop(force);
}

function emergencyStop() {
  const result = requestStop(false);
  disarm();
  return result;
}

function dispatch(origin, key) {
  if (origin !== method || transition || switchingMethod || lockedSession || document.hidden ||
      navigation.current !== 'control') return false;
  const code = commandKeys[origin][key];
  if (!code) return false;
  if (code === 9) {
    void requestStop();
    return true;
  }
  if (physicalNeedsStop || activeOrder || stopOrder) {
    update({ result: 'Orden en curso. Espera DETENER antes de otro movimiento.' });
    return false;
  }
  if (!armed || !ready() || !commands.has(code) || performance.now() - lastSend < 350) {
    update({ result: 'Orden bloqueada. Verifica la habilitación y el catálogo.' });
    return false;
  }
  lastSend = performance.now();
  physicalNeedsStop = true;
  update({ requested: labels[code] });
  const connection = connectionEpoch;
  const sequence = ++physicalSequence;
  clearTimeout(physicalDeadline);
  physicalDeadline = setTimeout(() => {
    if (connection === connectionEpoch && armed) void issueStop();
  }, 750);
  activeOrder = sendPhysical(code, channel, commands.get(code), user.csrf).then(confirmed => {
    if (!confirmed && sequence === physicalSequence && connection === connectionEpoch && armed) void emergencyStop();
  }).finally(() => { activeOrder = undefined; });
  return true;
}

function createBridge(name) {
  return {
    dispatch: key => dispatch(name, key),
    openDemos: () => navigation.go('demos'),
    async interpretVoice(phrase, signal) {
      if (method !== 'voice' || !selected || !user?.csrf || user.rol !== 'USUARIO') {
        throw new Error('Selecciona una unidad autorizada para interpretar con Gemini.');
      }
      const unit = selected;
      const profile = user;
      const path = '/api/vehiculos/' + encodeURIComponent(unit.id_vehiculo) + '/voz/interpretar';
      const data = await request(path, { method: 'POST', body: { frase: phrase }, csrf: profile.csrf, signal });
      return !signal.aborted && method === 'voice' && selected === unit && user?.csrf === profile.csrf
        ? data.propuesta : null;
    },
    canPropose(key) {
      return method === name && armed && ready() && commands.has(commandKeys[name][key]);
    },
    stop: () => { if (method === name && !switchingMethod) void requestStop(); },
  };
}

async function showMethod(next) {
  if (method !== next) {
    void emergencyStop();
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
  $('practice-status').hidden = mounted.has(next);
  if (!mounted.has(next) && !panel.dataset.loading) {
    panel.dataset.loading = 'true';
    try {
      const app = await mountPractice(next, panel, createBridge(next));
      mounted.set(next, app);
      app.update?.();
    } catch (error) {
      console.error(error);
      if (method === next) {
        $('practice-error').textContent = 'No se pudo cargar el panel: ' + error.message +
          '. Selecciona la modalidad para reintentar.';
        $('practice-error').hidden = false;
      }
    } finally {
      delete panel.dataset.loading;
      if (method === next) $('practice-status').hidden = true;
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
  deactivateMethod();
  closeControl();
  closeMonitoring();
  resources.clear();
  selected = unit;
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

const navigation = mountNavigation({ onLeaveControl: suspend });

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
    serverAllowsReal = configuration?.modo === 'wss';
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
  if (armed) return void emergencyStop();
  if (!ready() || checkingAccess || transition) return;
  const current = connectionEpoch;
  if (!await verifyAccess() || current !== connectionEpoch || !ready() || transition) return;
  const id = selected.id_vehiculo;
  try {
    const [configuration, state] = await Promise.all([api.mode(), api.state(id)]);
    if (current !== connectionEpoch || transition) return;
    serverAllowsReal = configuration?.modo === 'wss';
    deviceReady = [1, '1', true].includes(state?.conectado);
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
    if (current !== connectionEpoch || !ready() || armed || transition) return;
    return new Promise(resolve => {
      releaseLock = resolve;
      armed = true;
      refreshControls();
    });
  });
});
$('stop').addEventListener('click', () => {
  void requestStop();
  deactivateMethod();
  disarm();
});
$('reset-pose').addEventListener('click', () => twin?.resetView());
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

function suspend() {
  void emergencyStop();
  deactivateMethod();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspend();
  else void verifyAccess().then(allowed => { if (allowed) void refreshMonitor(); });
});
window.addEventListener('blur', () => {
  if (armed) suspend();
});
window.addEventListener('offline', suspend);
window.addEventListener('pagehide', event => {
  suspend();
  if (event.persisted) return;
  closeMonitoring();
  twin?.dispose();
});

let twinLoading;
const observeTwin = new IntersectionObserver(entries => {
  if (!entries.some(entry => entry.isIntersecting) || twinLoading) return;
  twinLoading = import('./gemelo-digital/twin-motion.js').then(module => {
    twin = module.mountTwin($('scene'));
    $('fallback').hidden = true;
  }).catch(error => {
    console.warn(error.message);
    $('pose').textContent = 'Vista de referencia · WebGL no disponible';
  });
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
globalThis.lucide?.createIcons();
