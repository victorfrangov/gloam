/* Gloam: colour maths.
   Every colour on a page is moved through OKLab, a space where equal steps look equal to the eye.
   Each mapping exists twice: as JavaScript (for colours written out in a stylesheet) and as a CSS
   expression (for colours that only the browser can know, such as var(--brand)). Both must agree;
   tests/parity.js checks that they do. */
(function (root) {
  'use strict';
  const G = (root.Gloam ??= {});

  const NAMED = new Map(
    ('aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 ' +
    'blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 ' +
    'chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b ' +
    'darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f ' +
    'darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f ' +
    'darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 ' +
    'dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff ' +
    'gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 ' +
    'indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd ' +
    'lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 ' +
    'lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 ' +
    'lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 ' +
    'mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee ' +
    'mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 ' +
    'moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 ' +
    'orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 ' +
    'peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f ' +
    'royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 ' +
    'skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c ' +
    'teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 ' +
    'yellow ffff00 yellowgreen 9acd32').split(' ').reduce((a, w, i, all) => (i % 2 ? a : (a.push([w, all[i + 1]]), a)), []));

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const clamp01 = (v) => clamp(v, 0, 1);
  const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const toGamma = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

  /** sRGB (0–1 each) → OKLab */
  function rgbToLab(r, g, b) {
    r = toLinear(r); g = toLinear(g); b = toLinear(b);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  }

  /** OKLab → sRGB, 0–255 each */
  function labToRgb(L, a, b) {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((v) => Math.round(clamp01(toGamma(clamp01(v))) * 255));
  }
  const labToHex = (L, a, b) => '#' + labToRgb(L, a, b).map((v) => v.toString(16).padStart(2, '0')).join('');

  const RGB = /^rgba?\(\s*([\d.+-]+%?)[\s,]+([\d.+-]+%?)[\s,]+([\d.+-]+%?)(?:\s*[,/]\s*([\d.+-]+%?))?\s*\)$/;
  const HSL = /^hsla?\(\s*([\d.+-]+)(?:deg)?[\s,]+([\d.+-]+)%?[\s,]+([\d.+-]+)%?(?:\s*[,/]\s*([\d.+-]+%?))?\s*\)$/;
  const part = (t, full) => (t.endsWith('%') ? parseFloat(t) / 100 : parseFloat(t) / full);

  /** Lower-case CSS colour → [L, a, b, alpha], or null when only the browser can work it out. */
  function parse(t) {
    if (t.charCodeAt(0) !== 35 && NAMED.has(t)) t = '#' + NAMED.get(t);
    if (t.charCodeAt(0) === 35) {
      let h = t.slice(1);
      if (!/^[0-9a-f]+$/.test(h)) return null;
      if (h.length === 3 || h.length === 4) h = h.replace(/./g, '$&$&');
      if (h.length !== 6 && h.length !== 8) return null;
      const n = (i) => parseInt(h.substr(i, 2), 16) / 255;
      return [...rgbToLab(n(0), n(2), n(4)), h.length === 8 ? n(6) : 1];
    }
    let m = RGB.exec(t);
    if (m) {
      const c = [1, 2, 3].map((i) => clamp01(part(m[i], 255)));
      return [...rgbToLab(...c), m[4] === undefined ? 1 : clamp01(part(m[4], 1))];
    }
    m = HSL.exec(t);
    if (m) {
      const h = ((parseFloat(m[1]) % 360) + 360) % 360, s = clamp01(m[2] / 100), l = clamp01(m[3] / 100);
      const f = (n) => { const k = (n + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
      return [...rgbToLab(f(0), f(8), f(4)), m[4] === undefined ? 1 : clamp01(part(m[4], 1))];
    }
    return null;
  }

  /** Lightness and opacity of a colour as getComputedStyle prints it. */
  function readComputed(t) {
    const known = parse(t);
    if (known) return { L: known[0], alpha: known[3], c: Math.hypot(known[1], known[2]) };
    const m = /^([a-z]+)\((.*)\)$/.exec(t);
    if (!m) return { L: 1, alpha: 0, c: 0 };
    const body = m[2].replace(/none/g, '0').split('/');
    const alpha = body[1] === undefined ? 1 : parseFloat(body[1]);
    let nums = body[0].trim().split(/\s+/);
    if (m[1] === 'color') { nums = nums.slice(1).map(Number); const v = rgbToLab(...nums.map(clamp01)); return { L: v[0], alpha, c: Math.hypot(v[1], v[2]) }; }
    nums = nums.map(parseFloat);
    if (m[1] === 'lab' || m[1] === 'lch') return { L: nums[0] / 100, alpha, c: 0 };
    return { L: nums[0], alpha, c: m[1] === 'oklch' ? nums[1] : Math.hypot(nums[1], nums[2]) };
  }

  const num = (v) => String(Math.round(v * 1e4) / 1e4);
  const LINK_A = -0.0872, LINK_B = -0.9962; // direction of a typical "link blue" (hue 265°)

  /**
   * Build the mapping for a theme.
   * Roles: B backgrounds, F text, D lines and borders, S shadows, I icons.
   * source says how the page itself looks: 'light' or 'dark'.
   */
  function makeMap(theme, opt = {}) {
    const dark = theme.kind !== 'light';
    const fromDark = opt.source === 'dark';
    let [Lb, ba, bb] = parse(theme.bg.toLowerCase());
    let [Lf, fa, fb] = parse(theme.fg.toLowerCase());
    const [La, aa, ab] = parse(theme.accent.toLowerCase());
    const br = (opt.brightness || 0) / 100, co = (opt.contrast || 0) / 100;
    if (dark) {
      Lb = clamp(Lb + 0.16 * br - 0.1 * co, 0, 0.45);
      Lf = clamp(Lf + 0.1 * br + 0.14 * co, 0.5, 1);
    } else {
      Lb = clamp(Lb + 0.1 * br + 0.05 * co, 0.6, 1);
      Lf = clamp(Lf + 0.16 * br - 0.2 * co, 0, 0.5);
    }

    const p = { Lb, ba, bb, Lf, fa, fb, La, aa, ab, link: opt.links ? 1 : 0, linkMax: 0.72, pop: 0 };
    if (dark && !fromDark) {
      // Light page → dark: paper white lands on the theme's background, greys step up from it,
      // and colours that were already deep stay roughly where they were.
      Object.assign(p, {
        A0: Lb, lift: Math.max(0, 0.145 - Lb) * 0.9, A1: 0.75, A2: Lb * 0.75, A3: 0.86, A4: 0, C0: 0.08, C1: 0.3, flip: 1, pop: 1.4,
        F0: Lf, F1: -0.42, F2: 1, FC: 0.16,
        D0: Lb + Math.max(0, 0.145 - Lb) * 0.6, D1: 1, D2: 0.38, D3: 0,
      });
    } else if (dark) {
      // Dark page → this theme: slide its background onto ours and leave contrast alone.
      Object.assign(p, {
        A0: 9, lift: 0, A1: 0, A2: 0, A3: 1, A4: Lb - (opt.siteL ?? 0.2), C0: 1, C1: 0, flip: 0,
        F0: 0, F1: 0, F2: 1, FC: 1, D0: 0, D1: 0, D2: 0, D3: 1, linkMax: 1.2,
      });
    } else {
      // Light page → light theme: scale white down to the theme's paper and lift black to its ink.
      Object.assign(p, {
        A0: 9, lift: 0, A1: 0, A2: 0, A3: Lb, A4: 0, C0: 1, C1: 0, flip: 0,
        F0: Lf, F1: 0.15, F2: 1, FC: 1, D0: 0, D1: 0, D2: 0, D3: Lb,
      });
    }

    const tint = (c) => Math.max(0, 1 - c / 0.06);
    const roles = {
      B(l, a, b, al) {
        const c = Math.max(1e-4, Math.hypot(a, b)), u = Math.max(0, 1 - l);
        const base = p.A0 + p.lift * Math.min(1, u * 30) + p.A1 * Math.pow(u, 0.85);
        // Vivid colours (a yellow button) are allowed to stay brighter than greys, up to a readable limit.
        const vivid = Math.max(base, Math.min(0.5, base + p.pop * Math.max(0, c - 0.07)));
        let L = Math.min(vivid, Math.max(p.A2, p.A3 * l) + p.A4 * Math.max(0, 1 - l / 0.6));
        // A faint wash of black (hover states, zebra rows) has to become a faint wash of light.
        // Anything stronger is a shade laid over the page, which should keep darkening it.
        if (p.flip && al < 0.15) L = l < 0.5 ? p.Lf : l;
        const s = Math.min(1, (p.C0 + p.C1 * u) / c);
        return [L, a * s + p.ba * tint(c), b * s + p.bb * tint(c), al];
      },
      F(l, a, b, al) {
        const c = Math.max(1e-4, Math.hypot(a, b));
        let L = Math.min(0.985, Math.max(p.F0 + p.F1 * l, p.F2 * l));
        const s = Math.min(1, p.FC / c);
        let A = a * s + p.fa * tint(c), B = b * s + p.fb * tint(c);
        if (p.link) {
          const w = clamp01(((a * LINK_A + b * LINK_B) / c - 0.9) * 20) * clamp01((c - 0.07) * 30) * clamp01((p.linkMax - l) * 20);
          L += w * (p.La - L); A += w * (p.aa - A); B += w * (p.ab - B);
        }
        return [L, A, B, al];
      },
      D(l, a, b, al) {
        const c = Math.max(1e-4, Math.hypot(a, b)), u = Math.max(0, 1 - l);
        let L = p.D0 + p.D1 * Math.min(0.1, u * 1.6) + p.D2 * u + p.D3 * l;
        if (p.flip && al < 0.5) L = l < 0.5 ? p.Lf : l;
        const s = Math.min(1, (p.C0 + 0.04 + p.C1 * u) / c);
        return [L, a * s + p.ba * tint(c), b * s + p.bb * tint(c), al];
      },
      S(l, a, b, al) {
        if (l < 0.5) return [l, a, b, al];
        const u = Math.max(0, 1 - l);
        return [p.D0 + p.D1 * Math.min(0.1, u * 1.6) + p.D2 * u + p.D3 * l, a, b, al];
      },
      I(l, a, b, al) {
        // Coloured icons that already stand out on a dark page keep their colour.
        return Math.hypot(a, b) > 0.07 && l > 0.42 ? [l, a, b, al] : roles.F(l, a, b, al);
      },
    };

    /** Run a parsed colour through a role and print it as CSS. */
    const out = (role, lab) => {
      const [L, a, b, al] = roles[role](...lab);
      return `oklab(${num(L)} ${num(a)} ${num(b)}${al < 1 ? ' / ' + num(al) : ''})`;
    };

    // The same mappings as CSS channel expressions, used as: oklab(from <colour> var(--gloam-b))
    const n = num, u = 'max(0,1 - l)', c = 'max(.0001,hypot(a,b))';
    const tintCss = `max(0,1 - ${c}/.06)`;
    const line = `(${n(p.D0)} + ${n(p.D1)}*min(.1,${u}*1.6) + ${n(p.D2)}*${u} + ${n(p.D3)}*l)`;
    const base = `(${n(p.A0)} + ${n(p.lift)}*min(1,${u}*30) + ${n(p.A1)}*pow(${u},.85))`;
    const vivid = p.pop ? `max(${base},min(.5,${base} + ${n(p.pop)}*max(0,${c} - .07)))` : base;
    const surface = `min(${vivid},max(${n(p.A2)},${n(p.A3)}*l) + ${n(p.A4)}*max(0,1 - l/.6))`;
    const flipped = `(l + clamp(0,(.5 - l)*10000,1)*(${n(p.Lf)} - l))`;
    const flip = (value, limit) => {
      if (!p.flip) return `calc(${value})`;
      const k = `clamp(0,(${limit} - alpha)*10000,1)`;
      return `calc(${value}*(1 - ${k}) + ${k}*${flipped})`;
    };
    const chroma = (extra) => `min(1,(${n(p.C0 + extra)} + ${n(p.C1)}*${u})/${c})`;
    const css = {
      B: `${flip(surface, '.15')} calc(a*${chroma(0)} + ${n(p.ba)}*${tintCss}) calc(b*${chroma(0)} + ${n(p.bb)}*${tintCss})/alpha`,
      D: `${flip(line, '.5')} calc(a*${chroma(0.04)} + ${n(p.ba)}*${tintCss}) calc(b*${chroma(0.04)} + ${n(p.bb)}*${tintCss})/alpha`,
      S: `calc(l + clamp(0,(l - .5)*10000,1)*(${line} - l)) a b/alpha`,
    };
    {
      const L = `min(.985,max(${n(p.F0)} + ${n(p.F1)}*l,${n(p.F2)}*l))`;
      const A = `(a*min(1,${n(p.FC)}/${c}) + ${n(p.fa)}*${tintCss})`, B = `(b*min(1,${n(p.FC)}/${c}) + ${n(p.fb)}*${tintCss})`;
      if (p.link) {
        const w = `(clamp(0,((a*${LINK_A} + b*${LINK_B})/${c} - .9)*20,1)*clamp(0,(${c} - .07)*30,1)*clamp(0,(${n(p.linkMax)} - l)*20,1))`;
        const mix = (v, to) => `calc(${v} + ${w}*(${n(to)} - ${v}))`;
        css.F = `${mix(L, p.La)} ${mix(A, p.aa)} ${mix(B, p.ab)}/alpha`;
      } else css.F = `calc(${L}) calc(${A}) calc(${B})/alpha`;
    }

    const plain = (L, a, b) => `oklab(${num(L)} ${num(a)} ${num(b)})`;
    return {
      out, css, roles, dark,
      scheme: dark ? 'dark' : 'light',
      bg: plain(Lb, ba, bb),
      fg: plain(Lf, fa, fb),
      accent: plain(La, aa, ab),
      line: out('D', [0.9, 0, 0, 1]),
      bgHex: labToHex(Lb, ba, bb),
    };
  }

  G.color = { NAMED, parse, readComputed, makeMap, rgbToLab, labToHex, labToRgb, clamp };
})(globalThis);
