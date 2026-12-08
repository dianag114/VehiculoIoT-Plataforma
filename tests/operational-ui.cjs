const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { resolve, extname } = require('node:path');
const { chromium } = require('playwright');

// Todo el tráfico de esta prueba se intercepta. Las cuentas y los registros de
// prueba solo existen durante la ejecución y jamás se envían a AWS.
const frontend = resolve(__dirname, '../frontend');
const host = 'https://vehiculoo-iot.duckdns.org';
const fixtureId = 701;
const unitPrefix = '/api/vehiculos/' + fixtureId;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp' };

async function verifyRole(browser, role) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 890 } });
  const errors = [];
  const writes = [];
  const websocketRequests = [];
  let active = true;
  let authReads = 0;
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => {
    websocketRequests.push(socket.url());
    socket.close({ code: 1008, reason: 'Prueba WSS aislada' });
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (url.origin !== host) return route.abort();
    if (path.startsWith('/plataforma/')) {
      const file = resolve(frontend, decodeURIComponent(path.slice('/plataforma/'.length)) || 'index.html');
      if (!file.startsWith(frontend + '/')) return route.abort();
      try {
        return await route.fulfill({ body: await readFile(file), contentType: mime[extname(file)] });
      } catch {
        return route.fulfill({ status: 404, body: '' });
      }
    }
    const json = (status, data) => route.fulfill({ status, contentType: 'application/json', json: data });
    if (route.request().method() !== 'GET') {
      writes.push(path);
      if (path === '/api/auth/logout') {
        assert.equal(route.request().headers()['x-csrf-token'], 'csrf-fixture');
        active = false;
        return json(200, {});
      }
      return json(405, {});
    }
    if (path === '/api/me') {
      authReads += 1;
      return active ? json(200, { rol: role, nombre: 'Cuenta de prueba', csrf: 'csrf-fixture',
        unidades_control: [fixtureId], control_habilitado: true }) : json(401, { detail: 'Sesión vencida' });
    }
    const responses = {
      '/health': { api: 'disponible', rds: 'conectado' },
      '/api/control/modo': { modo: 'REAL' },
      '/api/catalogo': { modelos: [] },
      '/api/vehiculos': [{ id_vehiculo: fixtureId, nombre: 'Unidad de prueba' }],
      [unitPrefix + '/comandos']: [{ id_comando: 90, codigo: 9, activo: 1 }],
      [unitPrefix + '/estado']: { conectado: 1, fecha_actualizacion: new Date().toISOString() },
      [unitPrefix + '/historial']: [{ id_historial: 1, codigo: 9, comando: 'DETENER', origen: 'ESP8266_ACK' }],
      [unitPrefix + '/demos']: [{ id_demo: 11, nombre: 'Registro de prueba' }],
    };
    if (Object.hasOwn(responses, path)) return json(200, responses[path]);
    return json(404, {});
  });

  await page.goto(host + '/plataforma/');
  await page.getByRole('heading', { name: 'Joystick' }).waitFor();
  assert.equal(await page.locator('#identity').textContent(), 'Cuenta de prueba · ' + role);
  assert.equal(await page.locator('#arm').isEnabled(), false);
  assert.equal(await page.locator('#stop').isEnabled(), false);
  assert.equal(await page.locator('#monitor').getAttribute('open'), null);
  await page.locator('#monitor summary').click();
  await page.locator('#history td').first().waitFor();
  assert.ok((await page.locator('#history').textContent()).includes('ESP8266_ACK'));
  assert.equal(await page.getByRole('button', { name: 'Ejecutar DEMO' }).isEnabled(), false);

  await page.waitForFunction(() => document.querySelector('#scene canvas') !== null);
  const initialCanvas = await page.locator('#scene canvas').elementHandle();
  await page.getByRole('button', { name: 'Restablecer vista' }).click();
  for (const [tab, action] of [['Gestos', 'Activar cámara'], ['Giroscopio', 'Activar sensores'], ['Voz', 'Activar micrófono']]) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    await page.getByRole('button', { name: action }).waitFor();
    assert.equal(await initialCanvas.evaluate(canvas => canvas === document.querySelector('#scene canvas')), true);
  }
  assert.equal(await page.locator('#unit').inputValue(), String(fixtureId));
  assert.equal(await page.locator('#scene canvas').count(), 1);

  const admin = page.getByRole('button', { name: 'Administración' });
  assert.equal(await admin.isVisible(), role === 'ADMINISTRADOR');
  if (role === 'ADMINISTRADOR') {
    await admin.click();
    await page.getByRole('heading', { name: 'Administración' }).waitFor();
    assert.ok((await page.locator('#inventory').textContent()).includes('Unidad de prueba'));
  }
  await page.getByRole('button', { name: 'Mis vehículos' }).click();
  await page.getByRole('heading', { name: 'Mis vehículos' }).waitFor();
  await page.getByRole('button', { name: 'Monitoreo' }).click();
  assert.equal(await page.locator('#monitor').isVisible(), true);
  assert.equal(await page.locator('#operator').isVisible(), false);
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await page.getByRole('heading', { name: 'Iniciar sesión' }).waitFor();
  assert.deepEqual(writes, ['/api/auth/logout']);
  assert.ok(websocketRequests.some(url => new URL(url).pathname === '/ws/monitoreo/' + fixtureId));
  assert.ok(authReads > 0);
  assert.deepEqual(errors, []);
  await page.close();
  console.log('APROBADA, prueba aislada', role, 'navegación, historial, modalidades, 3D, controles bloqueados y cierre');
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
  });
  try {
    for (const role of ['ADMINISTRADOR', 'USUARIO']) await verifyRole(browser, role);
  } finally { await browser.close(); }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
