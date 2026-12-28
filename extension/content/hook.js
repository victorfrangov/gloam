/* Gloam: runs beside the page's own scripts and reports style changes that leave no trace in the DOM:
   rules added through insertRule (CSS-in-JS), constructed stylesheets, and new shadow roots.
   It stays quiet until the engine asks for reports, and it never changes what the page's calls do. */
(() => {
  'use strict';
  // If the browser ignores "world": "MAIN" this file lands beside the engine, where it cannot see the page's calls.
  if (globalThis.browser?.storage || globalThis.chrome?.storage) { globalThis.gloamHookMisplaced = true; return; }
  let on = false, queued = false;
  const touched = new Set();

  document.addEventListener('gloam:on', () => { on = true; });
  document.addEventListener('gloam:off', () => { on = false; touched.clear(); });

  const report = () => {
    queued = false;
    let loose = false;
    for (const sheet of touched) {
      const owner = sheet.ownerNode;
      if (owner && owner.isConnected) owner.dispatchEvent(new Event('gloam:css', { bubbles: true, composed: true }));
      else loose = true;
    }
    touched.clear();
    if (loose) document.dispatchEvent(new Event('gloam:css'));
  };
  const note = (sheet) => {
    if (!on || !sheet) return;
    touched.add(sheet);
    if (!queued) { queued = true; queueMicrotask(report); }
  };

  const wrap = (proto, name, after) => {
    const d = proto && Object.getOwnPropertyDescriptor(proto, name);
    if (!d || typeof d.value !== 'function') return;
    const original = d.value;
    const { [name]: replacement } = {
      [name](...args) {
        const result = original.apply(this, args);
        after(this, result);
        return result;
      },
    };
    Object.defineProperty(replacement, 'length', { value: original.length, configurable: true });
    Object.defineProperty(proto, name, { ...d, value: replacement });
  };

  for (const name of ['insertRule', 'deleteRule', 'addRule', 'removeRule', 'replaceSync']) wrap(CSSStyleSheet.prototype, name, note);
  wrap(CSSStyleSheet.prototype, 'replace', (sheet, done) => { done.then(() => note(sheet), () => {}); });
  if (window.CSSGroupingRule) for (const name of ['insertRule', 'deleteRule']) wrap(CSSGroupingRule.prototype, name, (rule) => note(rule.parentStyleSheet));

  wrap(Element.prototype, 'attachShadow', (host) => {
    if (on && host.isConnected) host.dispatchEvent(new Event('gloam:shadow', { bubbles: true, composed: true }));
  });

  for (const proto of [Document.prototype, window.ShadowRoot && ShadowRoot.prototype]) {
    const d = proto && Object.getOwnPropertyDescriptor(proto, 'adoptedStyleSheets');
    if (!d || !d.set) continue;
    Object.defineProperty(proto, 'adoptedStyleSheets', {
      ...d,
      set(list) {
        d.set.call(this, list);
        if (!on) return;
        const target = this.nodeType === 9 ? this : this.host;
        target.dispatchEvent(new Event(target === this ? 'gloam:css' : 'gloam:shadow', { bubbles: true, composed: true }));
      },
    });
  }
})();
