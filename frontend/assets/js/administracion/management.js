import { request } from '../core/api-client.js';

const sections = {
  models: ['modelos'],
  customers: ['clientes'],
  commercialStock: ['inventario', { unidad: 'Unidad', nombre: 'Nombre', uso: 'Uso', disponible: 'Disponible' }],
  commercialAssignments: ['asignaciones-clientes', { unidad: 'Unidad', cliente: 'Cliente', inicio: 'Inicio', fin: 'Fin' }],
  assignments: ['asignaciones', { unidad: 'Unidad', usuario: 'Usuario', inicio: 'Inicio', fin: 'Fin' }],
  reservations: ['reservas', { unidad: 'Unidad', vence: 'Vencimiento' }],
  audit: ['auditoria', { accion: 'Acción', recurso: 'Recurso', actor: 'Actor', fecha: 'Fecha' }],
};

function modelForm(initial, submit, customer) {
  const form = document.createElement('form');
  form.className = 'resource-form';
  const optional = customer ? ['email', 'Correo de contacto', 190] : ['descripcion', 'Descripción', 255];
  for (const [name, title, limit] of [['nombre', 'Nombre', customer ? 120 : 80], optional]) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.name = name;
    if (name === 'email') input.type = 'email';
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
  label.append(active, customer ? 'Cliente activo' : 'Publicado en catálogo');
  const button = document.createElement('button');
  button.type = 'submit';
  button.textContent = customer ? (initial ? 'Guardar cliente' : 'Crear cliente') : (initial ? 'Guardar modelo' : 'Crear modelo');
  form.append(label, button);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    const values = new FormData(form);
    button.disabled = true;
    try {
      await submit(initial?.id, {
        nombre: values.get('nombre').trim(),
        [optional[0]]: values.get(optional[0]).trim() || null,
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
    for (const key of Object.keys(fields)) row.insertCell().textContent = typeof record[key] === 'boolean' ? (record[key] ? 'Sí' : 'No') : record[key] ?? '—';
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
        async function change(path, method, body, button) {
          if (!current() || !account.csrf || button.disabled) return;
          button.disabled = true;
          try {
            await request(path, { method, body, csrf: account.csrf });
            if (current()) await show(tab);
          } catch (error) {
            status.textContent = error.message;
          } finally {
            button.disabled = false;
          }
        }
        function addButton(target, label, operation) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = label;
          button.addEventListener('click', () => operation(button));
          target.append(button);
        }
        if (tab === 'reservations') for (const record of records) {
          if (!Number.isInteger(record.generacion)) continue;
          addButton(host, 'Cancelar reserva · unidad ' + record.unidad, button => change(
            path + '/' + record.unidad + '/' + record.generacion, 'DELETE', undefined, button));
        }
        if (tab === 'commercialStock' && records.length) {
          const customers = await request('/api/administracion/clientes');
          if (!current()) return;
          for (const record of records) {
            const group = document.createElement('div');
            group.className = 'resource-form';
            const title = document.createElement('strong');
            title.textContent = record.nombre;
            group.append(title);
            const unitPath = path + '/' + record.unidad;
            if (record.cliente) addButton(group, 'Desasignar cliente', button =>
              change(unitPath + '/cliente', 'DELETE', undefined, button));
            if (record.operador) addButton(group, 'Desasignar operador', button =>
              change(unitPath + '/operador', 'DELETE', undefined, button));
            if (record.disponible) {
              addButton(group, record.uso === 'EXHIBICION' ? 'Volver a inventario' : 'Publicar en exhibición',
                button => change(unitPath + '/exhibicion', 'PUT',
                  { exhibicion: record.uso !== 'EXHIBICION', version: record.version }, button));
              if (record.uso === 'INVENTARIO') {
                addButton(group, 'Asignar al operador', button => change(unitPath + '/operador', 'PUT', undefined, button));
                const client = document.createElement('select');
                client.setAttribute('aria-label', 'Cliente para ' + record.nombre);
                client.add(new Option('Selecciona un cliente', ''));
                for (const customer of customers.filter(entry => entry.activo)) {
                  client.add(new Option(customer.nombre, customer.id));
                }
                group.append(client);
                addButton(group, 'Asignar cliente', button => {
                  if (client.value) void change(unitPath + '/cliente', 'POST', { cliente_id: Number(client.value) }, button);
                });
              }
            }
            host.append(group);
          }
        }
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
      const customer = tab === 'customers';
      host.replaceChildren(status, modelForm(null, save, customer), ...records.map(record => modelForm(record, save, customer)));
    } catch (error) {
      if (!current()) return;
      host.textContent = error.status === 404
        ? 'Esta revisión del servidor todavía no ofrece el recurso.' : error.message;
    }
  }
  return { show };
}
