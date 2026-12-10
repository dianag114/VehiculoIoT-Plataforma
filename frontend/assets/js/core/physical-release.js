export function hasVerifiedSafetyContract(configuration) {
  return configuration?.modo === 'wss' && configuration.movimiento_habilitado === true;
}
