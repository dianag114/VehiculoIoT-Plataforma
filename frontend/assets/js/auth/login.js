import { api } from '../core/api-client.js';
import { operationOrigin } from '../core/config.js';

export function mountLogin({ loggedIn, showCatalog }) {
  const form = document.getElementById('login');
  const message = document.getElementById('message');
  const submit = document.getElementById('submit');
  const guest = document.getElementById('guest');
  const password = form.elements.password;

  function showError(text) {
    message.textContent = text;
    message.hidden = false;
  }

  document.getElementById('show-password').addEventListener('click', event => {
    const visible = password.type === 'password';
    password.type = visible ? 'text' : 'password';
    event.currentTarget.setAttribute('aria-label', visible ? 'Ocultar contraseña' : 'Mostrar contraseña');
    event.currentTarget.setAttribute('aria-pressed', String(visible));
  });

  if (new URLSearchParams(location.search).get('sesion') === 'expirada') {
    showError('Tu sesión terminó. Inicia sesión de nuevo.');
  }

  if (!operationOrigin) {
    for (const input of [form.elements.email, password]) {
      input.disabled = true;
      input.autocomplete = 'off';
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      showError('Acceso privado no habilitado o no verificable desde este dominio. Actualiza la página.');
    });
    submit.disabled = true;
    showError('Acceso privado no habilitado o no verificable desde este dominio. Actualiza la página.');
    guest.addEventListener('click', showCatalog);
    return;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = guest.disabled = true;
    submit.textContent = 'Verificando…';
    message.hidden = true;
    try {
      await api.login(form.elements.email.value.trim(), password.value);
      const user = await api.me();
      if (!['ADMINISTRADOR', 'USUARIO'].includes(user?.rol)) {
        await api.logout();
        showError('La cuenta no tiene acceso al tablero.');
        return;
      }
      await loggedIn(user);
    } catch (error) {
      const errors = {
        401: 'Correo o contraseña incorrectos, o la sesión no pudo mantenerse.',
        403: 'El servidor rechazó el acceso.',
        429: 'Demasiados intentos. Espera antes de volver a ingresar.',
      };
      showError(errors[error.status] || 'El acceso con cuenta no está disponible por el momento.');
    } finally {
      password.value = '';
      submit.textContent = 'Ingresar';
      submit.disabled = guest.disabled = false;
    }
  });

  guest.addEventListener('click', showCatalog);
  submit.disabled = false;
}
