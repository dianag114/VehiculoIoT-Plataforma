import { api, request } from '../core/api-client.js';

const $ = id => document.getElementById(id);
const pathFor = (plural, id) => '/api/' + plural + '/' + encodeURIComponent(id);

function button(label, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.addEventListener('click', action);
  return element;
}

function labelInput(label, name, value, type = 'text') {
  const wrapper = document.createElement('label');
  const input = document.createElement('input');
  input.name = name;
  input.type = type;
  input.required = true;
  if (name === 'descripcion') input.required = false;
  if (name === 'nombre') input.maxLength = 80;
  if (name === 'descripcion') input.maxLength = 255;
  input.value = value ?? '';
  wrapper.append(label, input);
  return wrapper;
}

function knownActive(record) {
  if ([true, 1, '1'].includes(record.activo)) return true;
  if ([false, 0, '0'].includes(record.activo)) return false;
}

function descriptionFields(values) {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim() || null]));
}

export function mountResources({ selected, user, refresh, onDenied, demoAvailable, demoStart, demoStatus, demoCancel }) {
  const demoHost = $('user-demos');
  let loaded = 0;
  let activeDemo;
  let startingDemo = false;
  const reportDemo = result => {
    $('demo-result').textContent = result.estado + ' · ' + result.confirmados + '/' + result.total;
  };
  function updateDemoButtons() {
    for (const button of demoHost.querySelectorAll('[data-demo-start]')) {
      button.disabled = Boolean(activeDemo || startingDemo) || !demoAvailable();
    }
  }
  async function runDemo(demo, unit) {
    if (activeDemo || startingDemo || !demoAvailable()) return;
    startingDemo = true;
    updateDemoButtons();
    try {
      let result = await demoStart(Number(demo.id_demo));
      activeDemo = result.id;
      reportDemo(result);
      while (result.estado === 'DEMO_ACTIVA' && selected() === unit && activeDemo === result.id) {
        await new Promise(resolve => setTimeout(resolve, 400));
        if (selected() !== unit || activeDemo !== result.id) break;
        result = await demoStatus(result.id);
        reportDemo(result);
      }
    } catch (error) {
      $('demo-result').textContent = error.message;
    } finally {
      activeDemo = undefined;
      startingDemo = false;
      updateDemoButtons();
    }
  }
  const readDemo = (demo, unit) => Promise.all([
    api.commands(unit.id_vehiculo), request(pathFor('demos', demo.id_demo) + '/movimientos'),
  ]);
  const write = (path, method, body) => {
    const csrf = user()?.csrf;
    if (!csrf) throw new Error('La sesión no incluye protección CSRF. Vuelve a iniciar sesión.');
    return request(path, { method, body, csrf });
  };

  async function action(target, operation, done) {
    const unit = selected();
    const generation = loaded;
    target.textContent = 'Guardando…';
    try {
      await operation();
      if (generation !== loaded) return;
      target.textContent = 'Cambios guardados.';
      if (done) await done();
    } catch (error) {
      if (generation === loaded) target.textContent = error.message;
      onDenied(error, unit);
    }
  }

  function submitForm(form, handler) {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const submit = form.querySelector('[type=submit]');
      if (submit.disabled) return;
      submit.disabled = true;
      try { await handler(Object.fromEntries(new FormData(form))); }
      finally { submit.disabled = false; }
    });
  }

  function createForm(fields, callback) {
    const form = document.createElement('form');
    form.className = 'resource-form';
    const save = document.createElement('button');
    save.type = 'submit';
    save.textContent = 'Guardar';
    form.append(...fields, save);
    submitForm(form, callback);
    return form;
  }

  async function showMovements(host, demo, unit, generation) {
    const demoPath = pathFor('demos', demo.id_demo);
    try {
      const [commands, movements] = await readDemo(demo, unit);
      if (generation !== loaded) return;
      const list = document.createElement('ol');
      list.className = 'demo-moves';
      const ordered = [...movements].sort((a, b) => Number(a.orden) - Number(b.orden));
      const total = ordered.reduce((sum, item) => sum + Number(item.duracion_ms) + Number(item.pausa_ms ?? 0), 0);
      const metadata = document.createElement('p');
      metadata.className = 'muted';
      metadata.textContent = ordered.length + ' movimientos · ' + total + ' ms en total';
      function commandSelect(value) {
        const select = document.createElement('select');
        select.name = 'id_comando';
        select.setAttribute('aria-label', 'Comando');
        select.required = true;
        for (const command of commands) {
          if (Number(command.activo) !== 1 && Number(command.id_comando) !== Number(value)) continue;
          select.add(new Option(command.nombre ?? command.codigo, command.id_comando));
        }
        if (value !== undefined) select.value = value;
        return select;
      }
      function movementFields(movement) {
        const fields = [
          commandSelect(movement.id_comando), labelInput('Orden', 'orden', movement.orden, 'number'),
          labelInput('Duración (ms)', 'duracion_ms', movement.duracion_ms, 'number'),
          labelInput('Pausa (ms)', 'pausa_ms', movement.pausa_ms ?? 0, 'number'),
        ];
        for (const field of fields.slice(1)) {
          const input = field.querySelector('input');
          input.min = input.name === 'orden' ? '1' : '0';
          input.step = '1';
        }
        return fields;
      }
      const numericFields = values => Object.fromEntries(
        Object.entries(values).map(([key, value]) => [key, Number(value)]));
      const reload = () => showMovements(host, demo, unit, generation);
      const previous = ordered.map(movement => Number(movement.id_demo_movimiento));
      function move(index, offset) {
        const desired = [...previous];
        const target = index + offset;
        [desired[index], desired[target]] = [desired[target], desired[index]];
        return action($('demo-result'), () => write(demoPath + '/orden', 'PUT', {
          orden_anterior: previous, orden_nuevo: desired,
        }), reload);
      }

      for (const [index, movement] of ordered.entries()) {
        const item = document.createElement('li');
        const command = commands.find(entry => Number(entry.id_comando) === Number(movement.id_comando));
        const rowTitle = document.createElement('strong');
        rowTitle.textContent = (movement.comando ?? command?.nombre ?? 'Comando ' + movement.id_comando) +
          ' · ' + movement.duracion_ms + ' ms';
        item.append(rowTitle, createForm(movementFields(movement), values => action($('demo-result'), () =>
          write(pathFor('movimientos-demo', movement.id_demo_movimiento), 'PUT', numericFields(values)), reload)));
        const up = button('Subir en la secuencia', () => void move(index, -1));
        up.disabled = index === 0;
        const down = button('Bajar en la secuencia', () => void move(index, 1));
        down.disabled = index === ordered.length - 1;
        item.append(up, down);
        item.append(button('Quitar', () => {
          if (!confirm('¿Quitar este movimiento de la demostración?')) return;
          void action($('demo-result'), () => write(pathFor('movimientos-demo', movement.id_demo_movimiento), 'DELETE'),
            () => showMovements(host, demo, unit, generation));
        }));
        list.append(item);
      }
      const nextOrder = Number(ordered.at(-1)?.orden ?? 0) + 1;
      const form = createForm(movementFields({ orden: nextOrder, duracion_ms: 500, pausa_ms: 300 }),
        values => action($('demo-result'), () =>
          write(demoPath + '/movimientos', 'POST', numericFields(values)), reload));
      form.querySelector('[type=submit]').textContent = 'Añadir movimiento';
      host.replaceChildren(metadata, list, form);
    } catch (error) {
      if (generation === loaded) host.textContent = error.message;
      onDenied(error, unit);
    }
  }

  async function demos() {
    const generation = ++loaded;
    const unit = selected();
    if (!unit || !user()) return;
    $('demo-form').hidden = false;
    $('unit-result').textContent = '';
    $('inventory-editor').hidden = user().rol !== 'ADMINISTRADOR';
    const form = $('unit-form');
    for (const key of ['nombre', 'modelo', 'descripcion', 'microcontrolador']) form.elements[key].value = unit[key] ?? '';
    demoHost.textContent = 'Consultando demostraciones…';
    try {
      const records = await request(pathFor('vehiculos', unit.id_vehiculo) + '/demos');
      if (generation !== loaded) return;
      demoHost.replaceChildren();
      if (!records.length) demoHost.textContent = 'Esta unidad aún no tiene demostraciones.';
      for (const demo of records) {
        if (demo.id_demo == null) continue;
        const article = document.createElement('article');
        article.className = 'demo-card';
        const title = document.createElement('h3');
        title.textContent = demo.nombre;
        const description = document.createElement('p');
        description.className = 'muted';
        const status = knownActive(demo);
        description.textContent = [demo.descripcion, unit.nombre, status === undefined ? null :
          status ? 'Activa' : 'Inactiva'].filter(Boolean).join(' · ');
        const play = document.createElement('button');
        play.type = 'button';
        play.textContent = 'Ejecutar DEMO';
        play.dataset.demoStart = '';
        play.disabled = Boolean(activeDemo || startingDemo) || !demoAvailable();
        play.addEventListener('click', () => void runDemo(demo, unit));
        const cancel = button('Cancelar ejecución', async () => {
          if (!activeDemo || selected() !== unit) return;
          try {
            reportDemo(await demoCancel(activeDemo));
            activeDemo = undefined;
          } catch (error) {
            $('demo-result').textContent = error.message;
          }
        });
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Editar demostración y movimientos';
        const movements = document.createElement('div');
        details.append(summary, createForm([
          labelInput('Nombre', 'nombre', demo.nombre),
          labelInput('Descripción', 'descripcion', demo.descripcion),
        ], values => action($('demo-result'), () => {
          const activo = knownActive(demo);
          if (activo === undefined) throw new Error('La API no informó si esta demostración está activa.');
          return write(pathFor('demos', demo.id_demo), 'PUT', { ...descriptionFields(values), activo });
        }, demos)),
        movements, button('Desactivar demostración', () => {
          if (!confirm('¿Desactivar esta demostración?')) return;
          void action($('demo-result'), () => write(pathFor('demos', demo.id_demo), 'DELETE'), demos);
        }));
        details.addEventListener('toggle', () => {
          if (details.open && !movements.childNodes.length) void showMovements(movements, demo, unit, generation);
        });
        article.append(title, description, play, cancel, details);
        demoHost.append(article);
      }
    } catch (error) {
      if (generation === loaded) demoHost.textContent = error.message;
      onDenied(error, unit);
    }
  }

  $('demo-complete').addEventListener('click', () => {
    const unit = selected();
    if (!unit) return;
    void action($('demo-result'), () => write('/api/demos/completa/' +
      encodeURIComponent(unit.id_vehiculo), 'POST'), demos);
  });

  submitForm($('unit-form'), async values => {
    const unit = selected();
    if (user()?.rol !== 'ADMINISTRADOR' || !unit) return;
    await action($('unit-result'), async () => {
      const path = pathFor('vehiculos', unit.id_vehiculo);
      const status = knownActive(unit);
      const activo = status ?? knownActive(await request(path));
      if (activo === undefined) throw new Error('La API no informó si esta unidad está activa.');
      return write(path, 'PUT', { ...descriptionFields(values), activo });
    }, refresh);
  });

  submitForm($('unit-create'), async values => {
    if (user()?.rol !== 'ADMINISTRADOR') return;
    await action($('unit-create-result'), () => write('/api/vehiculos', 'POST', descriptionFields(values)), async () => {
      $('unit-create').reset();
      await refresh();
    });
  });

  submitForm($('demo-form'), async values => {
    if (!user() || !selected()) return;
    const form = $('demo-form');
    await action($('demo-result'), () => write('/api/demos', 'POST', {
      ...descriptionFields(values), id_vehiculo: Number(selected().id_vehiculo),
    }), async () => {
      form.reset();
      await demos();
    });
  });

  function clear() {
    loaded += 1;
    demoHost.replaceChildren();
    $('demo-form').hidden = true;
    $('demo-form').reset();
    $('unit-form').reset();
    $('inventory-editor').open = false;
    $('unit-result').textContent = '';
    $('demo-result').textContent = '';
    $('inventory-editor').hidden = true;
  }

  return { demos, updateDemoButtons, clear };
}
