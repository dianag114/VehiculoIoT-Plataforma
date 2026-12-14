// Candidato Vercel: un solo origen, sin autorización de operación hasta integrar el backend.
export const API_BASE = location.origin;
export const WS_BASE = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
const status = await fetch('/api/migration-status', {cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(5000)})
  .then(r=>r.ok?r.json():null).catch(()=>null);
export const backendIntegrated = status?.privateAccess === true && status?.origin === location.origin;
export const operationOrigin = backendIntegrated && location.protocol === 'https:' && location.hostname.endsWith('.vercel.app');
export const monitoringEnabled = operationOrigin && status?.monitoring === true;
export const websocketEnabled = operationOrigin && status?.websocket === true;
export const bankPulseEnabled = websocketEnabled && status?.bankPulse === true;
export const physicalMotionEnabled = websocketEnabled && status?.physicalMotion === true;
export const endpoints = Object.freeze({
  health: '/health',
  login: '/api/auth/login',
  me: '/api/me',
  logout: '/api/auth/logout',
  catalog: '/api/catalogo',
  vehicles: '/api/vehiculos',
  mode: '/api/control/modo',
  commands: id => '/api/vehiculos/' + encodeURIComponent(id) + '/comandos',
  state: id => '/api/vehiculos/' + encodeURIComponent(id) + '/estado',
  history: id => '/api/vehiculos/' + encodeURIComponent(id) + '/historial?limite=10&fisico=true',
  physicalHistory: (id, before) => '/api/vehiculos/' + encodeURIComponent(id) + '/historial/fisico' +
    (before ? '?' + new URLSearchParams({ antes: before }) : ''),
  control: id => WS_BASE + '/api/ws?channel=control&vehicle=' + encodeURIComponent(id),
  monitor: id => WS_BASE + '/api/ws?channel=monitoreo&vehicle=' + encodeURIComponent(id),
});
