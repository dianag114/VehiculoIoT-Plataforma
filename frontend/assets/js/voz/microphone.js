export const microphoneHelp = {
  blocked: 'Esta vista no tiene acceso al micrófono. Abre el panel en una pestaña del navegador.',
  denied: 'El micrófono está bloqueado. En los permisos del sitio, junto a la dirección, elige «Permitir» para Micrófono y recarga.',
  missing: 'El navegador no detecta un micrófono. Conecta uno o selecciona la entrada de audio en sus ajustes.',
  unavailable: 'El micrófono no está disponible. Comprueba que el sistema permita usarlo y que otra aplicación no lo esté ocupando.',
};

export function microphonePolicyBlocked() {
  const policy = document.permissionsPolicy || document.featurePolicy;
  return policy?.allowsFeature?.('microphone') === false;
}

export function speechError(code) {
  const messages = {
    'not-allowed': microphoneHelp.denied,
    'service-not-allowed': microphoneHelp.blocked,
    'audio-capture': microphoneHelp.missing,
    network: 'El servicio de reconocimiento de voz del navegador no está disponible.',
    'no-speech': 'No se detectó voz. Intenta de nuevo o usa la prueba por texto.',
  };
  return messages[code] ?? microphoneHelp.unavailable;
}

export async function queryMicrophonePermission() {
  try {
    return await navigator.permissions?.query({ name: 'microphone' });
  } catch {
    return null;
  }
}
