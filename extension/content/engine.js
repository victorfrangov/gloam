/* Gloam: the recolouring engine.

   For every stylesheet on a page it reads just the rules that set colours and writes a matching sheet
   with those colours moved into the current theme. The matching sheets are attached after the page's
   own, with the same selectors, layers and media queries, so whichever rule won before still wins.
   Nothing in the page's HTML or CSS is edited, and switching off simply detaches the extra sheets. */
(function (root) {
  'use strict';
  const G = root.Gloam;
  const { NAMED, parse, readComputed, makeMap } = G.color;

  /* ───────── What counts as a colour ───────── */

  const ROLE = Object.assign(Object.create(null), {
    'background-color': 'B', 'background-image': 'G', 'border-image-source': 'G',
    'color': 'F', 'caret-color': 'F', '-webkit-text-fill-color': 'F', '-webkit-text-stroke-color': 'F',
    'text-decoration-color': 'F', 'text-emphasis-color': 'F',
    'border-top-color': 'D', 'border-right-color': 'D', 'border-bottom-color': 'D', 'border-left-color': 'D',
    'border-block-start-color': 'D', 'border-block-end-color': 'D', 'border-inline-start-color': 'D', 'border-inline-end-color': 'D',
    'outline-color': 'D', 'column-rule-color': 'D', 'border-color': 'D',
    'fill': 'I', 'stroke': 'I',
    'box-shadow': 'S', '-webkit-box-shadow': 'S', 'text-shadow': 'S',
    'color-scheme': 'X', 'mask-image': 'K', '-webkit-mask-image': 'K', 'content': 'U', 'mix-blend-mode': 'M',
  });
  const SIDES = ['border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color'];

  // Where to look when a longhand is blank because its shorthand holds a var().
  const SHORTHANDS = {
    'background-color': ['background'], 'background-image': ['background'],
    'border-top-color': ['border-color', 'border-top', 'border'],
    'border-right-color': ['border-color', 'border-right', 'border'],
    'border-bottom-color': ['border-color', 'border-bottom', 'border'],
    'border-left-color': ['border-color', 'border-left', 'border'],
    'border-block-start-color': ['border-block-color', 'border-block-start', 'border-block'],
    'border-block-end-color': ['border-block-color', 'border-block-end', 'border-block'],
    'border-inline-start-color': ['border-inline-color', 'border-inline-start', 'border-inline'],
    'border-inline-end-color': ['border-inline-color', 'border-inline-end', 'border-inline'],
    'outline-color': ['outline'], 'column-rule-color': ['column-rule'],
    'text-decoration-color': ['text-decoration'], 'text-emphasis-color': ['text-emphasis'],
    '-webkit-text-stroke-color': ['-webkit-text-stroke'], 'border-image-source': ['border-image'],
    'mask-image': ['mask', '-webkit-mask'], '-webkit-mask-image': ['-webkit-mask', 'mask'],
  };

  const COLOR_FN = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix', 'light-dark']);
  const RAW_FN = new Set(['url', 'src', 'calc', 'min', 'max', 'clamp', 'env', 'attr', 'format', 'type']);
  const HAS_COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(/i;
  const WIDE = /^(?:initial|inherit|unset|revert|revert-layer|none|auto)$/;
  const INLINE = /color|background|fill|stroke|shadow|border|outline|--/i;
  const CHANNEL = { B: '--gloam-b', F: '--gloam-f', D: '--gloam-d', S: '--gloam-s', I: '--gloam-f' };
  const TWINS = { B: '--gloam-b', F: '--gloam-f', D: '--gloam-d', S: '--gloam-s', I: '--gloam-i' }; // + the variable's name
  const TWIN = '--gloam-x'; // prefix for recoloured copies of variables that hold more than a plain colour
  const OWN = '--gloam-o';  // the background colour a page asked for, kept for icons cut out with a mask

  /* ───────── State ───────── */

  let opts = null, map = null, mode = 'off'; // off | veil | on | native
  let version = 0;                // bumps whenever everything has to be written again
  let painted = new Map();        // colour token → recoloured token, for the current map
  const defs = new Map();         // CSS variable → what kinds of value it has been given
  let kinds = new Map(), asked = new Map(), defsChanged = false;
  let firstLayer = '';
  let masks = false, wroteMasks = false;
  const remote = new Map();       // stylesheet URL → rules read through the background script
  let waiting = 0;
  const scopes = new Map();       // document and shadow roots → Scope
  let shared = new WeakMap();     // constructed stylesheets used by several roots → entry
  const mine = new Set();         // stylesheets this engine made
  const stats = { flushes: 0, ms: 0, rules: 0, worst: 0, judged: 0, judgeMs: 0 };
  let judged = false, rootEl = null;
  let startedAt = 0, dirty = false, frame = 0, busyUntil = 0, pollTimer = 0, lastMeasure = null;

  const sheet = () => { const s = new CSSStyleSheet({ media: 'screen' }); mine.add(s); return s; };
  let rootSheet, commonSheet, hintSheet, inlineSheet, pictureSheet, veilSheet, freezeSheet;

  /* ───────── Reading values ───────── */

  function endString(v, i) {
    const q = v[i];
    for (i++; i < v.length; i++) { if (v[i] === '\\') i++; else if (v[i] === q) return i + 1; }
    return v.length;
  }
  /** Index just past the ')' that closes the '(' at i. */
  function closing(v, i) {
    let depth = 0;
    for (; i < v.length; i++) {
      const c = v[i];
      if (c === '(') depth++;
      else if (c === ')') { if (--depth === 0) return i + 1; }
      else if (c === '"' || c === "'") i = endString(v, i) - 1;
    }
    return v.length;
  }
  const isWord = (c) => (c > 96 && c < 123) || (c > 64 && c < 91) || (c > 47 && c < 58) || c === 45 || c === 95 || c === 92 || c > 127;

  /** Split on a separator, ignoring anything inside brackets or quotes. */
  function split(v, sep) {
    const parts = [];
    let from = 0;
    for (let i = 0; i < v.length; i++) {
      const c = v[i];
      if (c === '(') i = closing(v, i) - 1;
      else if (c === '"' || c === "'") i = endString(v, i) - 1;
      else if (sep === ' ' ? /\s/.test(c) : c === sep) { if (sep !== ' ' || i > from) parts.push(v.slice(from, i)); from = i + 1; }
    }
    if (from < v.length || sep !== ' ') parts.push(v.slice(from));
    return parts;
  }

  /* ───────── CSS variables ─────────
     A variable used where only a colour can go needs no analysis: the browser converts it on the spot.
     Inside shorthands, gradients and shadows we need to know what it holds, so definitions are tallied. */

  /** c plain colour · x something containing colours · r alias · m mixture with other variables · '' none of these */
  const classes = new Map();
  function classify(v) {
    let k = classes.get(v);
    if (k === undefined) { if (classes.size > 8000) classes.clear(); classes.set(v, (k = classifyNew(v))); }
    return k;
  }
  function classifyNew(v) {
    v = v.trim();
    if (!v || WIDE.test(v)) return '';
    if (v[0] === '#' && /^#[0-9a-f]{3,8}$/i.test(v)) return 'c';
    const fn = /^([a-z-]+)\(/i.exec(v);
    if (fn && closing(v, fn[0].length - 1) === v.length) {
      const name = fn[1].toLowerCase();
      if (COLOR_FN.has(name)) return 'c';
      if (name === 'var') return 'r';
    }
    const low = v.toLowerCase();
    if (NAMED.has(low) || low === 'transparent') return 'c';
    if (HAS_COLOR.test(v) || /gradient\(|url\(/i.test(v)) return 'x';
    if (/[\s,]/.test(v) && low.split(/[\s,()]+/).some((w) => NAMED.has(w))) return 'x';
    return v.includes('var(') ? 'm' : '';
  }
  const refsIn = (v) => Array.from(v.matchAll(/var\(\s*(--[^\s,)]+)/g), (m) => m[1]);

  function define(name, value, kind) {
    let d = defs.get(name);
    if (!d) { defs.set(name, (d = { c: false, x: false, refs: null, mixed: null })); defsChanged = true; }
    if (kind === 'c' && !d.c) { d.c = true; defsChanged = true; }
    else if (kind === 'x' && !d.x) { d.x = true; defsChanged = true; }
    if (kind === 'r' || kind === 'm' || (kind === 'x' && value.includes('var('))) {
      const set = kind === 'm' ? (d.mixed ??= new Set()) : (d.refs ??= new Set());
      for (const r of refsIn(value)) if (!set.has(r)) { set.add(r); defsChanged = true; }
    }
  }

  /* A variable like --surface is usually defined once and used thousands of times. Working out its colour
     where it is defined, once per role it plays, is far cheaper than converting it on every element. */
  const needs = new Map();        // variable → roles it is used in
  const defining = [];            // rules that define variables
  let needsChanged = false;
  let unread = false;             // some stylesheet stayed out of reach, so definitions may be missing
  function need(name, role) {
    let r = needs.get(name);
    if (!r) needs.set(name, (r = new Set()));
    if (!r.has(role)) { r.add(role); needsChanged = true; }
  }
  /** An alias needs whatever its users need. */
  function spreadNeeds() {
    const queue = Array.from(needs.keys());
    while (queue.length) {
      const name = queue.pop(), refs = defs.get(name) && defs.get(name).refs;
      if (refs) for (const r of refs) for (const role of needs.get(name)) {
        const had = needs.get(r);
        if (!had || !had.has(role)) { need(r, role); queue.push(r); }
      }
    }
  }

  /** c colour · x needs a recoloured twin · o other · ? never seen */
  function kindOf(name, depth = 0) {
    let k = kinds.get(name);
    if (k) return k;
    const d = defs.get(name);
    if (!d) {
      const v = unread ? getComputedStyle(document.documentElement).getPropertyValue(name) : '';
      k = v && classify(v) === 'c' ? 'c' : '?';
    } else if (d.x) k = 'x';
    else {
      k = d.c ? 'c' : 'o';
      if (depth < 9) {
        if (d.refs) for (const r of d.refs) { const q = kindOf(r, depth + 1); if (q === 'x') { k = 'x'; break; } if (q === 'c') k = 'c'; }
        if (k !== 'x' && d.mixed) for (const r of d.mixed) { const q = kindOf(r, depth + 1); if (q === 'x' || q === 'c') { k = 'x'; break; } }
      }
    }
    if (depth === 0) { kinds.set(name, k); asked.set(name, k); }
    return k;
  }

  /** What a mixed variable is for, judged by its contents. */
  const twinRole = (v) =>
    /gradient\(|url\(/i.test(v) ? 'B'
      : /\b(?:solid|dashed|dotted|double|groove|ridge)\b/i.test(v) ? 'D'
        : /(?:^|[\s,(])-?[\d.]+(?:px|r?em)\b|(?:^|\s)0\s/.test(v) ? 'S' : 'B';

  /* ───────── Recolouring values ───────── */

  function paint(token, role) {
    const key = role + token;
    let r = painted.get(key);
    if (r !== undefined) return r;
    const low = token.toLowerCase();
    if (low === 'transparent' || low.includes('currentcolor')) r = token;
    else {
      const lab = low.includes('var(') ? null : parse(low);
      r = lab ? map.out(role, lab) : `oklab(from ${token} var(${CHANNEL[role]}))`;
    }
    painted.set(key, r);
    return r;
  }

  function paintVar(full, role, certain) {
    const inner = full.slice(4, -1);
    const [rawName, ...rest] = split(inner, ',');
    const name = rawName.trim(), fallback = rest.length ? rest.join(',') : null;
    // The ready-made twin if there is one, otherwise convert on the spot.
    const live = () => `var(${TWINS[role]}${name},oklab(from ${full} var(${CHANNEL[role]})))`;
    if (certain) return live();
    let k = kindOf(name);
    if (k === '?' && fallback !== null && classify(fallback) === 'c') k = 'c';
    if (k === 'c') return live();
    if (k === 'x') return `var(${TWIN}${name},${fallback === null ? `var(${name})` : recolour(fallback, role) || ' '})`;
    return fallback === null ? full : `var(${name},${recolour(fallback, role)})`;
  }

  /** Copy a value, swapping every colour in it. With certain = true, every var() must be a colour. */
  function recolour(v, role, certain) {
    let out = '', i = 0;
    const n = v.length;
    while (i < n) {
      const c = v.charCodeAt(i);
      if (c === 34 || c === 39) { const j = endString(v, i); out += v.slice(i, j); i = j; continue; }
      if (c === 35) {
        let j = i + 1;
        while (j < n && isWord(v.charCodeAt(j))) j++;
        const t = v.slice(i, j);
        out += /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t) ? paint(t, role) : t;
        i = j; continue;
      }
      if (isWord(c)) {
        let j = i + 1;
        while (j < n && isWord(v.charCodeAt(j))) j++;
        const word = v.slice(i, j), low = word.toLowerCase();
        if (v.charCodeAt(j) === 40) {
          const e = closing(v, j), full = v.slice(i, e);
          out += low === 'var' ? paintVar(full, role, certain)
            : COLOR_FN.has(low) ? paint(full, role)
              : low === 'url' ? redrawn(full)
              : RAW_FN.has(low) ? full
                : `${word}(${recolour(v.slice(j + 1, e - 1), role, certain)})`;
          i = e;
        } else { out += NAMED.has(low) ? paint(word, role) : word; i = j; }
        continue;
      }
      out += v[i++];
    }
    return out;
  }

  /* ───────── Pictures ─────────
     Dark logos and icons on a see-through background are redrawn by the background script (see there).
     Only pictures the page is actually using are sent for a look. */

  const pictures = new Map();     // '<kind> <address>' → data URL, 'plate', or null to leave alone
  const drawings = [];            // rules that draw pictures, waiting to be seen in use
  const drawn = [];               // rules whose pictures were sent for a look
  let imageIds = 0, asks = 0, pictureTimer = 0, applyTimer = 0, redraw = false;
  const PICTURE = 'data-gloam-img';
  const flips = () => map.dark && map.source !== 'dark';

  function addressIn(token) {
    const m = /^url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^"'][^)]*))\s*\)$/i.exec(token);
    return m ? (m[1] ?? m[2] ?? m[3] ?? '').trim().replace(/\\(.)/g, '$1') : '';
  }
  function redrawn(token) {
    if (!pictures.size || !flips()) return token;
    const to = pictures.get('css ' + addressIn(token));
    return to ? `url("${to}")` : token;
  }

  function ask(url, kind, node) {
    const key = kind + ' ' + url;
    if (pictures.has(key)) return pictures.get(key);
    if (asks > 220 || /\.jpe?g(?:[?#]|$)/i.test(url) || (url.includes('#') && !url.startsWith('data:'))) { pictures.set(key, null); return null; }
    asks++;
    pictures.set(key, null);
    G.api.runtime.sendMessage({ type: 'picture', url, kind }).then((r) => {
      if (!r || !(r.url || r.plate) || mode === 'off') return;
      pictures.set(key, r.url || 'plate');
      if (kind === 'css') redraw = true;
      clearTimeout(applyTimer);
      applyTimer = setTimeout(applyPictures, 140);
    }).catch(() => {});
    return null;
  }

  const lookSoon = (ms = 120) => { if (!pictureTimer) pictureTimer = setTimeout(look, ms); };

  function look() {
    pictureTimer = 0;
    if (mode !== 'on' || !flips()) return;
    tagImages();
    keepTextOnPhotos();
    const until = performance.now() + 10;
    for (let i = drawings.length - 1; i >= 0; i--) {
      if (performance.now() > until) { lookSoon(80); return; }
      const { node, root } = drawings[i];
      const sel = plainSelector(node.sel)
        .replace(/:(?:hover|focus|focus-visible|focus-within|active|visited|checked|disabled|enabled|target)\b/gi, '');
      let used = false;
      try { used = !!root.querySelector(sel.split(',').map((x) => x.trim() || '*').map((x) => (/[>+~ ]$/.test(x) ? x + '*' : x)).join(',')); } catch { drawings.splice(i, 1); continue; }
      if (!used) continue;
      drawings.splice(i, 1);
      for (const [, v] of node.d) for (const m of v.matchAll(/url\((?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)]*)\)/gi)) { const a = addressIn(m[0]); if (a) { ask(a, 'css'); drawn.push(node); } }
    }
  }

  function tagImages() {
    for (const node of scopes.keys()) {
      for (const img of node.querySelectorAll('img')) {
        const url = img.currentSrc || img.src;
        let id = '';
        if (url && img.complete && img.naturalWidth) {
          const w = img.clientWidth, h = img.clientHeight;
          const to = w * h > 4 && w * h < 700000 ? ask(url, w * h < 26000 || h <= 64 ? 'icon' : 'image') : null;
          if (to) id = to === 'plate' ? 'plate' : imageRule(url, to);
        }
        if (id ? img.getAttribute(PICTURE) !== id : img.hasAttribute(PICTURE)) { if (id) img.setAttribute(PICTURE, id); else img.removeAttribute(PICTURE); }
      }
    }
  }
  const imageRules = new Map();
  function imageRule(url, to) {
    let id = imageRules.get(url);
    if (!id) {
      imageRules.set(url, (id = String(++imageIds)));
      pictureSheet.insertRule(`img[${PICTURE}="${id}"]{content:url("${to}")!important}`, pictureSheet.cssRules.length);
    }
    return id;
  }
  function applyPictures() {
    if (mode !== 'on') return;
    tagImages();
    if (!redraw) return;
    redraw = false;
    for (const n of drawn) n.v = -1;
    for (const s of scopes.values()) for (const e of s.entries.values()) e.fresh = true;
    refresh();
  }

  /* ───────── Text on top of photos ─────────
     Photos keep their colours, so words printed straight onto one must keep theirs too. */

  const OVER = 'data-gloam-over', INK = '--gloam-t'; // INK: the text colour the page asked for
  const solid = new Map(); // photo address → true once we know it has no see-through parts
  let overText = false, scrollTimer = 0;

  function isSolid(url) {
    if (/\.jpe?g(?:[?#]|$)|^data:image\/jpe?g/i.test(url)) return true;
    if (!/^https?:/.test(url) || solid.has(url)) return !!solid.get(url);
    solid.set(url, false);
    G.api.runtime.sendMessage({ type: 'opaque', url }).then((r) => { if (r && r.opaque) { solid.set(url, true); lookSoon(60); } }).catch(() => {});
    return false;
  }
  function photoIn(el) {
    if (el.localName === 'video') return true;
    if (el.localName === 'img') return !el.hasAttribute(PICTURE) && isSolid(el.currentSrc || el.src);
    const m = /url\("((?:[^"\\]|\\.)*)"\)/.exec(getComputedStyle(el).backgroundImage);
    return !!m && isSolid(m[1]);
  }
  const plainSelector = (sel) => sel.replace(/::?(?:before|after|placeholder|marker|file-selector-button|-webkit-[\w-]+)(?:\([^)]*\))?/gi, '');

  function keepTextOnPhotos() {
    if (mode !== 'on' || !flips() || !document.body) return;
    const big = [];
    const consider = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width >= 180 && r.height >= 90 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth) big.push(r);
    };
    for (const el of document.querySelectorAll('img,video,[style*="url("]')) consider(el);
    for (const n of drawn.slice(0, 80)) { try { for (const el of Array.from(document.querySelectorAll(plainSelector(n.sel))).slice(0, 12)) consider(el); } catch { /* selector we cannot use here */ } }
    const keep = new Set();
    if (big.length) {
      const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), seen = new Set();
      for (let t = words.nextNode(), left = 6000; t && left; t = words.nextNode(), left--) {
        const el = t.parentElement;
        if (!el || seen.has(el) || !t.data.trim()) continue;
        seen.add(el);
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight) continue;
        const x = Math.min(Math.max(r.left + Math.min(r.width / 2, 60), 1), innerWidth - 2), y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 2);
        if (!big.some((b) => x > b.left && x < b.right && y > b.top && y < b.bottom)) continue;
        for (const under of document.elementsFromPoint(x, y)) {
          if (photoIn(under)) { keep.add(el); break; }
          if (readComputed(getComputedStyle(under).backgroundColor).alpha > 0.5) break;
        }
      }
    }
    for (const el of document.querySelectorAll(`[${OVER}]`)) if (!keep.has(el)) { const r = el.getBoundingClientRect(); if (r.bottom > 0 && r.top < innerHeight) el.removeAttribute(OVER); }
    for (const el of keep) if (!el.hasAttribute(OVER)) el.setAttribute(OVER, '');
    if (keep.size && !overText) { overText = true; version++; restyleInline(); refresh(); }
  }
  const onScroll = () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(keepTextOnPhotos, 220); };

  /* ───────── Reading stylesheets into small trees ───────── */

  const absolute = (v, base) =>
    v.includes('url(')
      ? v.replace(/url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)"']*))\s*\)/g, (all, a, b, c) => {
        const u = (a ?? b ?? c ?? '').trim();
        if (!u || u[0] === '#' || /^(?:data|blob|https?):/i.test(u)) return all;
        try { return `url("${new URL(u.replace(/\\(.)/g, '$1'), base).href}")`; } catch { return all; }
      })
      : v;

  /** The colour declarations in a rule: [property, value, important, kind?], or null. */
  function readDecls(style, base) {
    const n = style.length;
    let out = null, done = null;
    for (let i = 0; i < n; i++) {
      const p = style[i];
      if (p.charCodeAt(0) === 45 && p.charCodeAt(1) === 45) {
        const v = style.getPropertyValue(p), kind = classify(v);
        define(p, v, kind);
        if (kind) (out ??= []).push([p, absolute(v, base), style.getPropertyPriority(p) === 'important', kind]);
        else if (WIDE.test(v.trim())) (out ??= []).push([p, v, style.getPropertyPriority(p) === 'important', 'w']);
        continue;
      }
      if (ROLE[p] === undefined || (done && done.has(p))) continue;
      const v = style.getPropertyValue(p);
      if (ROLE[p] === 'K') {
        const m = v || style.getPropertyValue('mask') || style.getPropertyValue('-webkit-mask');
        if (/url\(|var\(/.test(m)) { masks = true; (out ??= []).push([p, '', true, 'k']); }
        (done ??= new Set()).add('mask-image').add('-webkit-mask-image');
        continue;
      }
      if (p === 'content' && !v.includes('url(')) continue;
      const role = ROLE[p] === 'G' ? 'B' : ROLE[p];
      if (TWINS[role] && v.includes('var(')) for (const r of refsIn(v)) need(r, role);
      if (v === '') {
        for (const s of SHORTHANDS[p] || []) {
          const w = style.getPropertyValue(s);
          if (!w) continue;
          if (TWINS[role] && !(done && done.has(s))) for (const r of refsIn(w)) need(r, role);
          if (!(done ??= new Set()).has(s)) { done.add(s); (out ??= []).push([s, absolute(w, base), style.getPropertyPriority(p) === 'important', 's']); }
          break;
        }
        continue;
      }
      const important = style.getPropertyPriority(p) === 'important';
      if (p === 'border-top-color' && SIDES.every((q) => style.getPropertyValue(q) === v && (style.getPropertyPriority(q) === 'important') === important)) {
        done ??= new Set();
        SIDES.forEach((q) => done.add(q));
        (out ??= []).push(['border-color', v, important]);
        continue;
      }
      (out ??= []).push([p, absolute(v, base), important]);
    }
    return out;
  }

  const ruleCache = new WeakMap();
  let found = []; // rules with pictures met during the current read

  function readRules(rules, base) {
    const nodes = [];
    for (let i = 0; i < rules.length; i++) {
      const node = readRule(rules[i], base);
      if (node) nodes.push(node);
    }
    return nodes;
  }

  function readRule(r, base) {
    switch (r.type) {
      case 1: { // selector { … }
        const nested = r.cssRules && r.cssRules.length;
        const hit = !nested && ruleCache.get(r);
        if (hit !== undefined && hit !== false) return hit;
        stats.rules++;
        const d = readDecls(r.style, base);
        const kids = nested ? readRules(r.cssRules, base) : null;
        let node = null;
        if (d || (kids && kids.length)) {
          const clip = d && /text/.test(r.style.getPropertyValue('-webkit-background-clip') || r.style.getPropertyValue('background-clip'));
          node = { t: 's', sel: r.selectorText, d, kids, clip, v: -1, s: '' };
          if (d && !node.sel.includes('&') && d.some((x) => x[1].includes('url('))) found.push(node);
          if (d && d.some((x) => x[3] === 'c' || x[3] === 'r' || x[3] === 'w')) defining.push(node);
        }
        if (!nested) ruleCache.set(r, node);
        return node;
      }
      case 3: { // @import
        let inner = null, href = r.href;
        try { inner = r.styleSheet; if (inner) href = inner.href || href; inner = inner && inner.cssRules; } catch { inner = null; }
        try { href = new URL(href, base).href; } catch { return null; }
        const kids = inner ? readRules(inner, href) : readRemote(href);
        return kids && kids.length ? wrapImport(kids, r.media && r.media.mediaText, r.layerName, r.supportsText) : null;
      }
      case 7: return readFrames(r, base);
      case 5: case 6: return null; // @font-face, @page
    }
    const name = r.constructor.name;
    if (name === 'CSSNestedDeclarations') { const d = readDecls(r.style, base); return d ? { t: 'd', d, v: -1, s: '' } : null; }
    if (name === 'CSSLayerStatementRule') { firstLayer ||= r.nameList[0] || ''; return null; }
    if (!r.cssRules) return null;
    let pre;
    if (r.type === 4) { if (r.media.mediaText.trim() === 'print') return null; pre = `@media ${r.media.mediaText}`; }
    else if (r.type === 12) pre = `@supports ${r.conditionText}`;
    else if (name === 'CSSLayerBlockRule') { firstLayer ||= r.name; pre = `@layer ${r.name}`; }
    else if (name === 'CSSContainerRule') pre = `@container ${r.containerName ? r.containerName + ' ' : ''}${r.containerQuery ?? r.conditionText}`;
    else if (name === 'CSSScopeRule') pre = `@scope${r.start ? ` (${r.start})` : ''}${r.end ? ` to (${r.end})` : ''}`;
    else if (name === 'CSSStartingStyleRule') pre = '@starting-style';
    else return null;
    const kids = readRules(r.cssRules, base);
    return kids.length ? { t: 'g', pre, kids, v: -1, s: '' } : null;
  }

  function wrapImport(kids, media, layer, supports) {
    let node = { t: 'g', pre: '@media all', kids, v: -1, s: '' };
    if (layer !== null && layer !== undefined) { firstLayer ||= layer; node = { t: 'g', pre: `@layer ${layer}`, kids: [node], v: -1, s: '' }; }
    if (supports) node = { t: 'g', pre: `@supports ${/^\(|^not|^selector/.test(supports) ? supports : `(${supports})`}`, kids: [node], v: -1, s: '' };
    if (media && media !== 'all') node = { t: 'g', pre: `@media ${media}`, kids: [node], v: -1, s: '' };
    return node;
  }

  /** Keyframes replace each other whole, so an animation that touches a colour is copied in full. */
  function readFrames(r, base) {
    let colourful = false;
    const frames = [];
    for (const f of r.cssRules) {
      const d = [];
      for (let i = 0; i < f.style.length; i++) {
        const p = f.style[i], v = f.style.getPropertyValue(p);
        if (v === '') return null;
        if (ROLE[p]) colourful = true;
        d.push([p, absolute(v, base), false]);
      }
      frames.push({ key: f.keyText, d });
    }
    return colourful ? { t: 'k', name: r.name, frames, v: -1, s: '' } : null;
  }

  /* ───────── Stylesheets from other domains ─────────
     The page may use them but scripts may not read them, so the background script fetches a copy. */

  function readRemote(url) {
    const hit = remote.get(url);
    if (hit) return hit.nodes;
    const slot = { nodes: null };
    remote.set(url, slot);
    waiting++;
    G.api.runtime.sendMessage({ type: 'css', url }).then((r) => {
      if (!r || !r.ok) throw new Error(r && r.error);
      slot.text = r.text; slot.url = r.url || url;
      slot.nodes = readText(slot.text, slot.url);
      for (let up = slot.parents; up && up.length;) {
        const above = [];
        for (const p of up) if (p.text) { p.nodes = readText(p.text, p.url); if (p.parents) above.push(...p.parents); }
        up = above;
      }
    }).catch(() => { slot.nodes = []; slot.failed = unread = true; }).finally(() => {
      waiting--;
      for (const s of scopes.values()) { s.dirty = true; for (const e of s.entries.values()) if (e.remote) e.len = -1; }
      mark(true);
    });
    return null;
  }

  function readText(text, url) {
    const kids = [];
    if (text.includes('@import')) {
      const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
      const re = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?([^;]*);/g;
      let m;
      while ((m = re.exec(clean))) {
        const media = m[2].replace(/layer(\([^)]*\))?|supports\([^)]*\)/g, '').trim();
        const layer = /layer(?:\(([^)]*)\))?/.exec(m[2]);
        let href;
        try { href = new URL(m[1], url).href; } catch { continue; }
        const inner = readRemote(href);
        if (inner && inner.length) kids.push(wrapImport(inner, media, layer ? layer[1] || '' : null, null));
        else if (!inner) {
          const child = remote.get(href);
          for (const p of remote.values()) if (p.text === text && !(child.parents ??= []).includes(p)) child.parents.push(p);
        }
      }
    }
    const s = new CSSStyleSheet({ baseURL: url });
    s.replaceSync(text);
    return kids.concat(readRules(s.cssRules, url));
  }

  /* ───────── Writing the matching rules ───────── */

  function writeDecls(d, node, force) {
    let s = '', ghost = false;
    for (const [p, v] of d) if (p === 'color') { const lab = parse(v.toLowerCase()); ghost = !!lab && lab[0] > 0.85; }
    for (const [p, v, important, kind] of d) {
      const end = important || force ? '!important;' : ';';
      if (kind === 'k') { s += `background-color:oklab(from var(${OWN}) var(${CHANNEL.F}))!important;`; continue; }
      if (kind === 's') { s += writeShorthand(p, v, end); continue; }
      if (kind) { // a custom property: only mixtures need a recoloured twin
        if (kindOf(p) === 'x') s += `${TWIN}${p}:${kind === 'w' ? v : recolour(v, twinRole(v))}${end}`;
        const roles = kind !== 'x' && kind !== 'm' && needs.get(p);
        if (roles) for (const role of roles) s += `${TWINS[role]}${p}:${kind === 'w' ? v : recolour(v.trim(), role, true)}${end}`;
        continue;
      }
      let role = ROLE[p];
      if (role === 'X') { s += `color-scheme:${map.scheme}${end}`; continue; }
      if (overText && p === 'color') s += `${INK}:${v.toLowerCase() === 'currentcolor' ? 'inherit' : v}${end}`;
      if (role === 'M') { s += `${p}:${flips() && /multiply|darken|color-burn|var\(/.test(v) ? 'normal' : v}${end}`; continue; } // pictures blended into white paper would vanish
      if (role === 'U') { s += `content:${recolour(v, 'B')}${end}`; continue; }
      if (masks && p === 'background-color') s += `${OWN}:${v === 'initial' || v === 'unset' ? 'transparent' : v}${end}`;
      if (WIDE.test(v)) { s += `${p}:${v === 'initial' && role === 'G' ? 'none' : v}${end}`; continue; }
      if (role === 'G') s += `${p}:${recolour(v, node && node.clip ? 'F' : 'B')}${end}`;
      else if (role === 'S') s += `${p}:${recolour(v, 'S')}${end}`;
      else {
        // White text with a white outline is a "ghost" button: keep the outline light.
        if (role === 'D' && ghost) { const lab = parse(v.toLowerCase()); if (lab && lab[0] > 0.85) role = 'F'; }
        s += `${p}:${recolour(v, role, true)}${end}`;
      }
    }
    return s;
  }

  function writeShorthand(p, v, end) {
    if (p === 'background') {
      const layers = split(v, ',');
      const images = [];
      let colour = 'transparent', own = 'transparent', anyImage = false;
      for (const layer of layers) {
        let image = 'none';
        const words = split(layer.trim(), ' ');
        for (const w of words) {
          if (w === '/' || w === '') continue;
          const fn = /^([a-z-]+)\(/i.exec(w), low = fn ? fn[1].toLowerCase() : '';
          if (/gradient$|^url$|^image|^cross-fade$|^-webkit-/.test(low)) { image = recolour(w, 'B'); anyImage = true; }
          else if (low === 'var') {
            const k = kindOf(split(w.slice(4, -1), ',')[0].trim());
            if (k === 'x') { image = paintVar(w, 'B'); anyImage = true; }
            else if (k === 'c' || (words.length === 1 && k === '?')) { colour = paintVar(w, 'B', true); own = w; }
          } else if (COLOR_FN.has(low) || (!fn && (w[0] === '#' || NAMED.has(w.toLowerCase())))) { colour = paint(w, 'B'); own = w; }
          else if (w.toLowerCase() === 'currentcolor') colour = own = w;
        }
        images.push(image);
      }
      return `${masks ? `${OWN}:${own}${end}` : ''}background-color:${colour}${end}background-image:${anyImage ? images.join(',') : 'none'}${end}`;
    }
    const role = p.startsWith('text') || p.startsWith('-webkit-text') ? 'F' : 'D';
    if (p.endsWith('-color')) return `${p}:${recolour(v, role, true)}${end}`;
    let last = '', unknown = '';
    for (const w of split(v.trim(), ' ')) {
      const fn = /^([a-z-]+)\(/i.exec(w), low = fn ? fn[1].toLowerCase() : '';
      if (low === 'var') {
        const k = kindOf(split(w.slice(4, -1), ',')[0].trim());
        if (k === 'x') return `${p}:${recolour(v, role)}${end}`;
        if (k === 'c') last = paintVar(w, role, true);
        else if (k === '?') unknown = paintVar(w, role, true);
      } else if (COLOR_FN.has(low) || (!fn && (w[0] === '#' || NAMED.has(w.toLowerCase())))) last = paint(w, role);
    }
    last ||= unknown;
    return last ? `${p}-color:${last}${end}` : '';
  }

  function write(nodes) {
    let s = '';
    for (const n of nodes) {
      // Rules remember their text; groups are put together again so that a changed rule shows up.
      if (n.v !== version || n.kids) { n.s = writeNode(n); n.v = version; }
      s += n.s;
    }
    return s;
  }
  function writeNode(n) {
    let body;
    switch (n.t) {
      case 's': body = (n.d ? writeDecls(n.d, n) : '') + (n.kids ? write(n.kids) : ''); return body && `${n.sel}{${body}}`;
      case 'g': body = write(n.kids); return body && `${n.pre}{${body}}`;
      case 'd': return writeDecls(n.d, n);
      case 'k': return `@keyframes ${CSS.escape(n.name)}{${n.frames.map((f) => `${f.key}{${f.d.map(([p, v]) => (ROLE[p] ? writeDecls([[p, v, false]], n) : `${p}:${v};`)).join('')}}`).join('')}}`;
    }
    return '';
  }

  /* ───────── Colours set on elements ───────── */

  const inlineIds = new Map(); // recoloured signature → { id, d }
  let inlineSeen = new Map();  // style attribute text → id
  const TAG = 'data-gloam';

  function inline(el) {
    const css = el.getAttribute('style');
    let id = '';
    if (css && INLINE.test(css)) {
      id = inlineSeen.get(css);
      if (id === undefined) {
        const d = readDecls(el.style, document.baseURI);
        id = d ? inlineId(d) : '';
        if (inlineSeen.size > 3000) inlineSeen = new Map();
        inlineSeen.set(css, id);
      }
    }
    if (id) { if (el.getAttribute(TAG) !== id) el.setAttribute(TAG, id); }
    else if (el.hasAttribute(TAG)) el.removeAttribute(TAG);
  }
  function inlineId(d) {
    const key = d.map((x) => x.join(':')).join(';');
    let hit = inlineIds.get(key);
    if (!hit) {
      inlineIds.set(key, (hit = { id: inlineIds.size.toString(36), d }));
      const text = inlineRule(hit);
      if (text) try { inlineSheet.insertRule(text, inlineSheet.cssRules.length); } catch { /* a value the parser rejects */ }
    }
    return hit.id;
  }
  const inlineRule = ({ id, d }) => { const body = writeDecls(d, null, true); return body && `:where([${TAG}="${id}"]){${body}}`; };

  /** Old-style attributes: bgcolor, <font color>, and SVG fill and stroke. */
  const hints = new Map();
  const HINTS = { bgcolor: ['background-color', 'B'], color: ['color', 'F'], text: ['color', 'F'], fill: ['fill', 'I'], stroke: ['stroke', 'I'], 'stop-color': null };
  let hintsDirty = false;
  function hint(el, attr) {
    const v = el.getAttribute(attr);
    if (!v || !HINTS[attr]) return;
    if (attr === 'color' && el.localName !== 'font') return;
    if (attr === 'text' && el.localName !== 'body') return;
    const key = attr + '=' + v;
    if (hints.has(key)) return;
    let low = v.trim().toLowerCase();
    if ((attr === 'bgcolor' || attr === 'color' || attr === 'text') && /^[0-9a-f]{6}$/.test(low)) low = '#' + low;
    hints.set(key, parse(low) || low.startsWith('var(') || COLOR_FN.has(low.split('(')[0]) ? low : '');
    hintsDirty = true;
  }
  function writeHints() {
    let s = '';
    for (const [key, low] of hints) {
      if (!low) continue;
      const attr = key.slice(0, key.indexOf('=')), raw = key.slice(attr.length + 1).replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ');
      const [prop, role] = HINTS[attr];
      s += `:where([${attr}="${raw}"]){${prop}:${recolour(low, role, true)}}`;
    }
    return s;
  }
  /** Put a zero-strength rule below everything the page says, even rules in the page's own layers. */
  const lowest = (css) => (firstLayer ? `@layer ${firstLayer}{${css}}` : css);

  /* ───────── Document and shadow roots ───────── */

  const WATCH = { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'bgcolor', 'fill', 'stroke', 'color', 'media', 'rel', 'href', 'disabled', 'src', 'srcset'] };
  const MARKED = '[style],[fill],[stroke],[bgcolor],font[color],body[text]';

  class Scope {
    constructor(node) {
      this.node = node;
      this.isDoc = node === document;
      this.entries = new Map();
      this.dirty = true;
      this.watcher = new MutationObserver((records) => this.changed(records));
    }
    open() {
      this.watcher.observe(this.node, WATCH);
      this.dirty = true;
      const top = this.isDoc ? document.documentElement : this.node;
      if (judged && top) scan(top);
    }
    close() {
      this.watcher.disconnect();
      const kept = Array.from(this.node.adoptedStyleSheets).filter((s) => !mine.has(s));
      if (kept.length !== this.node.adoptedStyleSheets.length) this.node.adoptedStyleSheets = kept;
    }
    changed(records) {
      if (!judged) { this.dirty = true; return; }
      const added = new Set();
      for (const m of records) {
        const el = m.target;
        if (m.type === 'attributes') {
          if (m.attributeName === 'style') inline(el);
          else if (m.attributeName === 'src' || m.attributeName === 'srcset') { if (el.localName === 'img') lookSoon(); }
          else if (el.localName === 'link' || el.localName === 'style') this.dirty = true;
          else hint(el, m.attributeName);
          continue;
        }
        if (el.localName === 'style') this.dirty = true;
        for (const n of m.addedNodes) if (n.nodeType === 1) added.add(n);
        for (const n of m.removedNodes) if (n.localName === 'style' || n.localName === 'link') this.dirty = true;
      }
      outer: for (const n of added) {
        for (let p = n.parentNode; p; p = p.parentNode) if (added.has(p)) continue outer;
        if (scan(n)) this.dirty = true;
      }
      if (added.size && (drawings.length || this.node.querySelector('img'))) lookSoon(250);
      if (this.dirty || hintsDirty) mark();
    }
    /** Bring this root's matching sheets up to date. Returns true if anything was rewritten. */
    read() {
      const list = Array.from(this.node.styleSheets);
      this.theirs = [];
      for (const s of this.node.adoptedStyleSheets) if (!mine.has(s)) { list.push(s); this.theirs.push(s); }
      const next = new Map();
      for (const s of list) {
        let e = this.entries.get(s) || shared.get(s);
        if (!e) { e = { sheet: s, len: -1, nodes: null, out: null, text: '', v: -1, remote: '' }; if (!s.ownerNode) shared.set(s, e); }
        next.set(s, e);
        readEntry(e);
      }
      if (found.length) { for (const node of found) drawings.push({ node, root: this.node }); found = []; lookSoon(); }
      this.entries = next;
      this.dirty = false;
    }
    attach() {
      const want = this.theirs.slice();
      if (this.isDoc) want.push(rootSheet);
      want.push(commonSheet, hintSheet);
      for (const e of this.entries.values()) {
        if (!e.nodes || e.sheet.disabled) continue;
        if (e.v !== version || e.fresh) {
          const media = e.sheet.media && e.sheet.media.mediaText;
          let text = write(e.nodes);
          if (text && media && media !== 'all') text = `@media ${media}{${text}}`;
          if (text !== e.text) { (e.out ??= sheet()).replaceSync(text); e.text = text; }
          e.v = version; e.fresh = false;
        }
        if (e.text) want.push(e.out);
      }
      want.push(inlineSheet, pictureSheet);
      if (this.isDoc) { want.push(freezeSheet); if (mode === 'veil') want.push(veilSheet); }
      const have = this.node.adoptedStyleSheets;
      if (have.length !== want.length || want.some((s, i) => have[i] !== s)) this.node.adoptedStyleSheets = want;
    }
  }

  function readEntry(e) {
    const s = e.sheet;
    let rules = null;
    if (!e.remote) { try { rules = s.cssRules; } catch { e.remote = s.href || 'unknown'; } }
    if (e.remote) {
      if (e.len === 0) return;
      const nodes = /^https?:/.test(e.remote) ? readRemote(e.remote) : [];
      if (nodes) { e.nodes = nodes; e.len = 0; e.fresh = true; }
      return;
    }
    if (rules.length === e.len) return;
    const base = s.href || document.baseURI;
    e.nodes = readRules(rules, base);
    e.len = rules.length;
    e.fresh = true;
    if (!e.len && s.ownerNode && s.ownerNode.localName === 'style') e.len = 0;
  }

  /** Look through newly added elements. Returns true if they bring stylesheets. */
  function scan(n) {
    let styles = n.localName === 'style' || n.localName === 'link';
    if (n.nodeType === 1) {
      if (mayHost(n)) adopt(n);
      if (n.hasAttribute('style')) inline(n);
      for (const a of ['fill', 'stroke', 'bgcolor', 'color', 'text']) if (n.hasAttribute(a)) hint(n, a);
    }
    if (!n.firstElementChild) return styles;
    for (const el of n.querySelectorAll(MARKED)) {
      if (el.hasAttribute('style')) inline(el);
      for (const a of ['fill', 'stroke', 'bgcolor', 'color', 'text']) if (el.hasAttribute(a)) hint(el, a);
    }
    for (const el of n.querySelectorAll('*')) if (mayHost(el)) adopt(el);
    return styles || !!n.querySelector('style,link');
  }

  const shadowOf = (el) => {
    if (el.shadowRoot) return el.shadowRoot;
    const dom = G.api.dom;
    if (!dom || !dom.openOrClosedShadowRoot) return null;
    try { return dom.openOrClosedShadowRoot(el); } catch { return null; }
  };
  const mayHost = (el) => el.shadowRoot || el.localName.includes('-');

  function adopt(host) {
    const r = shadowOf(host);
    if (!r || scopes.has(r)) return;
    const s = new Scope(r);
    scopes.set(r, s);
    s.open();
    mark();
  }

  /* ───────── Scheduling ───────── */

  function mark(everything) {
    if (everything) for (const s of scopes.values()) s.dirty = true;
    dirty = true;
    if (frame || mode === 'off' || mode === 'native') return;
    // Work right before the next paint, so new styles never show in their original colours.
    frame = document.hidden ? -setTimeout(tick, 120) : requestAnimationFrame(tick);
  }
  function tick() {
    frame = 0;
    if (mode === 'off' || mode === 'native') return;
    const doc = scopes.get(document);
    if (document.styleSheets.length + 0 !== doc.count) doc.dirty = true;
    if (mode === 'veil') lift();
    else if (dirty || doc.dirty) flush();
    if (mode === 'native') return;
    if (mode === 'veil' || performance.now() < busyUntil) { if (!frame) frame = document.hidden ? -setTimeout(tick, 200) : requestAnimationFrame(tick); }
  }

  function flush() {
    const t0 = performance.now();
    dirty = false;
    const doc = scopes.get(document);
    for (const [node, s] of scopes) {
      if (!s.isDoc && !node.host.isConnected) { s.watcher.disconnect(); scopes.delete(node); continue; }
      if (s.dirty) { s.read(); s.stale = true; }
    }
    doc.count = document.styleSheets.length;
    const readAt = performance.now();
    if (defsChanged) {
      // New definitions can change what an earlier var() meant; rewrite only if an answer actually differs.
      defsChanged = false;
      const before = asked;
      kinds = new Map(); asked = new Map();
      for (const [name, k] of before) if (kindOf(name) !== k) { version++; restyleInline(); break; }
    }
    if (needsChanged) {
      spreadNeeds();
      needsChanged = false;
      for (const n of defining) n.v = -1;
      for (const s of scopes.values()) { s.stale = true; for (const e of s.entries.values()) e.fresh = true; }
      restyleInline();
    }
    const kindAt = performance.now();
    if (hintsDirty) { hintSheet.replaceSync(lowest(writeHints())); hintsDirty = false; }
    writeBase();
    if (masks !== wroteMasks) { wroteMasks = masks; version++; restyleInline(); }
    pictureSheet.disabled = !flips();
    for (const s of scopes.values()) if (s.stale || s.version !== version) { s.attach(); s.stale = false; s.version = version; }
    const ms = performance.now() - t0;
    if (opts.debug) (stats.log ??= []).push([Math.round(t0), Math.round(ms), stats.rules, version, scopes.size, Math.round(readAt - t0), Math.round(kindAt - readAt)].join('/'));
    stats.flushes++; stats.ms += ms; stats.worst = Math.max(stats.worst, ms);
    debug();
  }

  /** Cheap look for changes nothing announced, such as rules swapped in place. */
  function poll() {
    if (mode !== 'on' || document.hidden) return;
    const doc = scopes.get(document);
    let changed = document.styleSheets.length !== doc.count;
    for (const e of doc.entries.values()) {
      if (e.remote) continue;
      let len = e.len;
      try { len = e.sheet.cssRules.length; } catch { /* became unreadable */ }
      if (len !== e.len || (e.sheet.disabled && e.text && !e.off) || (!e.sheet.disabled && e.off)) changed = true;
      e.off = e.sheet.disabled;
    }
    const have = doc.node.adoptedStyleSheets;
    if (!have.length || !mine.has(have[have.length - 1])) changed = true;
    if (changed) { doc.dirty = true; mark(); }
  }

  /* ───────── Rules of our own ───────── */

  let paintRoot = false, baseKey = '';
  function writeBase() {
    const key = [version, paintRoot, firstLayer, overText, mode === 'veil'].join('|');
    if (key === baseKey) return;
    baseKey = key;
    const c = map.css;
    rootSheet.replaceSync(
      `@property ${OWN}{syntax:"*";inherits:false}html{color-scheme:${map.scheme}!important;--gloam-b:${c.B};--gloam-f:${c.F};--gloam-d:${c.D};--gloam-s:${c.S}}` +
      (paintRoot ? `html{background-color:${map.bg}!important}` : '') +
      lowest(`:where(html){color:${map.fg};fill:${map.fg}}`));
    commonSheet.replaceSync(
      lowest(`:where(a:any-link){color:${map.accent}}`) +
      `::selection{background-color:color-mix(in oklab,${map.accent} 45%,${map.bg});color:${map.fg}}` +
      (flips() ? `img[${PICTURE}="plate"]{background-color:oklab(0.87 0 0)!important}` : '') +
      (overText ? `[${OVER}]{color:var(${INK},#000)!important}` : '') +
      (opts.dim ? `:where(img,video,picture):not(:where(picture img)){filter:brightness(${1 - opts.dim / 100})}` : ''));
    veilSheet.replaceSync(
      `html,body,body :where(:not(img,picture,video,canvas,svg,svg *,iframe,embed,object,source,br)){background-color:${map.bg}!important;color:${map.fg}!important;border-color:${map.line}!important;box-shadow:none!important;transition:none!important}`);
    freezeSheet.replaceSync('*,*::before,*::after{transition:none!important}');
    freezeSheet.disabled = true;
  }

  function restyleInline() {
    let s = '';
    for (const hit of inlineIds.values()) s += inlineRule(hit);
    inlineSheet.replaceSync(s);
    hintsDirty = true;
  }

  /* ───────── Is the page dark already? ───────── */

  /** Look at the page as its author left it. Our sheets stay off afterwards; reveal() turns them back on. */
  let hidden = [];
  function original(look) {
    freezeSheet.disabled = false; // colours must jump, not glide, or we would measure them half way
    for (const s of mine) if (s !== freezeSheet && !s.disabled) { s.disabled = true; hidden.push(s); }
    return look();
  }
  function reveal() {
    if (!hidden.length) return;
    for (const s of hidden) s.disabled = false;
    hidden = [];
    freezeSheet.disabled = true;
    if (!document.body) return;
    // Anything with a colour transition now wants to glide from its original colour. Skip to the end.
    getComputedStyle(document.body).color;
    for (const a of document.getAnimations()) if (/color|background|border|shadow|fill|stroke|outline|all/.test(a.transitionProperty || '')) a.finish();
  }

  function measure() {
    const t0 = performance.now();
    const result = original(survey);
    stats.judged++; stats.judgeMs += performance.now() - t0;
    return result;
  }

  function survey() {
    {
      const html = document.documentElement, body = document.body;
      const cs = getComputedStyle(html);
      const scheme = cs.colorScheme || '';
      const systemDark = matchMedia('(prefers-color-scheme: dark)').matches;
      let page = /dark/.test(scheme) && (systemDark || !/light/.test(scheme)) ? 0.2 : 1;
      let known = page < 0.5;
      const h = readComputed(cs.backgroundColor), b = body && readComputed(getComputedStyle(body).backgroundColor);
      if (h.alpha > 0.5) { page = h.L; known = true; }
      if (b && b.alpha > 0.5) { page = b.L; known = true; }
      const result = { L: page, dark: page < 0.45, bare: h.alpha === 0 && (!b || b.alpha === 0) };
      if (!body || !body.firstElementChild) return result;

      // Sample a grid across the whole page and see which large blocks cover it.
      const W = innerWidth, H = Math.max(innerHeight, Math.min(document.documentElement.scrollHeight, 6000));
      const pts = [];
      for (let y = 0; y < 14; y++) for (const x of [0.2, 0.5, 0.8]) pts.push({ x: W * x, y: H * (y + 0.5) / 14 - scrollY, L: page, sure: known });
      let level = [body], seen = 0;
      for (let depth = 0; depth < 8 && level.length && seen < 500; depth++) {
        const next = [];
        for (const el of level) {
          for (let k = el.firstElementChild; k && seen < 500; k = k.nextElementSibling) {
            const r = k.getBoundingClientRect();
            if (r.width < W * 0.25 || r.height < 60) { if (r.height || r.width) continue; }
            seen++;
            const s = getComputedStyle(k);
            if (s.display === 'none' || s.visibility === 'hidden') continue;
            next.push(k);
            const bg = readComputed(s.backgroundColor);
            const image = s.backgroundImage !== 'none' || /^(?:img|video|canvas|iframe|picture)$/.test(k.localName);
            if (bg.alpha > 0.5 || image) for (const p of pts) if (p.x >= r.left && p.x < r.right && p.y >= r.top && p.y < r.bottom) { p.L = image && bg.alpha <= 0.5 ? null : bg.L; p.sure = true; }
          }
        }
        level = next;
      }
      result.blocks = seen;
      const lit = pts.filter((p) => p.L !== null);
      const darkShare = lit.length ? lit.filter((p) => p.L < 0.45).length / lit.length : 0;
      result.share = Math.round(darkShare * 100) / 100;
      if (lit.length > 5) {
        result.dark = result.dark ? darkShare > 0.4 : darkShare > 0.8;
        const darks = lit.filter((p) => p.L < 0.45).map((p) => p.L).sort((x, y) => x - y);
        if (result.dark && darks.length) result.L = darks[darks.length >> 1];
      }
      return result;
    }
  }

  function lift() {
    if (!document.body) return;
    const late = performance.now() - startedAt > 2500;
    if (!late) {
      for (const l of document.querySelectorAll('link[rel~="stylesheet" i]')) {
        if (!l.sheet && !l.disabled && l.href && (!l.media || matchMedia(l.media).matches)) return;
      }
      if (document.readyState === 'loading' && !document.body.firstElementChild) return;
    }
    if (!judged) {
      judge(true);
      if (mode !== 'veil') return;
      judged = true;
      for (const s of scopes.values()) { s.dirty = true; scan(s.isDoc ? document.documentElement : s.node); }
      flush();
      if (waiting && !late) { reveal(); return; } // keep the page covered while other sheets are fetched
    } else if (dirty || scopes.get(document).dirty) flush();
    if (waiting && !late) return;
    setMode('on');
  }

  /** The parts of <html> and <body> that sites use to switch themes. */
  function themeSigns() {
    const HINT = /theme|mode|scheme|colou?r|dark|light|night/i;
    let s = '';
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      for (const a of el.attributes) {
        if (a.name.startsWith('data-gloam')) continue;
        if (a.name === 'class') s += ' ' + Array.from(el.classList).filter((c) => HINT.test(c)).join('.');
        else if (a.name === 'style' ? /color-scheme|background/i.test(a.value) : HINT.test(a.name)) s += ` ${a.name}=${a.value}`;
      }
      s += '|';
    }
    return s;
  }
  let judgedWith = { signs: '', blocks: 0, sheets: 0 };
  function judgeAgain(settled) {
    if (mode !== 'on' && mode !== 'native') return;
    const was = judgedWith;
    if (themeSigns() !== was.signs || was.blocks < 6 || (settled && document.styleSheets.length !== was.sheets)) judge();
  }

  /** Decide between recolouring and leaving a dark site alone, now that its styles are in. */
  function judge(first) {
    if (mode === 'off') return;
    const m = measure();
    lastMeasure = m;
    judgedWith = { signs: themeSigns(), blocks: m.blocks || 0, sheets: document.styleSheets.length };
    const lightTheme = opts.theme.kind === 'light';
    const leave = m.dark && (lightTheme || opts.native !== 'theme');
    const source = m.dark && !lightTheme ? 'dark' : 'light';
    if (leave) { hidden = []; for (const s of mine) s.disabled = false; if (mode !== 'native') setMode('native'); return; }
    const remap = map.source !== source || (source === 'dark' && Math.abs(map.siteL - m.L) > 0.03);
    if (remap) { buildMap(source, m.L); }
    if (m.bare !== paintRoot || (m.bare && !paintRoot)) { paintRoot = m.bare; }
    if (first) return;
    if (mode === 'native') setMode('on');
    else if (remap) refresh();
    else { writeBase(); debug(); }
    reveal();
  }

  function setMode(next) {
    const was = mode;
    mode = next;
    if (next === 'native') {
      cancel();
      for (const s of scopes.values()) s.close();
      busyUntil = 0;
    } else if (was === 'native') {
      judged = true;
      for (const s of scopes.values()) s.open();
      refresh();
    } else {
      writeBase();
      for (const s of scopes.values()) { if (!s.theirs) s.read(); s.attach(); }
      reveal();
    }
    if (next === 'on') lookSoon(30);
    if (opts.debug && next === 'on' && document.body) { // test runs only: how long the browser takes to apply our sheets
      const t0 = performance.now();
      getComputedStyle(document.body.lastElementChild || document.body).color;
      stats.apply = Math.round((performance.now() - t0) * 10) / 10;
      stats.onAt = Math.round(performance.now());
    }
    debug();
  }

  const cancel = () => { if (frame > 0) cancelAnimationFrame(frame); else if (frame < 0) clearTimeout(-frame); frame = 0; };

  function buildMap(source = 'light', siteL = 1) {
    map = makeMap(opts.theme, { source, siteL, brightness: opts.brightness, contrast: opts.contrast, links: opts.links });
    map.source = source; map.siteL = siteL;
    painted = new Map();
    version++;
    restyleInline();
  }

  function refresh() { for (const s of scopes.values()) s.stale = true; dirty = true; cancel(); flush(); }

  /* ───────── Life cycle ───────── */

  let rootWatcher = null, judgeTimer = 0;
  const judgeSoon = (ms, settled) => { clearTimeout(judgeTimer); judgeTimer = setTimeout(judgeAgain, ms, settled); };

  function onCss(e) {
    const s = scopes.get(e.target.getRootNode ? e.target.getRootNode() : document) || scopes.get(document);
    if (!s) return;
    if (e.target.nodeType === 9) { for (const x of s.entries.values()) if (!x.sheet.ownerNode) x.len = -1; }
    else for (const x of s.entries.values()) if (x.sheet.ownerNode === e.target) x.len = -1;
    s.dirty = true;
    mark();
  }
  function onShadow(e) {
    const host = e.composedPath ? e.composedPath()[0] : e.target;
    const r = shadowOf(host), known = r && scopes.get(r);
    if (known) { known.dirty = true; mark(); } else adopt(host);
  }
  function onLoadEvent(e) {
    if (e.target.localName === 'img') lookSoon();
    else if (e.target.localName === 'link') { scopes.get(document).dirty = true; mark(); }
  }
  const onReady = () => { kinds.clear(); mark(true); judgeSoon(0); };
  const onLoaded = () => { busyUntil = performance.now() + 2500; mark(true); judgeSoon(200, true); setTimeout(() => judgeSoon(0), 1700); };

  function start(options) {
    const again = mode !== 'off';
    const before = opts;
    opts = options;
    if (again) {
      // Same page, new settings: only the map changes, unless the light/dark question has to be asked again.
      const kind = before.theme.kind !== opts.theme.kind || before.native !== opts.native;
      buildMap(kind ? 'light' : map.source, map.siteL);
      if (mode === 'native') judge(); else { refresh(); if (kind) judge(); }
      return;
    }
    startedAt = performance.now();
    rootSheet = sheet(); commonSheet = sheet(); hintSheet = sheet(); inlineSheet = sheet(); pictureSheet = sheet(); veilSheet = sheet(); freezeSheet = sheet();
    baseKey = '';
    buildMap();
    mode = 'veil';
    busyUntil = startedAt + 4000;
    judged = false;
    document.dispatchEvent(new Event('gloam:on'));
    document.addEventListener('gloam:css', onCss);
    document.addEventListener('gloam:shadow', onShadow);
    document.addEventListener('load', onLoadEvent, true);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onReady, { once: true });
    if (document.readyState !== 'complete') addEventListener('load', onLoaded, { once: true });
    const doc = new Scope(document);
    scopes.set(document, doc);
    doc.open();
    rootEl = document.documentElement;
    let body = null;
    const watchRoot = () => {
      if (rootEl) rootWatcher.observe(rootEl, { attributes: true, childList: true });
      if (document.body && document.body !== body) { body = document.body; rootWatcher.observe(body, { attributes: true }); }
    };
    rootWatcher = new MutationObserver((records) => {
      const now = document.documentElement;
      if (now && now !== rootEl) {
        // document.open() threw the old page away, listeners included: begin again with the new one.
        if (rootEl) { stop(); start(opts); return; }
        rootEl = now;
      }
      watchRoot();
      if (records.some((r) => r.type === 'attributes' && !r.attributeName.startsWith(TAG))) judgeSoon(120);
    });
    rootWatcher.observe(document, { childList: true });
    watchRoot();
    addEventListener('scroll', onScroll, { passive: true, capture: true });
    pollTimer = setInterval(poll, globalThis.gloamHookMisplaced ? 300 : 1500);
    // Cover the page first. Whether it needs recolouring is decided once its styles have loaded.
    writeBase();
    doc.theirs = Array.from(document.adoptedStyleSheets);
    document.adoptedStyleSheets = [...doc.theirs, rootSheet, freezeSheet, veilSheet];
    tick();
  }

  function stop() {
    if (mode === 'off') return;
    mode = 'off';
    cancel();
    clearInterval(pollTimer); clearTimeout(judgeTimer);
    rootWatcher.disconnect();
    document.dispatchEvent(new Event('gloam:off'));
    document.removeEventListener('gloam:css', onCss);
    document.removeEventListener('gloam:shadow', onShadow);
    document.removeEventListener('load', onLoadEvent, true);
    document.removeEventListener('DOMContentLoaded', onReady);
    removeEventListener('load', onLoaded);
    removeEventListener('scroll', onScroll, { capture: true });
    clearTimeout(scrollTimer);
    for (const el of document.querySelectorAll(`[${OVER}]`)) el.removeAttribute(OVER);
    for (const s of scopes.values()) s.close();
    scopes.clear();
    shared = new WeakMap(); // entries hold sheets from this run
    mine.clear();
    inlineIds.clear(); inlineSeen.clear();
    for (const el of document.querySelectorAll(`[${TAG}]`)) el.removeAttribute(TAG);
    for (const el of document.querySelectorAll(`[${PICTURE}]`)) el.removeAttribute(PICTURE);
    imageRules.clear();
    clearTimeout(pictureTimer); pictureTimer = 0;
    paintRoot = false;
    debug();
  }

  const info = () => ({ mode, scopes: scopes.size, measured: lastMeasure, failed: [...remote].filter(([, r]) => r.failed).map(([u]) => u), ...stats });
  function debug() {
    if (opts && opts.debug && document.documentElement) document.documentElement.setAttribute('data-gloam-debug', JSON.stringify(info()));
  }

  G.engine = { start, stop, info };
})(globalThis);
