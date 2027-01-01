/* QA group 4: accessibility & responsive static audit. */
'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, read, Suite, assert, eq, bundleModule, lineOf } = require('./test_qa_client_lib');

const s = new Suite('4. Accessibility / responsive static audit');
const TH = read('src/client/src/theme.css');
const SH = read('src/client/src/components/Sheets.jsx');
const CD = read('src/client/src/components/ConfirmDialog.jsx');
const NE = read('src/client/src/components/NoteEditorSheet.jsx');
const SB = read('src/client/src/components/SentenceBox.jsx');
const NS = read('src/client/src/screens/NotesScreen.jsx');
const LE = read('src/client/src/screens/Lecture.jsx');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}
const cssSources = ['src/client/src/theme.css', ...walk(path.join(ROOT, 'src/client/src')).filter(f => f.endsWith('.jsx'))];
const allCss = cssSources.map(f => ({ file: path.relative(ROOT, f), src: fs.readFileSync(f, 'utf8') }));
function allStyleText(entry) {
  if (entry.file.endsWith('.css')) return [entry.src];
  return [...entry.src.matchAll(/(?:const\s+\w*CSS\s*=\s*|const\s+\w*css\s*=\s*|<style>\{)`([\s\S]*?)`/g)].map(m => m[1]);
}

/* Parse every min-height/min-width declaration targeting .icon-btn/.btn/.chip with media context & line. */
const VARS = {
  '--space-1': 4, '--space-2': 8, '--space-3': 12, '--space-4': 16, '--space-5': 20,
  '--space-6': 24, '--space-8': 32, '--space-10': 40, '--space-12': 48,
  '--lec-touch': 44, '--ns-touch': 44, '--stg-touch': 44, '--sr-touch': 44, '--lib-touch': 44,
};
function resolvePx(val) {
  let v = val.replace(/var\((--[a-z0-9-]+)\)/gi, (_, k) => VARS[k] != null ? `${VARS[k]}px` : _);
  v = v.replace(/calc\(\s*(\d+(?:\.\d+)?)px\s*\+\s*(\d+(?:\.\d+)?)px\s*\)/g, (_, a, b) => `${+a + +b}px`);
  const m = /^(\d+(?:\.\d+)?)px$/.exec(v.trim());
  return m ? Number(m[1]) : null;
}
function parseDeclarations(css, file, full, baseOffset) {
  const out = [];
  function scan(str, offset, media) {
    let i = 0;
    while (i < str.length) {
      const start = i;
      while (i < str.length && str[i] !== '{' && str[i] !== '}') i++;
      if (i >= str.length) break;
      const head = str.slice(start, i).trim();
      const line = full.slice(0, baseOffset + offset + start).split('\n').length;
      if (str[i] === '}') { i++; continue; }
      let depth = 1, j = i + 1;
      while (j < str.length && depth) {
        if (str[j] === '{') depth++;
        else if (str[j] === '}') depth--;
        j++;
      }
      const body = str.slice(i + 1, j - 1);
      if (/^@(media|layer|font-face|supports)/i.test(head)) {
        scan(body, offset + i + 1, /^@media/i.test(head) ? `${media} ${head.replace(/\s+/g, ' ')}`.trim() : media);
      } else if (/\.(icon-btn|btn|chip)\b/.test(head)) {
        const bodyStart = offset + i + 1;
        let dpos = 0;
        for (const decl of body.split(';')) {
          const m = /\b(min-height|min-width)\s*:\s*([^;]+)/.exec(decl);
          if (m) {
            const propPos = dpos + m.index;
            const declLine = full.slice(0, baseOffset + bodyStart + propPos).split('\n').length;
            out.push({ file, line: declLine, selector: head.replace(/\s+/g, ' '), media, prop: m[1], value: m[2].trim(), px: resolvePx(m[2]) });
          }
          dpos += decl.length + 1;
        }
      }
      i = j;
    }
  }
  scan(css, 0, '');
  return out;
}
const decls = [];
for (const entry of allCss) {
  for (const style of allStyleText(entry)) {
    const off = entry.file.endsWith('.css') ? 0 : entry.src.indexOf(style);
    decls.push(...parseDeclarations(style, entry.file, entry.src, off));
  }
}
const minHeights = decls.filter(d => d.prop === 'min-height');
const mobileTabletDecls = minHeights.filter(d =>
  d.media === '' || /@media\((max-width:(480px|640px|767\.98px|1023\.98px)|max-height:480px|min-width:641px)/i.test(d.media));

s.check(`parsed touch-target declarations (${decls.length} total, ${minHeights.length} min-height)`, () =>
  assert(minHeights.length >= 30, 'enough declarations parsed'));

s.check('all @media mobile/tablet .icon-btn/.btn/.chip min-height declarations >=44px', () => {
  /* Non-interactive badge spans inside 44px containers need no touch target. */
  const NON_INTERACTIVE_BADGES = /\.lc-tags\.tags-strip \.chip/;
  const scoped = minHeights.filter(d => d.media !== '' && !NON_INTERACTIVE_BADGES.test(d.selector));
  const bad = scoped.filter(d => d.px == null || d.px < 44);
  assert(bad.length === 0, bad.map(d => `${d.file}:${d.line} ${d.px ?? d.value} (${d.selector}) ${d.media}`).join('; '));
  return true;
});

s.check('all interactive .icon-btn/.btn/.chip controls have >=44px min-height on mobile/tablet', () => {
  /* Every interactive chip/button group in the UI and its governing mobile/tablet override. */
  const groups = [
    ['theme.css icon-btn', 'src/client/src/theme.css:110', 44],
    ['theme.css btn', 'src/client/src/theme.css:130', 44],
    ['theme.css btn.sm', 'src/client/src/theme.css:136', 44],
    ['Ingest filter chip (tablet)', 'src/client/src/screens/Ingest.jsx:36', 44],
    ['Ingest filter chip (mobile)', 'src/client/src/screens/Ingest.jsx:40', 44],
    ['Settings stg-card chip/btn/icon-btn', 'src/client/src/screens/SettingsScreen.jsx:83', 44],
    ['Notes ns-sort chip', 'src/client/src/screens/NotesScreen.jsx:20', 44],
    ['PlayerDeck lec-control-row chip/btn', 'src/client/src/components/PlayerDeck.jsx:62', 44],

  ];
  for (const [name, loc, want] of groups) {
    const [file, lineNo] = loc.split(':');
    const hit = decls.find(d => d.file === file && d.line === Number(lineNo) && d.prop === 'min-height');
    assert(hit, `${name}: declaration not found at ${loc}`);
    assert(hit.px != null && hit.px >= want, `${name}: ${loc} resolves to ${hit.px ?? hit.value} < ${want}`);
  }
  assert(/\.lec-mode-btn\{min-height:var\(--lec-touch\)/.test(read('src/client/src/screens/Lecture.jsx')),
    'Lecture.jsx:72 .lec-mode-btn min-height 44px');
  assert(/\.lib-filters \.lib-filter\{[\s\S]*?min-height:var\(--lib-touch\)/.test(read('src/client/src/screens/Library.jsx')),
    'Library.jsx:38-39 .lib-filters .lib-filter min-height 44px');
  assert(/\.sy-time\{[^}]*min-height:calc\(var\(--space-10\) \+ var\(--space-1\)\)/.test(SH),
    'Sheets.jsx:11 .sy-time input min-height 44px');
  assert(/\.sy-del\{[^}]*min-height:44px/.test(SH), 'Sheets.jsx:14 .sy-del icon-btn min-height 44px');
  /* Enumerate interactive .chip buttons with no >=44px override. */
  const violations = [];
  const sheetChipButtons = [...SH.matchAll(/<button[^>]*className=\{`chip [^`]*`\}[^>]*>/g)];
  for (const m of sheetChipButtons) {
    if (/minHeight:\s*44\b|min-height:\s*44px/.test(m[0])) continue;
    const lineNo = SH.slice(0, m.index).split('\n').length;
    violations.push(`src/client/src/components/Sheets.jsx:${lineNo} (inherits .chip min-height:30px @ src/client/src/theme.css:137)`);
  }
  assert(violations.length === 0,
    `${violations.length} interactive .chip buttons <44px on mobile/tablet: ${violations.join('; ')}`);
  return true;
});

s.check('safe-area insets present (viewport-fit=cover + env() insets)', () => {
  assert(/viewport-fit=cover/.test(read('src/client/index.html')) && /viewport-fit=cover/.test(read('src/client/dist/index.html')), 'viewport-fit=cover');
  for (const side of ['top', 'bottom', 'left', 'right'])
    assert(TH.includes(`env(safe-area-inset-${side},0px)`), `safe-area-inset-${side}`);
});

s.check('prefers-reduced-motion present', () =>
  /@media\(prefers-reduced-motion:reduce\)\{\*\{animation:none!important;transition:none!important\}\}/.test(TH));

s.check('no outline:none without replacement focus ring in any CSS source', () => {
  const bad = [];
  for (const e of allCss) {
    for (const style of allStyleText(e)) {
      if (/outline\s*:\s*(none|0)\b/i.test(style)) bad.push(e.file);
    }
  }
  assert(bad.length === 0, `outline:none found in ${bad.join(', ')}`);
  assert(/:focus-visible\{outline:2px solid var\(--olive\);outline-offset:2px\}/.test(TH), 'global focus ring replacement');
  return true;
});

s.check('tablist/tabpanel ARIA present (tablist + tab + tabpanel)', () => {
  const srcFiles = allCss.map(e => e.file).filter(f => f.endsWith('.jsx'));
  let tablists = 0, tabs = 0, panels = 0;
  for (const f of srcFiles) {
    const t = read(f);
    tablists += (t.match(/role="tablist"/g) || []).length;
    tabs += (t.match(/role="tab"/g) || []).length;
    panels += (t.match(/role="tabpanel"/g) || []).length;
  }
  assert(tablists === 2 && tabs === 5, `expected 2 tablists / 5 tabs, got ${tablists}/${tabs}`);
  assert(panels > 0, `role="tabpanel" absent; tablists at NotesScreen.jsx:${lineOf('src/client/src/screens/NotesScreen.jsx', 'role="tablist"')} and Lecture.jsx:${lineOf('src/client/src/screens/Lecture.jsx', 'role="tablist"')}`);
  return true;
});

s.check('ConfirmDialog focus trap intact', () => {
  assert(/restoreRef\.current = document\.activeElement;/.test(CD), 'saves prior focus');
  assert(/inputRef\.current\?\.focus\(\);[\s\S]*cancelRef\.current\?\.focus\(\);/.test(CD), 'focuses first control');
  assert(/prev\.focus\(\)/.test(CD), 'restores focus on unmount');
  assert(/e\.key === 'Escape'/.test(CD) && /e\.stopPropagation\(\)/.test(CD), 'Escape handling');
  assert(/focusables = Array\.from\(\s*root\.querySelectorAll\(/.test(CD), 'focusable collection');
  assert(/e\.shiftKey && document\.activeElement === first/.test(CD) && /!e\.shiftKey && document\.activeElement === last/.test(CD), 'Tab wrap');
  assert(/role="dialog" aria-modal="true" aria-labelledby=\{titleId\}/.test(CD), 'dialog ARIA');
  assert(/window\.addEventListener\('keydown', onKey, true\)/.test(CD), 'capture-phase keydown');
});

s.check('all 7 sheets use useSheetFocusTrap', () => {
  const names = ['DiffSheet', 'SyncReviewSheet', 'RetranscribeSheet', 'ExportSheet', 'CoverSheet', 'SeriesPickerSheet', 'SearchOverlay'];
  for (const name of names) {
    const idx = SH.indexOf(`export function ${name}(`);
    assert(idx >= 0, `${name} missing`);
    const end = SH.indexOf('\nexport function ', idx + 1);
    const body = SH.slice(idx, end < 0 ? SH.length : end);
    assert(/<Backdrop\b/.test(body), `${name} does not use Backdrop/useSheetFocusTrap`);
  }
  assert(/const Backdrop = .*?useSheetFocusTrap\(ref, onClose, busy\);/s.test(SH), 'Backdrop calls useSheetFocusTrap');
  assert(/useSheetFocusTrap\(sheetRef, onClose, busy\);/.test(NE), 'NoteEditorSheet also calls useSheetFocusTrap');
});

s.check('Arabic labels for all statuses/filters/kinds/transcript states', () => {
  const js = bundleModule('src/client/src/jobStatus.js').exports;
  const groups = [js.STATUS_FILTERS.map(f => f.label), ...Object.values(js.JOB_LABELS),
    ...Object.values(js.TRANSCRIPT_LABELS), ...Object.values(js.KIND_LABELS)];
  const flat = groups.flat();
  eq(flat.length, 22, '22 labels total');
  const bad = flat.filter(l => !/[\u0600-\u06FF]/.test(String(l)));
  assert(bad.length === 0, `non-Arabic labels: ${bad.join(', ')}`);
});

s.check('SentenceBox .lec-roll-peek effective contrast >=4.5:1 in light mode', () => {
  const m = /\.lec-roll-peek\{[^}]*opacity:\.(\d+)/.exec(SB);
  const opacity = m ? Number(`0.${m[1]}`) : 1;
  /* light --lec-soft vs --lec-paper = 10.28:1; opacity .72 composites toward paper */
  function oklchToSrgb(L, C, hDeg) {
    const h = hDeg * Math.PI / 180, a = C * Math.cos(h), b = C * Math.sin(h);
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const ll = l_ ** 3, mm = m_ ** 3, ss = s_ ** 3;
    return [4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss,
      -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss,
      -0.0041960863 * ll - 0.7034186147 * mm + 1.7076147010 * ss];
  }
  const cl = v => Math.max(0, Math.min(1, v));
  const lum = x => 0.2126 * cl(x[0]) + 0.7152 * cl(x[1]) + 0.0722 * cl(x[2]);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const mix = (A, B, t) => {
    let dh = B[2] - A[2]; while (dh > 180) dh -= 360; while (dh < -180) dh += 360;
    return [A[0] * t + B[0] * (1 - t), A[1] * t + B[1] * (1 - t), (A[2] + dh * (1 - t) + 360) % 360];
  };
  const paper = oklchToSrgb(...mix([1.0, 0.004, 85], [0.93, 0.05, 86], 0.74)).map(cl);
  const soft = oklchToSrgb(...mix(mix([0.18, 0.012, 75], [0.28, 0.05, 62], 0.94),
    mix([1.0, 0.004, 85], [0.93, 0.05, 86], 0.74), 0.78)).map(cl);
  const composited = soft.map((v, i) => v * opacity + paper[i] * (1 - opacity));
  const r = ratio(composited, paper);
  assert(r >= 4.5, `light-mode .lec-roll-peek effective contrast ${r.toFixed(2)}:1 < 4.5:1 in SentenceBox.jsx`);
  return true;
});

process.exitCode = s.report().fail ? 1 : 0;
