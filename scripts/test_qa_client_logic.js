/* QA group 1: pure client logic unit tests against the real source modules. */
'use strict';
const { Suite, assert, eq, deepEq, near, bundleModule } = require('./test_qa_client_lib');

const s = new Suite('1. Pure client logic');
const js = bundleModule('src/client/src/jobStatus.js').exports;
const ut = bundleModule('src/client/src/utils.js').exports;

const JOBS = [
  { id: 'j1', status: 'running', kind: 'transcribe', lecture_title: 'الدرس الأول', message: 'batch (2/4) 120–180s', created_at: '2026-12-30T10:00:00Z', progress: 50 },
  { id: 'j2', status: 'queued', kind: 'retranscribe', lecture_title: 'بدر الدرس الثاني', message: '14 sentences, 3 batches', created_at: '2026-12-30T09:00:00Z', progress: 0 },
  { id: 'j3', status: 'paused', kind: 'transcribe', lecture_title: 'محاضرة الإيمان', message: '27 segments', created_at: '2026-12-30T08:00:00Z', progress: 25 },
  { id: 'j4', status: 'done', kind: 'transcribe', lecture_title: 'أصول الفقه', message: 'completed', created_at: '2026-12-30T07:00:00Z', progress: 100 },
  { id: 'j5', status: 'error', kind: 'retranscribe', lecture_title: 'سيرة الشيخ', message: 'crashed', error: 'انقطع الاتصال', created_at: '2026-12-30T06:00:00Z', progress: 10 },
  { id: 'j6', status: 'cancelled', kind: 'transcribe', lecture_title: 'الحديث الشريف', message: 'stopped', created_at: '2026-12-30T05:00:00Z', progress: 0 },
  { id: 'j7', status: 'running', kind: 'retranscribe', lecture_title: 'التفسير', message: 'batch (1/2)', created_at: '2026-12-30T11:00:00Z', progress: 75 },
];
const ids = arr => arr.map(j => j.id).join(',');

/* --- filterJobs: all 7 status filters --- */
s.check('filterJobs status=all returns all 7', () => eq(js.filterJobs(JOBS, { status: 'all' }).length, 7));
s.check('filterJobs status=active returns queued+running+paused', () =>
  deepEq(js.filterJobs(JOBS, { status: 'active' }).map(j => j.status).sort(), ['paused', 'queued', 'running', 'running']));
s.check('filterJobs status=queued', () => eq(ids(js.filterJobs(JOBS, { status: 'queued' })), 'j2'));
s.check('filterJobs status=paused', () => eq(ids(js.filterJobs(JOBS, { status: 'paused' })), 'j3'));
s.check('filterJobs status=done', () => eq(ids(js.filterJobs(JOBS, { status: 'done' })), 'j4'));
s.check('filterJobs status=error', () => eq(ids(js.filterJobs(JOBS, { status: 'error' })), 'j5'));
s.check('filterJobs status=cancelled', () => eq(ids(js.filterJobs(JOBS, { status: 'cancelled' })), 'j6'));
s.check('filterJobs kind + status combo', () => eq(ids(js.filterJobs(JOBS, { status: 'active', kind: 'retranscribe' })), 'j7,j2'));

/* --- filterJobs: all 5 sorts (queue + newest/oldest/progress/title) --- */
s.check('filterJobs sort=queue: running first, queued FIFO, finished newest first', () =>
  eq(ids(js.filterJobs(JOBS, { sort: 'queue' })), 'j7,j1,j2,j3,j4,j5,j6'));
s.check('filterJobs sort=newest descending created_at', () =>
  eq(ids(js.filterJobs(JOBS, { sort: 'newest' })), 'j7,j1,j2,j3,j4,j5,j6'));
s.check('filterJobs sort=oldest ascending created_at', () =>
  eq(ids(js.filterJobs(JOBS, { sort: 'oldest' })), 'j6,j5,j4,j3,j2,j1,j7'));
s.check('filterJobs sort=progress descending', () =>
  eq(ids(js.filterJobs(JOBS, { sort: 'progress' })), 'j4,j7,j1,j3,j5,j2,j6'));
s.check('filterJobs sort=title Arabic-normalized', () => {
  const out = js.filterJobs(JOBS, { sort: 'title' });
  eq(out.length, 7, 'title sort keeps all jobs');
  eq(ids(out), 'j4,j7,j6,j1,j2,j5,j3');
  eq(out[0].id, 'j4', 'أصول الفقه first');
  return true;
});

/* --- Arabic-normalized search --- */
s.check('normAr strips diacritics and unifies alef/ya/ta-marbuta', () => {
  eq(js.normAr('أَلْإِيمَانُ'), js.normAr('الإيمان'));
  eq(js.normAr('أَلْإِيمَانُ'), 'الايمان');
  eq(js.normAr('الرسالةُ'), js.normAr('الرساله'));
  eq(js.normAr('مُحَمَّدٍ'), js.normAr('محمد'));
  eq(js.normAr(' _word_  '), '_word_');
});
s.check('filterJobs q matches normalized Arabic title across alef variants', () =>
  eq(ids(js.filterJobs(JOBS, { q: 'ايمان' })), 'j3'));
