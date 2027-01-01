/* QA R2 — deterministic seeded property/fuzz suite for real client pure modules.
 * Run: NODE_OPTIONS=--max-old-space-size=32 node scripts/test_qa_r2_fuzz_pure.js
 * Bundles actual ES modules with the repo's local esbuild (no new npm deps). */
'use strict';
const {
  mulberry32, rnd, rndInt, pick, group, check, skip, printGroup,
} = require('./test_qa_r2_fuzz_common');
const { bundleModule } = require('./test_qa_client_lib');

const utils = bundleModule('src/client/src/utils.js').exports;
const jobs = bundleModule('src/client/src/jobStatus.js').exports;
const {
  mergeRetranscribedSegments, contrastRatio, hexToRgb, onColor,
  hms, shortTime, toHindiDigits,
} = utils;
const { orderQueue, filterJobs, normAr } = jobs;

const GROUPS = {
  merge: group('1A. mergeRetranscribedSegments properties (200 seeds)'),
  queue: group('1B. filterJobs / orderQueue / normAr properties (200 seeds)'),
  color: group('1C. contrastRatio / onColor / hexToRgb properties (500 seeds)'),
  time: group('1D. hms / shortTime / toHindiDigits boundaries'),
};
const REPRO = {
  merge: 'src/client/src/utils.js:12 (mergeRetranscribedSegments)',
  queue: 'src/client/src/jobStatus.js:57 (orderQueue), :77 (filterJobs), :67 (normAr)',
  color: 'src/client/src/utils.js:35 (contrastRatio), :39 (hexToRgb), :44 (onColor)',
  time: 'src/client/src/utils.js:1 (toHindiDigits), :2 (hms), :6 (shortTime)',
};
const allFinite = arr => arr.every(v => Number.isFinite(v));

/* ---------- 1A: mergeRetranscribedSegments ---------- */
for (let seed = 1; seed <= 200; seed++) {
  const r = mulberry32(0x4D455247 ^ seed);
  const count = rndInt(r, 3, 18);
  const oldSegments = [];
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    cursor += rndInt(r, 0, 40);
    const start = cursor;
    const end = start + rndInt(r, 50, 900);
    oldSegments.push({ idx: i, start_ms: start, end_ms: end, text: `OLD_${i}_الشيخ_${rndInt(r, 1, 999)}` });
    cursor = end;
  }
  const timeline = cursor;
  const startMs = rndInt(r, 0, timeline);
  const bounded = r() > 0.35;
  const endMs = bounded ? rndInt(r, startMs, timeline + 300) : null;
  const targetEnd = endMs === null ? timeline + 300 : Math.max(startMs, endMs);
  const proposal = [];
  let pc = startMs;
  const pn = rndInt(r, 0, 5);
  for (let j = 0; j < pn; j++) {
    pc += rndInt(r, 0, Math.max(1, Math.floor((targetEnd - pc) / (pn - j + 1))));
    const end = pc + rndInt(r, 1, Math.max(1, Math.floor((targetEnd - pc) / (pn - j))));
    if (end > targetEnd) break;
    proposal.push({ start_ms: pc, end_ms: end, text: `NEW_${seed}_${j}_تصحيح` });
    pc = end;
  }
  check(GROUPS.merge, seed, `merge(seed=${seed}, start=${startMs}, end=${endMs}, old=${oldSegments.length}, prop=${proposal.length})`, () => {
    const out = mergeRetranscribedSegments(oldSegments, proposal, startMs, endMs);
    if (!Array.isArray(out)) throw new Error(`non-array output; suspected ${REPRO.merge}`);
    for (let i = 0; i < out.length; i++) {
      const s = out[i];
      if (!allFinite([s.start_ms, s.end_ms, s.idx])) throw new Error(`NaN/non-finite at ${i}: ${JSON.stringify(s)}; suspected ${REPRO.merge}`);
      if (s.idx !== i) throw new Error(`idx not contiguous at ${i}: got ${s.idx}; suspected ${REPRO.merge}`);
      if (!(s.end_ms > s.start_ms)) throw new Error(`end_ms <= start_ms at ${i}: ${s.start_ms}..${s.end_ms}; suspected ${REPRO.merge}`);
      if (i > 0 && out[i - 1].start_ms > s.start_ms) throw new Error(`not sorted at ${i}; suspected ${REPRO.merge}`);
      if (i > 0 && out[i - 1].end_ms > s.start_ms) throw new Error(`overlap at ${i}: prev end ${out[i - 1].end_ms} > start ${s.start_ms}; suspected ${REPRO.merge}`);
    }
    const texts = new Set(out.map(s => s.text));
    const expectedTargetStart = Math.max(0, Math.round(startMs));
    const expectedTargetEnd = endMs === null ? null : Math.max(expectedTargetStart, Math.round(endMs));
    const tuples = new Set(out.map(s => `${s.start_ms}|${s.end_ms}|${s.text}`));
    for (const s of oldSegments) {
      const a = Math.round(s.start_ms), b = Math.round(s.end_ms);
      if (b <= expectedTargetStart) {
        if (!tuples.has(`${a}|${b}|${s.text}`)) throw new Error(`dropped non-target before segment ${s.text}; suspected ${REPRO.merge}`);
      }
      if (expectedTargetEnd !== null && a >= expectedTargetEnd) {
        if (!tuples.has(`${a}|${b}|${s.text}`)) throw new Error(`dropped non-target after segment ${s.text}; suspected ${REPRO.merge}`);
      }
    }
    for (const p of proposal) {
      if (!texts.has(p.text)) throw new Error(`dropped proposal segment ${p.text}; suspected ${REPRO.merge}`);
    }
  });
}

