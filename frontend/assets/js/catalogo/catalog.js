import { api } from '../core/api-client.js';

export function renderCards(target, entries, empty) {
  target.replaceChildren(...entries.map(entry => {
    const article = document.createElement('article');
    const title = document.createElement('h3');
    const description = document.createElement('p');
    title.textContent = entry.nombre;
    description.textContent = entry.descripcion ?? entry.modelo ?? '';
    article.append(title, description);
    return article;
  }));
  if (!target.childNodes.length) target.textContent = empty;
}

export async function loadCatalog() {
  const target = document.getElementById('catalog');
  const status = document.getElementById('exhibition-status');
  target.textContent = 'Cargando catálogo…';
  try {
    const catalog = await api.catalog();
    if (!Array.isArray(catalog.modelos)) throw new Error('Catálogo inválido');
    renderCards(target, catalog.modelos, 'Sin modelos publicados.');
    status.textContent = 'La reserva y el acceso de invitados requieren una sesión temporal de AWS.';
  } catch {
    target.textContent = 'El catálogo temporalmente no está disponible.';
    status.textContent = '';
  }
}
