export function mountNavigation({ onLeaveControl }) {
  const navigation = document.getElementById('navigation');
  const panels = {
    home: ['home'],
    control: ['operator', 'monitor', 'demos-area'],
    monitoring: ['monitor'],
    vehicles: ['vehicles-area'],
    administration: ['admin'],
    catalog: ['catalog-area'],
  };
  let current;
  let permitted = new Set();

  function go(page) {
    if (!permitted.has(page)) return;
    if (current === 'control' && page !== current) onLeaveControl();
    for (const panel of new Set(Object.values(panels).flat())) {
      document.getElementById(panel).hidden = !panels[page].includes(panel);
    }
    for (const button of navigation.querySelectorAll('[data-page]')) {
      if (button.dataset.page === page) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    current = page;
  }

  navigation.addEventListener('click', event => {
    const button = event.target.closest('[data-page]');
    if (button) go(button.dataset.page);
  });

  return {
    show(role, page) {
      document.getElementById('access').hidden = true;
      document.getElementById('platform').hidden = false;
      permitted = new Set(role
        ? ['home', 'control', 'monitoring', 'vehicles', 'catalog']
        : ['catalog']);
      if (role === 'ADMINISTRADOR') permitted.add('administration');
      navigation.hidden = permitted.size === 1;
      for (const button of navigation.querySelectorAll('[data-page]')) {
        button.hidden = !permitted.has(button.dataset.page);
      }
      document.getElementById('unit-selector').hidden = !role;
      document.getElementById('back-to-access').hidden = Boolean(role);
      go(page);
    },
    get current() { return current; },
  };
}
