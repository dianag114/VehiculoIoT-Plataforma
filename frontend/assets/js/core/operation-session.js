const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createOperationSession({
  onExpired = () => {}
} = {}) {

  let socket;
  let csrf;
  let operationId;
  let deadline = 0;
  let timer;
  let expiryTimer;
  let generation = 0;

  function valid() {
    return Boolean(
      operationId &&
      socket?.isReady() &&
      !document.hidden && document.hasFocus() &&
      performance.now() < deadline
    );
  }

  function clear() {
    generation++;
    clearTimeout(timer);
    clearTimeout(expiryTimer);
    timer = expiryTimer = undefined;
    operationId = undefined;
    deadline = 0;
    socket = undefined;
    csrf = undefined;
  }

  async function revoke() {
    const previousSocket = socket;
    const previousCsrf = csrf;

    clear();

    if (previousSocket?.isReady() && previousCsrf) {
      try {
        await previousSocket.revokeOperation(previousCsrf);
      } catch {
        // La autorizacion local ya fue eliminada.
      }
    }
  }

  function expire(reason) {
    void revoke();
    onExpired(reason);
  }

  function scheduleRenewal(current, started, duration) {
    deadline = started + duration;
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => {
      if (current === generation) expire('Caducó la autorización local del panel.');
    }, Math.max(0, deadline - performance.now()));
    timer = setTimeout(() => { void renew(current); }, 1000);
  }

  async function renew(current) {

    if (current !== generation) return;

    if (!valid()) {
      expire('El panel perdió la autorización o el foco.');
      return;
    }

    const started = performance.now();

    try {

      const response = await socket.renewOperation(
        operationId, csrf
      );

      if (current !== generation) return;

      if (
        response.tipo !== 'operacion_renovada' ||
        response.operation_id !== operationId ||
        !Number.isInteger(response.caducidad_ms) ||
        response.caducidad_ms <= 0 ||
        response.caducidad_ms > 5000
      ) {
        throw new Error('Renovacion invalida');
      }

      if (!valid() || performance.now() >= started + response.caducidad_ms) {
        expire('La renovación llegó después de la caducidad.');
        return;
      }
      scheduleRenewal(current, started, response.caducidad_ms);
    } catch (error) {
      if (current === generation) expire('Renovación WSS rechazada: ' + error.message);
    }
  }

  async function start(client, token, onStatus = () => {}) {

    clear();

    socket = client;
    csrf = token;

    const current = generation;

    try {

      if (!socket?.isReady() || document.hidden || !document.hasFocus()) {
        throw new Error('Canal de control no disponible');
      }

      const started = performance.now();

      const response = await socket.requestOperation(csrf);

      if (current !== generation) return false;

      if (
        response.tipo !== 'operacion_pendiente' ||
        typeof response.challenge !== 'string' ||
        !/^[a-f0-9]{32}$/i.test(response.challenge) ||
        !Number.isInteger(response.caducidad_ms) ||
        response.caducidad_ms <= 0 ||
        response.caducidad_ms > 15000
      ) {
        throw new Error('Solicitud de operacion rechazada');
      }

      const limit = started + response.caducidad_ms;

      onStatus(response.consentimiento_local === 'flash'
        ? 'Pulsa y suelta FLASH en el NodeMCU que ya está encendido.'
        : 'Este dispositivo requiere confirmación local en su monitor serie.');

      while (
        current === generation &&
        performance.now() < limit &&
        socket?.isReady() &&
        !document.hidden && document.hasFocus()
      ) {

        const state = await socket.operationStatus(csrf);

        if (current !== generation) return false;

        if (
          state.tipo === 'operacion_estado' &&
          state.autorizada === true &&
          state.operation_id === response.challenge
        ) {

          const renewalStarted = performance.now();

          const confirmed = await socket.renewOperation(
            state.operation_id, csrf
          );

          if (current !== generation) return false;

          if (
            confirmed.tipo !== 'operacion_renovada' ||
            confirmed.operation_id !== state.operation_id ||
            !Number.isInteger(confirmed.caducidad_ms) ||
            confirmed.caducidad_ms <= 0 ||
            confirmed.caducidad_ms > 5000
          ) {
            throw new Error('Confirmacion invalida');
          }

          operationId = confirmed.operation_id;
          scheduleRenewal(current, renewalStarted, confirmed.caducidad_ms);

          if (!valid()) {
            throw new Error('Autorizacion vencida');
          }

          return true;
        }

        await pause(300);
      }

      throw new Error('No se obtuvo autorizacion local');

    } catch (error) {

      if (current === generation) {
        await revoke();
        onStatus(error.message);
      }

      return false;
    }
  }

  return {
    start,
    valid,
    orderId: () => valid() ? operationId : undefined,
    revoke,
    clear
  };
}
