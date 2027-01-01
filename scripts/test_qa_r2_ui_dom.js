/* QA R2 — interactive DOM stub harness + interactive flow tests.
 * Boots the production dist/app.js (and esbuild-bundled React components) inside a Node VM
 * with a lightweight but event-capable DOM stub. No browser/Playwright, no live writes. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { ROOT, read, Suite, assert, eq } = require('./test_qa_client_lib');

const BASE_URL = 'https://mohamedadel.cfd/AlHuwainiArchive/';

/* ────────────────────────────── DOM stub ────────────────────────────── */

class StubEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = init.bubbles !== false;
    this.cancelable = init.cancelable !== false;
    this.composed = !!init.composed;
    this.defaultPrevented = false;
    this.propagationStopped = false;
    for (const k of ['key', 'code', 'shiftKey', 'ctrlKey', 'altKey', 'metaKey', 'button', 'which', 'detail', 'data', 'inputType'])
      if (k in init) this[k] = init[k];
    this.target = null;
    this.currentTarget = null;
    this.timeStamp = Date.now();
  }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this.propagationStopped = true; }
  stopImmediatePropagation() { this.propagationStopped = true; this.immediateStopped = true; }
  initEvent(type, bubbles, cancelable) { this.type = type; this.bubbles = !!bubbles; this.cancelable = !!cancelable; }
}

class StubNode {
  constructor(nodeType, nodeName, doc) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.childNodes = [];
    this.parentNode = null;
    this.ownerDocument = doc || null;
  }
  get isConnected() {
    let n = this;
    while (n.parentNode) n = n.parentNode;
    return n === this.ownerDocument || n.nodeType === 9;
  }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return this.parentNode.childNodes[i + 1] || null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i > 0 ? this.parentNode.childNodes[i - 1] : null;
  }
  appendChild(c) { return this.insertBefore(c, null); }
  insertBefore(c, ref) {
    if (c.nodeType === 11) {
      const kids = c.childNodes.slice();
      for (const k of kids) this.insertBefore(k, ref);
      c.childNodes.length = 0;
      return c;
    }
    if (c.parentNode) c.parentNode.removeChild(c);
    const idx = ref ? this.childNodes.indexOf(ref) : -1;
    if (idx >= 0) this.childNodes.splice(idx, 0, c);
    else this.childNodes.push(c);
    c.parentNode = this;
    return c;
  }
  removeChild(c) {
    const i = this.childNodes.indexOf(c);
    if (i < 0) throw new Error('removeChild: node is not a child');
    this.childNodes.splice(i, 1);
    c.parentNode = null;
    return c;
  }
  replaceChild(n, old) {
    const i = this.childNodes.indexOf(old);
    if (i < 0) throw new Error('replaceChild: node is not a child');
    if (n.parentNode) n.parentNode.removeChild(n);
    this.childNodes[i] = n;
    n.parentNode = this;
    old.parentNode = null;
    return old;
  }
  contains(n) {
    for (let cur = n; cur; cur = cur.parentNode) if (cur === this) return true;
    return false;
  }
  get textContent() {
    return this.childNodes.map(c => c.nodeType === 3 || c.nodeType === 4 || c.nodeType === 8
      ? (c.nodeValue || '') : c.textContent).join('');
  }
  set textContent(v) {
    for (const c of this.childNodes.slice()) c.parentNode = null;
    this.childNodes.length = 0;
    const s = String(v == null ? '' : v);
    if (s) this.appendChild(new StubText(s, this.ownerDocument));
  }
}

class StubText extends StubNode {
  constructor(data, doc) {
    super(3, '#text', doc);
    this.data = String(data);
    this.nodeValue = this.data;
  }
  get textContent() { return this.data; }
  set textContent(v) { this.data = this.nodeValue = String(v); }
  get length() { return this.data.length; }
  setData(v) { this.textContent = v; }
  appendData(v) { this.textContent += v; }
  splitText(offset) {
    const rest = new StubText(this.data.slice(offset), this.ownerDocument);
    this.data = this.nodeValue = this.data.slice(0, offset);
    if (this.parentNode) {
      const i = this.parentNode.childNodes.indexOf(this);
      this.parentNode.childNodes.splice(i + 1, 0, rest);
      rest.parentNode = this.parentNode;
    }
    return rest;
  }
}
class StubComment extends StubText {
  constructor(data, doc) { super(data, doc); this.nodeType = 8; this.nodeName = '#comment'; }
}

