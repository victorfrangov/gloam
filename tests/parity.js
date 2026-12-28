// The colour maths exists twice, in JavaScript and in CSS. Compare the two over themes, roles and colours.
const C = Gloam.color, p = document.getElementById('p');
const themes = [
  { kind: 'dark', bg: '#17181a', fg: '#e4e5e7', accent: '#8fb8ff' }, { kind: 'dark', bg: '#000000', fg: '#dedede', accent: '#86b4ff' },
  { kind: 'dark', bg: '#241611', fg: '#f2e0d5', accent: '#ff9f61' }, { kind: 'light', bg: '#f6eedd', fg: '#3a3227', accent: '#a5561a' },
];
const colours = ['#ffffff', '#f5f5f5', '#cccccc', '#777777', '#333333', '#000000', '#1a73e8', '#0645ad', '#ffd814', '#d32f2f', '#2e7d32',
  'rgba(0, 0, 0, 0.05)', 'rgba(0, 0, 0, 0.6)', 'rgba(255, 255, 255, 0.2)', '#fff3cd'];
const read = (css) => { p.style.color = css; return (getComputedStyle(p).color.match(/-?[\d.]+(?:e-?\d+)?/g) || []).map(Number); };
let checks = 0;
const bad = [];
for (const t of themes) for (const source of ['light', 'dark']) {
  const m = C.makeMap(t, { source, siteL: 0.18, links: true });
  for (const role of ['B', 'F', 'D', 'S']) for (const c of colours) {
    const a = read(m.out(role, C.parse(c))), b = read(`oklab(from ${c} ${m.css[role]})`);
    checks++;
    if (![0, 1, 2].every((i) => Math.abs(a[i] - b[i]) < 0.001)) bad.push(`${t.bg} ${source} ${role} ${c}: ${a} is not ${b}`);
  }
}
return { checks, failed: bad.length, bad: bad.slice(0, 5) };
