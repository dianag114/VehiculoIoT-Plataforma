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

export function mountResources({ selected, user, refresh, onDenied, preview, canPrepareOperation, prepareOperation,
  playStoredDemo, currentPage }) {
  const demoHost = $('user-demos');
  const controlDemos = $('control-stored-demos');
  let loaded = 0;
  const readDemo = (demo, unit) => Promise.all([
    api.commands(unit.id_vehiculo), request(pathFor('demos', demo.id_demo) + '/movimientos'),
  ]);
  function orderedSteps(commands, ordered) {
    const orders = new Set();
    return ordered.map(movement => {
      const matches = commands.filter(entry => Number(entry.id_comando) === Number(movement.id_comando));
      const code = Number(matches[0]?.codigo);
      const duration = Number(movement.duracion_ms);
      const pause = Number(movement.pausa_ms ?? 0);
      const order = Number(movement.orden);
      if (matches.length !== 1 || Number(matches[0].activo) !== 1 ||
          !Number.isInteger(code) || code < 1 || code > 9 ||
          !Number.isInteger(order) || order < 1 || orders.has(order) ||
          !Number.isInteger(duration) || duration < 0 || duration > 30000 ||
          !Number.isInteger(pause) || pause < 0 || pause > 30000) return null;
      orders.add(order);
      return { code, commandId: Number(matches[0].id_comando), duration, pause };
    });
  }

  function playbackButton(label, demo, unit, generation, feedback) {
    const play = button(label, async () => {
      if (play.disabled) return;
      const page = currentPage();
      play.disabled = true;
      feedback.textContent = 'Cargando la secuencia…';
      try {
        const [commands, stored] = await readDemo(demo, unit);
        if (generation !== loaded || selected() !== unit || currentPage() !== page) return;
        const steps = orderedSteps(commands, [...stored].sort((a, b) => Number(a.orden) - Number(b.orden)));
        if (!steps.length || !steps.every(Boolean)) throw new Error('La demo no tiene una secuencia válida para esta unidad.');
        feedback.textContent = '';
        if (!playStoredDemo(demo.nombre, unit.id_vehiculo, steps)) {
          feedback.textContent = 'La demo requiere una secuencia compatible y un canal de operación inactivo o autorizado.';
        }
      } catch (error) {
        if (generation !== loaded || currentPage() !== page) return;
        feedback.textContent = error.message;
        onDenied(error, unit);
      } finally {
        play.disabled = false;
      }
    });
    return play;
  }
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
      const steps = orderedSteps(commands, ordered);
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
      for (const movement of ordered) {
        const item = document.createElement('li');
        const command = commands.find(entry => Number(entry.id_comando) === Number(movement.id_comando));
        const rowTitle = document.createElement('strong');
        rowTitle.textContent = (movement.comando ?? command?.nombre ?? 'Comando ' + movement.id_comando) +
          ' · ' + movement.duracion_ms + ' ms · Pausa ' + (movement.pausa_ms ?? 0) + ' ms';
        item.append(rowTitle, createForm(movementFields(movement), values => action($('demo-result'), () =>
          write(pathFor('movimientos-demo', movement.id_demo_movimiento), 'PUT', numericFields(values)), reload)));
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
      const controls = [];
      if (knownActive(demo) && steps.length && steps.every(Boolean)) {
        controls.push(button('Previsualizar en el gemelo', () => {
          if (generation !== loaded || selected() !== unit) return;
          if (!preview(demo.nombre, steps)) {
            $('demo-result').textContent = 'Apaga el control y espera a que termine cualquier orden.';
          }
        }));
        const compatible = steps.some(step => step.code !== 9) && steps.every((step, index) =>
          step.code === 9 ? index === steps.length - 1 : step.duration > 0);
        if (compatible && canPrepareOperation()) {
          const physicalSteps = steps.map(step => step.code === 9 ? step : { ...step, duration: 200, configuredDuration: step.duration });
          const note = document.createElement('p');
          note.className = 'muted';
          note.textContent = 'En operación física se conservan las pausas. Los movimientos con control continuo usan la duración configurada.';
          controls.push(note);
          controls.push(button('Seleccionar para operación física', () => {
            if (generation !== loaded || selected() !== unit) return;
            if (!prepareOperation(demo.nombre, unit.id_vehiculo, physicalSteps)) {
              $('demo-result').textContent = 'La unidad requiere un canal habilitado para operación física.';
            }
          }));
        } else if (!compatible) {
          const note = document.createElement('p');
          note.className = 'muted';
          note.textContent = 'La operación física admite movimientos de 200 ms y DETENER al final.';
          controls.push(note);
        }
      }
      host.replaceChildren(metadata, ...controls, list, form);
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
      controlDemos.replaceChildren();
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
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Consultar secuencia y editar';
        const movements = document.createElement('div');
        details.append(summary, createForm([
          labelInput('Nombre', 'nombre', demo.nombre),
          labelInput('Descripción', 'descripcion', demo.descripcion),
        ], values => action($('demo-result'), () => {
          const activo = knownActive(demo);
          if (activo === undefined) throw new Error('La API no informó si esta demostración está activa.');
          return write(pathFor('demos', demo.id_demo), 'PUT', { ...descriptionFields(values), activo });
        }, demos)),
        movements, button('Eliminar demostración', () => {
          if (!confirm('¿Eliminar esta demostración?')) return;
          void action($('demo-result'), () => write(pathFor('demos', demo.id_demo), 'DELETE'), demos);
        }));
        details.addEventListener('toggle', () => {
          if (details.open && !movements.childNodes.length) void showMovements(movements, demo, unit, generation);
        });
        article.append(title, description);
        if (status) {
          article.append(playbackButton('Reproducir', demo, unit, generation, $('demo-result')));
          controlDemos.append(playbackButton('Reproducir ' + demo.nombre, demo, unit, generation, $('preview-status')));
        }
        article.append(details);
        demoHost.append(article);
      }
    } catch (error) {
      if (generation === loaded) demoHost.textContent = error.message;
      onDenied(error, unit);
    }
  }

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
    controlDemos.replaceChildren();
    $('demo-form').hidden = true;
    $('demo-form').reset();
    $('unit-form').reset();
    $('inventory-editor').open = false;
    $('unit-result').textContent = '';
    $('demo-result').textContent = '';
    $('inventory-editor').hidden = true;
  }

  return { demos, clear };
}
