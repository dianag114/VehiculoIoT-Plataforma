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
  const exhibition = document.getElementById('exhibition');
  const entries = document.getElementById('exhibition-units');
  const status = document.getElementById('exhibition-status');
  exhibition.hidden = true;
  target.textContent = 'Cargando catálogo…';
  try {
    const catalog = await api.catalog();
    if (!Array.isArray(catalog.modelos)) throw new Error('Catálogo inválido');
    renderCards(target, catalog.modelos, 'Sin modelos publicados.');
    const units = Array.isArray(catalog.exhibicion) ? catalog.exhibicion : [];
    renderCards(entries, units, 'Sin unidades publicadas.');
    exhibition.hidden = units.length === 0;
    status.textContent = catalog.prueba_fisica_habilitada === false
      ? 'La prueba física está deshabilitada.'
      : 'Consulta la disponibilidad de pruebas con el administrador.';
  } catch {
    target.textContent = 'El catálogo temporalmente no está disponible.';
    entries.replaceChildren();
    status.textContent = '';
  }
}
