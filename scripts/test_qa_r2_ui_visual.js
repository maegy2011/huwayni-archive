/* QA R2 — Visual contract: real WCAG 2.1 contrast from OKLCH tokens, PRESETS AA guard,
 * 44px touch targets across breakpoint rules, 320px overflow traps, safe-area & reduced motion. */
'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, read, Suite, assert, eq, bundleModule, lineOf } = require('./test_qa_client_lib');

/* ────────────────────── CSS source extraction ────────────────────── */
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}
const sourceFiles = walk(path.join(ROOT, 'src/client/src')).filter(f => /\.(css|jsx|js)$/.test(f)).sort();
const STYLE_BLOCKS = [];
for (const abs of sourceFiles) {
  const rel = path.relative(ROOT, abs);
  const src = fs.readFileSync(abs, 'utf8');
  if (rel.endsWith('.css')) STYLE_BLOCKS.push({ file: rel, src, offset: 0 });
  else {
    for (const m of src.matchAll(/(?:const\s+\w*[Cc][Ss][Ss]\s*=\s*|const\s+\w*css\s*=\s*|<style>\{)`([\s\S]*?)`/g)) {
      STYLE_BLOCKS.push({ file: rel, src, offset: m.index + m[0].indexOf('`') + 1, css: m[1] });
    }
  }
}
const cssOf = b => b.css !== undefined ? b.css : b.src;
const absLine = (b, relPos) => b.src.slice(0, b.offset + relPos).split('\n').length;

/* Parse top-level :root / :root[data-theme="light"] blocks and capture token values + lines. */
const TOKENS = { dark: Object.create(null), light: Object.create(null) };
for (const b of STYLE_BLOCKS) {
  const css = cssOf(b);
  const re = /(:root(?:\[data-theme="light"\])?)\s*\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const mode = m[1].includes('data-theme="light"') ? 'light' : 'dark';
    const body = m[2];
    let pos = 0;
    for (const decl of body.split(';')) {
      const dm = /(--[a-z0-9-]+)\s*:\s*([^;]+)/i.exec(decl);
      if (dm) {
        TOKENS[mode][dm[1].toLowerCase()] = {
          value: dm[2].trim(), file: b.file, line: absLine(b, m.index + m[1].length + 2 + pos + dm.index),
        };
      }
      pos += decl.length + 1;
    }
  }
}

