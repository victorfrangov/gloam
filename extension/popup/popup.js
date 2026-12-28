/* Gloam: the toolbar popup. Every change is saved at once; open pages follow along live. */
(async function () {
  'use strict';
  const G = globalThis.Gloam;
  const { api, h } = G;
  const $ = (id) => document.getElementById(id);

  let settings = await G.load();
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  let host = null, reachable = true;
  try { const u = new URL(tab.url); if (/^https?:$/.test(u.protocol)) host = u.hostname; else if (u.protocol === 'file:') host = ''; } catch { /* Safari hides the address until access is allowed */ }
  const label = host === null ? 'This page' : G.siteKey(host).replace(/^local files$/, 'Files on this Mac');
  let status = await ask();
  let scope = host !== null && G.siteRule(settings, host).rule.theme ? 'site' : 'all';

  async function ask() {
    try { const r = await api.tabs.sendMessage(tab.id, { type: 'status' }); reachable = !!r; if (r && host === null) host = r.host; return r || null; } catch { reachable = false; return null; }
  }
  const env = () => ({ host: host || '', systemDark: matchMedia('(prefers-color-scheme: dark)').matches, now: new Date() });
  const save = G.saver(() => settings);
  let settle = 0;
  function change(fn) {
    fn();
    save();
    draw();
    clearTimeout(settle);
    settle = setTimeout(async () => { status = await ask(); draw(); }, 260);
  }

  function sentence(d, alreadyDark) {
    if (!reachable || host === null) return tab && tab.url ? 'Safari doesn’t let extensions change this page.' : 'Allow Gloam on this site from Safari’s toolbar, then reload.';
    if (d.why === 'site-off') return 'Shown in its original colours.';
    if (d.why === 'off') return 'Gloam is off everywhere.';
    if (d.why === 'waiting') return settings.mode === 'schedule' ? `Goes dark at ${G.clock(settings.from)}.` : 'Goes dark when your Mac does.';
    if (d.method === 'invert') return 'Simple mode: colours are flipped.';
    if (alreadyDark) return 'Already dark, so it’s left as it is.';
    return `${d.theme.kind === 'light' ? 'Recoloured' : 'Dark'}, in ${d.theme.name}.`;
  }

  function draw() {
    const d = G.decide(settings, env());
    const { rule } = host === null ? { rule: {} } : G.siteRule(settings, host);
    const alreadyDark = !!status && status.engine.mode === 'native' && rule.native !== 'theme' && settings.nativeDark !== 'theme';
    const usable = host !== null && reachable;

    $('host').textContent = label;
    $('host').title = label;
    $('status').textContent = sentence(d, alreadyDark);
    $('site-on').checked = !!d.theme && usable;
    $('site-on').disabled = !usable;
    $('native').hidden = !usable || !d.theme || !(alreadyDark || rule.native === 'theme');
    $('native').textContent = rule.native === 'theme' ? 'Go back to its own dark mode' : `Use ${d.theme ? d.theme.name : 'my theme'} here anyway`;
    $('simple').checked = rule.method === 'invert';
    $('simple').disabled = !usable;

    $('scope').replaceChildren(...[['all', 'All sites'], ['site', 'Just this one']].map(([v, text]) =>
      h('label', {}, h('input', { type: 'radio', name: 'scope', value: v, checked: scope === v, disabled: v === 'site' && !usable, onchange: () => { scope = v; draw(); } }), text)));
    const current = scope === 'site' ? rule.theme || settings.theme : settings.theme;
    $('themes').replaceChildren(...G.allThemes(settings).map((t) => G.themeTile(t, {
      name: 'theme', checked: t.id === current,
      onpick: () => change(() => {
        if (scope === 'site') G.setSite(settings, host, { theme: t.id });
        else { settings.theme = t.id; if (host !== null) G.setSite(settings, host, { theme: undefined }); }
      }),
    })));

    $('mode').replaceChildren(...[['auto', 'Auto', 'Follow macOS'], ['on', 'Always', 'Always on'], ['schedule', 'Schedule', 'On between two times'], ['off', 'Off', 'Off everywhere']].map(([v, text, title]) =>
      h('label', { title }, h('input', { type: 'radio', name: 'mode', value: v, checked: settings.mode === v, onchange: () => change(() => { settings.mode = v; }) }), text)));
    $('times').hidden = settings.mode !== 'schedule';
    if (document.activeElement !== $('from')) $('from').value = settings.from;
    if (document.activeElement !== $('to')) $('to').value = settings.to;
    for (const id of ['brightness', 'contrast']) {
      const el = $(id);
      if (document.activeElement !== el) el.value = settings[id];
      el.nextElementSibling.textContent = settings[id] > 0 ? `+${settings[id]}` : String(settings[id]).replace('-', '−');
    }
    const picked = document.querySelector(`input[name="${refocus}"]:checked`);
    if (refocus && picked) picked.focus();
    refocus = '';
  }
  // Rebuilding a group must not drop keyboard focus.
  let refocus = '';
  document.addEventListener('change', (e) => { if (e.target.type === 'radio') refocus = e.target.name; }, true);

  $('site-on').addEventListener('change', (e) => change(() => {
    G.switchSite(settings, env(), e.target.checked);
  }));
  $('native').addEventListener('click', () => change(() => {
    const { rule } = G.siteRule(settings, host);
    G.setSite(settings, host, { native: rule.native === 'theme' ? undefined : 'theme' });
  }));
  $('simple').addEventListener('change', (e) => change(() => G.setSite(settings, host, { method: e.target.checked ? 'invert' : undefined })));
  for (const id of ['from', 'to']) $(id).addEventListener('change', (e) => { if (e.target.value) change(() => { settings[id] = e.target.value; }); });
  for (const id of ['brightness', 'contrast']) $(id).addEventListener('input', (e) => change(() => { settings[id] = Number(e.target.value); }));
  $('open-settings').addEventListener('click', async () => { await api.runtime.openOptionsPage(); window.close(); });

  draw();
})();