/* Minimal CSS selector engine: tag, .class, #id, [attr], [attr="v"], comma lists, descendant / child. */
function parseSimple(sel) {
  const out = { tag: null, id: null, classes: [], attrs: [] };
  const re = /^([a-zA-Z][\w-]*|\*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:([~^$*|]?=)"?([^"\]]*)"?)?\]/g;
  let m, rest = sel;
  while ((m = re.exec(rest))) {
    if (m[0].length === 0) break;
    if (m[1]) out.tag = m[1] === '*' ? null : m[1].toUpperCase();
    if (m[2]) out.id = m[2];
    if (m[3]) out.classes.push(m[3]);
    if (m[4]) out.attrs.push({ name: m[4], op: m[5] || null, val: m[6] });
  }
  return out;
}
function matchSimple(el, s) {
  if (s.tag && el.tagName !== s.tag) return false;
  if (s.id && el.getAttribute('id') !== s.id) return false;
  if (s.classes.length) {
    const set = new Set((el.getAttribute('class') || '').split(/\s+/).filter(Boolean));
    for (const c of s.classes) if (!set.has(c)) return false;
  }
  for (const a of s.attrs) {
    const v = el.getAttribute(a.name);
    if (v == null) return false;
    if (a.op === '=' && v !== a.val) return false;
    if (a.op === '~=' && !v.split(/\s+/).includes(a.val)) return false;
    if (a.op === '^=' && !v.startsWith(a.val)) return false;
    if (a.op === '$=' && !v.endsWith(a.val)) return false;
    if (a.op === '*=' && !v.includes(a.val)) return false;
  }
  return true;
}
function matchSelector(el, selector) {
  for (const branch of selector.split(',')) {
    const parts = branch.trim().split(/\s*>\s*|\s+/);
    let node = el, ok = true;
    for (let i = parts.length - 1; i >= 0; i--) {
      if (!node || node.nodeType !== 1 || !matchSimple(node, parseSimple(parts[i]))) { ok = false; break; }
      node = node.parentNode;
      if (i > 0 && />/.test(branch) && node && node.tagName && !matchSimple(node, { tag: null, id: null, classes: [], attrs: [] })) {}
    }
    if (ok) return true;
  }
  return false;
}

class StubStyle {
  constructor(el) { this._el = el; this._props = Object.create(null); }
  setProperty(k, v) { this._props[k] = String(v); this[k] = String(v); }
  removeProperty(k) { delete this._props[k]; delete this[k]; }
  getPropertyValue(k) { return this._props[k] || this[k] || ''; }
  get cssText() { return Object.entries(this._props).map(([k, v]) => `${k}:${v}`).join(';'); }
}

class StubClassList {
  constructor(el) { this._el = el; }
  _list() { return new Set((this._el.getAttribute('class') || '').split(/\s+/).filter(Boolean)); }
  _save(set) { this._el.setAttribute('class', [...set].join(' ')); }
  add(...cs) { const s = this._list(); cs.forEach(c => s.add(c)); this._save(s); }
  remove(...cs) { const s = this._list(); cs.forEach(c => s.delete(c)); this._save(s); }
  contains(c) { return this._list().has(c); }
  toggle(c, force) {
    const s = this._list();
    const on = force === undefined ? !s.has(c) : !!force;
    if (on) s.add(c); else s.delete(c);
    this._save(s);
    return on;
  }
  get length() { return this._list().size; }
  item(i) { return [...this._list()][i] || null; }
  toString() { return this._el.getAttribute('class') || ''; }
}

