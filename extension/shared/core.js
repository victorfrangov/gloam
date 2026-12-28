/* Gloam: themes, settings, and the rules that decide what a page gets.
   Loaded by the page scripts, the background script, the popup and the settings page. */
(function (root) {
  'use strict';
  const G = (root.Gloam ??= {});
  const api = root.browser ?? root.chrome;

  const THEMES = [
    { id: 'coal',     name: 'Coal',     kind: 'dark',  bg: '#17181a', fg: '#e4e5e7', accent: '#8fb8ff' },
    { id: 'ash',      name: 'Ash',      kind: 'dark',  bg: '#292b2e', fg: '#dcdee0', accent: '#a3c4f3' },
    { id: 'void',     name: 'Void',     kind: 'dark',  bg: '#000000', fg: '#dedede', accent: '#86b4ff' },
    { id: 'harbor',   name: 'Harbor',   kind: 'dark',  bg: '#0e1b2d', fg: '#d5e2f2', accent: '#66b8ff' },
    { id: 'lagoon',   name: 'Lagoon',   kind: 'dark',  bg: '#0b2226', fg: '#d0e6e5', accent: '#4fd3c2' },
    { id: 'moss',     name: 'Moss',     kind: 'dark',  bg: '#15201a', fg: '#d9e5d8', accent: '#92d080' },
    { id: 'espresso', name: 'Espresso', kind: 'dark',  bg: '#1f1a16', fg: '#e8dfd3', accent: '#dcb57f' },
    { id: 'ember',    name: 'Ember',    kind: 'dark',  bg: '#241611', fg: '#f2e0d5', accent: '#ff9f61' },
    { id: 'rosewood', name: 'Rosewood', kind: 'dark',  bg: '#26141a', fg: '#f2dce0', accent: '#ff91a8' },
    { id: 'plum',     name: 'Plum',     kind: 'dark',  bg: '#1f162b', fg: '#e8def4', accent: '#c49eff' },
    { id: 'paper',    name: 'Paper',    kind: 'light', bg: '#f6eedd', fg: '#3a3227', accent: '#a5561a' },
    { id: 'mist',     name: 'Mist',     kind: 'light', bg: '#e6edf3', fg: '#25303b', accent: '#1f64ad' },
    { id: 'sage',     name: 'Sage',     kind: 'light', bg: '#e4ede0', fg: '#253229', accent: '#2c7843' },
    { id: 'petal',    name: 'Petal',    kind: 'light', bg: '#f8e7ea', fg: '#42262e', accent: '#b42f57' },
  ];

  const DEFAULTS = {
    version: 1,
    mode: 'auto',          // auto: follow macOS | on | schedule | off
    from: '20:00',
    to: '07:00',
    theme: 'coal',         // used whenever dark is wanted
    dayTheme: '',          // optional theme for the rest of the time; '' leaves sites as they are
    brightness: 0,         // -50 … 50
    contrast: 0,           // -50 … 50
    dimImages: 0,          // 0 … 50 (percent)
    links: true,           // pull blue links towards the theme's accent
    nativeDark: 'keep',    // sites that are already dark: keep | theme
    sites: {},             // 'example.com': { state, theme, method, native }
    custom: [],            // themes made in the settings page
  };

  const clone = (v) => JSON.parse(JSON.stringify(v));

  function normalise(raw) {
    const s = Object.assign(clone(DEFAULTS), raw || {});
    if (!s.sites || typeof s.sites !== 'object') s.sites = {};
    if (!Array.isArray(s.custom)) s.custom = [];
    return s;
  }

  async function load() {
    const { settings } = await api.storage.local.get('settings');
    return normalise(settings);
  }

  async function save(settings) {
    await api.storage.local.set({ settings });
    return settings;
  }

  const allThemes = (s) => THEMES.concat(s.custom);
  const findTheme = (s, id) => allThemes(s).find((t) => t.id === id) || null;

  /** 'www.example.com' → 'example.com'. Pages without a host (local files) share one key. */
  const siteKey = (host) => (host || '').toLowerCase().replace(/^www\./, '') || 'local files';

  /** The closest rule for a host: its own, or the nearest parent domain's. */
  function siteRule(s, host) {
    let key = siteKey(host);
    for (;;) {
      if (s.sites[key]) return { key, rule: s.sites[key] };
      const dot = key.indexOf('.');
      if (dot < 0) return { key: siteKey(host), rule: {} };
      key = key.slice(dot + 1);
    }
  }

  /** Change one site's rule. A field set to undefined goes back to the default. */
  function setSite(s, host, patch) {
    const key = siteKey(host);
    const rule = Object.assign({}, s.sites[key], patch);
    for (const k of Object.keys(rule)) if (rule[k] === undefined || rule[k] === '') delete rule[k];
    if (Object.keys(rule).length) s.sites[key] = rule;
    else delete s.sites[key];
    return s;
  }

  const minutes = (t) => { const [h, m] = String(t).split(':').map(Number); return (h || 0) * 60 + (m || 0); };

  function inSchedule(s, now) {
    const a = minutes(s.from), b = minutes(s.to), n = now.getHours() * 60 + now.getMinutes();
    if (a === b) return true;
    return a < b ? n >= a && n < b : n >= a || n < b;
  }

  /** Milliseconds until the schedule next switches. */
  function untilSwitch(s, now) {
    const n = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    const next = [s.from, s.to].map((t) => (minutes(t) * 60 - n + 86400) % 86400 || 86400);
    return Math.min(...next) * 1000 + 500;
  }

  /** What should this page look like right now? */
  function decide(s, env) {
    const { rule } = siteRule(s, env.host);
    const dark =
      s.mode === 'on' || (s.mode === 'auto' && env.systemDark) || (s.mode === 'schedule' && inSchedule(s, env.now));

    if (rule.state === 'off') return { theme: null, why: 'site-off', dark };
    const wanted = dark || rule.state === 'on';
    if (!wanted && (!s.dayTheme || s.mode === 'off')) return { theme: null, why: s.mode === 'off' ? 'off' : 'waiting', dark };

    // By day, a site's own theme counts only if it is a light one.
    const own = findTheme(s, rule.theme);
    const theme = (own && (wanted || own.kind === 'light') ? own : null) || findTheme(s, wanted ? s.theme : s.dayTheme) || THEMES[0];
    return {
      theme,
      dark,
      why: 'on',
      method: rule.method === 'invert' ? 'invert' : 'smart',
      native: rule.native || s.nativeDark,
      brightness: s.brightness,
      contrast: s.contrast,
      dim: s.dimImages,
      links: s.links,
    };
  }

  /** Switch one site on or off. Going back to what would happen anyway clears its override. */
  function switchSite(s, env, on) {
    setSite(s, env.host, { state: undefined });
    if (!!decide(s, env).theme !== on) setSite(s, env.host, { state: on ? 'on' : 'off' });
    return s;
  }

  Object.assign(G, {
    api, switchSite, THEMES, DEFAULTS, normalise, load, save, allThemes, findTheme,
    siteKey, siteRule, setSite, inSchedule, untilSwitch, decide,
  });
})(globalThis);
