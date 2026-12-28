/* Gloam: the settings page. Everything saves itself; open pages change as you go. */
(async function () {
  'use strict';
  const G = globalThis.Gloam;
  const { api, h } = G;
  const { makeMap, parse, readComputed } = G.color;
  const $ = (id) => document.getElementById(id);
  let settings = await G.load();
  const save = G.saver(() => settings);
  const change = (fn) => { fn(); save(); draw(); };
  let draft = null; // the theme being made or edited

  /* ───────── Views ───────── */
  const VIEWS = ['look', 'when', 'websites'];
  function route() {
    const view = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'look';
    for (const s of document.querySelectorAll('[data-view]')) s.hidden = s.dataset.view !== view;
    for (const a of document.querySelectorAll('.links a')) a.toggleAttribute('aria-current', a.hash === '#' + view);
    draw();
  }
  addEventListener('hashchange', route);

  /* ───────── The sample page: an ordinary light website, and the same page after Gloam ───────── */
  const SAMPLE = {
    page: ['#ffffff', 'B'], bar: ['#f3f5f7', 'B'], edge: ['#dde2e7', 'D'], card: ['#f8f9fb', 'B'], ink: ['#1c2126', 'F'], soft: ['#5b6670', 'F'],
    link: ['#0b5fcc', 'F'], go: ['#0b5fcc', 'B'], 'go-ink': ['#ffffff', 'F'], tip: ['#fff1c2', 'B'], 'tip-ink': ['#584200', 'F'],
  };
  const DUSK = '<svg viewBox="0 0 480 130" aria-hidden="true"><rect width="480" height="130" fill="#7b9db3"/><rect y="38" width="480" height="24" fill="#a9b7b4"/><rect y="62" width="480" height="22" fill="#e6bd86"/><path d="M196 84a44 44 0 0 1 88 0z" fill="#fff0c9"/><rect y="84" width="480" height="46" fill="#2f5468"/><rect x="204" y="92" width="72" height="4" rx="2" fill="#fff0c9"/><rect x="218" y="103" width="44" height="4" rx="2" fill="#d9c79f"/><path d="M0 84l60-16 52 10 40-6 28 12zM480 84l-70-22-46 14-34 8z" fill="#22404f"/></svg>';
  function sample(paint, hidden) {
    const el = h('article', { class: 'sample', 'aria-hidden': hidden ? 'true' : undefined },
      h('div', { class: 'bar' }, h('b', {}, 'The Evening Almanac'), h('span', {}, 'Sky'), h('span', {}, 'Tides'), h('span', {}, 'Weather')),
      h('div', { class: 'text' },
        h('h3', {}, 'How long does dusk last?'),
        h('p', {}, 'Dusk has three stages, set by how far the sun has dropped below the horizon. ', h('span', { class: 'link' }, 'Near the equator'), ' all three pass in a little over an hour. Farther north they can take most of the night.'),
        h('div', { class: 'art' }),
        h('div', { class: 'facts' }, ...[['Civil dusk', '6° below'], ['Nautical dusk', '12° below'], ['Astronomical dusk', '18° below']].map(([a, b]) => h('div', {}, h('small', {}, a), h('b', {}, b)))),
        h('div', { class: 'end' }, h('span', { class: 'go' }, 'See tonight’s times'), h('span', { class: 'tip' }, 'Cloud makes it darker sooner.'))));
    el.querySelector('.art').innerHTML = DUSK;
    for (const [k, [hex, role]] of Object.entries(SAMPLE)) el.style.setProperty('--' + k, paint(hex, role));
    return el;
  }
  function drawPreview() {
    const theme = draft || G.findTheme(settings, settings.theme) || G.THEMES[0];
    const map = makeMap(theme, { brightness: settings.brightness, contrast: settings.contrast, links: settings.links });
    const after = sample((hex, role) => map.out(role, parse(hex)), false);
    if (settings.dimImages) after.querySelector('.art').style.filter = `brightness(${1 - settings.dimImages / 100})`;
    $('compare').replaceChildren(sample((hex) => hex, true), after);
    $('split-name').textContent = theme.name || 'Your theme';
  }
  const setSplit = () => $('compare').style.setProperty('--split', $('split').value + '%');
  $('split').addEventListener('input', setSplit);

  /* ───────── Look ───────── */
  const signed = (v) => (v > 0 ? `+${v}` : String(v).replace('-', '−'));
  const refocusTheme = () => { const el = document.querySelector('#chooser input:checked'); if (el) el.focus({ preventScroll: true }); };
  function drawLook() {
    const theme = G.findTheme(settings, settings.theme) || G.THEMES[0];
    const own = Object.values(settings.sites).filter((r) => r.theme).length;
    $('look-line').textContent = `${theme.name} is your theme${own ? `, except on ${own} ${own === 1 ? 'website that has its' : 'websites that have their'} own` : ' for every website'}.`;
    const tiles = (list) => list.map((t) => G.themeTile(t, { name: 'theme', checked: t.id === theme.id, onpick: () => { change(() => { settings.theme = t.id; }); refocusTheme(); } }));
    $('dark-themes').replaceChildren(...tiles(G.THEMES.filter((t) => t.kind === 'dark')));
    $('light-themes').replaceChildren(...tiles(G.THEMES.filter((t) => t.kind === 'light')));
    $('custom-themes').replaceChildren(...tiles(settings.custom));
    $('custom-block').hidden = !settings.custom.length;
    $('edit-theme').hidden = !settings.custom.some((t) => t.id === theme.id);
    $('editor').hidden = !draft;
    $('chooser').hidden = !!draft;
    $('new-theme').hidden = !!draft;
    for (const id of ['brightness', 'contrast', 'dimImages']) {
      if (document.activeElement !== $(id)) $(id).value = settings[id];
      $(id).nextElementSibling.textContent = id === 'dimImages' ? `${settings[id]}%` : signed(settings[id]);
    }
    $('links').checked = settings.links;
    drawPreview();
  }
  for (const id of ['brightness', 'contrast', 'dimImages']) $(id).addEventListener('input', (e) => change(() => { settings[id] = Number(e.target.value); }));
  $('links').addEventListener('change', (e) => change(() => { settings.links = e.target.checked; }));

  /* ───────── Making a theme ───────── */
  function edit(theme) {
    const base = G.findTheme(settings, settings.theme) || G.THEMES[0];
    draft = theme ? { ...theme } : { id: '', name: '', kind: base.kind, bg: base.bg, fg: base.fg, accent: base.accent };
    $('editor-title').textContent = theme ? `Edit ${theme.name}` : 'Make a theme';
    $('t-delete').hidden = !theme;
    $('t-name').value = draft.name;
    drawEditor();
    drawLook();
    $('t-name').focus();
  }
  function luminance(hex) {
    const f = (i) => { const v = parseInt(hex.substr(i, 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(1) + 0.7152 * f(3) + 0.0722 * f(5);
  }
  function drawEditor() {
    $('t-kind').replaceChildren(...[['dark', 'Dark'], ['light', 'Light']].map(([v, text]) => h('label', {}, h('input', {
      type: 'radio', name: 'kind', value: v, checked: draft.kind === v,
      onchange: () => { const twin = G.THEMES.find((t) => t.kind === v); draft = { ...draft, kind: v, bg: twin.bg, fg: twin.fg, accent: twin.accent }; drawEditor(); drawPreview(); },
    }), text)));
    for (const k of ['bg', 'fg', 'accent']) { $('t-' + k).value = draft[k]; document.querySelector(`[data-hex="${k}"]`).textContent = draft[k].toUpperCase(); }
    const [a, b] = [luminance(draft.bg), luminance(draft.fg)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    const wrongWay = draft.kind === 'dark' ? readComputed(draft.bg).L > 0.45 : readComputed(draft.bg).L < 0.6;
    $('t-contrast').textContent = wrongWay ? `This background is too ${draft.kind === 'dark' ? 'light for a dark' : 'dark for a light'} theme.`
      : `Text contrast is ${ratio.toFixed(1)} to 1, ${ratio >= 7 ? 'easy to read' : ratio >= 4.5 ? 'fine for reading' : 'too low to read comfortably'}.`;
  }
  for (const k of ['bg', 'fg', 'accent']) $('t-' + k).addEventListener('input', (e) => { draft[k] = e.target.value; drawEditor(); drawPreview(); });
  $('new-theme').addEventListener('click', () => edit(null));
  $('edit-theme').addEventListener('click', () => edit(settings.custom.find((t) => t.id === settings.theme)));
  $('t-cancel').addEventListener('click', () => { draft = null; drawLook(); $('new-theme').focus(); });
  $('t-delete').addEventListener('click', () => {
    if (!confirm(`Delete the theme “${draft.name}”? Websites that use it go back to Coal.`)) return;
    const id = draft.id;
    draft = null;
    change(() => {
      settings.custom = settings.custom.filter((t) => t.id !== id);
      if (settings.theme === id) settings.theme = 'coal';
      if (settings.dayTheme === id) settings.dayTheme = '';
      for (const site of Object.keys(settings.sites)) if (settings.sites[site].theme === id) G.setSite(settings, site, { theme: undefined });
    });
  });
  $('editor').addEventListener('submit', (e) => {
    e.preventDefault();
    const made = { ...draft, name: $('t-name').value.trim() || 'My theme' };
    draft = null;
    change(() => {
      if (!made.id) { made.id = 'own-' + Date.now().toString(36); settings.custom.push(made); }
      else settings.custom = settings.custom.map((t) => (t.id === made.id ? made : t));
      settings.theme = made.id;
    });
    refocusTheme();
  });

  /* ───────── When it's on ───────── */
  const MODES = [
    ['auto', 'Follow macOS', 'On when your Mac is in dark mode.'],
    ['on', 'Always', 'On day and night.'],
    ['schedule', 'On a schedule', 'On between two times that you choose.'],
    ['off', 'Only where I turn it on', 'Off everywhere until you switch a website on from the toolbar.'],
  ];
  const macDark = matchMedia('(prefers-color-scheme: dark)');
  function drawWhen() {
    const s = settings, now = new Date();
    $('when-line').textContent = s.mode === 'auto' ? `Your Mac is in ${macDark.matches ? 'dark' : 'light'} mode, so Gloam is ${macDark.matches ? 'on' : 'off'} right now.`
      : s.mode === 'on' ? 'Gloam is always on.'
        : s.mode === 'schedule' ? (G.inSchedule(s, now) ? `Gloam is on until ${G.clock(s.to)}.` : `Gloam comes on at ${G.clock(s.from)}.`)
          : `Gloam is on for ${Object.values(s.sites).filter((r) => r.state === 'on').length} websites.`.replace(' 1 websites', ' 1 website');
    $('modes').replaceChildren(...MODES.map(([v, title, text]) => h('label', {}, h('input', { type: 'radio', name: 'when', value: v, checked: s.mode === v, onchange: () => { change(() => { s.mode = v; }); document.querySelector('#modes :checked').focus(); } }), title, h('small', {}, text))));
    $('schedule').hidden = s.mode !== 'schedule';
    for (const id of ['from', 'to']) if (document.activeElement !== $(id)) $(id).value = s[id];
    const part = (t) => { const [a, b] = t.split(':').map(Number); return (a * 60 + b) / 14.4; };
    const theme = G.findTheme(s, s.theme) || G.THEMES[0], a = part(s.from), b = part(s.to);
    const spans = a < b ? [[a, b]] : a === b ? [[0, 100]] : [[a, 100], [0, b]];
    $('day').replaceChildren(
      ...spans.filter(([x, y]) => y > x).map(([x, y]) => h('span', { class: 'dark', style: { left: x + '%', width: y - x + '%', background: theme.bg } })),
      h('span', { class: 'now', style: { left: (now.getHours() * 60 + now.getMinutes()) / 14.4 + '%' } }),
      ...['00:00', '06:00', '12:00', '18:00', '24:00'].map((t, i) => h('span', { class: 'tick num' + (i === 4 ? ' last' : ''), style: { left: i * 25 + '%', transform: i === 0 ? 'none' : undefined } }, G.clock(t === '24:00' ? '00:00' : t))));
    $('day-theme').replaceChildren(h('option', { value: '' }, 'Leave websites as they are'), ...G.allThemes(s).filter((t) => t.kind === 'light').map((t) => h('option', { value: t.id }, t.name)));
    $('day-theme').value = s.dayTheme;
  }
  for (const id of ['from', 'to']) $(id).addEventListener('change', (e) => { if (e.target.value) change(() => { settings[id] = e.target.value; }); });
  $('day-theme').addEventListener('change', (e) => change(() => { settings.dayTheme = e.target.value; }));
  macDark.addEventListener('change', () => draw());

  /* ───────── Websites ───────── */
  const pick = (value, options, onchange, name) => { const el = h('select', { 'aria-label': name, onchange: (e) => onchange(e.target.value) }, options.map(([v, text]) => h('option', { value: v }, text))); el.value = value; return el; };
  function drawSites() {
    const names = Object.keys(settings.sites).sort();
    $('sites-line').textContent = names.length ? `${names.length} ${names.length === 1 ? 'website has its' : 'websites have their'} own settings.` : 'Every website uses the same settings.';
    $('native-dark').value = settings.nativeDark;
    $('sites').hidden = !names.length;
    $('no-sites').hidden = !!names.length;
    $('sites').tBodies[0].replaceChildren(...names.map((site) => {
      const r = settings.sites[site];
      const set = (patch) => change(() => { const kept = { ...r, ...patch }; settings.sites[site] = kept; for (const k of Object.keys(kept)) if (!kept[k]) delete kept[k]; });
      return h('tr', {},
        h('td', {}, site),
        h('td', {}, pick(r.state === 'off' ? 'off' : r.native === 'theme' ? 'force' : r.state || '', [['', 'Automatic'], ['on', 'Always on'], ['force', 'On, even if already dark'], ['off', 'Original']],
          (v) => set({ state: v === 'force' ? undefined : v, native: v === 'force' ? 'theme' : undefined }), `Colours for ${site}`)),
        h('td', {}, pick(r.theme || '', [['', 'Same as everywhere'], ...G.allThemes(settings).map((t) => [t.id, t.name])], (v) => set({ theme: v }), `Theme for ${site}`)),
        h('td', {}, pick(r.method || '', [['', 'Standard'], ['invert', 'Simple']], (v) => set({ method: v }), `Method for ${site}`)),
        h('td', {}, h('button', { class: 'link', type: 'button', 'aria-label': `Remove ${site}`, onclick: () => change(() => { delete settings.sites[site]; }) }, 'Remove')));
    }));
  }
  $('native-dark').addEventListener('change', (e) => change(() => { settings.nativeDark = e.target.value; }));
  $('add-site').addEventListener('submit', (e) => {
    e.preventDefault();
    const typed = $('site-name').value.trim().toLowerCase();
    let host = '';
    try { host = new URL(/^[a-z]+:\/\//.test(typed) ? typed : 'https://' + typed).hostname; } catch { /* handled below */ }
    const ok = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host);
    $('add-error').textContent = ok ? '' : 'Type an address like wikipedia.org.';
    if (!ok) return;
    $('site-name').value = '';
    change(() => { settings.sites[G.siteKey(host)] ??= {}; });
  });

  function draw() {
    if (!document.querySelector('[data-view="look"]').hidden) drawLook();
    if (!document.querySelector('[data-view="when"]').hidden) drawWhen();
    if (!document.querySelector('[data-view="websites"]').hidden) drawSites();
  }
  // Follow changes made in the popup while this page is open.
  api.storage.onChanged.addListener((c, area) => {
    if (area !== 'local' || !c.settings || JSON.stringify(c.settings.newValue) === JSON.stringify(settings)) return;
    if (document.hasFocus()) return;
    settings = G.normalise(c.settings.newValue);
    draw();
  });
  setSplit();
  route();
})();