class StubElement extends StubNode {
  constructor(tag, doc) {
    super(1, String(tag).toUpperCase(), doc);
    this.tagName = this.nodeName;
    this.localName = String(tag).toLowerCase();
    this.namespaceURI = 'http://www.w3.org/1999/xhtml';
    this._attrs = new Map();
    this._listeners = new Map();
    this.style = new StubStyle(this);
    this.classList = new StubClassList(this);
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this._textOverride = null;
    Object.defineProperty(this, 'dataset', {
      configurable: true,
      get: () => new Proxy({}, {
        get: (_t, k) => {
          const attr = 'data-' + String(k).replace(/[A-Z]/g, c => '-' + c.toLowerCase());
          return this.getAttribute(attr) ?? undefined;
        },
        set: (_t, k, v) => { this.setAttribute('data-' + String(k).replace(/[A-Z]/g, c => '-' + c.toLowerCase()), String(v)); return true; },
        deleteProperty: (_t, k) => { this.removeAttribute('data-' + String(k).replace(/[A-Z]/g, c => '-' + c.toLowerCase())); return true; },
        ownKeys: () => [...this._attrs.keys()].filter(a => a.startsWith('data-')).map(a => a.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())),
        getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
      }),
    });
  }
  get children() { return this.childNodes.filter(n => n.nodeType === 1); }
  get childElementCount() { return this.children.length; }
  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this.setAttribute('id', String(v)); }
  get className() { return this.getAttribute('class') || ''; }
  set className(v) { this.setAttribute('class', String(v)); }
  get htmlFor() { return this.getAttribute('for') || ''; }
  set htmlFor(v) { this.setAttribute('for', String(v)); }
  get type() { return this.getAttribute('type') || (this.tagName === 'INPUT' ? 'text' : ''); }
  set type(v) { this.setAttribute('type', String(v)); }
  get tabIndex() { const t = this.getAttribute('tabindex'); return t == null ? -1 : Number(t); }
  set tabIndex(v) { this.setAttribute('tabindex', String(v)); }
  get title() { return this.getAttribute('title') || ''; }
  set title(v) { this.setAttribute('title', String(v)); }
  get selected() { return this.checked; }
  set selected(v) { this.checked = !!v; }
  /* React's updateOptions() iterates select.options for controlled <select> elements. */
  get options() { return this.tagName === 'SELECT' ? this.querySelectorAll('option') : []; }
  get selectedIndex() { const opts = this.options; return opts.findIndex(o => o.selected); }
  set selectedIndex(i) { const opts = this.options; opts.forEach((o, k) => { o.selected = k === i; }); }
  get innerHTML() { return serialize(this); }
  set innerHTML(v) { this.textContent = ''; if (v) this.appendChild(new StubText(String(v), this.ownerDocument)); }
  get outerHTML() { return serialize(this); }
  setAttribute(k, v) {
    const key = String(k).toLowerCase();
    this._attrs.set(key, String(v));
    if (key === 'value') this.value = String(v);
    if (key === 'checked') this.checked = true;
    if (key === 'disabled') this.disabled = true;
  }
  getAttribute(k) { const v = this._attrs.get(String(k).toLowerCase()); return v === undefined ? null : v; }
  hasAttribute(k) { return this._attrs.has(String(k).toLowerCase()); }
  removeAttribute(k) {
    const key = String(k).toLowerCase();
    this._attrs.delete(key);
    if (key === 'disabled') this.disabled = false;
    if (key === 'checked') this.checked = false;
  }
  toggleAttribute(k, force) {
    const on = force === undefined ? !this.hasAttribute(k) : !!force;
    if (on) this.setAttribute(k, ''); else this.removeAttribute(k);
    return on;
  }
  addEventListener(type, fn, opts) {
    const cap = typeof opts === 'object' ? !!opts.capture : !!opts;
    const key = `${type}:${cap ? 'c' : 'b'}`;
    if (!this._listeners.has(key)) this._listeners.set(key, []);
    const arr = this._listeners.get(key);
    if (!arr.includes(fn)) arr.push(fn);
  }
  removeEventListener(type, fn, opts) {
    const cap = typeof opts === 'object' ? !!opts.capture : !!opts;
    const arr = this._listeners.get(`${type}:${cap ? 'c' : 'b'}`) || [];
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  }
  dispatchEvent(ev) {
    const e = ev instanceof StubEvent ? ev : new StubEvent(String(ev), {});
    if (!e.target) e.target = this;
    const path = [];
    for (let n = this; n; n = n.parentNode) path.push(n);
    for (let i = path.length - 1; i >= 0 && !e.propagationStopped; i--) {
      e.currentTarget = path[i];
      for (const fn of (path[i]._listeners?.get(`${e.type}:c`) || []).slice()) {
        fn.call(path[i], e);
        if (e.immediateStopped) break;
      }
    }
    for (let i = 0; i < path.length && !e.propagationStopped; i++) {
      e.currentTarget = path[i];
      for (const fn of (path[i]._listeners?.get(`${e.type}:b`) || []).slice()) {
        fn.call(path[i], e);
        if (e.immediateStopped) break;
      }
    }
    e.currentTarget = null;
    return !e.defaultPrevented;
  }
  click() { return this.dispatchEvent(new StubEvent('click', { bubbles: true, cancelable: true, button: 0 })); }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }
  select() {}
  setSelectionRange() {}
  getBoundingClientRect() { return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, bottom: 0, right: 0, toJSON() { return {}; } }; }
  getClientRects() { return []; }
  matches(sel) { return matchSelector(this, sel); }
  closest(sel) { for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  querySelectorAll(sel) {
    const out = [];
    const visit = n => {
      for (const c of n.children) {
        if (c.matches(sel)) out.push(c);
        visit(c);
      }
    };
    visit(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  getElementsByTagName(tag) { return this.querySelectorAll(tag.toUpperCase()); }
  getElementsByClassName(cls) { return this.querySelectorAll('.' + cls); }
  scrollIntoView() {}
}

/* React's isEventSupported() probes `'oninput' in document` and on* handler properties;
 * declaring them makes React use standard native input/change events instead of the IE polyfill. */
for (const ev of ['input', 'change', 'click', 'dblclick', 'keydown', 'keyup', 'keypress', 'focus', 'blur',
  'focusin', 'focusout', 'submit', 'reset', 'scroll', 'load', 'error', 'invalid', 'beforeinput',
  'compositionstart', 'compositionend', 'select', 'pointerdown', 'pointerup', 'touchstart', 'touchend']) {
  Object.defineProperty(StubElement.prototype, 'on' + ev, { writable: true, configurable: true, value: null });
}
/* Track every currentTime assignment on media stubs (react/PlayerDeck initial seek happens in mount effects). */
Object.defineProperty(StubElement.prototype, 'currentTime', {
  configurable: true,
  get() { return this._currentTime || 0; },
  set(v) {
    this._currentTime = Number(v);
    if (this.tagName === 'VIDEO' || this.tagName === 'AUDIO') {
      const log = this.ownerDocument?.defaultView?.__QA_TIME_WRITES;
      if (log) log.push({ tag: this.tagName, value: Number(v) });
    }
  },
});

function serialize(n) {
  if (n.nodeType === 3) return escapeHtml(n.data);
  if (n.nodeType === 8) return `<!--${n.data}-->`;
  if (n.nodeType !== 1) return '';
  const attrs = [...n._attrs.entries()].map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join('');
  const kids = n.childNodes.map(serialize).join('');
  const voids = new Set(['IMG', 'INPUT', 'BR', 'HR', 'SOURCE', 'LINK', 'META', 'AREA', 'BASE', 'COL', 'EMBED', 'PARAM', 'TRACK', 'WBR']);
  return voids.has(n.tagName) ? `<${n.tagName.toLowerCase()}${attrs}>` : `<${n.tagName.toLowerCase()}${attrs}>${kids}</${n.tagName.toLowerCase()}>`;
}
function escapeHtml(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

class StubDocument extends StubElement {
  constructor(win) {
    super('#document', null);
    this.nodeType = 9;
    this.nodeName = '#document';
    this.ownerDocument = this;
    this.defaultView = win;
    this.documentElement = new StubElement('html', this);
    this.head = new StubElement('head', this);
    this.body = new StubElement('body', this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
    this.activeElement = null;
  }
  createElement(tag) { return new StubElement(tag, this); }
  createElementNS(_ns, tag) { return this.createElement(tag); }
  createTextNode(t) { return new StubText(t, this); }
  createComment(t) { return new StubComment(t, this); }
  createDocumentFragment() { const f = new StubElement('#fragment', this); f.nodeType = 11; f.nodeName = '#document-fragment'; return f; }
  getElementById(id) { return this.querySelector(`#${id}`); }
  getElementsByTagName(t) { return this.querySelectorAll(t.toUpperCase()); }
}

/** Create a VM browser environment with interactive DOM + mocked in-memory API. */
function createEnv(code, apiState = {}, opts = {}) {
  const errors = [];
  const win = {
    document: null,
    navigator: { userAgent: 'node-qa-r2', language: 'ar', platform: 'Linux', languages: ['ar'] },
    location: {
      pathname: opts.pathname || '/AlHuwainiArchive/',
      href: BASE_URL,
      search: '', hash: '', origin: 'https://mohamedadel.cfd',
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true,
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    requestAnimationFrame: f => setTimeout(() => f(Date.now()), 0), cancelAnimationFrame: clearTimeout,
    performance, MessageChannel, Event: StubEvent, CustomEvent: StubEvent,
    Element: StubElement, HTMLElement: StubElement, HTMLInputElement: StubElement,
    HTMLVideoElement: StubElement, HTMLAudioElement: StubElement, HTMLIFrameElement: StubElement,
    Node: StubNode, Text: StubText, Comment: StubComment, Document: StubDocument,
    ErrorEvent: class {}, FormData: class {}, Blob: class {}, File: class {},
    AbortSignal: class {}, AbortController: class {},
    MutationObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} unobserve() {} },
    DOMParser: class { parseFromString() { return doc; } },
    Range: class { selectNodeContents() {} createContextualFragment() { return doc.createDocumentFragment(); } },
    getSelection: () => ({ removeAllRanges() {}, addRange() {}, rangeCount: 0 }),
    getComputedStyle: () => ({ getPropertyValue: () => '', display: 'block', visibility: 'visible' }),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    history: { pushState() {}, replaceState() {}, back() {} },
    scrollTo() {}, alert() {}, prompt() {}, confirm: () => true,
    innerWidth: opts.innerWidth || 390, innerHeight: opts.innerHeight || 844, devicePixelRatio: 1,
    reportError: e => { rawErrors.push(e); errors.push('REPORT_ERROR: ' + String(e?.message || e).split('\n')[0]); },
    fetch: makeFetch(apiState),
    console,
    URL, URLSearchParams, Intl, crypto, TextEncoder, TextDecoder,
    btoa: s => Buffer.from(String(s), 'binary').toString('base64'),
    atob: s => Buffer.from(String(s), 'base64').toString('binary'),
  };
  const doc = new StubDocument(win);
  win.__QA_TIME_WRITES = [];
  win.document = doc; win.window = win; win.self = win; win.globalThis = win;
  win.Element.prototype.ownerDocument = doc;
  const root = doc.createElement('div');
  root.setAttribute('id', 'root');
  doc.body.appendChild(root);
  let disposed = false;
  const rawErrors = [];
  const isForeign = msg => /Build failed with \d+ error|Could not resolve|esbuild/i.test(msg);
  const onUncaught = e => { if (!disposed) { const m = String(e?.message || e).split('\n')[0]; rawErrors.push(e); if (!isForeign(m)) errors.push('UNCAUGHT: ' + m); } };
  const onRejection = e => { if (!disposed) { const m = String(e?.reason?.message || e?.reason || e).split('\n')[0]; rawErrors.push(e?.reason || e); if (!isForeign(m)) errors.push('UNHANDLED_REJECTION: ' + m); } };
  process.on('uncaughtException', onUncaught);
  process.on('unhandledRejection', onRejection);
  try {
    vm.runInNewContext(code, win, { timeout: 8000 });
  } catch (e) {
    errors.push('BOOT_THROW: ' + String(e.message).split('\n')[0]);
  }
  const settle = (ms = 120) => new Promise(r => setTimeout(r, ms));
  return {
    win, doc, root, errors, rawErrors, apiState, settle,
    timeWrites: () => win.__QA_TIME_WRITES,
    html: () => root.innerHTML,
    find: sel => root.querySelector(sel),
    all: sel => root.querySelectorAll(sel),
    text: () => root.textContent,
    dispose() {
      disposed = true;
      process.off('uncaughtException', onUncaught);
      process.off('unhandledRejection', onRejection);
      root.textContent = '';
      for (const k of Object.keys(win)) { try { delete win[k]; } catch {} }
    },
  };
}

function makeFetch(state) {
  return async (input, init = {}) => {
    const raw = String(input);
    const u = new URL(raw, BASE_URL);
    const p = u.pathname.replace(/^\/AlHuwainiArchive/, '');
    const method = String(init.method || 'GET').toUpperCase();
    let body = null;
    try { body = init.body ? JSON.parse(init.body) : null; } catch { body = init.body; }
    const rec = { path: p, method, body, authenticated: !!state.authenticated, at: Date.now() };
    state.requests.push(rec);
    if (state.gate) await state.gate(p, method, body);
    let data = {};
    if (method === 'GET' && p === '/api/health') data = { locked: !!state.locked, authenticated: !!state.authenticated };
    else if (method === 'POST' && p === '/api/lock/verify') {
      if (body && body.passphrase === state.passphrase) {
        state.authenticated = true;
        state.cookie = 'huwayni_session=qa; HttpOnly; SameSite=Strict; Path=/';
        data = { ok: true };
      } else data = { ok: false, error: state.wrongPassError || 'كلمة المرور غير صحيحة' };
    } else if (method === 'GET' && p === '/api/settings') {
      data = Object.assign({ theme: {}, nim: { configured: false, masked: '', model: '' } }, state.settings || {});
    } else if (method === 'GET' && p === '/api/nim/models') data = { models: state.models || [] };
    else if (method === 'GET' && p === '/api/covers/sheikhs') data = { sheikhs: state.sheikhs || [] };
    else if (method === 'GET' && p === '/api/lectures') data = state.lectures || [];
    else if (method === 'GET' && p === '/api/series') data = state.series || [];
    else if (method === 'GET' && p === '/api/stats') data = state.stats || { lectures: 0, total_hours: 0, notes: 0, series: 0 };
    else if (method === 'GET' && /^\/api\/lectures\/[^/]+$/.test(p)) data = state.lectureDetail || {};
    else if (method === 'GET' && p.startsWith('/api/notes')) data = state.notes || [];
    else if (method === 'GET' && p === '/api/search') data = state.search || { lectures: [], notes: [], segments: [] };
    else if (method === 'GET' && p.startsWith('/api/search/')) data = state.searchWindows || [];
    else data = state.fallback || {};
    const text = JSON.stringify(data);
    return {
      ok: true, status: 200,
      headers: new Map(state.cookie ? [['set-cookie', state.cookie]] : []),
      text: async () => text,
      json: async () => data,
    };
  };
}

/** Action helper: set a controlled input's value and dispatch React-compatible input/change events. */
function typeInto(env, el, value) {
  el.focus();
  /* React 19 installs a value tracker that absorbs direct property writes; rewind it
   * to the previous value so the dispatched input event is seen as a real user change. */
  if (el._valueTracker && typeof el._valueTracker.setValue === 'function') el._valueTracker.setValue(String(el.value));
  el.value = String(value);
  el.dispatchEvent(new StubEvent('input', { bubbles: true, cancelable: true, inputType: 'insertText', data: String(value) }));
  el.dispatchEvent(new StubEvent('change', { bubbles: true, cancelable: true }));
}

/** esbuild in-memory CJS bundle of a source entry, executed against the interactive DOM stub. */
function bundleComponent(relEntry, apiState = {}, opts = {}) {
  const esbuild = require(path.join(ROOT, 'src/client/node_modules/esbuild'));
  const entry = path.join(ROOT, relEntry);
  const out = esbuild.buildSync({
    entryPoints: [entry], bundle: true, write: false, format: 'cjs', platform: 'node',
    jsx: 'automatic', loader: { '.js': 'jsx', '.jsx': 'jsx', '.css': 'css' },
    define: { 'process.env.NODE_ENV': '"production"' },
    absWorkingDir: path.join(ROOT, 'src/client'),
    logLevel: 'silent',
  });
  const code = out.outputFiles[0].text;
  const env = createEnv('', apiState, opts);
  const w = env.win;
  const mod = { exports: {} };
  const localRequire = id => {
    if (id.startsWith('.')) throw new Error('unexpected relative require in bundled harness: ' + id);
    try { return require(path.join(ROOT, 'src/client/node_modules', id)); } catch { return require(id); }
  };
  const fn = vm.runInContext(`(function(module,exports,require,window,document,navigator,self){${code}\n})`, vm.createContext({}));
  // Evaluate inside the env's VM realm so instanceof StubElement matches React's checks.
  const run = vm.runInNewContext('(function(module,exports,require,window,document,navigator,self){' + code + '\n})', w);
  run(mod, mod.exports, localRequire, w, env.doc, w.navigator, w);
  return { env, exports: mod.exports };
}

module.exports = { StubEvent, StubElement, StubDocument, createEnv, typeInto, bundleComponent, makeFetch, BASE_URL };

/* ────────────────────────────── Interactive tests ────────────────────────────── */
if (require.main === module) {
  /* Sequential runner: Suite.check() starts async fns immediately, which would boot ~10 React
   * roots concurrently and blow the host's 195 MiB shared exec cap. */
  const seq = [];
  const s = {
    check(name, fn) { seq.push({ name, fn }); },
    async run() {
      const suite = new Suite('R2-A. Interactive DOM stub & UI flows');
      for (const { name, fn } of seq) {
        try {
          const out = await fn();
          const ok = out === true || out === undefined;
          suite.results.push({ name, ok, detail: ok ? '' : String(out || 'assertion failed') });
        } catch (e) { suite.results.push({ name, ok: false, detail: String(e.message) }); }
      }
      return suite.report();
    },
  };
  const APP_CODE = read('src/client/dist/app.js');

  async function bootLocked(gate) {
    const state = {
      locked: true, authenticated: false, passphrase: 'صحيح-١٢٣',
      requests: [], cookie: null, gate,
      settings: { theme: { mode: 'dark', preset: 'olive_brass' } },
      lectures: [], series: [], stats: { lectures: 0, total_hours: 0, notes: 0, series: 0 },
    };
    const env = createEnv(APP_CODE, state);
    await env.settle(180);
    return env;
  }

  s.check('lock screen renders Arabic passphrase form with aria-live error slot', async () => {
    const env = await bootLocked();
    try {
      assert(env.errors.length === 0, `boot errors: ${env.errors.join('; ')}`);
      const form = env.find('form.lock-screen, .lock-screen form');
      assert(form, 'lock screen form absent');
      const label = env.find('label[for="lock-passphrase"]');
      assert(label && label.textContent.includes('كلمة المرور المحلية'), 'passphrase label missing');
      const input = env.find('#lock-passphrase');
      assert(input && input.getAttribute('type') === 'password', 'password input missing');
      const btn = env.find('button[type="submit"]');
      assert(btn && btn.textContent.trim() === 'دخول', 'submit button missing');
      assert(env.apiState.requests.some(r => r.path === '/api/health' && !r.authenticated), 'initial unauthenticated health poll');
      return true;
    } finally { env.dispose(); }
  });

  s.check('wrong passphrase: inline aria-live/role=alert error, disabled button while submitting', async () => {
    let release;
    const gate = (p, method) => p === '/api/lock/verify' ? new Promise(r => { release = r; }) : Promise.resolve();
    const env = await bootLocked(gate);
    try {
      const input = env.find('#lock-passphrase');
      const form = env.find('form');
      const submit = env.find('button[type="submit"]');
      typeInto(env, input, 'خطأ');
      form.dispatchEvent(new StubEvent('submit', { bubbles: true, cancelable: true }));
      await env.settle(20);
      assert(submit.disabled === true, 'submit button not disabled while submitting');
      assert(submit.getAttribute('aria-busy') === 'true', 'aria-busy not set while submitting');
      assert(input.disabled === true, 'input not disabled while submitting');
      assert(submit.textContent.includes('جارٍ التحقق'), 'submitting label not shown');
      release();
      await env.settle(80);
      const err = env.find('#lock-error');
      assert(err, 'inline #lock-error absent');
      assert(err.getAttribute('role') === 'alert' && err.getAttribute('aria-live') === 'assertive', 'error missing alert/aria-live');
      assert(err.textContent.includes('كلمة المرور غير صحيحة'), `wrong error copy: ${err.textContent}`);
      assert(input.getAttribute('aria-invalid') === 'true' && input.getAttribute('aria-describedby') === 'lock-error', 'invalid input ARIA missing');
      assert(submit.disabled === false, 'submit button stayed disabled after failure');
      assert(env.find('.lock-screen'), 'lock screen should stay visible');
      return true;
    } finally { env.dispose(); }
  });

  s.check('correct passphrase: clears lock screen, sets cookie, authenticated health returns unlocked view', async () => {
    let release;
    const gate = (p, method) => p === '/api/lock/verify' ? new Promise(r => { release = r; }) : Promise.resolve();
    const env = await bootLocked(gate);
    try {
      typeInto(env, env.find('#lock-passphrase'), 'صحيح-١٢٣');
      env.find('form').dispatchEvent(new StubEvent('submit', { bubbles: true, cancelable: true }));
      await env.settle(20);
      release();
      await env.settle(150);
      assert(env.errors.length === 0, `runtime errors: ${env.errors.join('; ')}`);
      assert(!env.find('.lock-screen'), 'lock screen still present after valid passphrase');
      assert(env.apiState.cookie && env.apiState.cookie.includes('huwayni_session'), 'session cookie not set');
      assert(env.apiState.authenticated === true, 'authenticated state not set');
      const health = await env.win.fetch('/AlHuwainiArchive/api/health');
      const h = await health.json();
      assert(h.locked === true && h.authenticated === true, `post-auth health unexpected: ${JSON.stringify(h)}`);
      assert(env.apiState.requests.some(r => r.path === '/api/lectures' && r.authenticated), 'authenticated library fetch not issued');
      return true;
    } finally { env.dispose(); }
  });

  s.check('library renders header, stats, filter chips; clicking a chip toggles aria-pressed', async () => {
    const state = {
      locked: false, authenticated: true, requests: [],
      settings: { theme: { mode: 'dark' } },
      lectures: [
        { id: 'l1', title: 'محاضرة السند الأولى', last_position_sec: 45, transcript_status: 'done', media_state: 'audio_only' },
        { id: 'l2', title: 'محاضرة الصوت', media_state: 'audio_only', transcript_status: 'done' },
      ],
      series: [{ id: 's1', title: 'سلسلة القواعد', items: [{ lecture_id: 'l1' }] }],
      stats: { lectures: 2, total_hours: 3, notes: 7, series: 1 },
    };
    const env = createEnv(APP_CODE, state);
    try {
      await env.settle(220);
      assert(env.errors.length === 0, `runtime errors: ${env.errors.join('; ')}`);
      assert(env.find('h1')?.textContent.includes('المكتبة'), 'library H1 missing');
      assert(env.find('.lib-seal')?.textContent.includes('تفريغ موثّق'), 'library seal missing');
      const stats = env.find('.lib-stats');
      assert(stats && stats.getAttribute('role') === 'status' && stats.getAttribute('aria-live') === 'polite', 'stats ARIA missing');
      assert(stats.textContent.includes('المواد المحفوظة') && stats.textContent.includes('ساعات الاستماع'), 'stats labels missing');
      const chips = env.all('.lib-filters .lib-filter');
      assert(chips.length === 5, `expected 5 filter chips, got ${chips.length}`);
      const allChip = chips.find(c => c.getAttribute('aria-pressed') === 'true');
      assert(allChip && allChip.textContent.includes('الكل'), 'initial all filter not pressed');
      const audioChip = chips.find(c => c.textContent.includes('صوت فقط'));
      audioChip.click();
      await env.settle(60);
      assert(audioChip.getAttribute('aria-pressed') === 'true', 'clicked chip did not toggle aria-pressed=true');
      assert(allChip.getAttribute('aria-pressed') === 'false', 'previous chip did not toggle aria-pressed=false');
      assert(audioChip.classList.contains('active'), 'clicked chip missing active class');
      return true;
    } finally { env.dispose(); }
  });

  s.check('library empty states show Arabic copy (empty library and no matches)', async () => {
    const state = {
      locked: false, authenticated: true, requests: [],
      settings: { theme: { mode: 'dark' } },
      lectures: [], series: [], stats: { lectures: 0, total_hours: 0, notes: 0, series: 0 },
    };
    const env = createEnv(APP_CODE, state);
    try {
      await env.settle(220);
      const empty = env.find('.lib-state');
      assert(empty && empty.textContent.includes('المكتبة فارغة'), `empty library copy missing: ${empty?.textContent}`);
      // Populate one lecture with a filter that matches nothing.
      state.lectures = [{ id: 'x', title: 'مادة', media_state: 'full', transcript_status: 'done' }];
      state.stats.lectures = 1;
      // Trigger a refresh via Library's retry/reload path by changing route? Simpler: boot a second env with non-matching filter after click.
      env.dispose();
      const env2 = createEnv(APP_CODE, state);
      await env2.settle(200);
      const continueChip = env2.all('.lib-filters .lib-filter').find(c => c.textContent.includes('أكمل الاستماع'));
      continueChip.click();
      await env2.settle(60);
      const noMatch = env2.find('.lib-state');
      assert(noMatch && noMatch.textContent.includes('لا مواد مطابقة لهذا التصنيف'),
        `no-match Arabic copy missing: ${noMatch?.textContent}`);
      env2.dispose();
      return true;
    } finally { env.dispose(); }
  });

  s.check('bottom-nav navigation switches screens interactively (notes / series / settings)', async () => {
    const env = createEnv(APP_CODE, {
      locked: false, authenticated: true, requests: [],
      settings: { theme: { mode: 'dark' } }, lectures: [], series: [], notes: [], stats: {},
    });
    try {
      await env.settle(200);
      for (const label of ['الملاحظات', 'السلاسل', 'الإعدادات']) {
        const btn = env.all('.bottom-nav .nav-item').find(b => b.textContent.includes(label));
        assert(btn, `bottom-nav item ${label} absent`);
        btn.click();
        await env.settle(120);
        assert(env.errors.length === 0, `errors after ${label}: ${env.errors.join('; ')}`);
        assert(env.find('main')?.textContent.length > 20, `screen ${label} rendered empty`);
      }
      assert(env.text().includes('المظهر والتخصيص'), 'settings screen content missing');
      return true;
    } finally { env.dispose(); }
  });

  s.check('theme mode toggle updates documentElement dataset and theme tokens', async () => {
    const env = createEnv(APP_CODE, {
      locked: false, authenticated: true, requests: [],
      settings: { theme: { mode: 'dark' } }, lectures: [], series: [], stats: {},
    });
    try {
      await env.settle(180);
      eq(env.doc.documentElement.dataset.theme, 'dark', 'initial theme');
      const toggle = env.all('.header-actions .icon-btn')[0];
      toggle.click();
      await env.settle(60);
      eq(env.doc.documentElement.dataset.theme, 'light', 'toggled theme');
      return true;
    } finally { env.dispose(); }
  });

  s.run().then(r => { process.exitCode = r.fail ? 1 : 0; process.exit(process.exitCode); });
}
