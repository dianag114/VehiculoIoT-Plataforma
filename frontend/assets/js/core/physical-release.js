import { PHYSICAL_MAP } from '../control/command-catalog.js?v=mapa-v2';

export function hasVerifiedSafetyContract(configuration) {
  return configuration?.mapa_fisico === PHYSICAL_MAP && configuration.modo === 'wss' && configuration.movimiento_habilitado === true;
}
