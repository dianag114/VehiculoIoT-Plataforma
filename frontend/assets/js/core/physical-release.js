export function hasVerifiedSafetyContract(configuration) {
  return configuration?.modo === 'wss' && configuration.movimiento_habilitado === true;
}

// El servidor publica las capacidades continuas de la unidad 1 únicamente.
export function movementMode(config, unit, code) {
  if (!hasVerifiedSafetyContract(config) || !Number.isInteger(code) || code < 1 || code > 8 ||
      !Array.isArray(config.movimientos_fisicos) || !config.movimientos_fisicos.includes(code)) return 'blocked';
  if (Number(unit) !== 1 || config.continuo_configurado === false) return 'pulse';
  const configured = config.movimientos_continuos_configurados;
  const reported = config.movimientos_continuos;
  if (config.continuo_configurado !== true || !Array.isArray(configured) ||
      !configured.length || !configured.every(c => Number.isInteger(c) && config.movimientos_fisicos.includes(c)) ||
      !Array.isArray(reported) || !reported.every(c => configured.includes(c))) return 'blocked';
  if (!configured.includes(code)) return 'pulse';
  return reported.includes(code) ? 'continuous' : 'waiting';
}

// Solo se reintentan lecturas. Una orden perdida nunca debe repetirse aquí.
export async function loadControlCatalog(read, current, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  for (let attempt = 0; current(); attempt++) {
    try {
      const pair = await read();
      if (!current()) return null;
      if (!Array.isArray(pair[0]?.comandos) || !Array.isArray(pair[1])) {
        throw new Error('Catálogo de control no disponible.');
      }
      return pair;
    } catch (error) {
      if (!current()) return null;
      if (attempt >= 3 || [401, 403].includes(error.status)) throw error;
      await sleep(1000 * 2 ** attempt);
    }
  }
  return null;
}