/* ────────────────────── OKLCH / color-mix → WCAG ────────────────────── */
const clamp = v => Math.max(0, Math.min(1, v));
const srgbToLinear = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const linearToSrgb = v => v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055;
/* OKLab matrix yields LINEAR sRGB; encode to display sRGB so composite() and lum() are consistent. */
function oklchToSrgb(L, C, hDeg) {
  const h = hDeg * Math.PI / 180, a = C * Math.cos(h), b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const ll = l_ ** 3, mm = m_ ** 3, ss = s_ ** 3;
  return [
    4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss,
    -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss,
    -0.0041960863 * ll - 0.7034186147 * mm + 1.7076147010 * ss,
  ].map(v => clamp(linearToSrgb(v)));
}
function srgbToOklch(rgb) {
  const [r, g, b] = rgb.map(srgbToLinear);
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);
  const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
  const A = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;
  return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
}
function mixOklch(a, b, tA) {
  const A = srgbToOklch(a), B = srgbToOklch(b);
  let dh = B[2] - A[2]; while (dh > 180) dh -= 360; while (dh < -180) dh += 360;
  return oklchToSrgb(
    A[0] * tA + B[0] * (1 - tA),
    A[1] * tA + B[1] * (1 - tA),
    (A[2] + dh * (1 - tA) + 360) % 360,
  );
}
function parseOklch(str) {
  const m = /^oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i.exec(str.trim());
  if (!m) return null;
  const L = m[1].endsWith('%') ? parseFloat(m[1]) / 100 : parseFloat(m[1]);
  const alpha = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return [...oklchToSrgb(L, parseFloat(m[2]), parseFloat(m[3])), alpha];
}
function parseHex(str) {
  const m = /^#([a-f\d]{3}|[a-f\d]{6})$/i.exec(str.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = [...h].map(c => c + c).join('');
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255, 1];
}
function parseRgb(str) {
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/i.exec(str.trim());
  if (!m) return null;
  return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255,
    m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])];
}
function parseColorAtom(s, mode) {
  s = s.trim();
  if (s === 'transparent') return [0, 0, 0, 0];
  if (s.startsWith('var(')) {
    const name = /^var\(\s*(--[a-z0-9-]+)\s*(?:,[^)]*)?\)$/i.exec(s)?.[1].toLowerCase();
    const tok = name && TOKENS[mode][name];
    return tok ? resolveColor(tok.value, mode) : null;
  }
  return parseHex(s) || parseRgb(s) || parseOklch(s);
}
function splitTopLevel(str, sep = ',') {
  const out = []; let depth = 0, start = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '(' || str[i] === '[') depth++;
    else if (str[i] === ')' || str[i] === ']') depth--;
    else if (str[i] === sep && depth === 0) { out.push(str.slice(start, i).trim()); start = i + 1; }
  }
  out.push(str.slice(start).trim());
  return out;
}
function resolveColor(expr, mode, depth = 0) {
  if (depth > 12 || !expr) return null;
  expr = expr.trim();
  const mix = /^color-mix\(\s*in\s+oklch\s*,\s*([\s\S]+)\)$/i.exec(expr);
  if (mix) {
    const parts = splitTopLevel(mix[1]);
    if (parts.length !== 2) return null;
    const pm = /^([\d.]+)%$/.exec(parts[0].split(/\s+(?![^(]*\))/).pop());
    const qm = /^([\d.]+)%$/.exec(parts[1].split(/\s+(?![^(]*\))/).pop());
    const stripPct = s => s.replace(/\s+[\d.]+%\s*$/, '').trim();
    const A = parseColorAtom(stripPct(parts[0]), mode);
    const B = parseColorAtom(stripPct(parts[1]), mode);
    if (!A || !B) return null;
    let p = pm ? parseFloat(pm[1]) / 100 : qm ? 1 - parseFloat(qm[1]) / 100 : 0.5;
    let q = 1 - p;
    if (pm && qm) { const sum = p + q; p /= sum; q /= sum; }
    const alpha = p * A[3] + q * B[3];
    const rgb = alpha > 0
      ? mixOklch(A.slice(0, 3), B.slice(0, 3), alpha > 0 ? p * A[3] / alpha : 0.5)
      : [0, 0, 0];
    return [...rgb, alpha];
  }
  return parseColorAtom(expr, mode);
}
function composite(fg, bg) {
  const a = fg[3];
  return [0, 1, 2].map(i => fg[i] * a + bg[i] * (1 - a));
}
function lum(rgb) {
  const lin = rgb.slice(0, 3).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function contrast(a, b) {
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function token(name, mode) {
  const t = TOKENS[mode][name];
  assert(t, `token ${name} missing in ${mode} mode`);
  const c = resolveColor(t.value, mode);
  assert(c, `cannot resolve ${name}=${t.value} in ${mode} mode`);
  return { rgb: c, loc: `${t.file}:${t.line}`, value: t.value };
}
function ratioOf(fg, bg, mode, fgExpr, bgExpr) {
  const f = resolveColor(fgExpr, mode), b = resolveColor(bgExpr, mode);
  assert(f && b, `unresolved pair ${fgExpr} / ${bgExpr} in ${mode}`);
  return contrast(composite(f, b), b);
}

/* ────────────────────── Cascade & breakpoint parser ────────────────────── */
function parseRules(css, file, full, baseOffset) {
  const rules = [];
  function scan(str, offset, media) {
    let i = 0;
    while (i < str.length) {
      const start = i;
      while (i < str.length && str[i] !== '{' && str[i] !== '}') i++;
      if (i >= str.length) break;
      const head = str.slice(start, i).trim();
      if (str[i] === '}') { i++; continue; }
      let depth = 1, j = i + 1;
      while (j < str.length && depth) {
        if (str[j] === '{') depth++;
        else if (str[j] === '}') depth--;
        j++;
      }
      const body = str.slice(i + 1, j - 1);
      if (/^@(media|layer|supports)/i.test(head)) {
        scan(body, offset + i + 1, /^@media/i.test(head) ? `${media} ${head.replace(/\s+/g, ' ')}`.trim() : media);
      } else {
        const decls = [];
        let dpos = 0;
        for (const decl of body.split(';')) {
          const dm = /^\s*([a-z-]+)\s*:\s*([^;]+)/i.exec(decl);
          if (dm) decls.push({ prop: dm[1].toLowerCase(), value: dm[2].trim(),
            line: absLine({ file, src: full, offset: baseOffset }, offset + i + 1 + dpos) });
          dpos += decl.length + 1;
        }
        rules.push({ file, selector: head.replace(/\s+/g, ' '), media, decls,
          line: absLine({ file, src: full, offset: baseOffset }, offset + start) });
      }
      i = j;
    }
  }
  scan(css, 0, '');
  return rules;
}
const ALL_RULES = STYLE_BLOCKS.flatMap(b => parseRules(cssOf(b), b.file, b.src, b.offset));

function mediaMatches(media, width) {
  if (!media) return true;
  for (const q of media.split(/\s*and\s*/i)) {
    const m = /(min|max)-width\s*:\s*([\d.]+)px/i.exec(q);
    if (!m) continue; // e.g. prefers-reduced-motion / max-height — irrelevant to width checks
    if (m[1] === 'min' && width < Number(m[2])) return false;
    if (m[1] === 'max' && width > Number(m[2])) return false;
  }
  return true;
}
/* Scoped custom properties (--lec-touch, --sr-touch, --lib-touch, ...) live on component
 * selectors, not :root; collect them so min-height resolution sees the real values. */
const SCOPED_VARS = Object.create(null);
for (const r of ALL_RULES) {
  for (const d of r.decls) {
    if (d.prop.startsWith('--') && !SCOPED_VARS[d.prop]) SCOPED_VARS[d.prop] = d.value;
  }
}
function resolvePx(val, mode = 'dark') {
  let v = val;
  for (let pass = 0; pass < 5; pass++) {
    const next = v.replace(/var\(\s*(--[a-z0-9-]+)\s*(?:,[^)]*)?\)/gi, (all, k) => {
      const key = k.toLowerCase();
      const t = TOKENS[mode][key] || TOKENS.dark[key];
      return t ? t.value : (SCOPED_VARS[key] || all);
    });
    if (next === v) break;
    v = next;
  }
  v = v.replace(/calc\(\s*([^)]+)\)/g, (_, inner) => {
    const nums = inner.split('+').map(s => {
      const mm = /([\d.]+)px/.exec(s);
      return mm ? Number(mm[1]) : 0;
    });
    return `${nums.reduce((a, b) => a + b, 0)}px`;
  });
  v = v.replace(/clamp\(([^,]+),([^,]+),([^)]+)\)/g, (_, lo, mid, hi) => {
    const px = s => { const mm = /([\d.]+)px/.exec(s); return mm ? Number(mm[1]) : NaN; };
    const m = [px(lo), px(mid), px(hi)].find(Number.isFinite);
    return m != null ? `${m}px` : '';
  });
  const m = /^(\d+(?:\.\d+)?)px$/.exec(v.trim());
  return m ? Number(m[1]) : null;
}

