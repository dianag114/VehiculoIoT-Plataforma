export const API_BASE = 'https://vehiculoo-iot.duckdns.org';
export const WS_BASE = 'wss://vehiculoo-iot.duckdns.org';
export const operationOrigin = location.origin === API_BASE;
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
  control: id => WS_BASE + '/ws/control/' + encodeURIComponent(id),
  monitor: id => WS_BASE + '/ws/monitoreo/' + encodeURIComponent(id),
});
