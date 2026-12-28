#!/usr/bin/env python3
"""Tests Gloam the way Safari runs it: loads the real extension into an off-screen WebKit window,
opens the pages in fixtures/, clicks through the popup and settings, and checks what is on screen.

    python3 tests/test.py                     everything, about fifteen seconds
    python3 tests/test.py https://apple.com   screenshots of real websites, saved in tests/.build/shots
"""
import functools, http.server, json, os, re, subprocess, sys, threading, time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
EXTENSION = os.path.join(HERE, '..', 'extension')
BUILD = os.path.join(HERE, '.build')
HARNESS = os.path.join(BUILD, 'harness')
PAGES, OTHER = 8941, 8942  # two ports, so that one stylesheet really comes from another origin
SITE = f'http://127.0.0.1:{PAGES}/'
AUTO = dict(mode='auto', theme='coal', debug=True)


# ───────── Plumbing ─────────

class Pages(http.server.SimpleHTTPRequestHandler):
    """The fixtures, plus the extension's own colour maths and a page that arrives slowly."""
    def log_message(self, *args): pass

    def translate_path(self, path):
        return os.path.join(EXTENSION, 'shared', 'color.js') if path == '/color.js' else super().translate_path(path)

    def do_GET(self):
        if not self.path.startswith('/slow'): return super().do_GET()
        css = self.path.endswith('.css')
        self.send_response(200); self.send_header('Content-Type', 'text/css' if css else 'text/html; charset=utf-8'); self.end_headers()
        if css:
            time.sleep(.25); self.wfile.write(b'body{background:#fff;color:#111}.hero{background:#f4f4f4;height:300px}')
        else:
            self.wfile.write(b'<!doctype html><title>slow</title><link rel="stylesheet" href="/slow.css"><body><div class="hero">one</div>' + b' ' * 2048); self.wfile.flush()
            time.sleep(.25); self.wfile.write(b'<p>two</p><style>p{background:#ffffff}</style></body>')


def serve():
    for port in (PAGES, OTHER):
        server = http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Pages, directory=os.path.join(HERE, 'fixtures')))
        threading.Thread(target=server.serve_forever, daemon=True).start()


def compile_harness():
    source = os.path.join(HERE, 'harness.swift')
    if os.path.exists(HARNESS) and os.path.getmtime(HARNESS) > os.path.getmtime(source): return
    os.makedirs(BUILD, exist_ok=True)
    subprocess.run(['swiftc', '-O', '-swift-version', '5', source, '-o', HARNESS], check=True, stderr=subprocess.DEVNULL)


def run(name, jobs, appearance='dark', width=1280, height=800):
    """Give a list of pages to one harness process and return what it reports."""
    out = os.path.join(BUILD, 'shots', name)
    os.makedirs(out, exist_ok=True)
    plan = os.path.join(out, 'plan.json')
    with open(plan, 'w') as f: json.dump(dict(ext=EXTENSION, out=out, appearance=appearance, width=width, height=height, jobs=jobs), f)
    done = subprocess.run([HARNESS, plan], capture_output=True, text=True, timeout=120)
    return [json.loads(line) for line in done.stdout.splitlines() if line.startswith('{')]


# ───────── Pages: every element says in data attributes how it should look ─────────

def pages():
    code = lambda f: open(os.path.join(HERE, f)).read()
    page = lambda name, wait, js='check.js', **kw: dict(name=name, url=SITE + name + '.html', wait=wait, steps=[dict(js=code(js))], **kw)
    sets = [[page('hard', 1.6, settings=AUTO)], [page('icons', 1.6, settings=AUTO)], [page('photos', 1.8, settings=AUTO, width=520, height=560)],
            [page('rewrite', 2, settings=AUTO), page('parity', .4, 'parity.js')]]
    with ThreadPoolExecutor(4) as pool: rows = [r for part in pool.map(lambda s: run('pages', s) if len(s) > 1 else run(s[0]['name'], s), sets) for r in part]
    for r in rows:
        if 'job' not in r: yield r.get('context') or r.get('extension') or 'harness', False, json.dumps(r); continue
        got = r['js0']
        ok = isinstance(got, dict) and not got['failed']
        yield f"{r['job']} page", ok, f"{got['checks']} checks" if ok else json.dumps(got, ensure_ascii=False)


