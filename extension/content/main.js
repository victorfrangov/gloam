/* Gloam: runs in every page and frame. Reads the settings, asks core.js what this site should get,
   and starts, updates or stops the engine to match. */
(async function () {
  'use strict';
  const G = globalThis.Gloam;
  const api = G.api;
  const type = document.contentType || '';
  if (/^(?:image|video|audio)\//.test(type)) return;
  const isPDF = type === 'application/pdf';

  // Frames follow the site in the address bar, not the site they were loaded from.
  const isTop = window === window.top;
  const parents = location.ancestorOrigins;
  let host = location.hostname;
  if (!isTop && parents && parents.length) { try { host = new URL(parents[parents.length - 1]).hostname; } catch { /* opaque origin */ } }

  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  let settings = null, decision = null, timer = 0;

  // Settings take a few milliseconds to arrive. Hold a dark page until then so nothing flashes white.
  let hold = null;
  if (systemDark.matches) {
    hold = new CSSStyleSheet({ media: 'screen' });
    hold.replaceSync('html{background-color:#17181a!important;color-scheme:dark!important}');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, hold];
  }
  const release = () => {
    if (!hold) return;
    document.adoptedStyleSheets = Array.from(document.adoptedStyleSheets).filter((s) => s !== hold);
    hold = null;
  };

  /* A blunt fallback for pages drawn on a canvas: flip the whole page, then flip pictures back. */
  const flip = {
    sheet: null,
    on(d) {
      this.sheet ??= new CSSStyleSheet({ media: 'screen' });
      const level = 0.9 + Math.min(0.08, Math.max(-0.1, d.contrast / 500));
      this.sheet.replaceSync(isPDF
        ? `html{color-scheme:light!important}html,body{background:#fff!important}embed{filter:invert(${level}) hue-rotate(180deg)!important}`
        : `html{filter:invert(${level}) hue-rotate(180deg)!important;background-color:#fff!important;color-scheme:light!important}` +
          'img,video,picture,iframe,svg image,[style*="background-image: url"]{filter:invert(1) hue-rotate(180deg)!important}picture img{filter:none!important}');
      const list = Array.from(document.adoptedStyleSheets);
      if (!list.includes(this.sheet)) document.adoptedStyleSheets = [...list, this.sheet];
    },
    off() {
      if (this.sheet) document.adoptedStyleSheets = Array.from(document.adoptedStyleSheets).filter((s) => s !== this.sheet);
      this.sheet = null;
    },
  };

  function apply() {
    const now = new Date();
    decision = G.decide(settings, { host, systemDark: systemDark.matches, now });
    clearTimeout(timer);
    if (settings.mode === 'schedule') timer = setTimeout(apply, G.untilSwitch(settings, now));

    // The engine brings its own cover, and nothing can be painted between these two lines. Letting go
    // first keeps the engine from mistaking the hold for one of the page's own stylesheets.
    release();
    if (decision.theme && (decision.method === 'invert' || isPDF)) {
      G.engine.stop();
      if (decision.theme.kind === 'light') flip.off(); else flip.on(decision);
    } else if (decision.theme) {
      flip.off();
      G.engine.start({ ...decision, debug: settings.debug });
    } else {
      flip.off();
      G.engine.stop();
    }
  }

  try { settings = await G.load(); } catch { settings = G.normalise(null); }
  apply();

  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    settings = G.normalise(changes.settings.newValue);
    apply();
  });
  systemDark.addEventListener('change', apply);
  addEventListener('pageshow', async (e) => { if (e.persisted) { settings = await G.load(); apply(); } });

  if (isTop) {
    api.runtime.onMessage.addListener((msg, sender, reply) => {
      if (!msg || msg.type !== 'status') return;
      reply({ host, isPDF, systemDark: systemDark.matches, why: decision.why, method: decision.method, theme: decision.theme && decision.theme.id, engine: G.engine.info() });
    });
  }
})();