s.check('filterJobs q matches diacritized query vs plain title', () =>
  eq(ids(js.filterJobs(JOBS, { q: 'الْفِقْهُ' })), 'j4'));
s.check('filterJobs q matches formatted Arabic labels/status', () =>
  eq(ids(js.filterJobs(JOBS, { q: 'جارٍ التفريغ' })), 'j7,j1'));
s.check('filterJobs q matches job id and error text', () => {
  eq(ids(js.filterJobs(JOBS, { q: 'j5' })), 'j5');
  eq(ids(js.filterJobs(JOBS, { q: 'انقطع الاتصال' })), 'j5');
});
s.check('filterJobs q miss returns empty', () => eq(js.filterJobs(JOBS, { q: 'غيرموجود' }).length, 0));
s.check('filterJobs does not mutate input array', () => {
  const snapshot = ids(JOBS);
  js.filterJobs(JOBS, { sort: 'newest' });
  return ids(JOBS) === snapshot;
});

/* --- formatJobMessage --- */
s.check('formatJobMessage batch w/ span uses Hindi digits', () =>
  eq(js.formatJobMessage(JOBS[0]), 'الدفعة ٢ من ٤ · ١٢٠–١٨٠ ث'));
s.check('formatJobMessage batch without span', () =>
  eq(js.formatJobMessage(JOBS[6]), 'الدفعة ١ من ٢'));
s.check('formatJobMessage sentences + batches', () =>
  eq(js.formatJobMessage(JOBS[1]), '١٤ جملة · ٣ دفعات'));
s.check('formatJobMessage segments', () =>
  eq(js.formatJobMessage(JOBS[2]), '٢٧ مقطعاً'));
s.check('formatJobMessage error prefers error over message', () =>
  eq(js.formatJobMessage(JOBS[4]), 'انقطع الاتصال'));
s.check('formatJobMessage error falls back to message then default', () => {
  eq(js.formatJobMessage({ status: 'error', message: 'oops' }), 'oops');
  eq(js.formatJobMessage({ status: 'error' }), 'تعذّر التفريغ');
});
s.check('formatJobMessage raw passthrough + null', () => {
  eq(js.formatJobMessage(JOBS[3]), 'completed');
  eq(js.formatJobMessage(null), '');
});

/* --- utils: hms / shortTime / toHindiDigits --- */
s.check('toHindiDigits converts all digits and preserves non-digits', () =>
  eq(ut.toHindiDigits('ab0123456789'), 'ab٠١٢٣٤٥٦٧٨٩'));
s.check('hms handles zero, hours, padding, negatives', () => {
  eq(ut.hms(0), '٠٠:٠٠:٠٠');
  eq(ut.hms(3661), '٠١:٠١:٠١');
  eq(ut.hms(-5), '٠٠:٠٠:٠٠');
  eq(ut.hms(59.9), '٠٠:٠٠:٥٩');
});
s.check('shortTime handles minutes and seconds', () => {
  eq(ut.shortTime(0), '٠:٠٠');
  eq(ut.shortTime(125), '٢:٠٥');
  eq(ut.shortTime(-3), '٠:٠٠');
});

