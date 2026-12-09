const assert = require('node:assert/strict');
const { mkdir, readFile } = require('node:fs/promises');
const { resolve, extname } = require('node:path');
const { chromium } = require('playwright');

// Todo el tráfico de esta prueba se intercepta. Las cuentas y los registros de
// prueba solo existen durante la ejecución y jamás se envían a AWS.
const frontend = resolve(__dirname, '../frontend');
const host = 'https://vehiculoo-iot.duckdns.org';
const fixtureId = 701;
const unitPrefix = '/api/vehiculos/' + fixtureId;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp',
  '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.task': 'application/octet-stream' };

async function verifyJoystick(page, mobile) {
  const stick = page.locator('#joystick');
  const status = page.locator('#stick-state');
  const feedback = page.locator('#manual-feedback');
  const knob = page.locator('#knob');
  await stick.scrollIntoViewIfNeeded();
  const box = await stick.boundingBox();
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const right = { ...center, x: Math.round(center.x + box.width * .35) };
  assert.equal(await stick.evaluate((element, point) =>
    document.elementFromPoint(point.x, point.y) === element.getRootNode().host,
  center), true, 'El gemelo no debe tapar el mando');
  if (mobile) assert.equal(await page.locator('.twin').evaluate(element => getComputedStyle(element).position), 'static');
  const centered = await knob.evaluate(el => el.style.transform);
  if (mobile) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await send('touchStart', [center]);
    assert.equal(await status.textContent(), 'Neutral');
    await send('touchMove', [right]);
    assert.equal(await status.textContent(), 'Girar derecha');
    assert.match(await feedback.textContent(), /código 4 · no enviada/);
    assert.notEqual(await knob.evaluate(el => el.style.transform), centered);
    await send('touchCancel', []);
    await cdp.detach();
  } else {
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    assert.equal(await status.textContent(), 'Neutral');
    await page.mouse.move(right.x, right.y);
    assert.equal(await status.textContent(), 'Girar derecha');
    assert.match(await feedback.textContent(), /código 4 · no enviada/);
    await page.mouse.move(center.x, center.y - box.height * .35);
    assert.equal(await status.textContent(), 'Avanzar');
    assert.match(await feedback.textContent(), /código 1 · no enviada/);
    await page.mouse.up();
    await stick.focus();
    await page.keyboard.down('ArrowLeft');
    assert.equal(await status.textContent(), 'Girar izquierda');
    await page.keyboard.up('ArrowLeft');
  }
  assert.equal(await status.textContent(), 'Neutral');
  assert.equal(await knob.evaluate(el => el.style.transform), 'translate(0px, 0px)');
  for (const [name, code] of [['Subir brazo', 5], ['Cerrar pala', 8]]) {
    const button = page.getByRole('button', { name, exact: true });
    await button.focus();
    await page.keyboard.down('Space');
    assert.match(await feedback.textContent(), new RegExp('código ' + code + ' · no enviada'));
    await page.keyboard.up('Space');
  }
  const folder = process.env.OPERATIONAL_EVIDENCE_DIR;
  if (folder) {
    await stick.focus();
    await page.keyboard.down('ArrowRight');
    await page.locator('.joystick-panel').screenshot({
      path: resolve(folder, mobile ? 'mando-vista-movil.png' : 'mando-vista-escritorio.png'),
    });
    await page.keyboard.up('ArrowRight');
  }
  console.log('APROBADA: ' + (mobile ? 'táctil, desplazamiento, cancelación' : 'ratón, teclado, cambio de dirección') +
    ', zona muerta, retorno, brazo y pala sin tráfico de órdenes');
}

async function verifySensor(page) {
  await page.getByRole('button', { name: 'Activar sensores' }).click();
  try {
    await page.waitForFunction(() => !document.getElementById('panel-sensor').shadowRoot.getElementById('calibrate').disabled,
      null, { timeout: 4000 });
  } catch (error) {
    throw new Error('No se activaron los sensores de prueba: ' + await page.locator('#sensor').textContent(), { cause: error });
  }
  const deviceState = await page.locator('#sensor').textContent();
  assert.match(deviceState, /Esperando las primeras lecturas|Lecturas de orientación recibidas/);
  await page.evaluate(async () => {
    const feed = async beta => {
      for (let i = 0; i < 10; i += 1) {
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 10, beta, gamma: 0 }));
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    };
    await feed(90);
    await feed(65);
  });
  assert.equal(await page.locator('#calibration').textContent(), 'Sensores calibrados');
  assert.equal(await page.locator('#gesture').textContent(), 'forward');
  assert.equal(await page.locator('#sensor-requested').textContent(), '—');
  await page.getByRole('button', { name: 'Desactivar', exact: true }).click();
  assert.equal(await page.locator('#sensor').textContent(), 'Sensores apagados');
  await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta: 90, gamma: 0 })));
  assert.equal(await page.locator('#reading-beta').textContent(), '—');
  console.log('APROBADA, eventos de orientación de prueba: calibración, interpretación y liberación');
}