/* ────────────────────── Report ────────────────────── */
const s = new Suite('R2-C. Visual contract (WCAG contrast, touch targets, overflow, safe-area)');
const AA = 4.5;
const ratioRows = [];

function checkModePairs(mode) {
  const pairs = [
    ['--ink-1', '--paper-0', 'body text on desk'],
    ['--ink-1', '--paper-1', 'body text on folio'],
    ['--ink-2', '--paper-0', 'secondary text on desk'],
    ['--ink-2', '--paper-1', 'secondary text on folio'],
    ['--ink-3', '--paper-0', 'meta/hint text on desk'],
    ['--ink-3', '--paper-1', 'meta/hint text on folio'],
    ['--olive', '--paper-0', 'accent text on desk'],
    ['--olive', '--paper-1', 'accent text on folio'],
    ['--brass', '--paper-0', 'brass text on desk'],
    ['--brass', '--paper-1', 'brass text on folio'],
    ['--on-olive', '--olive', 'primary button text on olive'],
    ['--seal', '--paper-0', 'seal badge on desk'],
    ['--seal', '--paper-1', 'seal badge on folio'],
    ['--destructive', '--paper-0', 'destructive text on desk'],
    ['--on-destructive', '--destructive', 'danger button text'],
  ];
  const bad = [];
  for (const [fg, bg, label] of pairs) {
    const a = token(fg, mode), b = token(bg, mode);
    const r = contrast(composite(a.rgb, b.rgb), b.rgb);
    ratioRows.push(`${mode} ${fg} on ${bg} = ${r.toFixed(2)}:1 (${label})`);
    if (r < AA) bad.push(`${fg} on ${bg} ${r.toFixed(2)}:1 < ${AA} [${a.loc}, ${b.loc}]`);
  }
  return bad;
}

