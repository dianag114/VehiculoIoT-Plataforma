export const PHYSICAL_MAP = 'diana-74hc595-v2';
export const movementOutputs = Object.freeze({ 1: 'Q0', 2: 'Q1', 3: 'Q6', 4: 'Q7', 5: 'Q4', 6: 'Q5', 10: 'Q2', 11: 'Q3' });
export const accessoryCodes = Object.freeze({ 'encender luz': 12, 'apagar luz': 13, 'encender sonido': 14, 'apagar sonido': 15 });
export const isPhysicalMovement = code => Object.hasOwn(movementOutputs, code);
export const isAccessoryCode = code => Object.values(accessoryCodes).includes(code);
export const isPhysicalCode = code => code === 9 || isPhysicalMovement(code) || isAccessoryCode(code);

export const labels = Object.freeze({
  1: 'AVANZAR', 2: 'RETROCEDER', 3: 'GIRAR ORUGAS IZQUIERDA', 4: 'GIRAR ORUGAS DERECHA',
  5: 'SUBIR BRAZO', 6: 'BAJAR BRAZO', 7: 'ABRIR PALA', 8: 'CERRAR PALA', 9: 'DETENER',
  10: 'GIRAR CABINA IZQUIERDA', 11: 'GIRAR CABINA DERECHA',
  12: 'ENCENDER LUZ', 13: 'APAGAR LUZ', 14: 'ENCENDER MÚSICA', 15: 'APAGAR MÚSICA',
});

export const virtualVoiceCodes = Object.freeze({ 'girar cabina izquierda': 10, 'girar cabina derecha': 11 });
export const virtualCabinLabels = Object.freeze({ 10: 'GIRAR CABINA IZQUIERDA', 11: 'GIRAR CABINA DERECHA' });

export const commandKeys = Object.freeze({
  manual: {
    forward: 1, reverse: 2, tracksLeft: 3, tracksRight: 4, raise: 5, lower: 6,
    cabinLeft: 10, cabinRight: 11, stop: 9,
  },
  vision: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 9: 9, 10: 10, 11: 11 },
  sensor: { forward: 1, reverse: 2, left: 3, right: 4, up: 5, down: 6, cabinLeft: 10, cabinRight: 11, stop: 9 },
  voice: {
    avanzar: 1, retroceder: 2, 'girar izquierda': 3, 'girar derecha': 4,
    'subir brazo': 5, 'bajar brazo': 6, 'abrir pala': 7, 'cerrar pala': 8, detener: 9, ...virtualVoiceCodes, ...accessoryCodes,
  },
});
