export const voiceLimits = Object.freeze({
  audioMs: 8000, audioBytes: 2 * 1024 * 1024, phraseLength: 200, proposalMs: 20000,
});
export const audioTypes = Object.freeze([
  'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg',
]);

export const wakeWord = /^(?:(?:oye|hola|ok|okay) )?(?:ruki|ruqui|ruky|rookie)(?: |$)/;
export const unsafeWords = /\b(?:no|ni|nunca|jamas|tampoco|quiza|quizas|tal vez|o|u|y|e|luego|despues|tambien|primero|mientras|seguido|ignora|inventa|sin|select|http|https|json)\b/;
export const turnVerb = '(?:(?:gira(?:r|te)?(?: las orugas)?|dobla(?:r)?|vira(?:r)?|ve|vete|muevete|mueve(?: la excavadora)?|desplazate|dirigete|haz un giro) )?';

export const voicePatterns = Object.freeze({
  'encender luz': /^(?:enciende|encender|prende|prender|activa|activar) (?:las? )?(?:luces?|luz|iluminacion)$/,
  'apagar luz': /^(?:apaga|apagar|desactiva|desactivar|quita|quitar) (?:las? )?(?:luces?|luz|iluminacion)$/,
  'encender sonido': /^(?:enciende|encender|prende|prender|activa|activar|pon|poner) (?:(?:el|la) )?(?:musica|sonido)$/,
  'apagar sonido': /^(?:(?:apaga|apagar|desactiva|desactivar|quita|quitar|silencia) (?:(?:el|la) )?(?:musica|sonido)|deja de reproducir (?:la )?musica|silencia(?:r)? (?:la )?excavadora)$/,
  'girar cabina izquierda': /^(?:(?:gira(?:r)?|rota(?:r)?|vira(?:r)?|mueve|voltea) )?(?:la )?(?:cabina|torreta)(?: (?:a|hacia)(?: la)?| al lado)? izquierd[ao]$/,
  'girar cabina derecha': /^(?:(?:gira(?:r)?|rota(?:r)?|vira(?:r)?|mueve|voltea) )?(?:la )?(?:cabina|torreta)(?: (?:a|hacia)(?: la)?| al lado)? derech[ao]$/,
  avanzar: /^(?:avanza(?:r)?(?: hacia (?:adelante|delante))?|(?:hacia )?(?:adelante|delante|enfrente|derecho)|(?:mueve(?: la excavadora)?|lleva|ve|sigue|conduce|muevete|desplazate|continua) (?:hacia |para )?(?:adelante|delante|enfrente|derecho|el frente|al frente|de frente))$/,
  retroceder: /^(?:retrocede(?:r)?|reversa|regresa(?:r)?|da(?:r)? marcha atras|(?:hacia )?atras|(?:ve|mueve(?: la excavadora)?|muevete|lleva|echate|desplazate) (?:(?:hacia|para) )?atras)$/,
  'subir brazo': /^(?:(?:sube|subir|levanta|levantar|eleva|elevar|alza|alzar) (?:el |la )?(?:brazo|pluma)|mueve (?:el )?brazo hacia arriba)$/,
  'bajar brazo': /^(?:(?:baja|bajar|desciende|descender|descienda) (?:el |la )?(?:brazo|pluma)|mueve (?:el )?brazo hacia abajo)$/,
  'abrir pala': /^(?:(?:abre|abrir|apertura de) (?:la |el )?(?:pala|cucharon))$/,
  'cerrar pala': /^(?:(?:cierra|cerrar|cierre de) (?:la |el )?(?:pala|cucharon))$/,
  detener: /^(?:deten(?:er|te|la)?(?: la excavadora)?|para(?:r|te)?(?: la excavadora)?|alto|stop|frena(?:r)?|deja de moverte|cancela el movimiento)$/,
});