async function verifyVoice(page) {
  const trigger = page.getByRole('button', { name: 'Escucha manos libres con Ruki' });
  await trigger.click();
  await page.getByText('Escuchando · di «Ruki»', { exact: true }).first().waitFor();
  await page.evaluate(() => globalThis.speechTest.emit('Ruki'));
  await page.getByText('Ruki te escucha. Di un movimiento.', { exact: true }).first().waitFor();
  await page.evaluate(() => globalThis.speechTest.emit('abrir pala'));
  assert.equal(await page.locator('#transcript').textContent(), 'abrir pala');
  assert.equal(await page.locator('#proposal-tag').textContent(), 'Reconocida');
  assert.equal(await page.locator('#confirm').isEnabled(), false);
  await page.evaluate(() => globalThis.speechTest.emit('Ruki detener'));
  assert.match(await page.locator('#control-message').textContent(), /envío físico bloqueado/);
  await trigger.click();
  assert.equal(await trigger.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => globalThis.speechTest.closed), true);
  console.log('APROBADA, reconocedor interceptado: Ruki, transcripción, interpretación y apagado');
}

async function verifyRole(browser, role) {
  const mobile = role === 'USUARIO';
  const page = await browser.newPage(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1360, height: 890 } });
  await page.addInitScript(() => {
    // Inyecta sólo los permisos del sensor de prueba, nunca los del sitio real.
    for (const name of ['DeviceOrientationEvent', 'DeviceMotionEvent']) {
      if (typeof globalThis[name]?.requestPermission === 'function') {
        Object.defineProperty(globalThis[name], 'requestPermission', { configurable: true, value: async () => 'granted' });
      }
    }
    globalThis.SpeechRecognition = class {
      start() {
        globalThis.speechTest = this;
        this.onstart?.();
      }
      abort() { this.closed = true; }
      emit(text) {
        this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
      }
    };
  });
  const evidence = process.env.OPERATIONAL_EVIDENCE_DIR;
  async function capture(label) {
    if (evidence) await page.screenshot({ path: resolve(evidence, role.toLowerCase() + '-' + label + '.png'), fullPage: true });
  }
  const errors = [];
  const writes = [];
  let createdModel = null;
  let demoMovements = [
    { id_demo_movimiento: 1, id_comando: 91, comando: 'Avanzar', orden: 1, duracion_ms: 100, pausa_ms: 50 },
    { id_demo_movimiento: 2, id_comando: 90, comando: 'Detener', orden: 2, duracion_ms: 0, pausa_ms: 0 },
  ];
  const websocketRequests = [];
  const orderFrames = [];
  let failVoiceStyle = mobile;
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
    if (socket.url().includes('/ws/control/')) {
      socket.onMessage(raw => {
        const message = JSON.parse(raw);
        if (message.tipo === 'orden') orderFrames.push(message);
        if (message.tipo === 'catalogo') socket.send(JSON.stringify({
          request_id: message.request_id, comandos: [{ id_comando: 90, nombre: 'DETENER' }, { id_comando: 91, nombre: 'AVANZAR' }],
        }));
      });
    } else socket.close({ code: 1008, reason: 'Prueba WSS aislada' });
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (url.origin !== host) return route.abort();
    if (path === '/plataforma/assets/css/voz.css' && failVoiceStyle) {
      failVoiceStyle = false;
      return route.fulfill({ status: 503, body: 'Fallo introducido por la prueba' });
    }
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
      if (path === '/api/administracion/modelos' && role === 'ADMINISTRADOR') {
        assert.equal(route.request().headers()['x-csrf-token'], 'csrf-fixture');
        createdModel = { id: 72, ...route.request().postDataJSON() };
        return json(201, createdModel);
      }
      if (path === unitPrefix + '/voz/interpretar' && role === 'USUARIO') {
        assert.equal(route.request().headers()['x-csrf-token'], 'csrf-fixture');
        assert.equal(route.request().postDataJSON().frase, 'eleva el brazo');
        return json(200, { propuesta: { comando: 'SUBIR_BRAZO', codigo: 5 } });
      }
      if (path === '/api/demos/11/orden') {
        const payload = route.request().postDataJSON();
        assert.equal(route.request().headers()['x-csrf-token'], 'csrf-fixture');
        assert.deepEqual(payload, { orden_anterior: [1, 2], orden_nuevo: [2, 1] });
        demoMovements = demoMovements.toReversed().map((row, index) => ({ ...row, orden: index + 1 }));
        return json(200, { mensaje: 'Orden guardado' });
      }
      if (path === '/api/auth/logout') {
        assert.equal(route.request().headers()['x-csrf-token'], 'csrf-fixture');
        active = false;
        return json(200, {});
      }
      return json(405, {});
    }
    if (path === '/api/control/modo' && role !== 'USUARIO') return json(404, { detail: 'Control WSS no disponible' });
    if (path === '/api/me') {
      authReads += 1;
      return active ? json(200, { rol: role, nombre: 'Cuenta de prueba', csrf: 'csrf-fixture',
        unidades_control: role === 'USUARIO' ? [fixtureId] : [], control_habilitado: role === 'USUARIO' }) : json(401, { detail: 'Sesión vencida' });
    }
    const responses = {
      '/health': { api: 'disponible', rds: 'conectado' },
      '/api/control/modo': { modo: 'wss' },
      '/api/catalogo': { modelos: [] },
      '/api/demos/11/movimientos': demoMovements,
      '/api/administracion/modelos': createdModel ? [createdModel] : [],
      '/api/administracion/auditoria': [{ accion: 'GUARDAR_MODELO', recurso: 'modelo/72' }],
      '/api/vehiculos': [{ id_vehiculo: fixtureId, nombre: 'Unidad de prueba' }],
      [unitPrefix + '/comandos']: [{ id_comando: 90, codigo: 9, activo: 1 }, { id_comando: 91, codigo: 1, activo: 1 }],
      [unitPrefix + '/estado']: { conectado: 1, fecha_actualizacion: new Date().toISOString() },
      [unitPrefix + '/historial']: [{ id_historial: 1, codigo: 9, comando: 'DETENER', origen: 'ESP8266_ACK' }],
      [unitPrefix + '/demos']: [{ id_demo: 11, nombre: 'Registro de prueba' }],
    };
    if (Object.hasOwn(responses, path)) return json(200, responses[path]);
    return json(404, {});
  });

  await page.context().grantPermissions(['camera'], { origin: host });
  await page.goto(host + '/plataforma/');
  if (role === 'ADMINISTRADOR') {
    await page.getByRole('heading', { name: 'Dashboard empresarial' }).waitFor();
    await page.getByRole('button', { name: 'Modelos', exact: true }).click();
    const section = page.locator('[data-admin-view="models"]');
    await section.getByLabel('Nombre', { exact: true }).fill('Modelo de prueba');
    await section.getByRole('button', { name: 'Crear modelo' }).click();
    await section.getByRole('button', { name: 'Guardar modelo' }).waitFor();
    assert.equal(createdModel.nombre, 'Modelo de prueba');
    await page.getByRole('button', { name: 'Auditoría', exact: true }).click();
    await page.getByRole('cell', { name: 'GUARDAR_MODELO' }).waitFor();
    await page.getByRole('button', { name: 'Inventario', exact: true }).click();
  } else await page.getByRole('heading', { name: 'Mis vehículos' }).waitFor();
  await capture('inicio');
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('heading', { name: 'Joystick' }).waitFor();
  assert.equal(await page.locator('#identity').textContent(), 'Cuenta de prueba · ' + role);
  assert.equal(await page.locator('#arm').isEnabled(), false);
  assert.equal(await page.locator('#stop').isEnabled(), false);
  assert.equal(await page.locator('#monitor').getAttribute('open'), null);
  await page.locator('#monitor summary').click();
  await page.locator('#history td').first().waitFor();
  assert.ok((await page.locator('#history').textContent()).includes('Dispositivo · ESP8266'));
  await capture('historial');
  await page.locator('#monitor summary').click();
  await page.getByRole('button', { name: role === 'ADMINISTRADOR' ? 'Demostraciones' : 'Mis demostraciones' }).click();
  assert.equal(await page.getByRole('button', { name: 'Ejecutar DEMO' }).isEnabled(), false);
  if (role === 'USUARIO') {
    await page.getByText('Editar demostración y movimientos').click();
    await page.locator('.demo-moves li').first().getByRole('button', { name: 'Bajar en la secuencia' }).click();
    await page.locator('.demo-moves li').first().getByText('Detener · 0 ms', { exact: true }).waitFor();
  }
  await capture('demostraciones');
  await page.getByRole('button', { name: 'Control', exact: true }).click();

  await page.waitForFunction(() => document.querySelector('#scene canvas') !== null);
  const initialCanvas = await page.locator('#scene canvas').elementHandle();
  if (!mobile) {
    const canvas = page.locator('#scene canvas');
    await canvas.scrollIntoViewIfNeeded();
    const before = await canvas.screenshot();
    const rect = await canvas.boundingBox();
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width * .72, rect.y + rect.height * .62, { steps: 6 });
    await page.mouse.up();
    await page.mouse.wheel(0, 180);
    assert.notDeepEqual(await canvas.screenshot(), before);
    console.log('APROBADA: rotación, zoom y restablecimiento del gemelo');
  }
  await page.getByRole('button', { name: 'Restablecer vista' }).click();
  await verifyJoystick(page, mobile);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await capture('joystick');
  for (const [tab, action] of [['Gestos', 'Iniciar cámara'], ['Giroscopio', 'Activar sensores'], ['Voz', 'Escucha manos libres con Ruki']]) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    if (tab === 'Voz' && mobile) {
      await page.getByRole('alert').filter({ hasText: 'No se pudo cargar el panel' }).waitFor();
      await page.getByRole('button', { name: tab, exact: true }).click();
      console.log('APROBADA: reintento de una modalidad tras un HTTP 503 de su CSS');
    }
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
      if (process.env.HAND_FIXTURE_VIDEO) {
        await page.getByText('1 mano · 21 puntos detectados', { exact: true }).waitFor({ timeout: 30000 });
        await page.getByText('2 manos · 42 puntos detectados', { exact: true }).waitFor({ timeout: 30000 });
      } else await page.getByText('Muestra una sola palma abierta y recta.', { exact: true }).waitFor();
      await capture('camara-iniciada');
      await page.getByRole('button', { name: 'Cerrar cámara' }).click();
      assert.equal(await page.locator('#camera-video').evaluate(video => video.srcObject), null);
      console.log('APROBADA, cámara de prueba: carga local de MediaPipe, WASM y modelo; liberación de la pista');
    }
    if (tab === 'Giroscopio' && mobile) await verifySensor(page);
    if (tab === 'Voz' && mobile) await verifyVoice(page);
    if (tab === 'Voz' && role === 'USUARIO') {
      await page.locator('.text-mode summary').click();
      await page.locator('#test-phrase').fill('eleva el brazo');
      await page.getByRole('button', { name: 'Consultar Gemini' }).click();
      await page.getByText('Propuesta de Gemini', { exact: true }).waitFor();
      assert.equal(await page.locator('#proposal-display').textContent(), 'SUBIR BRAZO');
      assert.equal(await page.locator('#confirm').isEnabled(), false);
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
  assert.deepEqual(orderFrames, []);
  assert.deepEqual(writes, role === 'ADMINISTRADOR'
    ? ['/api/administracion/modelos', '/api/auth/logout'] : ['/api/demos/11/orden', unitPrefix + '/voz/interpretar', '/api/auth/logout']);
  assert.ok(websocketRequests.some(url => new URL(url).pathname === '/ws/monitoreo/' + fixtureId));
  assert.ok(authReads > 0);
  assert.deepEqual(errors, []);
  await page.close();
  console.log('APROBADA, prueba aislada', role, 'navegación, historial, modalidades, 3D, controles bloqueados y cierre');
}

(async () => {
  if (process.env.OPERATIONAL_EVIDENCE_DIR) await mkdir(process.env.OPERATIONAL_EVIDENCE_DIR, { recursive: true });
  for (const role of ['ADMINISTRADOR', 'USUARIO']) {
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream',
        ...(process.env.HAND_FIXTURE_VIDEO ? ['--use-file-for-fake-video-capture=' + process.env.HAND_FIXTURE_VIDEO] : [])],
    });
    try { await verifyRole(browser, role); }
    finally { await browser.close(); }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
