import { mountAdministrativeResources } from './management.js';
import { api } from '../core/api-client.js';

export function mountDashboard(root, { selected, user }) {
  const metrics = root.querySelector('#admin-metrics');
  const views = [...root.querySelectorAll('[data-admin-view]')];
  const tabs = [...root.querySelectorAll('[data-admin-tab]')];
  let commandRead = 0;
  const resources = mountAdministrativeResources(views, user);

  function updateMetrics(models, units, exhibition) {
    const entries = [
      ['Modelos publicados', models], ['Unidades autorizadas', units], ['Entradas de exhibición', exhibition],
    ];
    metrics.replaceChildren(...entries.map(([label, value]) => {
      const item = document.createElement('article');
      const name = document.createElement('p');
      const total = document.createElement('strong');
      name.textContent = label;
      total.textContent = value ?? 'Sin verificar';
      item.append(name, total);
      return item;
    }));
  }

  async function refreshCommands() {
    const generation = ++commandRead;
    const list = root.querySelector('#admin-commands');
    const unit = selected();
    list.textContent = unit ? 'Consultando catálogo de comandos…' : 'Selecciona una unidad.';
    if (!unit) return;
    try {
      const commands = await api.commands(unit.id_vehiculo);
      if (generation !== commandRead) return;
      list.replaceChildren(...commands.map(command => {
        const item = document.createElement('li');
        item.textContent = [command.codigo, command.nombre].join(' · ');
        return item;
      }));
      if (!commands.length) list.textContent = 'Esta unidad no tiene comandos registrados.';
    } catch {
      if (generation === commandRead) list.textContent = 'El catálogo de esta unidad no está disponible.';
    }
  }

  for (const button of tabs) button.addEventListener('click', () => {
    const tab = button.dataset.adminTab;
    for (const view of views) view.hidden = view.dataset.adminView !== tab;
    for (const item of tabs) item.setAttribute('aria-pressed', String(item === button));
    if (tab === 'commands') void refreshCommands();
    void resources.show(tab);
  });

  return {
    async summary(units) {
      updateMetrics(null, units.length, null);
      try {
        const catalog = await api.catalog();
        updateMetrics(catalog.modelos?.length, units.length, catalog.exhibicion?.length);
      } catch { /* Los datos públicos no están disponibles. */ }
    },
    unitChanged() {
      if (views.some(view => !view.hidden && view.dataset.adminView === 'commands')) void refreshCommands();
    },
  };
}
