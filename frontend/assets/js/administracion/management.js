import { request } from '../core/api-client.js';

const sections = {
  models: ['modelos'],
  assignments: ['asignaciones', { unidad: 'Unidad', usuario: 'Usuario', inicio: 'Inicio', fin: 'Fin' }],
  reservations: ['reservas', { unidad: 'Unidad', vence: 'Vencimiento' }],
  audit: ['auditoria', { accion: 'Acción', recurso: 'Recurso', actor: 'Actor', fecha: 'Fecha' }],
};

function modelForm(initial, submit) {
  const form = document.createElement('form');
  form.className = 'resource-form';
  for (const [name, title, limit] of [['nombre', 'Nombre', 80], ['descripcion', 'Descripción', 255]]) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.name = name;
    input.maxLength = limit;
    input.required = name === 'nombre';
    input.value = initial?.[name] ?? '';
    label.append(title, input);
    form.append(label);
  }
  const label = document.createElement('label');
  const active = document.createElement('input');
  active.type = 'checkbox';
  active.checked = initial?.activo ?? true;
  label.append(active, 'Publicado en catálogo');
  const button = document.createElement('button');
  button.type = 'submit';
  button.textContent = initial ? 'Guardar modelo' : 'Crear modelo';
  form.append(label, button);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    const values = new FormData(form);
    button.disabled = true;
    try {
      await submit(initial?.id, {
        nombre: values.get('nombre').trim(),
        descripcion: values.get('descripcion').trim() || null,
        activo: active.checked,
      });
    } finally {
      button.disabled = false;
    }
  });
  return form;
}

function recordsTable(fields, records) {
  const table = document.createElement('table');
  const headers = table.createTHead().insertRow();
  for (const title of Object.values(fields)) {
    const heading = document.createElement('th');
    heading.scope = 'col';
    heading.textContent = title;
    headers.append(heading);
  }
  const body = table.createTBody();
  for (const record of records) {
    const row = body.insertRow();
    for (const key of Object.keys(fields)) row.insertCell().textContent = record[key] ?? '—';
  }
  const container = document.createElement('div');
  container.className = 'table-responsive';
  container.append(table);
  return container;
}

export function mountAdministrativeResources(views, user) {
  let sequence = 0;
  async function show(tab) {
    const read = ++sequence;
    if (!Object.hasOwn(sections, tab) || user()?.rol !== 'ADMINISTRADOR') return;
    const account = user();
    const current = () => sequence === read && user()?.id === account.id && user()?.csrf === account.csrf;
    const host = views.find(view => view.dataset.adminView === tab).querySelector('[data-admin-records]');
    const [resource, fields] = sections[tab];
    const path = '/api/administracion/' + resource;
    host.textContent = 'Consultando datos…';
    try {
      const records = await request(path);
      if (!current()) return;
      const status = document.createElement('p');
      status.setAttribute('role', 'status');
      if (!records.length) status.textContent = 'Sin registros.';
      if (fields) {
        host.replaceChildren(status);
        if (records.length) host.append(recordsTable(fields, records));
        return;
      }
      async function save(id, data) {
        if (!current() || !account.csrf) return;
        status.textContent = 'Guardando…';
        try {
          await request(id ? path + '/' + encodeURIComponent(id) : path,
            { method: id ? 'PUT' : 'POST', body: data, csrf: account.csrf });
          if (current()) await show(tab);
        } catch (error) {
          status.textContent = error.message;
        }
      }
      host.replaceChildren(status, modelForm(null, save), ...records.map(record => modelForm(record, save)));
    } catch (error) {
      if (!current()) return;
      host.textContent = error.status === 404
        ? 'Esta revisión del servidor todavía no ofrece el recurso.' : error.message;
    }
  }
  return { show };
}
