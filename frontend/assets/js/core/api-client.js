import { API_BASE, endpoints } from './config.js?v=mandos-20261214';

export async function request(path, {
  method = 'GET', body, signal, csrf, credentials = 'include',
} = {}) {
  const upstream = location.origin === API_BASE;
  const url = new URL(!upstream && path === endpoints.health ? '/backend-health' : path, location.origin);
  if (url.origin !== location.origin) throw new Error('Origen inválido');
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (csrf !== undefined) headers['X-CSRF-Token'] = csrf;
  const timeout = AbortSignal.timeout(10000);
  const response = await fetch(url, {
    method, headers, credentials, cache: 'no-store', redirect: 'error',
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  if (response.status === 204 || response.status === 205) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(typeof data?.detail === 'string' ? data.detail : 'HTTP ' + response.status);
    error.status = response.status;
    throw error;
  }
  if (data === null) throw new Error('Respuesta JSON inválida');
  return data;
}

export const api = Object.freeze({
  health: () => request(endpoints.health, { credentials: 'same-origin' }),
  me: () => request(endpoints.me),
  login: (email, password) => request(endpoints.login, { method: 'POST', body: { email, password } }),
  logout: async () => {
    const { csrf } = await request(endpoints.me);
    return request(endpoints.logout, { method: 'POST', csrf, body: {} });
  },
  catalog: () => request(endpoints.catalog, { credentials: 'same-origin' }),
  vehicles: () => request(endpoints.vehicles),
  commands: id => request(endpoints.commands(id)),
  state: id => request(endpoints.state(id)),
  history: id => request(endpoints.history(id)),
  physicalHistory: (id, before) => request(endpoints.physicalHistory(id, before)),
  mode: () => request(endpoints.mode),
});