s.check('token blocks parsed from theme.css + scoped component CSS', () => {
  assert(STYLE_BLOCKS.length >= 12, `expected >=12 CSS blocks, got ${STYLE_BLOCKS.length}`);
  assert(Object.keys(TOKENS.dark).length >= 30 && Object.keys(TOKENS.light).length >= 20,
    `tokens dark=${Object.keys(TOKENS.dark).length}, light=${Object.keys(TOKENS.light).length}`);
  assert(TOKENS.dark['--lec-paper'] && TOKENS.dark['--lec-soft'], 'SentenceBox scoped tokens missing');
  return true;
});

s.check('dark mode: all key text/background token pairs >= 4.5:1', () => {
  const bad = checkModePairs('dark');
  assert(bad.length === 0, `${bad.length} dark contrast violations: ${bad.join('; ')}`);
  return true;
});

s.check('light mode: all key text/background token pairs >= 4.5:1', () => {
  const bad = checkModePairs('light');
  assert(bad.length === 0, `${bad.length} light contrast violations: ${bad.join('; ')}`);
  return true;
});

s.check('SentenceBox --lec-soft vs --lec-paper and --lec-ink vs --lec-paper >= 4.5:1 (both modes)', () => {
  const bad = [];
  for (const mode of ['dark', 'light']) {
    for (const fg of ['--lec-soft', '--lec-ink']) {
      const a = token(fg, mode), b = token('--lec-paper', mode);
      const r = contrast(a.rgb, b.rgb);
      ratioRows.push(`${mode} ${fg} on --lec-paper = ${r.toFixed(2)}:1`);
      if (r < AA) bad.push(`${mode} ${fg} on --lec-paper ${r.toFixed(2)}:1 [${a.loc}, ${b.loc}]`);
    }
  }
  assert(bad.length === 0, bad.join('; '));
  return true;
});

