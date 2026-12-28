/* Gloam: small building blocks shared by the popup and the settings page. */
(function (root) {
  'use strict';
  const G = root.Gloam;

  /** h('p', { class: 'x', onclick }, 'text', child) */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
      else if (k in el && typeof v === 'boolean') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
    return el;
  }

  /** A theme as a radio button that looks like a page wearing it. */
  function themeTile(theme, { name, checked, onpick }) {
    return h('label', { class: 'theme', title: theme.name },
      h('input', { type: 'radio', name, value: theme.id, checked: !!checked, 'aria-label': `${theme.name}, ${theme.kind} theme`, onchange: () => onpick(theme) }),
      h('span', { class: 'page', 'aria-hidden': 'true', style: { background: theme.bg, color: theme.fg } }, 'Aa', h('i', { style: { background: theme.accent } })),
      h('span', { class: 'name', 'aria-hidden': 'true' }, theme.name));
  }

  /** Save at most every 80 ms while something is being dragged, and always save the last value. */
  function saver(get) {
    let timer = 0, last = 0;
    return () => {
      clearTimeout(timer);
      const wait = Math.max(0, 80 - (Date.now() - last));
      timer = setTimeout(() => { last = Date.now(); G.save(get()); }, wait);
    };
  }

  const clock = (t) => {
    const [hh, mm] = t.split(':').map(Number);
    return new Date(2000, 0, 1, hh, mm).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };

  Object.assign(G, { h, themeTile, saver, clock });
})(globalThis);
