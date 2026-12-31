'use strict';
/** Isolated verification of TinyASR piece -> sentence reassembly (no live DB / PM2). */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { reassemblePieces, groupPieces, formatGroup, REASSEMBLE_DEFAULTS } = require('../src/server/tinyasr');
const { normalizeArabic, wordFingerprint, assertSameWords } = require('../src/server/crypto');

const ROOT = path.resolve(__dirname, '..');
const REAL = path.join(ROOT, 'data', 'media', '0e5a2e88-2116-4684-9837-e1af382cc57e', 'transcript.json');
const ORIGINAL36 = path.join(__dirname, 'fixtures', 'tinyasr-ar-original-36.json');
const PROBE = path.join(__dirname, 'fixtures', 'tinyasr-ar-90s-pieces.json');

function assertMonotonic(segments) {
  let prev = -1;
  for (const s of segments) {
    assert.ok(Number.isInteger(s.start_ms) && Number.isInteger(s.end_ms), 'times must be integer ms');
    assert.ok(s.start_ms >= 0 && s.end_ms >= s.start_ms, `invalid times: ${s.start_ms}-${s.end_ms}`);
    assert.ok(s.start_ms >= prev, `times not monotonic: ${s.start_ms} < ${prev}`);
    prev = s.end_ms;
  }
}
function assertSameWordsAsPieces(pieces, segments, label) {
  const raw = pieces.map(p => String(p.text || '').replace(/\n+/g, ' ').trim()).filter(Boolean).join(' ');
  const joined = segments.map(s => s.text).join(' ');
  const fpRaw = wordFingerprint(raw);
  const fpOut = wordFingerprint(joined);
  assert.equal(fpOut.hash, fpRaw.hash, `${label}: word sequence changed (${fpRaw.count} vs ${fpOut.count})`);
  assert.equal(fpOut.count, fpRaw.count, `${label}: word count changed`);
  const guard = assertSameWords(raw, joined);
  assert.ok(guard.ok, `${label}: ${guard.reason}`);
  assert.ok(!/\s+[،.؟!؛:]/.test(joined), `${label}: space before punctuation`);
  assert.ok(!/\s{2,}/.test(joined), `${label}: repeated spaces`);
}