/* --- utils: mergeRetranscribedSegments --- */
s.check('unbounded range (endMs=null) keeps earlier, drops later', () => {
  const old = [
    { start_ms: 0, end_ms: 1000, text: 'أ' },
    { start_ms: 1000, end_ms: 2000, text: 'ب' },
    { start_ms: 2000, end_ms: 3000, text: 'ج' },
  ];
  const prop = [{ start_ms: 1000, end_ms: 2200, text: 'جديد' }];
  const out = ut.mergeRetranscribedSegments(old, prop, 1000, null);
  deepEq(out.map(x => x.text), ['أ', 'جديد']);
  deepEq(out.map(x => x.idx), [0, 1]);
});
s.check('bounded range keeps earlier and later, trims overlapping edges', () => {
  const old = [
    { start_ms: 0, end_ms: 1000, text: 'before' },
    { start_ms: 800, end_ms: 1500, text: 'cross-start' },
    { start_ms: 1500, end_ms: 2500, text: 'middle' },
    { start_ms: 2200, end_ms: 3000, text: 'cross-end' },
    { start_ms: 3000, end_ms: 4000, text: 'after' },
  ];
  const prop = [{ start_ms: 1100, end_ms: 2200, text: 'NEW' }];
  const out = ut.mergeRetranscribedSegments(old, prop, 1000, 2500);
  deepEq(out.map(x => [x.start_ms, x.end_ms, x.text]), [
    [0, 1000, 'before'],
    [800, 1000, 'cross-start'],
    [1100, 2200, 'NEW'],
    [2500, 3000, 'cross-end'],
    [3000, 4000, 'after'],
  ]);
  deepEq(out.map(x => x.idx), [0, 1, 2, 3, 4]);
});
s.check('merge output sorted, idx reassigned, no overlaps or zero-length/blank', () => {
  const old = [{ start_ms: 0, end_ms: 5000, text: 'old' }];
  const prop = [
    { start_ms: 3000, end_ms: 4000, text: 'third' },
    { start_ms: 1000, end_ms: 2000, text: 'first' },
    { start_ms: 2000, end_ms: 2000, text: 'zero' },
    { start_ms: 2400, end_ms: 2600, text: '   ' },
  ];
  const out = ut.mergeRetranscribedSegments(old, prop, 900, 4500);
  for (let i = 0; i < out.length; i++) {
    eq(out[i].idx, i, 'contiguous idx');
    assert(out[i].end_ms > out[i].start_ms, 'positive span');
    assert(String(out[i].text).trim().length > 0, 'non-blank text');
    if (i > 0) assert(out[i].start_ms >= out[i - 1].end_ms, 'no overlap / ascending order');
  }
  deepEq(out.map(x => x.text), ['old', 'first', 'third', 'old']);
  deepEq(out.map(x => [x.start_ms, x.end_ms]), [[0, 900], [1000, 2000], [3000, 4000], [4500, 5000]]);
});
s.check('merge with empty oldSegments and negative start clamps to 0', () => {
  const out = ut.mergeRetranscribedSegments([], [{ start_ms: 100, end_ms: 500, text: 'x' }], -40, 600);
  deepEq(out.map(x => [x.start_ms, x.end_ms, x.text]), [[100, 500, 'x']]);
});
s.check('merge endMs < startMs clamps end to start', () => {
  const out = ut.mergeRetranscribedSegments([{ start_ms: 0, end_ms: 5000, text: 'a' }], [], 1000, 500);
  deepEq(out.map(x => [x.start_ms, x.end_ms]), [[0, 1000], [1000, 5000]]);
});

/* --- utils: colors & presets --- */
s.check('hexToRgb parses 6-digit with/without #; rejects malformed', () => {
  deepEq(ut.hexToRgb('#5f8a66'), [95, 138, 102]);
  deepEq(ut.hexToRgb('c59a54'), [197, 154, 84]);
  eq(ut.hexToRgb('#fff'), null);
  eq(ut.hexToRgb('nope'), null);
});
s.check('contrastRatio black/white = 21 and symmetric', () => {
  near(ut.contrastRatio([0, 0, 0], [255, 255, 255]), 21, 0.001);
  near(ut.contrastRatio([255, 255, 255], [0, 0, 0]), 21, 0.001);
  near(ut.contrastRatio([18, 17, 14], [18, 17, 14]), 1, 0.001);
});
s.check('onColor picks dark on light accent, light on dark accent, fallback for bad hex', () => {
  eq(ut.onColor('#c59a54'), '#12110e');
  eq(ut.onColor('#1b2f24'), '#faf8f3');
  eq(ut.onColor('bad'), '#faf8f3');
});
s.check('PRESETS has 4 Arabic-labeled valid hex pairs', () => {
  const keys = Object.keys(ut.PRESETS);
  eq(keys.length, 4);
  for (const k of keys) {
    assert(/[\u0600-\u06FF]/.test(ut.PRESETS[k].label), `${k} Arabic label`);
    assert(ut.hexToRgb(ut.PRESETS[k].olive), `${k} olive hex`);
    assert(ut.hexToRgb(ut.PRESETS[k].brass), `${k} brass hex`);
  }
});
s.check('PRESETS onColor contrast >= 4.5 against accent for every color', () => {
  for (const [k, p] of Object.entries(ut.PRESETS)) {
    for (const field of ['olive', 'brass']) {
      const fg = ut.onColor(p[field]);
      assert(ut.contrastRatio(ut.hexToRgb(p[field]), ut.hexToRgb(fg)) >= 4.5, `${k}.${field} fg contrast`);
    }
  }
});
s.check('STATUS_FILTERS/JOB_LABELS/TRANSCRIPT_LABELS cover expected keys with Arabic labels', () => {
  eq(js.STATUS_FILTERS.length, 7);
  deepEq(js.STATUS_FILTERS.map(f => f.id), ['all', 'active', 'queued', 'paused', 'done', 'error', 'cancelled']);
  for (const f of js.STATUS_FILTERS) assert(/[\u0600-\u06FF]/.test(f.label), `filter ${f.id} Arabic`);
  for (const [k, v] of Object.entries({ ...js.JOB_LABELS, ...js.TRANSCRIPT_LABELS, ...js.KIND_LABELS }))
    assert(/[\u0600-\u06FF]/.test(v), `label ${k} Arabic`);
});

process.exitCode = s.report().fail ? 1 : 0;