s.check('composited usage pairs (active chip/tab, seal badge, lec-sentence label, brass cover) >= 4.5:1', () => {
  const bad = [];
  for (const mode of ['dark', 'light']) {
    const paper0 = token('--paper-0', mode), paper1 = token('--paper-1', mode);
    const usages = [
      ['var(--olive)', 'color-mix(in oklch,var(--olive) 12%,var(--paper-1))', 'active chip on paper-1', 'src/client/src/theme.css:139'],
      ['var(--olive)', 'color-mix(in oklch,var(--olive) 16%,var(--paper-0))', 'active tab/nav on paper-0', 'src/client/src/theme.css:118'],
      ['var(--olive)', 'color-mix(in oklch,var(--olive) 10%,var(--paper-1))', 'ns-cat-chip on paper-1', 'src/client/src/screens/NotesScreen.jsx:54'],
      ['var(--seal)', 'color-mix(in oklch,var(--seal) 10%,var(--paper-0))', 'Lecture seal badge', 'src/client/src/screens/Lecture.jsx:43'],
      ['var(--ink-1)', 'color-mix(in oklch,var(--brass) 10%,var(--paper-0))', 'lec-sentence label', 'src/client/src/components/SentenceBox.jsx:22'],
      ['var(--brass)', 'var(--paper-1)', 'lec-roll-mark icon on paper-1', 'src/client/src/components/SentenceBox.jsx:51'],
    ];
    for (const [fg, bgExpr, label, loc] of usages) {
      const bg = resolveColor(bgExpr, mode);
      const f = resolveColor(fg, mode);
      assert(bg && f, `unresolved usage ${label} (${mode})`);
      const r = contrast(composite(f, bg), bg);
      ratioRows.push(`${mode} ${label} = ${r.toFixed(2)}:1`);
      if (r < AA) bad.push(`${mode} ${label} ${r.toFixed(2)}:1 < ${AA} [${loc}]`);
    }
    /* Cover placeholder: 2rem 800-weight (large text, AA 3:1) over gradient midpoint. */
    const gradA = resolveColor('color-mix(in oklch,var(--olive) 28%,var(--paper-2))', mode);
    const gradB = resolveColor('color-mix(in oklch,var(--brass) 18%,var(--paper-1))', mode);
    const bg = gradA.map((v, i) => (v + gradB[i]) / 2);
    const brass = resolveColor('var(--brass)', mode);
    const om = /\.cover-placeholder span\{[^}]*opacity:\s*([\d.]+)/.exec(read('src/client/src/theme.css'));
    const opacity = om ? Number(om[1]) : 1;
    const fg = [...brass.slice(0, 3).map((v, i) => v * opacity + bg[i] * (1 - opacity)), 1];
    const r = contrast(fg, bg);
    ratioRows.push(`${mode} cover-placeholder brass 2rem/800 on gradient = ${r.toFixed(2)}:1 (large text AA 3:1)`);
    if (r < 3) bad.push(`${mode} cover-placeholder brass ${r.toFixed(2)}:1 < 3:1 [src/client/src/theme.css:158]`);
    void paper0; void paper1;
  }
  assert(bad.length === 0, `${bad.length} composited contrast violations: ${bad.join('; ')}`);
  return true;
});

s.check('PRESETS accents pass AA guard against dark (28,26,22) and light (250,248,243) papers', () => {
  const { PRESETS, contrastRatio, hexToRgb, onColor } = bundleModule('src/client/src/utils.js').exports;
  const PAPERS = { dark: [28, 26, 22], light: [250, 248, 243] };
  const TEXT_AA = 4.5;
  const ensure = (hex, paper) => {
    const rgb = hexToRgb(hex);
    if (!rgb) return null;
    if (contrastRatio(rgb, paper) >= TEXT_AA) return hex;
    const target = paper[0] > 128 ? [0, 0, 0] : [255, 255, 255];
    for (let step = 1; step <= 100; step++) {
      const t = step / 100;
      const mix = rgb.map((v, i) => Math.round(v + (target[i] - v) * t));
      if (contrastRatio(mix, paper) >= TEXT_AA) return '#' + mix.map(v => v.toString(16).padStart(2, '0')).join('');
    }
    return null;
  };
  const bad = [];
  let n = 0;
  for (const [key, p] of Object.entries(PRESETS)) {
    for (const [mode, paper] of Object.entries(PAPERS)) {
      for (const accent of ['olive', 'brass']) {
        const adj = ensure(p[accent], paper);
        n += 2; // accent-on-paper + onColor-on-accent
        if (!adj || contrastRatio(hexToRgb(adj), paper) < TEXT_AA)
          bad.push(`${key}.${accent} adjusted=${adj} fails AA on ${mode} paper`);
        const fg = hexToRgb(onColor(adj || p[accent]));
        if (contrastRatio(fg, hexToRgb(adj || p[accent])) < TEXT_AA)
          bad.push(`${key}.${accent} onColor fails AA on ${mode}`);
      }
    }
  }
  assert(bad.length === 0, `${bad.length} PRESETS AA failures: ${bad.join('; ')}`);
  return true;
});