# ───────── Controls: click through the popup and settings, look at the open page after each step ─────────

LOOK = r'''const h=document.documentElement,bg=(e)=>getComputedStyle(e).backgroundColor;
const L=(t)=>{const m=/^oklab\(([\d.]+)/.exec(t);if(m)return +m[1];const r=(t.match(/[\d.]+/g)||[]).map(Number);return r[3]===0?null:r[0]/255};
return {page:L(bg(document.body))??L(bg(h)),margin:L(bg(h)),text:L(getComputedStyle(document.body).color),filter:getComputedStyle(h).filter,sheets:document.adoptedStyleSheets.length}'''
click = lambda selector: dict(js=f'document.querySelector({json.dumps(selector)}).click(); return true')
theme = lambda name: click(f'input[name=theme][value={name}]')
wait = lambda s=.45: dict(wait=s)
look = lambda name: dict(tab=LOOK, **{'as': name})
stored = lambda name: dict(js="return (await browser.storage.local.get('settings')).settings", **{'as': name})
store = lambda change: dict(js=f"const s=(await browser.storage.local.get('settings')).settings;{change};await browser.storage.local.set({{settings:s}});return true")
slide = lambda id, v: dict(js=f"const r=document.getElementById('{id}');r.value={v};r.dispatchEvent(new Event('input',{{bubbles:true}}));return true")
site = lambda page: dict(name='site', url=SITE + page, wait=.7, keep=True, noshot=True, settings=AUTO)
popup = lambda *steps: dict(name='popup', page='popup/popup.html', width=340, height=600, wait=.5, noshot=True, steps=list(steps))

dark = lambda s: s['page'] < .3 and s['text'] > .7
light = lambda s: s['page'] > .9 and s['text'] < .5
untouched = lambda s: light(s) and s['sheets'] == 0 and s['margin'] is None and s['filter'] == 'none'

FLOWS = {
    'popup': ('dark', [site('plain.html'), popup(
        look('starts dark'), theme('ember'), wait(), look('another theme'), click('#site-on'), wait(), look('site off'), click('#site-on'), wait(), look('site on again'),
        click('input[name=scope][value=site]'), wait(.1), theme('paper'), wait(), look('light theme just here'), stored('kept apart'),
        click('input[name=scope][value=all]'), wait(.1), theme('coal'), wait(), slide('brightness', 40), wait(), look('brighter'), slide('brightness', 0), wait(.2),
        click('#simple'), wait(), look('simple mode'), click('#simple'), wait(.3), click('input[name=mode][value=off]'), wait(), look('off everywhere'), click('#site-on'), wait(), look('on just here'))],
        {'starts dark': dark, 'another theme': dark, 'site off': untouched, 'site on again': dark, 'light theme just here': lambda s: light(s) and s['sheets'] > 0,
         'kept apart': lambda s: s['theme'] == 'ember' and s['sites']['127.0.0.1']['theme'] == 'paper', 'brighter': lambda s: .25 < s['page'] < .32,
         'simple mode': lambda s: s['filter'].startswith('invert'), 'off everywhere': untouched, 'on just here': dark}),
    'dark sites': ('dark', [site('darksite.html'), popup(look('left alone'), click('#native'), wait(.6), look('themed on request'), click('#native'), wait(.6), look('left alone again'))],
        {'left alone': lambda s: s['sheets'] == 0, 'themed on request': lambda s: dark(s) and s['sheets'] > 0, 'left alone again': lambda s: s['sheets'] == 0}),
    'shortcuts': ('light', [site('plain.html'), popup(look('light Mac'), dict(command='toggle-site'), wait(.8), look('first press'), dict(command='toggle-site'), wait(.8), look('second press'), stored('nothing left behind'),
        dict(command='next-theme'), wait(.6), stored('next theme'))],
        {'light Mac': untouched, 'first press': dark, 'second press': untouched, 'nothing left behind': lambda s: s['sites'] == {}, 'next theme': lambda s: s['theme'] == 'ash'}),
    'daytime': ('light', [site('plain.html'), popup(click('input[name=mode][value=on]'), wait(), look('always on'), store("s.mode='auto';s.dayTheme='mist'"), wait(), look('day theme'), store("s.mode='off'"), wait(), look('off means off'))],
        {'always on': dark, 'day theme': lambda s: light(s) and s['sheets'] > 0, 'off means off': untouched}),
    'settings': ('dark', [site('plain.html'), dict(name='settings', page='settings/settings.html#look', width=1200, height=800, wait=.5, noshot=True, steps=[
        click('#new-theme'), dict(js="document.getElementById('t-name').value='Kelp';const b=document.getElementById('t-bg');b.value='#102018';b.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#editor [type=submit]').click();return true"),
        wait(.6), look('own theme'), stored('theme saved'),
        dict(js="location.hash='websites';await new Promise(r=>setTimeout(r,100));const add=(t)=>{document.getElementById('site-name').value=t;document.querySelector('#add-site button').click()};add('https://Example.com/path');add('not a site');return true"), wait(.3), stored('website added')])],
        {'own theme': dark, 'theme saved': lambda s: s['custom'][0]['name'] == 'Kelp' and s['theme'] == s['custom'][0]['id'], 'website added': lambda s: list(s['sites']) == ['example.com']}),
}


