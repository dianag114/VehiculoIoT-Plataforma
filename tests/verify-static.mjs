import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = process.env.PREVIEW_URL || 'http://127.0.0.1:3000/';
const root = new URL('../frontend/', import.meta.url);
const files = await readdir(root, { recursive: true, withFileTypes: true });
const views = resolve(fileURLToPath(root), 'assets', 'views');
const html = files.filter(file => file.isFile() && file.name.endsWith('.html') && resolve(file.parentPath) !== views);
assert.deepEqual(html.map(file => file.name), ['index.html']);

const document = await readFile(new URL('index.html', root), 'utf8');
assert.doesNotMatch(document, /<iframe[\s>]|\son\w+=/i);
const vercel = JSON.parse(await readFile(new URL('vercel.json', root), 'utf8'));
assert.deepEqual(vercel.rewrites.map(rule => rule.source).sort(),
  ['/acceso-disponible', '/api/catalogo', '/backend-health']);

for (const [path, type] of [
  ['assets/js/app.js', /javascript/],
  ['assets/vendor/mediapipe/vision_bundle.mjs', /javascript/],
  ['assets/vendor/mediapipe/wasm/vision_wasm_internal.wasm', /^application\/wasm/],
]) {
  const response = await fetch(new URL(path, base), { method: 'HEAD' });
  assert.equal(response.status, 200, path);
  assert.match(response.headers.get('content-type') || '', type, path);
}
const pageHeaders = (await fetch(base, { method: 'HEAD' })).headers;
assert.match(pageHeaders.get('content-security-policy') || '', /frame-ancestors 'none'/);
assert.match(pageHeaders.get('permissions-policy') || '', /camera=\(self\)/);
for (const path of ['README.md', 'docs/', 'deploy/', 'tests/', 'database/', 'firmware/', '.env']) {
  const response = await fetch(new URL(path, base));
  assert.equal(response.status, 404, path);
}
console.log('APROBADA estructura, rewrites, MIME y aislamiento de archivos privados');