/* Interactive elements >=44px at all target breakpoints.
 * Base .chip is 30px by design but every interactive .chip button has a scoped >=44px rule
 * or inline minHeight:44; non-interactive badge spans (.lc-tags .chip, .lec-badge, .ns-cat-chip,
 * .sp-summary .chip, .lc-status-chip) are excluded. */
const WIDTHS = [320, 360, 390, 480, 640, 768, 1023];
const CONTROL_GROUPS = [
  { name: '.icon-btn', match: /\.icon-btn(?![:a-z-])/, min: 44 },
  { name: '.btn / .btn.sm', match: /\.btn(?![:a-z-])/, min: 44 },
  { name: '.nav-item', match: /\.nav-item(?![:a-z-])/, min: 44 },
  { name: '.tab', match: /\.tab(?![:a-z-])/, min: 44 },
  { name: '.field input/textarea/select', match: /\.field (?:input|textarea|select)/, min: 44 },
  { name: '.global-search input', match: /\.global-search input/, min: 44 },
  { name: '.lib-filters .lib-filter', match: /\.lib-filters \.lib-filter(?![:a-z-])/, min: 44 },
  { name: '.ing-chips .chip / .ing-row .btn', match: /\.ing-chips \.chip|\.ing-row \.btn/, min: 44 },
  { name: '.stg-card interactive', match: /\.stg-card (?:\.btn|\.chip|\.icon-btn|input)/, min: 44 },
  { name: '.ns-sort .chip / .ns-tab / .ns-link / .ns-add', match: /\.ns-(?:sort \.chip|tab|link|add)/, min: 44 },
  { name: '.lec-control-row select/input', match: /\.lec-control-row (?:select|input)/, min: 44 },
  { name: '.lec-mode-btn / .lec-cover-btn / .lec-topbar .btn', match: /\.lec-(?:mode-btn|cover-btn|topbar \.btn)/, min: 44 },
  { name: '.lec-follow-btn / .lec-roll-mark / .lec-sentence-nav .icon-btn', match: /\.lec-(?:follow-btn|roll-mark|sentence-nav \.icon-btn)/, min: 44 },
  { name: '.sr-new / .sr-item-link / .sr-add / .sr-item-actions .icon-btn', match: /\.sr-(?:new|item-link|add|item-actions \.icon-btn)/, min: 44 },
  { name: '.sheet-foot .btn / .sy-time / .sy-del / .srch-result', match: /\.sheet-foot \.btn|\.sy-time|\.sy-del|\.srch-result/, min: 44 },
  { name: '.confirm-input / .confirm-actions .btn', match: /\.confirm-(?:input|actions \.btn)/, min: 44 },
];