def controls():
    def go(item):
        name, (appearance, jobs, expect) = item
        seen = {k: v for row in run(name.replace(' ', '-'), jobs, appearance) for k, v in row.items()}
        return [(f'{name}: {step}', step in seen and bool(ok(seen[step])), json.dumps(seen.get(step, 'did not run'))) for step, ok in expect.items()]
    with ThreadPoolExecutor(3) as pool:
        for rows in pool.map(go, FLOWS.items()): yield from ((n, ok, '' if ok else detail) for n, ok, detail in rows)


def flash():
    """Watch a slow page load: once anything is painted, it must be dark."""
    frames = run('flash', [dict(name='flash', url=SITE + 'slow', wait=.3, noshot=True, settings=AUTO, frames=[round(.02 + i * .03, 2) for i in range(26)])])[-1].get('brightness', [])
    painted = [float(b) for b in frames if b != '·']
    yield 'no white flash while loading', bool(painted) and max(painted) < .3, ' '.join(frames)


# ───────── Real websites ─────────

def websites(urls):
    name = lambda u: re.sub(r'\W+', '-', re.sub(r'^https?://(www\.)?', '', u)).strip('-')[:40]
    groups = [g for g in (urls[i::4] for i in range(4)) if g]
    with ThreadPoolExecutor(len(groups)) as pool:
        for rows in pool.map(lambda g: run('sites', [dict(name=name(u), url=u, wait=3, settings=AUTO) for u in g]) if len(groups) == 1 else run('sites-' + name(g[0]), [dict(name=name(u), url=u, wait=3, settings=AUTO) for u in g]), groups):
            for r in rows:
                g = r.get('gloam') or {}
                print(f"{r.get('job')}: {r.get('status')}, {dict(on='recoloured', native='already dark').get(g.get('mode'), g.get('mode'))}, {g.get('ms')} ms of work")
    print('Screenshots are in', os.path.relpath(os.path.join(BUILD, 'shots')))


if __name__ == '__main__':
    compile_harness()
    if sys.argv[1:]: sys.exit(websites(sys.argv[1:]))
    serve()
    failed = 0
    for group in (pages, controls, flash):
        for name, ok, detail in group():
            failed += not ok
            print(('  ok    ' if ok else '  FAIL  ') + name + (f'  ({detail})' if detail and (not ok or group is pages) else ''))
    print(f'\n{failed} failed' if failed else '\nAll good')
    sys.exit(1 if failed else 0)
