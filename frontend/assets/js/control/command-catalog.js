export const labels = Object.freeze({
  1: 'AVANZAR', 2: 'RETROCEDER', 3: 'GIRAR IZQUIERDA', 4: 'GIRAR DERECHA',
  5: 'SUBIR BRAZO', 6: 'BAJAR BRAZO', 7: 'ABRIR PALA', 8: 'CERRAR PALA', 9: 'DETENER',
});

export const virtualVoiceCodes = Object.freeze({ 'girar cabina izquierda': 10, 'girar cabina derecha': 11 });
export const virtualCabinLabels = Object.freeze({ 10: 'GIRAR CABINA IZQUIERDA', 11: 'GIRAR CABINA DERECHA' });

export const commandKeys = Object.freeze({
  manual: {
    forward: 1, reverse: 2, tracksLeft: 3, tracksRight: 4, raise: 5, lower: 6,
    openBucket: 7, closeBucket: 8, stop: 9,
  },
  vision: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9 },
  sensor: { forward: 1, reverse: 2, left: 3, right: 4, up: 5, down: 6, stop: 9 },
  voice: {
    avanzar: 1, retroceder: 2, 'girar izquierda': 3, 'girar derecha': 4,
    'subir brazo': 5, 'bajar brazo': 6, 'abrir pala': 7, 'cerrar pala': 8, detener: 9,
  },
});
