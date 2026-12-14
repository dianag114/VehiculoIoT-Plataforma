import { test } from 'node:test';
import assert from 'node:assert/strict';
import { movementMode, loadControlCatalog } from '../frontend/assets/js/core/physical-release.js';

const codes = [1,2,3,4,5,6,7,8];
const base = {
  modo: 'wss', movimiento_habilitado: true, movimientos_fisicos: codes,
  continuo_configurado: true, movimientos_continuos_configurados: [3,4], movimientos_continuos: [3]
};
test('Respeta la selección del servidor incluso para avanzar y retroceder', () => {
  assert.deepEqual(codes.map(code => movementMode(base, 1, code)),
    ['pulse','pulse','continuous','waiting','pulse','pulse','pulse','pulse']);
  assert.equal(movementMode(base, 2, 3), 'pulse');
});
test('Ocho movimientos verificados por separado y DETENER fuera del selector', () => {
  for (const code of codes) {
    const config = {...base, movimientos_continuos_configurados: codes, movimientos_continuos: codes};
    assert.equal(movementMode(config, 1, code), 'continuous');
    assert.equal(movementMode({...config, movimientos_continuos: []}, 1, code), 'waiting');
    assert.equal(movementMode({...config, continuo_configurado: false, movimientos_continuos: []}, 1, code), 'pulse');
  }
  for (const code of [0,9,10,'1',null]) assert.equal(movementMode(base, 1, code), 'blocked');
});
test('Configuración ausente, desautorizada o contradictoria', () => {
  for (const override of [{modo:'virtual'}, {movimiento_habilitado:false}, {movimientos_fisicos:[1,2]},
    {movimientos_fisicos:null}, {movimientos_continuos_configurados:[]}, {movimientos_continuos:[8]}]) {
    assert.equal(movementMode({...base,...override}, 1, 3), 'blocked');
  }
  assert.equal(movementMode(null, 1, 3), 'blocked');
});
const pair = [{comandos: [{codigo:9}]}, [{codigo:9}]];
test('Recupera el catálogo tras un fallo temporal y una respuesta incompleta', async () => {
  const waits = [];
  let count = 0;
  const data = await loadControlCatalog(() => {
    if (++count === 1) throw Error('timeout');
    return count === 2 ? [{}, []] : pair;
  }, () => true, ms => waits.push(ms));
  assert.equal(data, pair);
  assert.deepEqual(waits, [1000,2000]);
});
test('Descarta respuestas tardías de otra unidad y cancela reintentos', async () => {
  let current = true;
  assert.equal(await loadControlCatalog(() => { current = false; return pair; }, () => current), null);
  current = true;
  assert.equal(await loadControlCatalog(() => { throw Error(); }, () => current, () => { current = false; }), null);
});
test('Reintentos limitados y sin repetir una lectura denegada', async () => {
  for (const status of [401,403,503]) {
    let count = 0;
    await assert.rejects(loadControlCatalog(() => {
      count++;
      throw Object.assign(Error('error'), {status});
    }, () => true, () => {}));
    assert.equal(count, status === 503 ? 4 : 1);
  }
});
