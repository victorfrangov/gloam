// Runs inside the test page: compares what is on screen with what each element's data attributes expect.
const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
const lum = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#000'; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; if (!d[3]) return null; return (0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2]) / 255; };
const band = (v) => (v === null ? 'clear' : v < 0.28 ? 'dark' : v > 0.6 ? 'light' : 'mid');
const firstColour = (t) => { const m = /(?:rgba?|oklab|oklch|color|lab|lch)\([^()]*\)|#[0-9a-f]+/i.exec(t || ''); return m ? m[0] : null; };
const all = []; const walk = (r) => { for (const e of r.querySelectorAll('*')) { all.push(e); if (e.shadowRoot) walk(e.shadowRoot); } }; walk(document);
const bad = []; let n = 0;
const want = (e, k, got, exp) => { n++; if (got !== exp) bad.push(`${(e.textContent || e.localName).trim().slice(0, 34)} ${k}: wanted ${exp}, got ${got}`); };
for (const e of all) {
  const d = e.dataset || {}, s = getComputedStyle(e);
  if (d.bg) want(e, 'background', band(lum(s.backgroundColor)), d.bg);
  if (d.fg) want(e, 'text', band(lum(s.color)), d.fg);
  if (d.line) want(e, 'border', band(lum(s.borderTopColor)), d.line);
  if (d.img) { const c = firstColour(s.backgroundImage); want(e, 'image', s.backgroundImage === 'none' ? 'none' : band(lum(c)), d.img); }
  if (d.shadow) want(e, 'shadow', band(lum(firstColour(s.boxShadow))), d.shadow);
  if (d.wash) { const m = /\/\s*([\d.]+)\)/.exec(s.backgroundColor) || /,\s*([\d.]+)\)$/.exec(s.backgroundColor); const L = parseFloat((/oklab\(([\d.]+)/.exec(s.backgroundColor) || [])[1]); want(e, 'wash', L > 0.6 ? 'light' : 'dark', d.wash); }
  if (d.recolour) want(e, `picture ${e.id}`, e.hasAttribute('data-gloam-img') ? 'yes' : 'no', d.recolour);
  if (d.fill) want(e, 'fill', s.fill === 'none' ? 'none' : band(lum(s.fill)), d.fill);
}
const f = document.querySelector('iframe[data-frame]');
if (f && f.contentDocument) { n++; const b = band(lum(f.contentWindow.getComputedStyle(f.contentDocument.body).backgroundColor)); if (b !== 'dark') bad.push('iframe body: ' + b); }
if (window.shut) { n++; const b = band(lum(getComputedStyle(window.shut.querySelector('p')).backgroundColor)); if (b !== 'dark') bad.push('closed shadow root: ' + b); }
for (const e of document.querySelectorAll('.b1,.b2')) want(e, 'blend', getComputedStyle(e).mixBlendMode, 'normal');
return { checks: n, failed: bad.length, bad };
