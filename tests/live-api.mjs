import assert from 'node:assert/strict';

const base = 'https://vehiculoo-iot.duckdns.org';
const oldFrontend = 'https://carrito-zeta-nine.vercel.app';

async function expectStatus(path, status, options) {
  const response = await fetch(base + path, { ...options, signal: AbortSignal.timeout(12000) });
  assert.equal(response.status, status, path);
  console.log(response.status, path);
  return response;
}

const health = await (await expectStatus('/health', 200)).json();
assert.equal(health.api, 'disponible');
assert.equal(health.rds, 'conectado');

const spec = await (await expectStatus('/openapi.json', 200)).json();
for (const path of ['/api/auth/login', '/api/auth/logout', '/api/me', '/api/catalogo',
  '/api/vehiculos/{id_vehiculo}/comandos', '/api/vehiculos/{id_vehiculo}/historial']) {
  assert.ok(spec.paths[path], path);
}
console.log('OpenAPI:', Object.keys(spec.paths).length, 'rutas HTTP anunciadas');

await expectStatus('/docs', 200);
const catalog = await (await expectStatus('/api/catalogo', 200)).json();
assert.ok(Array.isArray(catalog.modelos));
console.log('Modelos públicos:', catalog.modelos.length, '| Prueba física:', catalog.prueba_fisica_habilitada);

for (const path of ['/api/me', '/api/vehiculos', '/api/control/modo']) await expectStatus(path, 401);
const access = await fetch(base + '/plataforma/', { signal: AbortSignal.timeout(12000) });
console.log(access.status, '/plataforma/ (informativo)');

if (process.argv.includes('--auth-negative')) {
  const body = JSON.stringify({ email: 'prueba-integracion@example.invalid', password: 'valor-de-prueba-sin-cuenta' });
  for (const [origin, status] of [[oldFrontend, 403], [base, 401]]) {
    const response = await expectStatus('/api/auth/login', status, {
      method: 'POST', body, headers: { Origin: origin, 'Content-Type': 'application/json' },
    });
    console.log(origin, (await response.json()).detail);
  }
}
