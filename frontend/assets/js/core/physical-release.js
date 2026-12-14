import { PHYSICAL_MAP } from '../control/command-catalog.js?v=mapa-v2';

export function hasVerifiedSafetyContract(configuration) {
  return configuration?.mapa_fisico === PHYSICAL_MAP && configuration.modo === 'wss' && configuration.movimiento_habilitado === true;
}

export function hasBankContract(configuration, vehicleId = configuration?.banco_vehiculo) {
  return configuration?.modo === 'wss' && configuration.mapa_fisico === PHYSICAL_MAP &&
    configuration.movimiento_habilitado === false && Number(configuration.banco_vehiculo) > 0 &&
    Number(configuration.banco_vehiculo) === Number(vehicleId);
}
