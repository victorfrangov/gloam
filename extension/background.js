/* Gloam: background script. Fetches stylesheets that pages may use but scripts may not read,
   and handles the keyboard shortcuts. It keeps no record of anything. */
(function () {
  'use strict';
  const G = globalThis.Gloam;
  const api = G.api;
  const LIMIT = 6e6;

  async function css(url) {
    if (!/^https?:/i.test(url)) return { ok: false, error: 'unsupported address' };
    try {
      const r = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
      if (!r.ok) return { ok: false, error: 'HTTP ' + r.status };
      // Only hand real stylesheets back to a page's context.
      if (!/^text\/css/i.test(r.headers.get('content-type') || '')) return { ok: false, error: 'not a stylesheet' };
      const text = await r.text();
      return text.length > LIMIT ? { ok: false, error: 'too large' } : { ok: true, text, url: r.url };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  }

  /* Logos and icons drawn in dark ink on a see-through background vanish on a dark page. For flat artwork
     like that, make a copy with the ink lightened and real colours kept. Photos are left alone. */
  const { rgbToLab, labToRgb } = G.color;
  const pictures = new Map();

  /** kind: 'css' for backgrounds, 'icon' for small images, 'image' for larger ones. → { url } | { plate: true } | null */
  async function picture(url, kind) {
    if (!/^(?:https?:|data:image\/)/i.test(url)) return null;
    const res = await fetch(url, /^data:/i.test(url) ? {} : { credentials: 'omit', cache: 'force-cache' });
    if (!res.ok) return null;
    let blob = await res.blob();
    if (!/^image\/(?!jpe?g)/i.test(blob.type) || blob.size > 2e6) return null;

    let w = 0, h = 0, sized = true;
    const vector = /svg/i.test(blob.type);
    if (vector) {
      const text = await blob.text();
      const tag = /<svg\b[^>]*>/i.exec(text);
      if (!tag) return null;
      const attr = (n) => { const m = new RegExp(`\\s${n}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, 'i').exec(tag[0]); return m ? parseFloat(m[1]) : 0; };
      const box = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag[0]);
      w = attr('width'); h = attr('height');
      sized = !!(w && h);
      if (!sized && box) { const bw = parseFloat(box[1]), bh = parseFloat(box[2]); if (w) h = w * bh / bw; else if (h) w = h * bw / bh; else { w = bw; h = bh; } }
      if (!w || !h) return null;
      // Give the copy a size of its own so it can be drawn sharply at any scale.
      const fixed = tag[0].replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '').replace(/<svg/i, `<svg width="${w}" height="${h}"`);
      blob = new Blob([text.replace(tag[0], fixed)], { type: 'image/svg+xml' });
    }
    const img = new Image();
    const src = URL.createObjectURL(blob);
    try {
      img.src = src;
      await img.decode();
      w ||= img.naturalWidth; h ||= img.naturalHeight;
      if (!w || !h || w * h > 4e6) return null;
      const draw = (cw, ch) => {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(cw)); c.height = Math.max(1, Math.round(ch));
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(img, 0, 0, c.width, c.height);
        return [c, x, x.getImageData(0, 0, c.width, c.height)];
      };

      const k = Math.min(1, 160 / Math.max(w, h));
      const small = draw(w * k, h * k)[2].data;
      let clear = 0, seen = 0, ink = 0, light = 0;
      const shades = new Map();
      for (let i = 0; i < small.length; i += 4) {
        if (small[i + 3] < 32) { clear++; continue; }
        if (small[i + 3] < 128) continue;
        seen++;
        const [L, a, b] = rgbToLab(small[i] / 255, small[i + 1] / 255, small[i + 2] / 255);
        const c = Math.hypot(a, b);
        if (L < 0.55 && c < 0.12) ink++;
        else if (L > 0.8 && c < 0.05) light++;
        const key = (small[i] >> 3) << 10 | (small[i + 1] >> 3) << 5 | small[i + 2] >> 3; // fine enough to see the shading in a photo of something grey
        shades.set(key, (shades.get(key) || 0) + 1);
      }
      const total = small.length / 4;
      if (seen < 3 || clear / total < 0.05 || ink / seen < 0.02) return null;
      const top = [...shades.values()].sort((x, y) => y - x).slice(0, 6).reduce((x, y) => x + y, 0);
      // Many shades mean a photo or a cut-out, which look fine as they are. Sheets of icons are the
      // exception: they mix styles, but have plenty of empty space between them.
      const flat = top / seen > 0.82;
      if (!flat && !(kind === 'css' && clear / total > 0.25)) return null;
      // A diagram needs all of its colours to make sense, so it gets a light backing instead.
      if (kind === 'image' && (seen - ink) / seen > 0.15) return { plate: true };
      if (ink / seen < (kind === 'css' ? 0.04 : 0.12)) return null;

      // Outlined icons with a white fill swap both; icon sheets may hold white icons that must stay white.
      const trade = kind === 'icon' && light / seen > 0.12 && (ink + light) / seen > 0.8;
      const scale = vector ? Math.min(4, Math.max(1, 1600 / Math.max(w, h))) : 1;
      const [canvas, x, data] = draw(w * scale, h * scale);
      const px = data.data, known = new Map();
      for (let i = 0; i < px.length; i += 4) {
        if (!px[i + 3]) continue;
        const key = px[i] << 16 | px[i + 1] << 8 | px[i + 2];
        let to = known.get(key);
        if (!to) {
          let [L, a, b] = rgbToLab(px[i] / 255, px[i + 1] / 255, px[i + 2] / 255);
          if (Math.hypot(a, b) < 0.07) L = trade ? 0.94 - 0.76 * L : L < 0.62 ? 0.93 - 0.35 * L : L;
          else if (L < 0.62) L = 0.62 + (0.62 - L) * 0.15;
          known.set(key, (to = labToRgb(L, a, b)));
        }
        px[i] = to[0]; px[i + 1] = to[1]; px[i + 2] = to[2];
      }
      x.putImageData(data, 0, 0);
      const png = canvas.toDataURL('image/png');
      if (!vector) return { url: png };
      const size = sized ? ` width="${w}" height="${h}"` : '';
      return { url: 'data:image/svg+xml;base64,' + btoa(`<svg xmlns="http://www.w3.org/2000/svg"${size} viewBox="0 0 ${w} ${h}"><image width="${w}" height="${h}" href="${png}"/></svg>`) };
    } finally { URL.revokeObjectURL(src); }
  }

  /** Does a picture cover everything behind it? */
  async function opaque(url) {
    const res = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
    const blob = await res.blob();
    if (!res.ok || !/^image\//.test(blob.type) || /svg/.test(blob.type)) return false;
    if (/jpe?g/.test(blob.type)) return true;
    const bitmap = await createImageBitmap(blob, { resizeWidth: 24, resizeHeight: 24 });
    const c = document.createElement('canvas');
    c.width = c.height = 24;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(bitmap, 0, 0);
    const d = x.getImageData(0, 0, 24, 24).data;
    let holes = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 200) holes++;
    return holes < 12;
  }

  function pictureOnce(url, kind) {
    const key = kind + ' ' + url;
    if (!pictures.has(key)) {
      if (pictures.size > 400) pictures.delete(pictures.keys().next().value);
      pictures.set(key, picture(url, kind).catch(() => null));
    }
    return pictures.get(key);
  }

  api.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg && msg.type === 'css') css(msg.url).then(reply);
    else if (msg && msg.type === 'picture') pictureOnce(msg.url, msg.kind).then((r) => reply(r || {}));
    else if (msg && msg.type === 'opaque') opaque(msg.url).catch(() => false).then((yes) => reply({ opaque: yes }));
    else return;
    return true;
  });

  /** The front tab's site, and whether the Mac is dark, as the page itself sees them. */
  async function here() {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    const page = await api.tabs.sendMessage(tab.id, { type: 'status' }).catch(() => null);
    return page ? { host: page.host, systemDark: page.systemDark, now: new Date() } : null;
  }

  if (api.commands) {
    api.commands.onCommand.addListener(async (command) => {
      const s = await G.load();
      if (command === 'toggle-site') {
        const env = await here();
        if (!env) return;
        G.switchSite(s, env, !G.decide(s, env).theme);
      } else if (command === 'next-theme') {
        const now = G.findTheme(s, s.theme) || G.THEMES[0];
        const list = G.allThemes(s).filter((t) => t.kind === now.kind);
        s.theme = list[(list.findIndex((t) => t.id === now.id) + 1) % list.length].id;
      }
      await G.save(s);
    });
  }
})();
