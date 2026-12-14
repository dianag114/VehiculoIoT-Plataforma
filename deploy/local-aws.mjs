import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const origin = 'https://vehiculoo-iot.duckdns.org';
const base = '/plataforma/';
const source = fileURLToPath(new URL('../frontend/', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.wasm': 'application/wasm', '.task': 'application/octet-stream',
  '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

export async function routeLocalFrontend(context, { controlReal = false } = {}) {
  const root = await realpath(source);
  const vercel = JSON.parse(await readFile(resolve(root, 'vercel.json'), 'utf8'));
  const headers = Object.fromEntries(vercel.headers.find(rule => rule.source === '/(.*)').headers
    .map(({ key, value }) => [key, value]));
  await context.route(origin + base + '**', async route => {
    const method = route.request().method();
    const path = decodeURIComponent(new URL(route.request().url()).pathname).slice(base.length);
    const entry = path === '' || path === 'index.html';
    const target = resolve(root, entry ? 'index.html' : path);
    try {
      const file = await realpath(target);
      const fromRoot = relative(root, file);
      const valid = entry ? fromRoot === 'index.html' : path.startsWith('assets/') &&
        fromRoot.startsWith('assets' + sep) && !path.split('/').some(part => part.startsWith('.'));
      const contentType = types[extname(file)];
      if (!['GET', 'HEAD'].includes(method) || !valid || !contentType || !(await stat(file)).isFile()) {
        return route.fulfill({ status: 404 });
      }
      return route.fulfill({
        status: 200, contentType, headers: { ...headers, 'cache-control': 'no-store' },
        path: method === 'GET' ? file : undefined,
      });
    } catch {
      return route.fulfill({ status: 404 });
    }
  });
  if (!controlReal) {
    await context.routeWebSocket('wss://vehiculoo-iot.duckdns.org/ws/control/**', socket => {
      socket.close({ code: 1008, reason: 'Control físico desactivado en esta sesión de desarrollo' });
    });
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => !['--control-real', '--verificar'].includes(arg)) ||
      args.includes('--control-real') && args.includes('--verificar')) {
    throw new Error('Uso: node deploy/local-aws.mjs [--control-real | --verificar]');
  }
  const verify = args.includes('--verificar');
  const browser = await chromium.launch({
    headless: verify, executablePath: process.env.CHROMIUM_PATH || undefined,
    proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined,
  });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const response = await context.request.get(origin + '/health', { timeout: 15000, maxRedirects: 0 });
    if (!response.ok()) throw new Error('AWS respondió a /health con HTTP ' + response.status());
    await routeLocalFrontend(context, { controlReal: args.includes('--control-real') });
    const page = await context.newPage();
    await page.goto(origin + base);
    if (verify) {
      const request = page.waitForEvent('requestfinished', {
        predicate: item => item.url() === origin + '/api/me',
        timeout: 12000,
      });
      const failure = page.waitForEvent('requestfailed', {
        predicate: item => item.url() === origin + '/api/me',
        timeout: 12000,
      }).then(item => { throw new Error(item.failure()?.errorText ?? 'Falló la solicitud del navegador'); });
      const check = page.evaluate(() => fetch('/api/me', { cache: 'no-store' })).catch(() => {});
      const finished = await Promise.race([request, failure]);
      await check;
      const status = (await finished.response()).status();
      if (status !== 401 && status !== 403) throw new Error('Respuesta anónima inesperada en /api/me: ' + status);
      console.log('Frontend local bajo el origen HTTPS de AWS; /health: 200; /api/me sin sesión: ' + status);
    } else {
      console.log('Frontend local en ' + origin + base + '. Cierra la ventana para terminar.');
      await page.waitForEvent('close', { timeout: 0 });
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