(async () => {
  console.log('Defaults:', REASSEMBLE_DEFAULTS);
  assert.equal(REASSEMBLE_DEFAULTS.gapMs, 3000);
  assert.equal(REASSEMBLE_DEFAULTS.maxMs, 30000);
  assert.equal(REASSEMBLE_DEFAULTS.maxWords, 60);
  assert.equal(REASSEMBLE_DEFAULTS.minSoftWords, 8);

  /* 1. Real lecture (pre-backfill snapshot): 36 word/piece units -> 2 coherent sentences. */
  assert.ok(fs.existsSync(ORIGINAL36), `missing fixture: ${ORIGINAL36}`);
  const doc = JSON.parse(fs.readFileSync(ORIGINAL36, 'utf8'));
  const pieces = doc.segments.map(s => ({ start: s.start_ms / 1000, end: s.end_ms / 1000, text: s.text }));
  assert.equal(pieces.length, 36, 'expected 36 real pieces');
  assert.ok(fs.existsSync(REAL), `missing real transcript: ${REAL}`);
  const sentences = reassemblePieces(pieces);
  assert.equal(sentences.length, 2, `expected 2 sentences, got ${sentences.length}`);
  assertMonotonic(sentences);
  assertSameWordsAsPieces(pieces, sentences, 'real lecture');
  assert.equal(sentences[0].start_ms, 1440);
  assert.equal(sentences[0].end_ms, 15400);
  assert.equal(sentences[1].start_ms, 17240);
  assert.equal(sentences[1].end_ms, 29680);
  console.log('1. Real transcript 36 pieces -> 2 sentences, exact word-sequence equality, monotonic times');
  sentences.forEach((s, i) => console.log(`   [${i}] ${s.start_ms}-${s.end_ms}ms  ${s.text}`));

  /* Verify normalization is stable on the real output too. */
  assert.ok(normalizeArabic(sentences[0].text).includes('المحبوب'));
  assert.ok(normalizeArabic(sentences[1].text).includes('العلماء'));

  /* 2. Synthetic: no punctuation, gap boundary only. */
  const gapPieces = [
    { start: 0, end: 0.5, text: 'الحمد' },
    { start: 0.6, end: 1.1, text: 'لله' },
    { start: 1.2, end: 2.0, text: 'رب' },
    { start: 3.0, end: 3.8, text: 'العالمين' }, // gap 1000ms: still same sentence
    { start: 5.5, end: 6.0, text: 'ثم' },      // gap 1700ms < 3000: still same sentence
    { start: 6.2, end: 6.8, text: 'قال' },
    { start: 10.2, end: 10.8, text: 'بعد' },   // gap 3400ms >= 3000: split
    { start: 11.0, end: 11.4, text: 'ذلك' },
  ];
  const gapOut = reassemblePieces(gapPieces);
  assert.equal(gapOut.length, 2);
  assert.deepEqual(gapOut.map(s => s.text), ['الحمد لله رب العالمين ثم قال', 'بعد ذلك']);
  assert.equal(gapOut[0].start_ms, 0);
  assert.equal(gapOut[0].end_ms, 6800);
  assert.equal(gapOut[1].start_ms, 10200);
  assert.equal(gapOut[1].end_ms, 11400);
  assertMonotonic(gapOut);
  assertSameWordsAsPieces(gapPieces, gapOut, 'gap boundary');
  console.log('2. Gap boundary (1700ms keeps, 3400ms splits) ok');

  /* 3. Synthetic: punctuation splits even with zero gap; no space before punctuation. */
  const punctPieces = [
    { start: 0, end: 0.4, text: ' هذا ' },
    { start: 0.4, end: 0.8, text: 'أجمع' },
    { start: 0.9, end: 1.2, text: 'تعريف' },
    { start: 1.2, end: 1.4, text: 'في' },
    { start: 1.4, end: 1.8, text: 'نظري،' },
    { start: 1.8, end: 2.1, text: 'وقد' },
    { start: 2.1, end: 2.4, text: 'اختلف' },
    { start: 2.5, end: 2.9, text: 'العلماء.' },
    { start: 2.9, end: 3.2, text: 'قال' },
    { start: 3.2, end: 3.6, text: 'أحمد!' },
    { start: 3.7, end: 4.0, text: 'وبعد' },
    { start: 4.1, end: 4.5, text: 'ذلك؟' },
    { start: 4.6, end: 5.0, text: 'نعم' },
  ];
  const punctOut = reassemblePieces(punctPieces);
  assert.equal(punctOut.length, 4);
  assert.deepEqual(punctOut.map(s => s.text), [
    'هذا أجمع تعريف في نظري، وقد اختلف العلماء.',
    'قال أحمد!',
    'وبعد ذلك؟',
    'نعم',
  ]);
  assertMonotonic(punctOut);
  assertSameWordsAsPieces(punctPieces, punctOut, 'punctuation');
  console.log('3. Punctuation [.؟!] split + punctuation spacing ok');

  /* 4. Synthetic: long run-on split by maxMs and maxWords (no punctuation, no gaps). */
  const runOn = [];
  for (let i = 0; i < 100; i++) runOn.push({ start: i * 0.4, end: i * 0.4 + 0.35, text: `كلمة${i}` });
  const runOut = reassemblePieces(runOn);
  assert.ok(runOut.length >= 2);
  assertMonotonic(runOut);
  assertSameWordsAsPieces(runOn, runOut, 'long run-on');
  for (const s of runOut) {
    assert.ok(s.end_ms - s.start_ms <= 30000 + 400, 'span exceeded maxMs');
    assert.ok(wordFingerprint(s.text).count <= 60, 'word count exceeded maxWords');
  }
  const shortOpts = reassemblePieces(runOn.slice(0, 10), { gapMs: 99999, maxMs: 2000, maxWords: 999 });
  assert.ok(shortOpts.length >= 2, 'maxMs split did not trigger');
  const wordCap = reassemblePieces(runOn.slice(0, 10), { gapMs: 99999, maxMs: 99999, maxWords: 4 });
  assert.ok(wordCap.length >= 2 && wordCap.every(s => wordFingerprint(s.text).count <= 4), 'maxWords split did not trigger');
  /* Clause-aware cap: prefers [،:] boundary over cutting mid-clause. */
  const clauseRun = [];
  for (let i = 0; i < 12; i++) clauseRun.push({ start: i * 0.4, end: i * 0.4 + 0.3, text: `كلمة${i}` });
  clauseRun[8].text = 'كلمة8،';
  const clauseOut = reassemblePieces(clauseRun, { gapMs: 99999, maxMs: 99999, maxWords: 10, minSoftWords: 5 });
  assert.equal(clauseOut.length, 2, 'clause-aware split expected 2');
  assert.ok(clauseOut[0].text.endsWith('كلمة8،'), 'split did not land on clause boundary');
  assertSameWordsAsPieces(clauseRun, clauseOut, 'clause cap');
  console.log(`4. Long run-on + clause-aware maxMs/maxWords ok (100 pieces -> ${runOut.length} sentences)`);

  /* 5. Batch carry-over: a sentence spanning two 90s batches stays whole. */
  const spanPieces = [];
  for (let i = 0; i < 12; i++) spanPieces.push({ start: 88 + i * 0.4, end: 88 + i * 0.4 + 0.3, text: `جزء${i}` });
  spanPieces.push({ start: 96, end: 96.4, text: 'أخير.' }); // 3.3s genuine pause
  const b1 = spanPieces.filter(p => p.start < 90);
  const b2 = spanPieces.filter(p => p.start >= 90);
  const g1 = groupPieces(b1);
  const carry = g1.pop();
  const emitted1 = g1.map(formatGroup);
  const emitted2 = groupPieces(carry.concat(b2)).map(formatGroup);
  const carriedAll = [...emitted1, ...emitted2];
  assert.equal(carriedAll.length, 2, 'sentence spanning batch boundary was cut');
  assertSameWordsAsPieces(spanPieces, carriedAll, 'batch carry-over');
  assert.equal(carriedAll[0].start_ms, 88000);
  assert.equal(carriedAll[0].end_ms, 92700);
  assert.equal(wordFingerprint(carriedAll[0].text).count, 12, 'cross-batch sentence lost words');
  assert.equal(carriedAll[1].start_ms, 96000);
  assert.equal(carriedAll[1].end_ms, 96400);
  console.log('5. Batch boundary carry-over preserves sentence and word order ok');

  /* 6. Real 90 s TinyASR word-piece probe: punctuation-led, 104 pieces -> 6 sentences. */
  assert.ok(fs.existsSync(PROBE), `missing real probe: ${PROBE}`);
  const probePieces = JSON.parse(fs.readFileSync(PROBE, 'utf8')).segments;
  assert.equal(probePieces.length, 104, 'expected 104 real word-pieces');
  const probeOut = reassemblePieces(probePieces);
  assert.equal(probeOut.length, 6, `expected 6 sentences, got ${probeOut.length}`);
  assertMonotonic(probeOut);
  assertSameWordsAsPieces(probePieces, probeOut, 'real 90s probe');
  assert.ok(probeOut.filter(s => /[.؟!]$/.test(s.text)).length >= 5, 'terminal punctuation lost');
  console.log('6. Real 90 s probe: 104 word-pieces -> 6 coherent sentences, exact word fidelity');
  probeOut.forEach((s, i) => console.log(`   [${i}] ${(s.start_ms / 1000).toFixed(2)}-${(s.end_ms / 1000).toFixed(2)}  ${s.text}`));

  /* 7. Syntax checks on touched server files + JSX parse on Sheets.jsx via esbuild. */
  for (const f of ['src/server/tinyasr.js', 'src/server/pipeline.js', 'src/server/index.js', 'src/server/db.js']) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, f)], { stdio: 'pipe' });
  }
  const esbuild = require(path.join(ROOT, 'src/client/node_modules/esbuild'));
  esbuild.transformSync(fs.readFileSync(path.join(ROOT, 'src/client/src/components/Sheets.jsx'), 'utf8'), {
    loader: 'jsx', sourcefile: 'Sheets.jsx',
  });
  console.log('7. node --check (4 server files) + esbuild JSX parse (Sheets.jsx) ok');
  console.log('ALL REASSEMBLY CHECKS PASSED');
})().catch(e => { console.error('REASSEMBLY TEST FAILED:', e); process.exitCode = 1; });
