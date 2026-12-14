const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '../frontend');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const config = JSON.parse(read('vercel.json'));
assert.deepEqual(config.rewrites.map(x => x.source).sort(),
  ['/acceso-disponible','/api/catalogo','/backend-health','/health']);
assert.ok(config.rewrites.every(x => x.destination === '/api/migration-status'));
assert.ok(!JSON.stringify(config).includes('duckdns.org'));
const code = read('assets/js/core/config.js');
assert.ok(code.includes('export const API_BASE = location.origin;'));
assert.ok(code.includes('export const backendIntegrated = false;'));
assert.ok(!code.includes('duckdns.org'));
const login = read('assets/js/auth/login.js');
assert.ok(login.includes('submit.disabled = true;'));
assert.ok(!login.includes('location.assign'));
const ws = read('assets/js/core/ws-client.js');
assert.equal((ws.match(/!operationOrigin \|\|/g)||[]).length,2);
const handler = require('../frontend/api/migration-status.js');
function response() {
  return { headers:{}, code:null, body:null, setHeader(k,v){this.headers[k]=v},
    status(n){this.code=n;return this}, end(){return this}, json(x){this.body=x;return this} };
}
let res=response(); handler({method:'GET'},res);
assert.equal(res.code,503);
assert.equal(res.body.control_habilitado,false);
assert.equal(res.headers['Cache-Control'],'no-store');
res=response(); handler({method:'HEAD'},res);
assert.equal(res.code,503);assert.equal(res.body,null);
res=response(); handler({method:'POST'},res);assert.equal(res.code,405);
console.log('APROBADA: candidato de mismo origen, estado 503 y bloqueo de control');
