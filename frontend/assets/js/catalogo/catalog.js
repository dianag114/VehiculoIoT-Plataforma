import { API_BASE } from '../core/config.js';
import { api, request } from '../core/api-client.js';

function productMedia(entry) {
  const figure = document.createElement('div');
  figure.className = 'product-media';
  const name = [entry.nombre, entry.modelo, entry.descripcion].filter(Boolean).join(' ');
  if (/excavadora/i.test(name)) {
    const image = document.createElement('img');
    image.src = new URL('../../images/excavadora.webp', import.meta.url).href;
    image.alt = 'Imagen representativa de una excavadora IoT';
    image.loading = 'lazy';
    figure.append(image);
  } else {
    const icon = document.createElement('i');
    icon.dataset.lucide = 'construction';
    icon.setAttribute('aria-hidden', 'true');
    figure.append(icon);
  }
  return figure;
}

function showProduct(entry, exhibition, available) {
  const dialog = document.getElementById('vehicle-details');
  document.getElementById('product-title').textContent = entry.nombre;
  const content = document.getElementById('product-detail-content');
  const description = document.createElement('p');
  description.textContent = entry.descripcion ?? entry.modelo ?? 'Sin descripción publicada.';
  const status = document.createElement('p');
  status.textContent = exhibition && !available ? 'La prueba física está deshabilitada.'
    : exhibition ? 'La disponibilidad de reserva aún no está confirmada.'
      : 'Consulta las unidades y condiciones en la sección de exhibición.';
  content.replaceChildren(productMedia(entry), description, status);
  globalThis.lucide?.createIcons();
  dialog.showModal();
}

export function renderCards(target, entries, empty, { commercial = false, exhibition = false, available = false, onOperate, onReserve } = {}) {
  target.replaceChildren(...entries.map(entry => {
    const article = document.createElement('article');
    const title = document.createElement('h3');
    const description = document.createElement('p');
    title.textContent = entry.nombre;
    description.textContent = entry.descripcion ?? entry.modelo ?? '';
    article.className = 'product-card';
    article.append(productMedia(entry), title, description);
    const actions = document.createElement('div');
    actions.className = 'product-actions';
    function addAction(label, callback) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      if (callback) button.addEventListener('click', callback);
      else button.disabled = true;
      actions.append(button);
    }
    if (commercial) {
      addAction('Ver detalles', () => showProduct(entry, exhibition, available));
      if (exhibition) addAction('Reservar exhibición', entry.disponible && onReserve ? () => onReserve(entry) : null);
    }
    if (onOperate) {
      addAction('Controlar', () => onOperate(entry, 'control'));
      addAction('Monitorear', () => onOperate(entry, 'monitoring'));
    }
    if (actions.childElementCount) article.append(actions);
    return article;
  }));
  if (!target.childNodes.length) target.textContent = empty;
  globalThis.lucide?.createIcons();
}

export async function loadCatalog() {
  const target = document.getElementById('catalog');
  const exhibition = document.getElementById('exhibition');
  const entries = document.getElementById('exhibition-units');
  const status = document.getElementById('exhibition-status');
  exhibition.hidden = true;
  target.textContent = 'Cargando catálogo…';
  try {
    const catalog = await api.catalog();
    if (!Array.isArray(catalog.modelos)) throw new Error('Catálogo inválido');
    renderCards(target, catalog.modelos, 'Sin modelos publicados.', { commercial: true });
    const units = Array.isArray(catalog.exhibicion) ? catalog.exhibicion : [];
    const local = location.origin === API_BASE;
    const [availability, reservation] = local ? await Promise.all([
      request('/api/exhibicion/disponibilidad').catch(() => []),
      request('/api/exhibicion/reserva').catch(() => null),
    ]) : [[], null];
    if (local) {
      for (const unit of units) {
        unit.disponible = availability.some(record => record.unidad === unit.id_vehiculo && record.disponible);
      }
    }
    async function reserve(entry) {
      try {
        await request('/api/exhibicion/' + encodeURIComponent(entry.id_vehiculo) + '/reserva', { method: 'POST' });
        await loadCatalog();
      } catch (error) { status.textContent = error.message; }
    }
    renderCards(entries, units, 'Sin unidades publicadas.', {
      commercial: true, exhibition: true, available: catalog.prueba_fisica_habilitada === true,
      onReserve: local && !reservation ? reserve : null,
    });
    exhibition.hidden = units.length === 0;
    status.textContent = catalog.prueba_fisica_habilitada === false
      ? 'La prueba física está deshabilitada.'
      : 'Consulta la disponibilidad de pruebas con el administrador.';
    if (reservation) {
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'Cancelar mi reserva';
      cancel.addEventListener('click', async () => {
        cancel.disabled = true;
        try {
          const { csrf } = await api.me();
          await request('/api/exhibicion/reserva', { method: 'DELETE', csrf });
          await loadCatalog();
        } catch (error) { status.textContent = error.message; }
      });
      status.textContent = 'Reserva de exhibición vigente hasta ' +
        new Date(reservation.vence).toLocaleTimeString('es-MX') + '. Movimiento físico bloqueado. ';
      status.append(cancel);
    }
  } catch {
    target.textContent = 'El catálogo temporalmente no está disponible.';
    entries.replaceChildren();
    status.textContent = '';
  }
}
