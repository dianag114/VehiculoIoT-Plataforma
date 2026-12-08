// El contrato público actual no acredita exclusión en servidor, vigencia de
// órdenes ni parada autónoma del ESP8266. La autorización de la cuenta y
// conectado=1 por sí solos no habilitan una orden de movimiento.
export function hasVerifiedSafetyContract() {
  return false;
}
