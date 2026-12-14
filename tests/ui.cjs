const assert = require('node:assert/strict');
const { mkdir } = require('node:fs/promises');
const { join } = require('node:path');
const { chromium } = require('playwright');

const base = process.env.PREVIEW_URL || 'http://127.0.0.1:3000/';
const evidence = process.env.EVIDENCE_DIR || 'test-results';
const viewports = {
  escritorio: { width: 1440, height: 900 },
  tablet: { width: 820, height: 1180 },
  telefono: { width: 390, height: 844 },
};

async function verifyPublicFlow(browser, name, viewport) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base, { waitUntil: 'networkidle' });
  const login = page.getByRole('heading', { name: 'Iniciar sesión' });
  assert.equal(await login.isVisible(), true);
  const password = page.getByLabel('Contraseña', { exact: true });
  assert.equal(await page.getByLabel('Correo electrónico').isVisible(), true);
  assert.equal(await password.isVisible(), true);
  assert.equal(await page.locator('#access img').count(), 0);
  assert.equal(await page.locator('footer').count(), 1);
  const guest = page.getByRole('button', { name: 'Continuar como invitado' });
  const [guestBox, formBox] = await Promise.all([guest.boundingBox(), page.locator('#login').boundingBox()]);
  assert.ok(Math.abs(guestBox.x + guestBox.width / 2 - formBox.x - formBox.width / 2) < 2);
  await page.getByRole('button', { name: 'Mostrar contraseña' }).click();
  assert.equal(await password.getAttribute('type'), 'text');
  await page.getByRole('button', { name: 'Ocultar contraseña' }).click();
  assert.equal(await password.getAttribute('type'), 'password');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: join(evidence, 'acceso-' + name + '.png'), fullPage: true });

  const catalogResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/catalogo')
    .catch(error => ({ error }));
  await guest.click();
  await page.getByRole('heading', { name: 'Catálogo de vehículos IoT' }).waitFor();
  await page.waitForFunction(() => document.querySelector('#catalog').textContent !== 'Cargando catálogo…');
  const catalogStatus = await page.locator('#catalog').textContent();
  if (catalogStatus === 'El catálogo temporalmente no está disponible.') {
    assert.equal(await page.locator('#catalog article').count(), 0);
    if (process.env.REQUIRE_LIVE_CATALOG === '1') throw new Error('Catálogo real inaccesible');
    console.log('BLOQUEADA', name, 'carga del catálogo real. Comprobado el estado de indisponibilidad.');
  } else {
    const response = await catalogResponse;
    if (response.error) throw response.error;
    const catalog = await response.json();
    assert.equal(await page.locator('#catalog article').count(), catalog.modelos.length);
    assert.equal(await page.locator('#exhibition-units article').count(), catalog.exhibicion?.length ?? 0);
    if (catalog.prueba_fisica_habilitada === false && catalog.exhibicion?.length) {
      assert.equal(await page.locator('#exhibition-status').textContent(), 'La prueba física está deshabilitada.');
    }
    console.log('APROBADA', name, 'carga del catálogo real');
  }
  await page.waitForFunction(() => document.querySelector('#api-status').textContent !== 'Verificando');
  const db = await page.locator('#db-status').textContent();
  const api = await page.locator('#api-status').textContent();
  if (api === 'No disponible') assert.equal(db, 'Sin verificar');
  else if (process.env.REQUIRE_LIVE_CATALOG === '1') assert.equal(db, 'Conectado');
  assert.equal(await page.locator('#socket').textContent(), 'Desconectado');
  assert.equal(await page.locator('#hardware-status').textContent(), 'Sin verificar');
  for (const id of ['operator', 'monitor', 'admin', 'unit-selector']) {
    assert.equal(await page.locator('#' + id).isVisible(), false);
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: join(evidence, 'catalogo-' + name + '.png'), fullPage: true });
  await page.getByRole('link', { name: 'Volver al acceso' }).click();
  await login.waitFor();
  assert.deepEqual(errors, []);
  await page.close();
  console.log('APROBADA', name, 'acceso, contraseña, estado de conectividad, navegación y anchura');
}

(async () => {
  await mkdir(evidence, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox'],
  });
  try {
    await Promise.all(Object.entries(viewports).map(([name, viewport]) => verifyPublicFlow(browser, name, viewport)));
  } finally { await browser.close(); }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
