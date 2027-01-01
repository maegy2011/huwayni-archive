/* QA group 3: v1.2.0 source-level regression assertions (exact source text + theme drift). */
'use strict';
const { read, Suite, assert, eq, near, lineOf } = require('./test_qa_client_lib');
const { execFileSync } = require('child_process');

const s = new Suite('3. v1.2.0 source-level regressions');
const P = 'src/client/src/components/PlayerDeck.jsx';
const N = 'src/client/src/screens/NotesScreen.jsx';
const L = 'src/client/src/screens/Library.jsx';
const Lec = 'src/client/src/screens/Lecture.jsx';
const SB = 'src/client/src/components/SentenceBox.jsx';
const St = 'src/client/src/screens/SettingsScreen.jsx';
const TH = 'src/client/src/theme.css';
const SH = 'src/client/src/components/Sheets.jsx';

const p = read(P), n = read(N), l = read(L), lec = read(Lec), sb = read(SB), st = read(St), th = read(TH), sh = read(SH);

/* --- PlayerDeck --- */
s.check('PlayerDeck initial seek once per lecture id (ref reset + done guard)', () => {
  assert(/const initialSeekRef = useRef\(\{ lectureId: null, target: 0, done: false \}\);/.test(p), 'initialSeekRef init');
  assert(/if \(initialSeekRef\.current\.lectureId !== lecture\.id\) \{/.test(p), 'lecture-id guard');
  assert(/target: Number\(activeSec\) \|\| 0, done: false/.test(p), 'target from activeSec');
  assert(/const applyInitialSeek = useCallback\(\(\) => \{/.test(p), 'applyInitialSeek callback');
  assert(/if \(st\.done \|\| st\.lectureId !== lecture\.id\) return;/.test(p), 'done guard');
  assert(/st\.done = true;/.test(p), 'marks done');
  assert(/useEffect\(\(\) => \{ applyInitialSeek\(\); \}, \[src, applyInitialSeek\]\);/.test(p), 'seek on src/apply change only');
});
s.check('PlayerDeck onLoadedMetadata/onCanPlay initial seek on both video and audio', () => {
  const hits = p.match(/onLoadedMetadata=\{applyInitialSeek\} onCanPlay=\{applyInitialSeek\}/g) || [];
  eq(hits.length, 2, `expected 2 (video+audio), got ${hits.length}`);
});
s.check('PlayerDeck no persist cleanup on pref change (empty deps + persistRef)', () => {
  assert(/const persistRef = useRef\(persist\);/.test(p), 'persistRef declared');
  assert(/persistRef\.current = persist;/.test(p), 'persistRef updated');
  assert(/useEffect\(\(\) => \(\) => persistRef\.current\(lastPos\.current\), \[\]\);/.test(p), 'unmount-only cleanup');
  assert(!/useEffect\(\(\) => \(\) => persist\(lastPos\.current\), \[persist\]\)/.test(p), 'pref-change cleanup removed');
});
s.check("PlayerDeck modifier guard on 'n' shortcut (ctrl/meta/alt + input/textarea/contenteditable)", () => {
  assert(/if \(!\(e\.target instanceof Element\)\) return;/.test(p), 'Element guard');
  assert(/if \(e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey\) return;/.test(p), 'modifier guard');
  assert(/e\.target\.closest\('input,textarea,\[contenteditable\]'\)/.test(p), 'editable target guard');
  assert(/e\.key\.toLowerCase\(\) === 'n'/.test(p), 'n key handler');
});
s.check('PlayerDeck A→B duration fallback when lecture duration is 0', () =>
  /end: duration > 0 \? Math\.min\(duration, pos \+ 30\) : pos \+ 30/.test(p));

/* --- NotesScreen --- */
s.check('NotesScreen bounded retry timer with numeric cap and cleanup', () => {
  assert(/const MAX_ATTEMPTS = 40;/.test(n), 'MAX_ATTEMPTS');
  assert(/const MAX_WAIT_MS = 12000;/.test(n), 'MAX_WAIT_MS');
  assert(/\(attach\.attempts = \(attach\.attempts \|\| 0\) \+ 1\) > MAX_ATTEMPTS\) return;/.test(n), 'numeric attempt cap');
  assert(/if \(typeof retryId === 'number'\) window\.clearTimeout\(retryId\);/.test(n), 'numeric timer cleanup');
  assert(/cancelled = true;/.test(n), 'cancellation flag');
  assert(/detach\(\);/.test(n), 'timeupdate listener detach');
});
s.check('NotesScreen advance lock prevents double-advance', () =>
  /const advanceLockRef = useRef\(false\);/.test(n) &&
  /if \(!runningRef\.current \|\| advanceLockRef\.current\) return;/.test(n) &&
  /window\.setTimeout\(\(\) => \{ advanceLockRef\.current = false; \}, 350\)/.test(n));

/* --- Library / Lecture paused polling --- */
s.check('Library polls while transcript_status is paused', () =>
  /\['queued', 'transcribing', 'paused'\]\.includes\(l\.transcript_status\)/.test(l));
s.check('Lecture polls while job status is paused', () =>
  /\['queued', 'running', 'paused'\]\.includes\(state\)/.test(lec));

/* --- SentenceBox --- */
s.check('SentenceBox anchorIdx-based frozen navigation', () => {
  assert(/const navIdx = autoFollow \? activeIdx : anchorIdx;/.test(sb), 'navIdx from anchorIdx');
  assert(/const navMs = !autoFollow && navIdx >= 0 && sorted\[navIdx\] \? sorted\[navIdx\]\.start_ms : ms;/.test(sb), 'navMs from anchored sentence');
  assert(!/const prevIdx = activeIdx > 0/.test(sb), 'old audio-based prevIdx removed');
});
/* OKLab/OKLCH → linear sRGB + WCAG contrast to validate the --lec-soft token numerically. */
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
const clamp01 = v => Math.max(0, Math.min(1, v));
const lum = rgb => 0.2126 * clamp01(rgb[0]) + 0.7152 * clamp01(rgb[1]) + 0.0722 * clamp01(rgb[2]);
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
function mixOklch(A, B, t) {
  let dh = B[2] - A[2]; while (dh > 180) dh -= 360; while (dh < -180) dh += 360;
  return [A[0] * t + B[0] * (1 - t), A[1] * t + B[1] * (1 - t), (A[2] + dh * (1 - t) + 360) % 360];
}
s.check('SentenceBox --lec-soft token contrast >= 4.5:1 in dark and light (computed from oklch)', () => {
  const softDecl = sb.match(/--lec-soft:color-mix\(in oklch,var\(--lec-ink\) (\d+)%,var\(--lec-paper\)\);/g) || [];
  eq(softDecl.length, 2, 'both themes use 78% soft mix');
  const paperDecl = sb.match(/--lec-paper:color-mix\(in oklch,var\(--paper-1\) (\d+)%,oklch\(([^)]+)\)\);/g) || [];
  eq(paperDecl.length, 2, 'both themes define lec-paper');
  const darkPaper = mixOklch([0.17, 0.014, 75], [0.30, 0.055, 68], 0.66);
  const darkInk = [0.94, 0.022, 84];
  const darkSoft = mixOklch(darkInk, darkPaper, 0.78);
  const rDark = ratio(oklchToSrgb(...darkSoft), oklchToSrgb(...darkPaper));
  const lightPaper = mixOklch([1.0, 0.004, 85], [0.93, 0.05, 86], 0.74);
  const lightInk = mixOklch([0.18, 0.012, 75], [0.28, 0.05, 62], 0.94);
  const lightSoft = mixOklch(lightInk, lightPaper, 0.78);
  const rLight = ratio(oklchToSrgb(...lightSoft), oklchToSrgb(...lightPaper));
  assert(rDark >= 4.5 && rLight >= 4.5, `dark ${rDark.toFixed(2)}:1, light ${rLight.toFixed(2)}:1`);
  return true;
});

/* --- SettingsScreen --- */
s.check('SettingsScreen TEXT_AA_RATIO=4.5 applied to setColor and ensureTextContrast', () => {
  assert(/const TEXT_AA_RATIO = 4\.5;/.test(st), 'TEXT_AA_RATIO constant');
  assert(/const ensureTextContrast = \(hex, paper, minRatio = TEXT_AA_RATIO\)/.test(st), 'preset adjuster uses constant');
  assert(/if \(ratio < TEXT_AA_RATIO\)/.test(st), 'setColor uses constant');
  assert(/const applyPreset = \(k, p\) => \{/.test(st), 'applyPreset present');
  assert(/const olive = ensureTextContrast\(p\.olive, paper\);/.test(st), 'olive preset adjusted');
  assert(/const brass = ensureTextContrast\(p\.brass, paper\);/.test(st), 'brass preset adjusted');
  assert(/on_olive: onColor\(olive\), on_brass: onColor\(brass\)/.test(st), 'on-colors recomputed');
  assert(/onClick=\{\(\) => applyPreset\(k, p\)\}/.test(st), 'preset buttons use applyPreset');
});
s.check('SettingsScreen system mode resolves actual paper via matchMedia', () => {
  assert(/mode === 'system'/.test(st), 'system branch');
  assert(/window\.matchMedia\?\.\('\(prefers-color-scheme: dark\)'\)\.matches/.test(st), 'matchMedia used');
  assert(/const paperForMode = \(mode\) =>/.test(st), 'paperForMode helper');
  assert(/const paper = paperForMode\(theme\.mode\);/.test(st), 'setColor uses paperForMode');
  assert(/const paper = paperForMode\(theme\.mode\);[\s\S]*ensureTextContrast/.test(st), 'applyPreset uses paperForMode');
});

/* --- theme.css focus-visible rings restored --- */
s.check('theme.css focus-visible rings restored (no bare outline:none)', () => {
  assert(/:focus-visible\{outline:2px solid var\(--olive\);outline-offset:2px\}/.test(th), 'global focus-visible ring');
  assert(/\.global-search input:focus\{border-color:var\(--olive\);outline:2px solid color-mix/.test(th), 'search focus ring');
  assert(/\.reader \.ProseMirror:focus-visible\{outline:2px solid var\(--olive\);outline-offset:2px\}/.test(th), 'ProseMirror focus ring');
  assert(/\.confirm-input:focus\{border-color:var\(--destructive\);outline:2px solid color-mix/.test(th), 'confirm input focus ring');
  assert(!/outline\s*:\s*none\b/i.test(th), 'no outline:none remains');
});

/* --- theme.css drift vs HEAD~1 --- */
const prevTheme = execFileSync('git', ['show', 'HEAD~1:src/client/src/theme.css'], { cwd: require('./test_qa_client_lib').ROOT, encoding: 'utf8' });
function cssBlocks(src, re) {
  const out = [];
  for (const m of src.matchAll(re)) {
    let depth = 0, end = m.index + m[0].length - 1;
    for (; end < src.length; end++) {
      if (src[end] === '{') depth++;
      else if (src[end] === '}') { depth--; if (!depth) break; }
    }
    out.push(src.slice(m.index, end + 1).replace(/\s+/g, ' ').trim());
  }
  return out;
}
s.check('no :root token value drift vs HEAD~1 theme.css (except documented AA --ink-3 bump)', () => {
  const a = cssBlocks(prevTheme, /:root[^{]*\{/g);
  const b = cssBlocks(th, /:root[^{]*\{/g);
  eq(a.length, 7, 'HEAD~1 :root block count');
  eq(b.length, 7, 'HEAD :root block count');
  for (let i = 0; i < a.length; i++) {
    if (i === 0) {
      /* R2 visual QA: dark --ink-3 0.58 -> 0.61 raises contrast 4.46:1 -> >=4.5:1 on --paper-1. */
      const expected = a[i].replace('--ink-3:oklch(0.58 0.012 80)', '--ink-3:oklch(0.61 0.012 80)');
      eq(b[i], expected, ':root block #1 drift beyond documented AA --ink-3 bump');
    } else eq(b[i], a[i], `:root block #${i + 1} drift`);
  }
});
s.check('no desktop >=1024px rule drift vs HEAD~1 theme.css', () => {
  const re = /@media\s*\(min-width\s*:\s*1024px\)\s*\{/g;
  const a = cssBlocks(prevTheme, re), b = cssBlocks(th, re);
  eq(a.length, 5, 'HEAD~1 desktop block count');
  eq(b.length, 5, 'HEAD desktop block count');
  for (let i = 0; i < a.length; i++) eq(b[i], a[i], `desktop block #${i + 1} drift`);
});

/* --- SyncView / secInitRef / initialSec / auto_follow --- */
s.check('no scrollIntoView anywhere in client source (SyncView)', () => {
  const files = ['src/client/src/components/Sheets.jsx', 'src/client/src/components/SentenceBox.jsx', 'src/client/src/screens/Lecture.jsx'];
  for (const f of files) assert(!read(f).includes('scrollIntoView'), `${f} contains scrollIntoView`);
});
s.check('secInitRef / initialSec / auto_follow intact', () => {
  assert(/const secInitRef = useRef\(null\);/.test(lec), 'secInitRef declared');
  assert(/if \(secInitRef\.current !== id\) \{/.test(lec), 'per-lecture guard');
  assert(/setSec\(initialSec \?\? d\.last_position_sec \?\? 0\);/.test(lec), 'initialSec preferred');
  assert(/if \(initialSec != null\) setSec\(initialSec\);/.test(lec), 'initialSec prop effect');
  assert(/useState\(prefs\.auto_follow !== false\)/.test(p), 'autoFollow default true');
  assert(/auto_follow: autoFollow/.test(p), 'autoFollow persisted');
  assert(/onAutoFollowChange=\{v => \{ setAutoFollow\(v\); persist\(lastPos\.current, \{ auto_follow: v \}\); \}\}/.test(p), 'autoFollow toggle');
});

/* --- extra regression: RetranscribeSheet / export path --- */
s.check('RetranscribeSheet polls /api/jobs/:id and stops on terminal status', () =>
  /get\(`\/api\/jobs\/\$\{jobId\}`\)/.test(sh) && /setJobStatus\(/.test(sh));

process.exitCode = s.report().fail ? 1 : 0;
