import { mount as mountManual } from './manual-panel.js';

const views = { manual: 'control', vision: 'gestos', sensor: 'giroscopio', voice: 'voz' };
const assets = new URL('../../', import.meta.url);
const loaders = {
  manual: async () => ({ mount: mountManual }),
  vision: () => import('../gestos/camera-panel.js'),
  sensor: () => import('../giroscopio/sensor-panel.js'),
  voice: () => import('../voz/voice-panel.js'),
};

function stylesheet(root, path, signal) {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL(path, assets).href;
    function finish(error) {
      signal.removeEventListener('abort', abort);
      link.onload = link.onerror = null;
      if (error) reject(error);
      else resolve();
    }
    const abort = () => finish(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    link.onload = () => finish();
    link.onerror = () => finish(new Error('No se pudo cargar ' + path));
    root.append(link);
  });
}

export async function mountPractice(method, host, bridge) {
  const name = views[method];
  const signal = AbortSignal.timeout(12000);
  const [response, { mount }] = await Promise.all([
    fetch(new URL('views/' + name + '.html', assets), { signal }),
    loaders[method](),
  ]);
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
    throw new Error('No se pudo cargar la vista de ' + name + ' (HTTP ' + response.status + ')');
  }
  const template = document.createElement('template');
  template.innerHTML = await response.text();
  const view = template.content.firstElementChild;
  if (!view?.matches('.practice-' + name) || view.nextElementSibling) {
    throw new Error('El servidor no entregó la vista esperada de ' + name);
  }

  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  root.replaceChildren();
  try {
    signal.throwIfAborted();
    await Promise.all(['vendor/bootstrap.min.css', 'css/' + name + '.css', 'css/practicas.css']
      .map(path => stylesheet(root, path, signal)));
    root.append(view);
    const panel = mount(root, bridge);
    globalThis.lucide?.createIcons({ root, attrs: { 'aria-hidden': 'true' } });
    return panel;
  } catch (error) {
    root.replaceChildren();
    throw error;
  }
}