s.check(`44px interactive touch targets hold at all 7 breakpoints (${WIDTHS.join('/')}px)`, () => {
  const violations = [];
  let checked = 0;
  for (const width of WIDTHS) {
    for (const group of CONTROL_GROUPS) {
      /* Collect all min-height declarations matching this control group and active at width. */
      const candidates = [];
      for (const r of ALL_RULES) {
        if (!mediaMatches(r.media, width)) continue;
        const heads = r.selector.split(',').map(x => x.trim());
        for (const h of heads) {
          if (!group.match.test(h)) continue;
          /* Skip non-interactive descendant badges that share .chip or .btn naming. */
          if (/\.lc-tags|\.lec-badge|\.sp-summary|\.ns-cat-chip|\.lc-status-chip/.test(h)) continue;
          for (const d of r.decls) if (d.prop === 'min-height') candidates.push({ ...d, selector: h, file: r.file });
        }
      }
      /* Cascade: last matching declaration with sufficient specificity wins (media rules appear later). */
      const specific = c => (c.selector.match(/#/g) || []).length * 100 + (c.selector.match(/\./g) || []).length * 10 + (c.selector.match(/[a-z]+/gi) || []).length;
      candidates.sort((a, b) => specific(a) - specific(b) || (a.media ? 1 : 0) - (b.media ? 1 : 0));
      const win = candidates[candidates.length - 1];
      assert(win, `${group.name}: no min-height rule at ${width}px`);
      const px = resolvePx(win.value);
      checked++;
      if (px == null || px < group.min)
        violations.push(`${width}px ${group.name}: ${win.value} (${px ?? '?'}px) @ ${win.file}:${win.line} [${win.selector}]`);
    }
  }
  assert(violations.length === 0, `${violations.length} touch-target violations: ${violations.slice(0, 12).join('; ')}`);
  return true;
});

s.check('interactive .chip buttons in JSX all carry >=44px min-height (inline or scoped CSS)', () => {
  const bad = [];
  let n = 0;
  for (const b of STYLE_BLOCKS) {
    if (!b.file.endsWith('.jsx')) continue;
    for (const m of b.src.matchAll(/<button\b[^>]*className=\{?[`"'][^`"']*\bchip\b[^`"']*[`"']\}?[^>]*>/g)) {
      n++;
      const tag = m[0];
      const line = b.src.slice(0, m.index).split('\n').length;
      const inline = /minHeight:\s*(?:44\b|44px)/.test(tag);
      const cm = /className=\{?(`[^`]*`|"[^"]*"|'[^']*')\}?/.exec(tag);
      const classes = (cm ? cm[1].slice(1, -1) : '').replace(/\$\{[^}]*\}/g, ' ').split(/\s+/).filter(Boolean);
      const covered = inline || ALL_RULES.some(r => r.decls.some(d => d.prop === 'min-height' &&
        resolvePx(d.value) >= 44) && r.selector.split(',').some(sel =>
        classes.some(c => new RegExp('\\.' + c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(sel))));
      if (!covered) bad.push(`${b.file}:${line} classes=[${classes.join(',')}]`);
    }
  }
  assert(n > 0, 'no button.chip elements found');
  assert(bad.length === 0, `${bad.length} undersized .chip buttons: ${bad.join('; ')}`);
  return true;
});

s.check('320px horizontal overflow traps: no fixed widths > 320px, root clipping + wrapping guards', () => {
  const violations = [];
  /* Fixed width declarations wider than 320px on non-scroll containers */
  for (const r of ALL_RULES) {
    for (const d of r.decls) {
      if (d.prop !== 'width' && d.prop !== 'min-width') continue;
      const m = /^(\d+(?:\.\d+)?)px$/.exec(d.value.trim());
      if (m && Number(m[1]) > 320)
        violations.push(`${r.file}:${d.line} ${d.prop}:${d.value} on ${r.selector}`);
    }
  }
  assert(violations.length === 0, `${violations.length} fixed widths > 320px: ${violations.join('; ')}`);
  const TH = read('src/client/src/theme.css');
  assert(/html\{overflow-x:clip\}/.test(TH), 'html overflow-x:clip missing');
  assert(/body\{[^}]*overflow-wrap:anywhere/.test(TH), 'body overflow-wrap:anywhere missing');
  assert(/h1,h2,h3,p,strong,code\{overflow-wrap:anywhere\}/.test(TH), 'heading overflow-wrap guard missing');
  assert(/\.app-shell\{[^}]*max-width:100%/.test(TH), 'app-shell max-width:100% missing');
  assert(/\.page\{[^}]*max-width:1400px/.test(TH), 'page max-width guard missing');
  assert(/\.header\{[^}]*max-width:100%/.test(TH), 'header max-width guard missing');
  /* Any white-space:nowrap on text containers must live inside a scroll/clip rail or have overflow-wrap. */
  const nowrap = [];
  for (const r of ALL_RULES) {
    const ws = r.decls.find(d => d.prop === 'white-space' && /nowrap/.test(d.value));
    if (!ws) continue;
    const hasWrap = r.decls.some(d => d.prop === 'overflow-wrap' && /anywhere|break-word/.test(d.value));
    const clipped = r.decls.some(d => (d.prop === 'overflow' && /hidden|clip/.test(d.value)) ||
      (d.prop === 'text-overflow' && /ellipsis|clip/.test(d.value)));
    const shortLabel = /tags-strip|row-scroll|tabs|header|brand|tab\b|num\b|srch|lec-timeline|sp-|ns-step|ns-time-pill|ns-tab|sr-count-pill|lib-filter-label|stg-preset|stg-swatch|ing-chip|lec-badge|-label\b|-count\b|-pill\b|-tag\b|-time\b|-shortcut\b|-resume\b|status-chip|\.seal\b|\.lc-cat\b|lib-filter|nav-item/.test(r.selector);
    if (!hasWrap && !clipped && !shortLabel) nowrap.push(`${r.file}:${ws.line} ${r.selector}`);
  }
  assert(nowrap.length === 0, `${nowrap.length} non-wrapping text rules without overflow handling: ${nowrap.join('; ')}`);
  return true;
});

s.check('safe-area insets and prefers-reduced-motion rules present', () => {
  const idx = read('src/client/dist/index.html');
  assert(/width=device-width[^"]*viewport-fit=cover/.test(idx), 'viewport-fit=cover missing in dist/index.html');
  for (const side of ['top', 'bottom', 'left', 'right'])
    assert(read('src/client/src/theme.css').includes(`env(safe-area-inset-${side},0px)`), `safe-area-inset-${side} missing`);
  assert(/@media\(prefers-reduced-motion:reduce\)\{\*\{animation:none!important;transition:none!important\}\}/.test(read('src/client/src/theme.css')),
    'prefers-reduced-motion rule missing');
  return true;
});

s.check('RTL document attributes preserved in source and dist index.html', () => {
  for (const f of ['src/client/index.html', 'src/client/dist/index.html']) {
    const h = read(f);
    assert(/<html[^>]*\blang="ar"/.test(h) && /<html[^>]*\bdir="rtl"/.test(h), `${f} missing lang=ar / dir=rtl`);
  }
  const manifest = JSON.parse(read('src/client/dist/manifest.webmanifest'));
  eq(manifest.lang, 'ar', 'manifest.lang'); eq(manifest.dir, 'rtl', 'manifest.dir');
  return true;
});

const result = s.report();
if (process.env.QA_R2_DEBUG) {
  for (const k of ['--paper-0', '--paper-1', '--ink-1', '--ink-2', '--ink-3', '--olive', '--on-olive', '--seal', '--lec-paper', '--lec-soft'])
    console.log('DBG', k, JSON.stringify(TOKENS.dark[k]), '=>', JSON.stringify(resolveColor(TOKENS.dark[k]?.value, 'dark')));

}
if (process.env.QA_R2_VERBOSE) {
  console.log('\n--- Computed contrast ratios ---');
  for (const row of ratioRows) console.log('  ' + row);
}
process.exitCode = result.fail ? 1 : 0;
