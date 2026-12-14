const assert = require('node:assert/strict');
const { mkdir, readFile } = require('node:fs/promises');
const { resolve, extname, sep } = require('node:path');
const { chromium } = require('playwright');

// Todo el tráfico de esta prueba se intercepta. Las cuentas y los registros de
// prueba solo existen durante la ejecución y jamás se envían a AWS.
const frontend = resolve(__dirname, '../frontend');
const host = 'https://vehiculoo-iot.duckdns.org';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp',
  '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.task': 'application/octet-stream' };

async function verifyRole(browser, role, bankFixture = false) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 890 } });
  const evidence = process.env.OPERATIONAL_EVIDENCE_DIR;
  async function capture(label) {
    if (evidence) await page.screenshot({ path: resolve(evidence, role.toLowerCase() + '-' + label + '.png'), fullPage: true });
  }
  const errors = [];
  const writes = [];
  const websocketRequests = [];
  const commandsSent = [];
  const continuous = bankFixture === 'continuo';
  const fixtureId = continuous ? 1 : 701;
  const unitPrefix = '/api/vehiculos/' + fixtureId;
  const motionRequests = [];
  let active = true;
  let authReads = 0;
  if (process.env.TRACE_CAMERA) {
    page.on('console', msg => console.log('browser:', msg.type(), msg.text()));
    page.on('response', response => {
      if (response.url().includes('mediapipe')) console.log(response.status(), response.url());
    });
  }
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => {
    websocketRequests.push(socket.url());
    if (!bankFixture || !new URL(socket.url()).pathname.startsWith('/ws/control/')) {
      socket.close({ code: 1008, reason: 'Prueba WSS aislada' });
      return;
    }
    socket.onMessage(raw => {
      const { tipo, request_id, codigo, parada_id, id } = JSON.parse(raw);
      motionRequests.push({ tipo, id });
      commandsSent.push(tipo);
      const replies = {
        estado_control: { tipo, id_vehiculo: fixtureId, autenticado: true, conectado: true,
          mapa_compatible: true, banco_configurado: !continuous, banco_disponible: !continuous, liberacion_normal: continuous,
          operacion_autorizada: false, movimientos_fisicos: continuous ? [1] : [], accesorios_dispositivo: [],
          pulsos_fisicos: [], pulsos_banco: continuous ? [] : [1],
          continuo_configurado: continuous, movimientos_continuos_configurados: continuous ? [1] : [],
          movimientos_continuos: continuous ? [1] : [] },
        catalogo: { tipo, mapa_fisico: 'diana-74hc595-v2', comandos: [
          { codigo: 9, codigo_catalogo: 9, id_comando: 90 },
          { codigo: 1, codigo_catalogo: 1, id_comando: 10 },
        ] },
        detener: { tipo: 'estado', id: 'stop-fixture', estado: 'CONFIRMADO', confirmado: true },
        banco_pulso: { tipo: 'estado', id: 'pulse-fixture', estado: 'CONFIRMADO', confirmado: true },
        operacion_solicitar: { tipo: 'operacion_pendiente', challenge: 'a'.repeat(32), caducidad_ms: 5000, consentimiento_local: 'flash' },
        operacion_estado: { tipo, autorizada: true, operation_id: 'a'.repeat(32) },
        operacion_renovar: { tipo: 'operacion_renovada', operation_id: 'a'.repeat(32), caducidad_ms: 5000 },
        movimiento_inicio: { tipo: 'movimiento_iniciado', id },
        movimiento_renovar: { tipo: 'movimiento_renovado', id },
        movimiento_fin: { tipo, id, sin_inicio: true },
        operacion_revocar: { tipo },
      };
      if (tipo === 'banco_pulso') {
        assert.equal(codigo, 1);
        assert.equal(parada_id, 'stop-fixture');
      }
      socket.send(JSON.stringify({ request_id, ...replies[tipo] }));
    });
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (url.origin !== host) return route.abort();
    if (path.startsWith('/plataforma/')) {
      const file = resolve(frontend, decodeURIComponent(path.slice('/plataforma/'.length)) || 'index.html');
      if (!file.startsWith(frontend + sep)) return route.abort();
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
        unidades_control: bankFixture ? [fixtureId] : [], control_habilitado: Boolean(bankFixture) }) : json(401, { detail: 'Sesión vencida' });
    }
    const responses = {
      '/health': { api: 'disponible', rds: 'conectado' },
      '/api/control/modo': bankFixture ? { modo: 'wss', mapa_fisico: 'diana-74hc595-v2',
        movimiento_habilitado: continuous, parada_habilitada: true, banco_vehiculo: continuous ? null : fixtureId,
        control_habilitado: true, unidades_control: [fixtureId],
        movimientos_fisicos: continuous ? [1] : [], continuo_configurado: continuous,
        movimientos_continuos_configurados: continuous ? [1] : [], movimientos_continuos: continuous ? [1] : [] } : { modo: 'REAL' },
      '/api/catalogo': { modelos: [] },
      '/api/vehiculos': [{ id_vehiculo: fixtureId, nombre: 'Unidad de prueba' }],
      [unitPrefix + '/comandos']: [{ id_comando: 90, codigo: 9, activo: 1 }, { id_comando: 10, codigo: 1, activo: 1 }],
      [unitPrefix + '/estado']: { conectado: 1, fecha_actualizacion: new Date().toISOString() },
      [unitPrefix + '/historial']: [{ id_historial: 1, codigo: 9, comando: 'DETENER', origen: 'ESP8266_ACK' }],
      [unitPrefix + '/demos']: [{ id_demo: 11, nombre: 'Registro de prueba' }],
    };
    if (path === unitPrefix + '/historial/fisico') {
      const previous = url.searchParams.get('antes');
      if (previous) assert.equal(previous, 'cursor-prueba');
      return json(200, {
        movimientos: [{
          id_historial: previous ? 1 : 2, codigo: previous ? 2 : 1,
          origen: 'ESP8266_ACK', modalidad: 'manual', fecha_hora_utc: '2026-12-14T12:00:00Z',
        }, { codigo: 8, origen: 'VIRTUAL' }],
        siguiente: previous ? null : 'cursor-prueba',
      });
    }
    if (Object.hasOwn(responses, path)) return json(200, responses[path]);
    return json(404, {});
  });

  // El navegador de pruebas puede carecer de servicio de captura. MediaPipe
  // procesa una pista local de Canvas con el mismo contrato de MediaStream.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 240;
      const context = canvas.getContext('2d');
      const stream = canvas.captureStream(15);
      let frame = 0;
      const [track] = stream.getVideoTracks();
      const draw = setInterval(() => {
        if (track.readyState === 'ended') {
          clearInterval(draw);
          return;
        }
        context.fillStyle = frame++ % 2 ? '#334' : '#335';
        context.fillRect(0, 0, canvas.width, canvas.height);
      }, 66);
      return stream;
    };
  });
  await page.goto(host + '/plataforma/');
  if (role === 'ADMINISTRADOR') await page.getByRole('heading', { name: 'Dashboard empresarial' }).waitFor();
  else await page.getByRole('heading', { name: 'Mis vehículos' }).waitFor();
  await capture('inicio');
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('heading', { name: 'Joystick' }).waitFor();
  assert.equal(await page.locator('#identity').textContent(), 'Cuenta de prueba · ' + role);
  if (continuous) {
    const armed = page.locator('#arm');
    await armed.click();
    await page.getByRole('button', { name: 'Apagado', exact: true }).waitFor();
    const forward = page.getByRole('button', { name: 'Avanzar', exact: true });
    await forward.hover();
    await page.mouse.down();
    for (let i = 0; i < 30 && !commandsSent.includes('movimiento_renovar'); i++) {
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    await page.mouse.up();
    for (let i = 0; i < 30 && !commandsSent.includes('movimiento_fin'); i++) {
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    const start = motionRequests.find(message => message.tipo === 'movimiento_inicio');
    const renew = motionRequests.find(message => message.tipo === 'movimiento_renovar');
    const end = motionRequests.find(message => message.tipo === 'movimiento_fin');
    assert.ok(start?.id);
    assert.equal(renew?.id, start.id);
    assert.equal(end?.id, start.id);
    assert.equal(commandsSent.includes('orden'), false);
    const count = commandsSent.filter(type => type === 'movimiento_renovar').length;
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(commandsSent.filter(type => type === 'movimiento_renovar').length, count);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('APROBADA, continuo aislado: autorización, inicio, renovación y fin por liberación');
    return;
  }
  assert.equal(await page.locator('#arm').isEnabled(), false);
  if (bankFixture) {
    await page.getByText('ESP8266: conectado y autenticado · mapa compatible · disponible para banco', { exact: true }).waitFor();
    assert.equal(await page.locator('#mode-label').textContent(), 'Banco de pruebas');
    assert.equal(await page.locator('#arm').isEnabled(), false);
    await page.locator('#bench summary').click();
    assert.equal(await page.locator('#bench-pulse').isEnabled(), false);
    assert.equal(await page.locator('#bench-code option[value="2"]').isDisabled(), true);
    await page.locator('#stop').click();
    await page.getByText(/DETENER confirmado · stop-fixture/).waitFor();
    await page.locator('#bench-ready').check();
    await page.locator('#bench-pulse').click();
    await page.getByText(/Q0 · ACK pulse-fixture/).waitFor();
    await page.locator('#bench-idle').selectOption('bajo');
    await page.locator('#bench-active').selectOption('alto');
    await page.locator('#bench-duration').fill('180');
    await page.locator('#bench-returned').check();
    await page.getByRole('button', { name: 'Registrar medición' }).click();
    await page.getByText(/1 de 8 salidas/).waitFor();
    await page.locator('#bench-recovery').check();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#bench-export').click();
    const download = await downloadPromise;
    const saved = JSON.parse(await readFile(await download.path(), 'utf8'));
    assert.deepEqual(saved.candidatos_para_revision, [1]);
    assert.equal(saved.mediciones_de_operadora[0].id_ejecucion, 'pulse-fixture');
    assert.equal(saved.mediciones_de_operadora[0].id_parada, 'stop-fixture');
    assert.equal(await page.locator('#arm').isEnabled(), false);
    assert.equal(await page.locator('#bench-pulse').isEnabled(), false);
    assert.deepEqual(commandsSent.filter(type => ['detener', 'banco_pulso', 'orden'].includes(type)), ['detener', 'banco_pulso']);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('APROBADA, banco aislado: entrada directa, ACK, medición y revisión sin desbloqueo');
    return;
  }
  assert.equal(await page.locator('#stop').isEnabled(), true);
  assert.equal(await page.locator('#physical-stop').isEnabled(), false);
  assert.equal(await page.locator('#monitor').getAttribute('open'), null);
  await page.locator('#monitor summary').click();
  await page.locator('#history td').first().waitFor();
  assert.ok((await page.locator('#history').textContent()).includes('ESP8266 · ACK'));
  await page.getByRole('button', { name: 'Consultar historial físico' }).click();
  await page.locator('#history-page').getByText('Avanzar', { exact: true }).waitFor();
  assert.equal(await page.locator('#history-page tr').count(), 1);
  await page.getByRole('button', { name: 'Movimientos anteriores' }).click();
  await page.locator('#history-page').getByText('Retroceder', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Movimientos anteriores' }).isEnabled(), false);
  assert.match(await page.locator('#history').textContent(), /Detener/);
  await capture('historial');
  await page.locator('#monitor summary').click();
  await page.getByRole('button', { name: role === 'ADMINISTRADOR' ? 'Demostraciones' : 'Mis demostraciones' }).click();
  assert.equal(await page.locator('#run-demo').isEnabled(), false);
  await capture('demostraciones');
  await page.getByRole('button', { name: 'Control', exact: true }).click();

  await page.waitForFunction(() => document.querySelector('#scene canvas') !== null);
  const initialCanvas = await page.locator('#scene canvas').elementHandle();
  await page.getByRole('button', { name: 'Restablecer vista' }).click();
  await capture('joystick');
  for (const [tab, action] of [['Gestos', 'Iniciar cámara'], ['Giroscopio', 'Activar sensores'], ['Voz', 'Escucha manos libres con Ruki']]) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    await page.getByRole('button', { name: action }).waitFor();
    await capture(tab.toLowerCase());
    if (tab === 'Gestos' && role === 'USUARIO') {
      await page.bringToFront();
      await page.getByRole('button', { name: action }).click();
      await page.waitForFunction(() => {
        const root = document.getElementById('panel-vision').shadowRoot;
        return root.getElementById('tracking-status').textContent === 'Detector activo' ||
          !root.getElementById('camera-error').hidden;
      }, null, { timeout: 15000 });
      assert.equal(await page.locator('#tracking-status').textContent(), 'Detector activo');
      assert.equal(await page.locator('#camera-overlay').isVisible(), true);
      await page.getByText('Muestra una sola palma abierta y recta.', { exact: true }).waitFor();
      await capture('camara-iniciada');
      await page.getByRole('button', { name: 'Cerrar cámara' }).click();
      assert.equal(await page.locator('#camera-video').evaluate(video => video.srcObject), null);
      console.log('APROBADA, cámara de prueba: carga local de MediaPipe, WASM y modelo; liberación de la pista');
    }
    assert.equal(await initialCanvas.evaluate(canvas => canvas === document.querySelector('#scene canvas')), true);
  }
  assert.equal(await page.locator('#unit').inputValue(), String(fixtureId));
  assert.equal(await page.locator('#scene canvas').count(), 1);

  const admin = page.getByRole('button', { name: 'Administración' });
  assert.equal(await admin.isVisible(), role === 'ADMINISTRADOR');
  if (role === 'ADMINISTRADOR') {
    await admin.click();
    await page.getByRole('heading', { name: 'Dashboard empresarial' }).waitFor();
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
  if (process.env.OPERATIONAL_EVIDENCE_DIR) await mkdir(process.env.OPERATIONAL_EVIDENCE_DIR, { recursive: true });
  for (const [role, bank] of [['ADMINISTRADOR', false], ['ADMINISTRADOR', 'continuo'], ['USUARIO', false], ['USUARIO', true], ['USUARIO', 'continuo']]) {
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
    });
    try { await verifyRole(browser, role, bank); }
    finally { await browser.close(); }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