/* ---------- 1B: filterJobs / orderQueue / normAr ---------- */
const STATUSES = ['queued', 'running', 'paused', 'done', 'error', 'cancelled'];
const KINDS = ['transcribe', 'retranscribe'];
const TIMES = ['2026-12-30T01:00:00Z', '2026-12-30T02:00:00Z', '2026-12-30T03:00:00Z',
  '2026-12-30T04:00:00Z', '2026-12-30T05:00:00Z', '2026-12-30T06:00:00Z'];
const TITLES = ['الإيمان', 'أُصُولُ الفِقْهِ', 'الرسالة', 'محاضرة التفسير', 'سيرة الشيخ', 'الحديث', 'علم الأصول'];
const rankOf = j => (j.status === 'running' ? 0 : j.status === 'queued' ? 1 : 2);

for (let seed = 1; seed <= 200; seed++) {
  const r = mulberry32(0x4A4F4253 ^ seed);
  const n = rndInt(r, 0, 22);
  const arr = [];
  for (let i = 0; i < n; i++) {
    arr.push({
      id: `j${seed}_${i}`,
      status: pick(r, STATUSES),
      kind: pick(r, KINDS),
      created_at: pick(r, TIMES),
      progress: rndInt(r, 0, 100),
      lecture_title: pick(r, TITLES),
      message: r() > 0.6 ? `batch (${rndInt(r, 1, 9)}/${rndInt(r, 1, 9)}) 10–20s` : `${rndInt(r, 1, 50)} sentences`,
      error: r() > 0.8 ? 'انقطع الاتصال' : '',
    });
  }
  check(GROUPS.queue, seed, `orderQueue + normAr idempotence (seed=${seed}, n=${n})`, () => {
    const out = orderQueue(arr);
    if (out.length !== arr.length) throw new Error(`orderQueue changed length; suspected ${REPRO.queue}`);
    const inIds = new Set(arr.map(j => j.id)), outIds = new Set(out.map(j => j.id));
    if (outIds.size !== out.length || [...outIds].some(id => !inIds.has(id))) throw new Error(`orderQueue not a permutation; suspected ${REPRO.queue}`);
    for (let i = 1; i < out.length; i++) {
      const a = out[i - 1], b = out[i];
      if (rankOf(a) > rankOf(b)) throw new Error(`rank order violated at ${i}; suspected ${REPRO.queue}`);
      if (rankOf(a) === rankOf(b) && rankOf(a) === 1 && a.created_at > b.created_at)
        throw new Error(`queued FIFO violated at ${i}; suspected ${REPRO.queue}`);
      if (rankOf(a) === rankOf(b) && rankOf(a) === 2 && a.created_at < b.created_at)
        throw new Error(`finished newest-first violated at ${i}; suspected ${REPRO.queue}`);
    }
    const sample = `${pick(r, TITLES)}\u064E\u0651 \u0623\u0625\u0622\u0649\u0629   \u0627\u0644\u0639\u0644\u0645`;
    const once = normAr(sample), twice = normAr(once);
    if (once !== twice) throw new Error(`normAr not idempotent on ${JSON.stringify(sample)}: ${JSON.stringify(once)} vs ${JSON.stringify(twice)}; suspected ${REPRO.queue}`);
    if (/[\u064B-\u065F\u0670أإآٱىة]/.test(once)) throw new Error(`normAr left unnormalized char: ${JSON.stringify(once)}; suspected ${REPRO.queue}`);
  });

  const status = pick(r, ['all', 'active', ...STATUSES]);
  const kind = pick(r, ['all', ...KINDS]);
  const sort = pick(r, ['queue', 'newest', 'oldest', 'progress', 'title']);
  const q = pick(r, ['', 'ايمان', 'الأُصُول', 'الرساله', 'batch', 'j0', 'محاضرة', 'nonexistent']);
  check(GROUPS.queue, seed, `filterJobs properties (seed=${seed}, status=${status}, kind=${kind}, sort=${sort}, q=${q})`, () => {
    const needle = normAr(q);
    const expected = arr.filter(j => {
      if (status === 'active' ? !['queued', 'running', 'paused'].includes(j.status) : status !== 'all' && j.status !== status) return false;
      if (kind !== 'all' && j.kind !== kind) return false;
      if (needle) {
        const hay = normAr([j.lecture_title, j.message, jobs.formatJobMessage(j), j.error,
          jobs.KIND_LABELS[j.kind], jobs.JOB_LABELS[j.status], j.id].filter(Boolean).join(' '));
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    const out = filterJobs(arr, { status, kind, q, sort });
    const ids = out.map(j => j.id);
    if (ids.length !== expected.length || new Set(ids).size !== ids.length ||
        [...ids].some(id => !expected.some(j => j.id === id)))
      throw new Error(`filterJobs subset/membership mismatch (got ${ids.length}, want ${expected.length}); suspected ${REPRO.queue}`);
    const byQ = filterJobs(arr, { status, kind, q: normAr(q), sort });
    if (JSON.stringify(ids) !== JSON.stringify(byQ.map(j => j.id)))
      throw new Error(`Arabic-normalized query invariance broken; suspected ${REPRO.queue}`);
    for (let i = 1; i < out.length; i++) {
      const a = out[i - 1], b = out[i];
      if (sort === 'newest' && String(a.created_at || '') < String(b.created_at || ''))
        throw new Error(`newest ordering violated at ${i}; suspected ${REPRO.queue}`);
      if (sort === 'oldest' && String(a.created_at || '') > String(b.created_at || ''))
        throw new Error(`oldest ordering violated at ${i}; suspected ${REPRO.queue}`);
      if (sort === 'progress' && (a.progress || 0) < (b.progress || 0))
        throw new Error(`progress ordering violated at ${i}; suspected ${REPRO.queue}`);
      if (sort === 'title' && normAr(a.lecture_title).localeCompare(normAr(b.lecture_title), 'ar') > 0)
        throw new Error(`title ordering violated at ${i}; suspected ${REPRO.queue}`);
      if (sort === 'queue' && JSON.stringify(orderQueue(out).map(j => j.id)) !== JSON.stringify(ids))
        throw new Error(`queue ordering violated; suspected ${REPRO.queue}`);
    }
  });
}

/* ---------- 1C: color contrast properties ---------- */
const hexByte = r => rndInt(r, 0, 255).toString(16).padStart(2, '0');
const DARK = [18, 17, 14], LIGHT = [250, 248, 243];
for (let seed = 1; seed <= 500; seed++) {
  const r = mulberry32(0x434F4C4F ^ seed);
  const hex = (r() > 0.5 ? '#' : '') + hexByte(r) + hexByte(r) + hexByte(r);
  check(GROUPS.color, seed, `color properties (seed=${seed}, hex=${hex})`, () => {
    const rgb = hexToRgb(hex);
    if (!rgb || rgb.length !== 3 || rgb.some(v => !Number.isInteger(v) || v < 0 || v > 255))
      throw new Error(`hexToRgb failed on ${hex}: ${JSON.stringify(rgb)}; suspected ${REPRO.color}`);
    const back = rgb.map(v => v.toString(16).padStart(2, '0')).join('');
    if (back !== hex.replace(/^#/, '').toLowerCase())
      throw new Error(`hexToRgb round-trip failed on ${hex}: ${back}; suspected ${REPRO.color}`);
    if (hexToRgb('not-a-color') !== null || hexToRgb('#12345') !== null)
      throw new Error(`hexToRgb accepted invalid input; suspected ${REPRO.color}`);
    const ab = contrastRatio(rgb, DARK), ba = contrastRatio(DARK, rgb);
    if (Math.abs(ab - ba) > 1e-12) throw new Error(`contrastRatio not symmetric: ${ab} vs ${ba}; suspected ${REPRO.color}`);
    if (!(ab >= 1 - 1e-12)) throw new Error(`contrastRatio < 1: ${ab}; suspected ${REPRO.color}`);
    if (Math.abs(contrastRatio(rgb, rgb) - 1) > 1e-12) throw new Error(`contrastRatio(a,a) != 1; suspected ${REPRO.color}`);
    const fg = onColor(hex);
    if (fg !== '#12110e' && fg !== '#faf8f3') throw new Error(`onColor returned ${fg}; suspected ${REPRO.color}`);
    const chosen = contrastRatio(rgb, fg === '#12110e' ? DARK : LIGHT);
    const best = Math.max(contrastRatio(rgb, DARK), contrastRatio(rgb, LIGHT));
    if (chosen < best - 1e-12) throw new Error(`onColor did not pick highest contrast: ${chosen} < ${best}; suspected ${REPRO.color}`);
    if (best >= 4.5 && chosen < 4.5) throw new Error(`onColor missed >=4.5:1 where possible: ${chosen}; suspected ${REPRO.color}`);
  });
}

/* ---------- 1D: time formatting boundaries ---------- */
const BOUNDARIES = [0, 1, 59, 60, 61, 3599, 3600, 3661, 1e9, -5, -3600,
  NaN, Infinity, -Infinity, 0.5, 59.9, 3599.9, 1e15, undefined, null];
const pad2 = n => String(n).padStart(2, '0');
for (let i = 0; i < BOUNDARIES.length; i++) {
  const v = BOUNDARIES[i];
  check(GROUPS.time, 1000 + i, `time boundary ${String(v)}`, () => {
    const a = hms(v), b = shortTime(v), c = toHindiDigits(v);
    if (typeof a !== 'string' || typeof b !== 'string' || typeof c !== 'string')
      throw new Error(`non-string output; suspected ${REPRO.time}`);
    if (/[0-9]/.test(c) || toHindiDigits(c) !== c)
      throw new Error(`toHindiDigits not idempotent/complete on ${String(v)}: ${c}; suspected ${REPRO.time}`);
    if (!Number.isFinite(v) || v < 0) {
      if (/[0-9]/.test(a) || /[0-9]/.test(b)) throw new Error(`ASCII digits in non-finite/negative output; suspected ${REPRO.time}`);
      if (v === -5 || v === -3600 || v === null || v === undefined) {
        if (a !== '٠٠:٠٠:٠٠' || b !== '٠:٠٠') throw new Error(`clamp-to-zero failed: ${a} / ${b}; suspected ${REPRO.time}`);
      }
      return;
    }
    const s = Math.floor(v), hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
    if (a !== toHindiDigits(`${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`))
      throw new Error(`hms(${v}) = ${a}; suspected ${REPRO.time}`);
    if (b !== toHindiDigits(`${Math.floor(s / 60)}:${pad2(ss)}`))
      throw new Error(`shortTime(${v}) = ${b}; suspected ${REPRO.time}`);
  });
}

let totalFail = 0;
console.log('=== QA R2 FUZZ — PURE FUNCTION PROPERTIES ===');
for (const g of Object.values(GROUPS)) totalFail += printGroup(g);
const pass = Object.values(GROUPS).reduce((n, g) => n + g.pass, 0);
const skipCount = Object.values(GROUPS).reduce((n, g) => n + g.skip, 0);
console.log(`TOTAL: PASS=${pass} FAIL=${totalFail} SKIP=${skipCount}`);
process.exitCode = totalFail ? 1 : 0;
