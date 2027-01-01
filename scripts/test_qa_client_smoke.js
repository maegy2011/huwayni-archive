/* QA group 5: runtime smoke test of the production client bundle in a minimal DOM stub. */
'use strict';
const fs = require('fs');
const vm = require('vm');
const { read, Suite, assert, eq, bundleModule } = require('./test_qa_client_lib');

const s = new Suite('5. Runtime bundle smoke test');
const code = read('src/client/dist/app.js');

class StubEl {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.nodeName = this.tagName; this.nodeType = 1;
    this.children = []; this.childNodes = this.children;
    this.style = { setProperty() {}, removeProperty() {} };
    this.dataset = {}; this.attributes = {}; this._listeners = {};
    this.classList = { add() {}, remove() {}, contains() { return false; }, toggle() {} };
    this.ownerDocument = null;
  }
  appendChild(c) { this.children.push(c); c.parentNode = this; return c; }
  insertBefore(c) { return this.appendChild(c); }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; }
  setAttribute() {} removeAttribute() {} getAttribute() { return null; }
  addEventListener() {} removeEventListener() {}
  contains() { return false; } focus() {}
  getBoundingClientRect() { return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, bottom: 0, right: 0 }; }
  getClientRects() { return []; }
  querySelector() { return null; } querySelectorAll() { return []; }
  get firstChild() { return this.children[0] || null; }
  set textContent(v) { this._text = v; }
  get textContent() { return this._text || ''; }
}

function boot() {
  const errors = [];
  const requests = [];
  const doc = new StubEl('html');
  doc.documentElement = doc;
  doc.createElement = t => { const e = new StubEl(t); e.ownerDocument = doc; return e; };
  doc.createElementNS = (_ns, t) => doc.createElement(t);
  doc.createDocumentFragment = () => new StubEl('#fragment');
  doc.createTextNode = t => ({ nodeType: 3, textContent: t, nodeValue: t });
  doc.getElementById = id => id === 'root' ? docRoot : null;
  doc.querySelector = () => null; doc.querySelectorAll = () => [];
  doc.contains = () => false; doc.activeElement = null;
  doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  doc.head = new StubEl('head'); doc.body = new StubEl('body');
  const docRoot = new StubEl('div'); docRoot.ownerDocument = doc;
  const win = {
    document: doc,
    navigator: { userAgent: 'node-qa', language: 'ar', platform: 'Linux' },
    location: { pathname: '/AlHuwainiArchive/', href: 'https://mohamedadel.cfd/AlHuwainiArchive/', search: '', hash: '', origin: 'https://mohamedadel.cfd' },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    addEventListener() {}, removeEventListener() {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: f => setTimeout(f, 0), cancelAnimationFrame: clearTimeout,
    performance, Element: StubEl, HTMLElement: StubEl, HTMLIFrameElement: StubEl,
    Node: StubEl, Document: StubEl, Event: class {}, ErrorEvent: class {},
    FormData: class {}, Blob: class {}, AbortSignal: class {}, AbortController: class {},
    MutationObserver: class { observe() {} disconnect() {} },
    DOMParser: class { parseFromString() { return doc; } },
    Range: class { selectNodeContents() {} createContextualFragment() { return doc.createDocumentFragment(); } },
    getSelection: () => ({ removeAllRanges() {}, addRange() {}, rangeCount: 0 }),
    fetch: async (url, opts = {}) => {
      requests.push({ url, method: opts.method || 'GET' });
      return { ok: true, status: 200, text: async () => '{}', json: async () => ({}) };
    },
    console, URL, URLSearchParams, Intl, crypto,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    history: { pushState() {}, replaceState() {} },
    scrollTo() {}, alert() {}, prompt() {}, confirm: () => true,
    innerWidth: 390, innerHeight: 844, devicePixelRatio: 1,
    reportError: e => errors.push(String(e?.message || e).split('\n')[0]),
  };
  win.window = win; win.self = win; win.globalThis = win; doc.defaultView = win;
  const onUncaught = e => errors.push('UNCAUGHT: ' + String(e.message).split('\n')[0]);
  process.on('uncaughtException', onUncaught);
  vm.runInNewContext(code, win, { timeout: 5000 });
  return new Promise(resolve => setTimeout(() => {
    process.off('uncaughtException', onUncaught);
    const count = n => n.children ? 1 + n.children.reduce((a, c) => a + count(c), 0) : 1;
    resolve({ errors, requests, nodes: count(docRoot) });
  }, 600));
}

(async () => {
  s.check('dist/app.js boots in minimal DOM stub with zero top-level/runtime errors', async () => {
    const { errors, nodes } = await boot();
    assert(errors.length === 0, `runtime errors: ${errors.slice(0, 3).join('; ')}`);
    assert(nodes > 50, `rendered DOM node count ${nodes} too low`);
    return true;
  });
  s.check('boot performs only read-only GET requests (/api/health, /api/settings)', async () => {
    const { requests } = await boot();
    assert(requests.length > 0, 'no API requests observed');
    assert(requests.every(r => r.method === 'GET'), `non-GET requests: ${JSON.stringify(requests.filter(r => r.method !== 'GET'))}`);
    const paths = requests.map(r => r.url);
    assert(paths.some(u => u.includes('/api/health')), 'health polled');
    assert(paths.some(u => u.includes('/api/settings')), 'settings loaded');
    return true;
  });
  s.check('bundled client modules resolve their expected exports', () => {
    const expected = {
      'src/client/src/jobStatus.js': ['JOB_LABELS', 'STATUS_FILTERS', 'KIND_LABELS', 'TRANSCRIPT_LABELS', 'formatJobMessage', 'orderQueue', 'normAr', 'filterJobs'],
      'src/client/src/utils.js': ['toHindiDigits', 'hms', 'shortTime', 'mergeRetranscribedSegments', 'relativeLuminance', 'contrastRatio', 'hexToRgb', 'onColor', 'PRESETS'],
      'src/client/src/api.js': ['BASE', 'api', 'get', 'post', 'put', 'patch', 'del', 'sendBlob', 'url'],
    };
    for (const [mod, keys] of Object.entries(expected)) {
      const exp = bundleModule(mod).exports;
      for (const k of keys) assert(typeof exp[k] !== 'undefined', `${mod} missing export ${k}`);
    }
    return true;
  });
  s.check('dist/app.js is a self-contained side-effect entry (no unresolved ESM imports)', () => {
    assert(!/^\s*import\s/m.test(code), 'top-level import found in bundle');
    assert(code.includes('createRoot='), 'React root bootstrap present');
    return true;
  });
  s.reportAsync().then(r => { process.exitCode = r.fail ? 1 : 0; });
})();
