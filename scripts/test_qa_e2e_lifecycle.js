'use strict';
/**
 * Expert QA — end-to-end lifecycle & data integrity suite (v1.2.0).
 *
 * SAFETY: Every HTTP call goes to isolated servers spawned with a unique loopback
 * port and a mkdtemp DATA_DIR under /tmp. The live server (3780 / mohamedadel.cfd)
 * is NEVER contacted. Run with NODE_OPTIONS=--max-old-space-size=48.
 *
 * Usage: NODE_OPTIONS=--max-old-space-size=48 node scripts/test_qa_e2e_lifecycle.js
 * Optional: QA_KEEP=1 keeps the temporary DATA_DIRs for post-mortem inspection.
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {
  QA_TMP, ASR_OPTIONS, mkdtemp, wait, spawnInstance, req, pollUntil, makeAudio, uploadAudio, waitJob,
  assertSegmentsValid, parseSrt, srtMs, vttMs, sha256, normalizeArabic,
  wordFingerprint, readZipEntries,
} = require('./test_qa_e2e_helpers');

const KEEP = !!process.env.QA_KEEP;
const TMP_AUDIO = mkdtemp('huwayni-qa-audio-');
const results = [];
const skipped = [];
const findings = [];
const state = {};
let A = null, B = null;

function record(group, name, status, detail = '', error = '') {
  results.push({ group, name, status, detail, error });
  const tag = status === 'PASS' ? 'PASS' : status === 'SKIP' ? 'SKIP' : 'FAIL';
  console.log(`${tag}  [G${group}] ${name}${detail ? ' :: ' + detail : ''}${error ? '\n      REPRO: ' + error : ''}`);
  if (status === 'FAIL') findings.push({ group, name, error });
}
async function check(group, name, fn) {
  try {
    const detail = await fn();
    record(group, name, 'PASS', typeof detail === 'string' ? detail : '');
    return true;
  } catch (e) {
    record(group, name, 'FAIL', '', e.message);
    for (const inst of [A, B]) {
      if (!inst) continue;
      const dead = inst.proc.exitCode !== null || inst.proc.signalCode !== null;
      if (dead || inst.stderr.trim()) {
        console.log(`      ${inst.label} dead=${dead} code=${inst.proc.exitCode} signal=${inst.proc.signalCode} stderr=${inst.stderr.slice(-600)}`);
      }
    }
    return false;
  }
}
function skip(group, name, reason) {
  skipped.push({ group, name, reason });
  record(group, name, 'SKIP', reason);
}

const ts = () => new Date().toISOString();

/* Arabic fixture with orthographic/diacritic variants for normalization and window checks. */
const FIXTURE_SEGMENTS = [
  { start_ms: 0,     end_ms: 1200,  text: 'أحمدُ إبراهيمَ آيةَ هبةِ البيانِ' },
  { start_ms: 1200,  end_ms: 2400,  text: 'الْعِلْمُ نُورٌ وَالْقَلَمُ مِيزانُ' },
  { start_ms: 2400,  end_ms: 3600,  text: 'موسىٰ بنُ عمرانَ عليه السلام' },
  { start_ms: 3600,  end_ms: 4800,  text: 'مدرسةُ الإيمانِ بالآخرةِ' },
  { start_ms: 4800,  end_ms: 6000,  text: 'تيمّموا بالصعيدِ الطيبِ' },
  { start_ms: 6000,  end_ms: 7200,  text: 'أئمةُ أهلِ السنةِ والجماعةِ' },
  { start_ms: 7200,  end_ms: 8400,  text: 'الحمدُ للهِ ربِّ العالمينَ' },
  { start_ms: 8400,  end_ms: 9600,  text: 'إنما الأعمالُ بالنياتِ' },
  { start_ms: 16000, end_ms: 17200, text: 'فصلٌ جديدٌ بعد وقفةٍ طويلةٍ' },
  { start_ms: 17200, end_ms: 18400, text: 'اللهم اجعلنا من المتقين' },
];
const FIXTURE_TEXT = FIXTURE_SEGMENTS.map(s => s.text).join('\n');

async function seedFixtureLecture(inst, id, title, durationSec, copyMediaFromId) {
  const dir = path.join(inst.dataDir, 'media', id);
  fs.mkdirSync(dir, { recursive: true });
  const srcDir = path.join(inst.dataDir, 'media', copyMediaFromId);
  let origPath = null, audioPath = null;
  for (const f of fs.existsSync(srcDir) ? fs.readdirSync(srcDir) : []) {
    if (f.startsWith('original')) {
      fs.copyFileSync(path.join(srcDir, f), path.join(dir, f));
      origPath = path.join(dir, f);
    } else if (f === 'audio.opus') {
      fs.copyFileSync(path.join(srcDir, f), path.join(dir, f));
      audioPath = path.join(dir, f);
    }
  }
  const db = inst.db();
  db.prepare(`INSERT INTO lectures (id,title,description,category,tags_json,media_state,
    original_path,audio_path,original_mime,duration_sec,last_position_sec,created_at,updated_at)
    VALUES (?,?,?,?,?,'full',?,?,?,?,0,?,?)`)
    .run(id, title, 'مادة اختبار آلية', 'علم', '["اختبار"]', origPath, audioPath, 'audio/mpeg', durationSec, ts(), ts());
  db.prepare(`INSERT INTO text_state (lecture_id,raw_text,formatted_text,approved_text,revision_no,word_hash)
    VALUES (?,?,?,?,1,?)`)
    .run(id, FIXTURE_TEXT, FIXTURE_TEXT, FIXTURE_TEXT, sha256(Buffer.from(FIXTURE_TEXT)));
  db.close();
  /* Route PUT /segments validates timings, regenerates transcript.* + FTS index. */
  const r = await req(inst.base, `/api/lectures/${id}/segments`, { method: 'PUT', json: { segments: FIXTURE_SEGMENTS } });
  assert.equal(r.status, 200, `fixture /segments: ${JSON.stringify(r.data)}`);
}

async function main() {
  console.log('=== QA END-TO-END LIFECYCLE (isolated instances only) ===');
  console.log(`NODE_OPTIONS=${ASR_OPTIONS}`);
  if (!process.env.QA_REAL_ASR) {
    skipped.push({ group: 0, name: 'Genuine TinyASR WASM worker inside server', reason:
      'Shared host exec memory budget is 195 MiB; standalone WASM worker reaches ~169 MiB RSS and the 48 MiB-capped server ~71 MiB RSS (240 MiB combined). Low-memory QA ASR child shim used instead; all other pipeline stages (ffmpeg, queue, DB, FTS, sync files, exports) are genuine.' });
  }
  skipped.push({ group: 0, name: 'Spec mismatch: /progress & last_position_sec', reason:
    'Task brief names POST /progress with last_position_sec; actual v1.2.0 API is POST /api/lectures/:id/progress with position_sec. Tested the real API.' });
  A = await spawnInstance({ label: 'A', asrConcurrency: 1, keep: KEEP });
  state.A = A;
  console.log(`Instance A: DATA_DIR=${A.dataDir} PORT=${A.port}`);

  let zipA = null;

  try {
    /* ---------------- G1: upload -> finalize -> job queue -> ASR pipeline ---------------- */
    const audio3 = path.join(TMP_AUDIO, 'qa-3s.mp3');
    const buf3 = makeAudio(audio3, { durationSec: 3, kind: 'tone' });
    let up;
    await check(1, 'chunked resumable upload (3 chunks) + complete', async () => {
      up = await uploadAudio(A.base, buf3, { filename: 'محاضرة-اختبار.mp3', chunks: 3, title: 'محاضرة اختبار القياس' });
      assert.ok(up.lectureId && up.jobId);
      return `upload=${up.uploadId} lecture=${up.lectureId} job=${up.jobId}`;
    });
    state.L1 = up?.lectureId;

    let job1;
    await check(1, 'poll /api/jobs/:id to done (bounded 90s)', async () => {
      job1 = await waitJob(A.base, up.jobId, { timeoutMs: 90000, label: 'transcribe job' });
      assert.equal(job1.status, 'done', `job status=${job1.status} error=${job1.error}`);
      assert.equal(job1.progress, 1);
      assert.equal(job1.kind, 'transcribe');
      return `message="${job1.message}"`;
    });

    let lec1;
    await check(1, 'lecture row + audio.opus produced + text_state/revisions', async () => {
      lec1 = (await req(A.base, `/api/lectures/${state.L1}`)).data;
      assert.equal(lec1.id, state.L1);
      assert.equal(lec1.media_state, 'full');
      assert.ok(lec1.has_audio, 'has_audio false');
      const opus = path.join(A.dataDir, 'media', state.L1, 'audio.opus');
      assert.ok(fs.existsSync(opus), 'audio.opus missing in media dir');
      assert.equal(fs.readFileSync(opus).subarray(0, 4).toString(), 'OggS', 'audio.opus header');
      const media = await req(A.base, `/api/lectures/${state.L1}/media?kind=audio`, { raw: true });
      assert.equal(media.status, 200, 'audio media endpoint failed');
      assert.equal(sha256(media.data), sha256(fs.readFileSync(opus)), 'media endpoint bytes differ from audio.opus');
      assert.ok(lec1.duration_sec > 0, `duration_sec=${lec1.duration_sec}`);
      assert.ok(lec1.has_original, 'has_original false');
      assert.equal(lec1.text.formatted_text, lec1.text.raw_text, 'no NIM key => formatted==raw');
      assert.equal(lec1.text.approved_text, lec1.text.formatted_text);
      assert.equal(lec1.revisions.length, 2, 'expected raw + format_fallback revisions');
      return `duration=${lec1.duration_sec.toFixed(2)}s asrSegments=${lec1.segments.length}`;
    });

    await check(1, 'ASR sync_segments monotonic non-overlapping + sync files agree with DB', async () => {
      assertSegmentsValid(lec1.segments);
      const mediaDir = path.join(A.dataDir, 'media', state.L1);
      for (const f of ['transcript.json', 'transcript.srt', 'transcript.vtt'])
        assert.ok(fs.existsSync(path.join(mediaDir, f)), `missing ${f}`);
      const doc = JSON.parse(fs.readFileSync(path.join(mediaDir, 'transcript.json'), 'utf8'));
      assert.equal(doc.schema, 'huwayni-archive/sync/v1');
      assert.deepEqual(doc.segments, lec1.segments, 'transcript.json segments != DB');
      const srt = parseSrt(fs.readFileSync(path.join(mediaDir, 'transcript.srt'), 'utf8'));
      assert.equal(srt.length, lec1.segments.length, 'SRT cue count != DB');
      lec1.segments.forEach((s, i) => {
        assert.equal(srtMs(srt[i].start), s.start_ms, `SRT start mismatch @${i}`);
        assert.equal(srtMs(srt[i].end), s.end_ms, `SRT end mismatch @${i}`);
        assert.equal(srt[i].text, s.text, `SRT text mismatch @${i}`);
      });
      const vtt = fs.readFileSync(path.join(mediaDir, 'transcript.vtt'), 'utf8');
      assert.ok(vtt.startsWith('WEBVTT'));
      const cues = vtt.trim().split(/\r?\n\r?\n/).slice(1);
      assert.equal(cues.length, lec1.segments.length, 'VTT cue count != DB');
      lec1.segments.forEach((s, i) => {
        const [, times, ...text] = cues[i].split(/\r?\n/);
        const [a, b] = times.split(' --> ');
        assert.equal(vttMs(a), s.start_ms, `VTT start mismatch @${i}`);
        assert.equal(vttMs(b), s.end_ms, `VTT end mismatch @${i}`);
        assert.equal(text.join('\n'), s.text, `VTT text mismatch @${i}`);
      });
      if (lec1.segments.length === 0)
        skipped.push({ group: 1, name: 'ASR non-empty segment emission', reason: 'TinyASR Silero VAD rejected generated non-speech sine audio (0 pieces); real speech audio required for non-empty ASR output' });
      return `${lec1.segments.length} ASR segments, transcript.json/.srt/.vtt match DB`;
    });

    await check(1, 'word-sequence fingerprint integrity (raw vs formatted vs segments)', async () => {
      const { wordFingerprint: wf } = require('../src/server/crypto');
      const ts1 = lec1.text;
      assert.equal(wf(ts1.raw_text).hash, wf(ts1.formatted_text).hash, 'formatted text changed word sequence');
      assert.equal(wf(ts1.raw_text).hash, wf(lec1.segments.map(s => s.text).join('\n')).hash, 'raw_text != segments words');
      assert.equal(ts1.word_hash, sha256(Buffer.from(ts1.formatted_text)), 'word_hash mismatch');
      /* Also verify normalization-insensitive fingerprint on Arabic variants. */
      assert.equal(wordFingerprint('أحمدُ إبراهيمَ آيةَ هبةِ'), wordFingerprint('احمد ابراهيم ايه هبه'));
      return `fingerprint ${wf(ts1.raw_text).count} words; guard-equal`;
    });

    /* Fixture lecture with Arabic text/segments so downstream search/notes/windows/roundtrip
       are tested on meaningful content. Clearly labelled as isolated fixture injection. */
    state.LF = 'qa-fixture-arabic';
    await check(1, 'isolated Arabic fixture lecture (for downstream content checks)', async () => {
      await seedFixtureLecture(A, state.LF, 'محاضرة أحمد إبراهيم في العلم', 30, state.L1);
      const full = (await req(A.base, `/api/lectures/${state.LF}`)).data;
      assert.equal(full.segments.length, FIXTURE_SEGMENTS.length);
      assertSegmentsValid(full.segments);
      assert.equal(wordFingerprint(full.text.raw_text), wordFingerprint(FIXTURE_SEGMENTS.map(s => s.text).join(' ')));
      return `injected ${full.segments.length} Arabic segments via PUT /segments`;
    });

    /* ---------------- G2: playback progress & prefs ---------------- */
    await check(2, 'POST /progress persists position + full playback_prefs', async () => {
      const prefs = { speed: 1.25, auto_follow: true, listen_only: false, loop_mode: 'one' };
      const r = await req(A.base, `/api/lectures/${state.L1}/progress`, {
        method: 'POST', json: { position_sec: 1.5, playback_prefs: prefs },
      });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.last_position_sec, 1.5);
      const fresh = (await req(A.base, `/api/lectures/${state.L1}`)).data;
      assert.equal(fresh.last_position_sec, 1.5);
      assert.deepEqual(fresh.playback_prefs, prefs);
      return 'position=1.5 prefs persisted';
    });
    await check(2, 'partial prefs update merges existing keys', async () => {
      await req(A.base, `/api/lectures/${state.L1}/progress`, {
        method: 'POST', json: { position_sec: 1, playback_prefs: { speed: 0.75 } },
      });
      const fresh = (await req(A.base, `/api/lectures/${state.L1}`)).data;
      assert.equal(fresh.playback_prefs.speed, 0.75);
      assert.equal(fresh.playback_prefs.auto_follow, true);
      assert.equal(fresh.playback_prefs.loop_mode, 'one');
      return 'speed=0.75, other prefs retained';
    });
    await check(2, 'invalid position clamping (negative / NaN / string / over-duration)', async () => {
      for (const bad of [-50, 'abc', null]) {
        const r = await req(A.base, `/api/lectures/${state.L1}/progress`, { method: 'POST', json: { position_sec: bad } });
        assert.equal(r.status, 200);
        const fresh = (await req(A.base, `/api/lectures/${state.L1}`)).data;
        assert.equal(fresh.last_position_sec, 0, `position_sec=${JSON.stringify(bad)} was not clamped to 0`);
      }
      const dur = (await req(A.base, `/api/lectures/${state.L1}`)).data.duration_sec;
      const r = await req(A.base, `/api/lectures/${state.L1}/progress`, {
        method: 'POST', json: { position_sec: dur + 9999 },
      });
      assert.equal(r.status, 200);
      const fresh = (await req(A.base, `/api/lectures/${state.L1}`)).data;
      assert.ok(fresh.last_position_sec <= dur,
        `OVER-CLAMP BUG: position_sec=${dur + 9999} stored as ${fresh.last_position_sec} with duration_sec=${dur}`);
      return `negative/NaN clamped to 0; over-duration clamped to ${dur}`;
    });

    /* ---------------- G3: notes + Arabic-normalized search + chapters + FTS ---------------- */
    let note1;
    await check(3, 'create note with Arabic-normalized content', async () => {
      const r = await req(A.base, '/api/notes', {
        method: 'POST', json: {
          lecture_id: state.LF, start_sec: 2.4, end_sec: 4.8,
          title: 'مسألةُ الإيمانِ بالآخرةِ',
          description: 'تفصيلُ القولِ في التيممُ والصعيدِ الطيبِ',
          tags: ['فقه', 'أصول'], category: 'العقيدة',
        },
      });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      note1 = r.data;
      assert.equal(normalizeArabic(note1.title), 'مساله الايمان بالاخره');
      assert.deepEqual(note1.tags, ['فقه', 'أصول']);
      return `note=${note1.id}`;
    });
    await check(3, 'transcript.json chapters + fts_notes index reflect created note', async () => {
      const doc = JSON.parse(fs.readFileSync(path.join(A.dataDir, 'media', state.LF, 'transcript.json'), 'utf8'));
      assert.ok(doc.chapters.some(c => c.id === note1.id && c.title === note1.title), 'note missing from chapters');
      const db = A.db();
      const idx = db.prepare('SELECT count(*) n FROM fts_notes WHERE rowid=(SELECT rowid FROM notes WHERE id=?)').get(note1.id).n;
      db.close();
      assert.equal(idx, 1, 'fts_notes row missing for new note');
      const s = (await req(A.base, `/api/search?q=${encodeURIComponent('التيمم')}`)).data;
      assert.ok(s.notes.some(n => n.id === note1.id), 'normalized query missed note in fts_notes');
      return 'chapters + fts_notes updated';
    });
    await check(3, 'note markers «» in search snippet', async () => {
      const s = (await req(A.base, `/api/search?q=${encodeURIComponent('التيمم')}`)).data;
      const hit = s.notes.find(n => n.id === note1.id);
      assert.ok(hit && hit.snippet, 'note hit has no snippet');
      assert.ok(hit.snippet.includes('«') && hit.snippet.includes('»'),
        `SNIPPET MARKER BUG: snippet="${hit.snippet}"`);
      return `snippet="${hit.snippet}"`;
    });
    await check(3, 'update note updates chapters + fts_notes', async () => {
      const r = await req(A.base, `/api/notes/${note1.id}`, {
        method: 'PATCH', json: { title: 'مسألةُ الصعيدِ الطيبِ', description: 'بيانُ التيممُ عند الحنفيةِ', tags: ['فقه'] },
      });
      assert.equal(r.status, 200);
      const doc = JSON.parse(fs.readFileSync(path.join(A.dataDir, 'media', state.LF, 'transcript.json'), 'utf8'));
      assert.ok(doc.chapters.some(c => c.id === note1.id && c.title === 'مسألةُ الصعيدِ الطيبِ'), 'chapters stale after update');
      const s = (await req(A.base, `/api/search?q=${encodeURIComponent('الحنفيه')}`)).data;
      assert.ok(s.notes.some(n => n.id === note1.id), 'fts_notes stale after update');
      return 'chapters + fts_notes refreshed';
    });
    await check(3, 'delete note requires confirm and purges chapters + fts_notes', async () => {
      const bad = await req(A.base, `/api/notes/${note1.id}`, { method: 'DELETE' });
      assert.equal(bad.status, 400, 'note delete without confirm should be 400');
      const del = await req(A.base, `/api/notes/${note1.id}?confirm=DELETE`, { method: 'DELETE' });
      assert.equal(del.status, 200, JSON.stringify(del.data));
      const doc = JSON.parse(fs.readFileSync(path.join(A.dataDir, 'media', state.LF, 'transcript.json'), 'utf8'));
      assert.ok(!doc.chapters.some(c => c.id === note1.id), 'deleted note still in chapters');
      const db = A.db();
      const idx = db.prepare('SELECT count(*) n FROM fts_notes WHERE rowid=(SELECT rowid FROM notes WHERE id=?)').get(note1.id).n;
      db.close();
      assert.equal(idx, 0, 'fts_notes stale after delete');
      return 'confirm guard + clean removal';
    });

    /* ---------------- G4: series CRUD, items, reorder, cascade ---------------- */
    state.L2 = 'qa-fixture-series-2';
    state.L3 = 'qa-fixture-series-3';
    await check(4, 'create series + rename + PUT items with multiple lectures (contiguous order)', async () => {
      await seedFixtureLecture(A, state.L2, 'درس ثانٍ في السنة', 30, state.L1);
      await seedFixtureLecture(A, state.L3, 'درس ثالث في الفقه', 30, state.L1);
      const c = await req(A.base, '/api/series', { method: 'POST', json: { title: 'سلسلة اختبار' } });
      assert.equal(c.status, 201);
      state.S1 = c.data.id;
      const p = await req(A.base, `/api/series/${state.S1}`, { method: 'PATCH', json: { title: 'سلسلة الاختبار المُحدَّثة' } });
      assert.equal(p.status, 200);
      assert.equal(p.data.title, 'سلسلة الاختبار المُحدَّثة');
      const put = await req(A.base, `/api/series/${state.S1}/items`, {
        method: 'PUT', json: { lecture_ids: [state.L2, state.L1, state.L3] },
      });
      assert.equal(put.status, 200);
      assert.equal(put.data.count, 3);
      const items = (await req(A.base, '/api/series')).data.find(s => s.id === state.S1).items;
      assert.deepEqual(items.map(i => i.lecture_id), [state.L2, state.L1, state.L3]);
      assert.deepEqual(items.map(i => i.sort_order), [0, 1, 2]);
      return `series=${state.S1} order=0,1,2`;
    });
    await check(4, 'reorder items keeps contiguous sort_order', async () => {
      const r = await req(A.base, `/api/series/${state.S1}/items`, {
        method: 'PUT', json: { lecture_ids: [state.L3, state.L1, state.L2] },
      });
      assert.equal(r.status, 200);
      const items = (await req(A.base, '/api/series')).data.find(s => s.id === state.S1).items;
      assert.deepEqual(items.map(i => i.lecture_id), [state.L3, state.L1, state.L2]);
      assert.deepEqual(items.map(i => i.sort_order), [0, 1, 2]);
      return 'order [L3,L1,L2] => 0,1,2';
    });
    await check(4, 'cascade when middle lecture deleted keeps series row & contiguous sort_order', async () => {
      const del = await req(A.base, `/api/lectures/${state.L1}?confirm=DELETE`, { method: 'DELETE' });
      assert.equal(del.status, 200, JSON.stringify(del.data));
      state.L1_DELETED_IN_G4 = true;
      const s = (await req(A.base, '/api/series')).data.find(x => x.id === state.S1);
      assert.ok(s, 'series row must survive lecture deletion');
      assert.deepEqual(s.items.map(i => i.lecture_id), [state.L3, state.L2]);
      assert.deepEqual(s.items.map(i => i.sort_order), [0, 1],
        `SORT ORDER GAP BUG: after deleting middle item, sort_order=${JSON.stringify(s.items.map(i => i.sort_order))}`);
      return 'series row kept, order contiguous';
    });
    /* Restore L1 as a fresh upload so G6/G7/G9/G10 can use a genuine pipeline lecture. */
    await check(4, 'restore genuine upload lecture after series cascade test', async () => {
      up = await uploadAudio(A.base, buf3, { filename: 'محاضرة-اختبار-2.mp3', chunks: 2, title: 'محاضرة اختبار القياس' });
      state.L1 = up.lectureId;
      const j = await waitJob(A.base, up.jobId, { timeoutMs: 90000, label: 'restore job' });
      assert.equal(j.status, 'done', j.error);
      return `restored lecture=${state.L1}`;
    });
    await check(4, 'series delete requires confirm token', async () => {
      assert.equal((await req(A.base, `/api/series/${state.S1}`, { method: 'DELETE' })).status, 400);
      assert.equal((await req(A.base, `/api/series/${state.S1}?confirm=DELETE`, { method: 'DELETE' })).status, 200);
      return 'confirm guard ok';
    });

    /* ---------------- G5: search & windows + Arabic normalization ---------------- */
    await check(5, '/api/search covers lectures, notes, segments', async () => {
      /* Create a note on LF for search coverage. */
      const n = await req(A.base, '/api/notes', {
        method: 'POST', json: {
          lecture_id: state.LF, start_sec: 0, end_sec: 2,
          title: 'ملاحظة على الإيمان بالآخرة', description: 'التيممُ بالصعيد',
        },
      });
      assert.equal(n.status, 201);
      state.NOTE_SEARCH = n.data.id;
      const s = (await req(A.base, `/api/search?q=${encodeURIComponent('الإيمان')}`)).data;
      assert.ok(s.lectures.some(l => l.id === state.LF), 'lecture hit missing');
      assert.ok(s.notes.some(x => x.id === state.NOTE_SEARCH), 'note hit missing');
      const s2 = (await req(A.base, `/api/search?q=${encodeURIComponent('الْعِلْمُ')}`)).data;
      assert.ok(s2.segments.some(x => x.lecture_id === state.LF), 'segment hit missing for diacritized query');
      return `lectures=${s.lectures.length} notes=${s.notes.length} segments=${s2.segments.length}`;
    });
    await check(5, 'Arabic normalization أ/إ/آ/ة/ه/ى/ي/diacritics', async () => {
      const cases = [
        ['احمد', 'أحمدُ'], ['ابراهيم', 'إبراهيمَ'], ['ايه', 'آيةَ'],
        ['هبه', 'هبةِ'], ['علم', 'الْعِلْمُ'], ['موسي', 'موسىٰ'],
        ['مدرسه', 'مدرسةُ'], ['ائمه', 'أئمةُ'], ['تيمموا', 'تيمّموا'],
      ];
      for (const [q, expected] of cases) {
        const s = (await req(A.base, `/api/search?q=${encodeURIComponent(q)}`)).data;
        const all = [...s.lectures, ...s.notes, ...s.segments];
        assert.ok(all.length > 0, `normalized query "${q}" (for "${expected}") returned 0 hits`);
      }
      return `${cases.length} normalization pairs matched`;
    });
    await check(5, 'short (<3 char) LIKE fallback', async () => {
      const s = (await req(A.base, `/api/search?q=${encodeURIComponent('ا')}`)).data;
      assert.ok(s.segments.length > 0, 'short segment LIKE fallback returned nothing');
      assert.ok(s.lectures.length > 0, 'short lecture LIKE fallback returned nothing');
      const s2 = (await req(A.base, `/api/search?q=${encodeURIComponent('ه')}`)).data;
      assert.ok(s2.notes.length > 0,
        `SHORT NORMALIZED NOTE BUG: q="ه" (normalized from ة) did not match note title containing "ة" via un-normalized LIKE fallback; notes=${s2.notes.length}`);
      return `q="ا" segs=${s.segments.length} lecs=${s.lectures.length}; q="ه" notes=${s2.notes.length}`;
    });
    await check(5, 'empty q yields no results', async () => {
      for (const q of ['', '   ']) {
        const s = (await req(A.base, `/api/search?q=${encodeURIComponent(q)}`)).data;
        assert.equal(s.lectures.length, 0);
        assert.equal(s.notes.length, 0);
        assert.equal(s.segments.length, 0);
        const w = (await req(A.base, `/api/search/windows?q=${encodeURIComponent(q)}`)).data;
        assert.equal(w.windows.length, 0);
      }
      return 'empty/whitespace q => empty results';
    });
    await check(5, '/api/search/windows grouped results + gap separation', async () => {
      const w = (await req(A.base, `/api/search/windows?q=${encodeURIComponent('ل')}&limit=100&top=30`)).data.windows;
      const mine = w.filter(x => x.lecture_id === state.LF);
      assert.ok(mine.length >= 2, `expected >=2 windows for LF, got ${mine.length}`);
      assert.ok(mine.some(x => x.segment_idxs.length >= 2), 'no multi-cue window found');
      const sorted = mine.slice().sort((a, b) => a.start_ms - b.start_ms);
      for (let i = 1; i < sorted.length; i++) {
        assert.ok(sorted[i].start_ms >= sorted[i - 1].start_ms, 'windows not monotonic');
      }
      /* Explicit gap check: segments 8 and 9 are separated by 6400ms (> 5000ms). */
      const gapWindow = sorted.find(x => x.segment_idxs.includes(8));
      assert.ok(gapWindow, 'post-gap window missing');
      assert.ok(!gapWindow.segment_idxs.some(i => i < 8),
        `WINDOW GAP BUG: window bridged >5s gap: ${JSON.stringify(gapWindow.segment_idxs)}`);
      return `${mine.length} windows, maxCues=${Math.max(...mine.map(x => x.segment_idxs.length))}`;
    });

    /* ---------------- G6: re-ASR & text revisions ---------------- */
    await check(6, 'POST /retranscribe bounded range -> job done with result_json.segments', async () => {
      const r = await req(A.base, `/api/lectures/${state.L1}/retranscribe`, {
        method: 'POST', json: { start_sec: 0, end_sec: 3 },
      });
      assert.equal(r.status, 202, JSON.stringify(r.data));
      const j = await waitJob(A.base, r.data.jobId, { timeoutMs: 90000, label: 'retranscribe' });
      assert.equal(j.status, 'done', `retranscribe error: ${j.error}`);
      assert.equal(j.progress, 1);
      assert.ok(j.result_json && Array.isArray(j.result_json.segments), 'result_json.segments missing');
      assert.ok(j.message.includes('sentences'), `message="${j.message}"`);
      return `${j.message}; result_json.segments=${j.result_json.segments.length} (synthetic audio VAD)`;
    });
    await check(6, 'PUT /approved appends text_revisions, regenerates word_hash, leaves raw_text unchanged', async () => {
      const before = (await req(A.base, `/api/lectures/${state.LF}`)).data;
      const rawBefore = before.text.raw_text;
      const revBefore = before.revisions.length;
      const revRowsBefore = (await req(A.base, `/api/lectures/${state.LF}/revisions`)).data;
      const edited = FIXTURE_TEXT + '\nتنقيحٌ معتمدٌ من المحققِ';
      const r = await req(A.base, `/api/lectures/${state.LF}/approved`, {
        method: 'PUT', json: { text: edited, kind: 'manual', note: { by: 'qa' } },
      });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.revision_no, before.text.revision_no + 1);
      assert.equal(r.data.afterHash, sha256(Buffer.from(edited)));
      const after = (await req(A.base, `/api/lectures/${state.LF}`)).data;
      assert.equal(after.text.raw_text, rawBefore, 'RAW TEXT MUTATED BY APPROVED EDIT');
      assert.equal(after.text.approved_text, edited);
      assert.equal(after.text.word_hash, sha256(Buffer.from(edited)));
      const revs = (await req(A.base, `/api/lectures/${state.LF}/revisions`)).data;
      assert.equal(revs.length, revBefore + 1, 'text_revisions not appended');
      assert.deepEqual(revs.slice(1), revRowsBefore,
        'existing revisions changed (not append-only)');
      const s = (await req(A.base, `/api/search?q=${encodeURIComponent('المحقق')}`)).data;
      assert.ok(s.lectures.some(l => l.id === state.LF), 'FTS lecture body stale after /approved');
      return `revisions ${revBefore}->${revs.length}, raw unchanged, FTS updated`;
    });
    await check(6, 'PUT /segments validates monotonic timings, appends sync_revision, regenerates sync files', async () => {
      const segs = FIXTURE_SEGMENTS.map((s, i) => i === 0 ? { ...s, text: 'أحمدُ إبراهيمَ آيةَ هبةِ البيانِ المُصحَّحِ' } : s);
      const bad = await req(A.base, `/api/lectures/${state.LF}/segments`, {
        method: 'PUT', json: { segments: [
          { start_ms: 0, end_ms: 2000, text: 'أول' }, { start_ms: 1000, end_ms: 3000, text: 'متداخل' },
        ] },
      });
      assert.equal(bad.status, 400, 'overlapping segments must be rejected');
      const db0 = A.db();
      const countAfterBad = db0.prepare('SELECT count(*) n FROM sync_segments WHERE lecture_id=?').get(state.LF).n;
      db0.close();
      assert.equal(countAfterBad, FIXTURE_SEGMENTS.length, 'OVERLAP REJECT LOST SEGMENTS');
      const r = await req(A.base, `/api/lectures/${state.LF}/segments`, { method: 'PUT', json: { segments: segs } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      const full = (await req(A.base, `/api/lectures/${state.LF}`)).data;
      assertSegmentsValid(full.segments);
      assert.equal(full.segments[0].text, segs[0].text);
      assert.equal(full.sync_revisions.length, 2, 'sync_revisions not appended');
      const doc = JSON.parse(fs.readFileSync(path.join(A.dataDir, 'media', state.LF, 'transcript.json'), 'utf8'));
      assert.equal(doc.segments[0].text, segs[0].text, 'transcript.json not regenerated');
      assert.ok(fs.readFileSync(path.join(A.dataDir, 'media', state.LF, 'transcript.srt'), 'utf8').includes('المُصحَّحِ'));
      assert.ok(fs.readFileSync(path.join(A.dataDir, 'media', state.LF, 'transcript.vtt'), 'utf8').includes('المُصحَّحِ'));
      const s = (await req(A.base, `/api/search?q=${encodeURIComponent('المصحح')}`)).data;
      assert.ok(s.segments.some(x => x.lecture_id === state.LF), 'fts_segments stale after /segments');
      return 'overlap rejected with no data loss; sync files + FTS regenerated';
    });
    await check(6, 'GET /revisions returns append-only history', async () => {
      const r = await req(A.base, `/api/lectures/${state.LF}/revisions`);
      assert.equal(r.status, 200);
      assert.ok(r.data.length >= 1, `expected >=1 revisions, got ${r.data.length}`);
      const kinds = r.data.map(x => x.kind);
      assert.ok(kinds.includes('manual'), 'manual revision missing');
      return `count=${r.data.length} kinds=${kinds.join(',')}`;
    });

    /* ---------------- G7: exports & archive ZIP integrity ---------------- */
    await check(7, 'GET /export/{pdf,docx,json,srt,txt} valid content', async () => {
      const exp = {};
      for (const f of ['pdf', 'docx', 'json', 'srt', 'txt']) {
        const r = await req(A.base, `/api/lectures/${state.LF}/export/${f}`, { raw: true });
        assert.equal(r.status, 200, `export ${f} status=${r.status} body=${r.data.toString().slice(0, 200)}`);
        assert.ok(r.data.length > 20, `export ${f} too small`);
        exp[f] = r.data;
      }
      assert.equal(exp.pdf.subarray(0, 5).toString(), '%PDF-', 'invalid PDF header');
      assert.equal(exp.docx.subarray(0, 2).toString(), 'PK', 'invalid DOCX zip');
      assert.ok(readZipEntries(exp.docx).some(e => e.name === 'word/document.xml'), 'DOCX missing document.xml');
      const j = JSON.parse(exp.json.toString('utf8'));
      assert.equal(j.schema, 'huwayni-archive/sync/v1');
      assert.equal(j.segments.length, FIXTURE_SEGMENTS.length);
      assert.ok(parseSrt(exp.srt.toString('utf8')).length === FIXTURE_SEGMENTS.length);
      const full = (await req(A.base, `/api/lectures/${state.LF}`)).data;
      assert.equal(exp.txt.toString('utf8'), full.text.approved_text, 'txt export != approved_text');
      return `pdf=${exp.pdf.length} docx=${exp.docx.length} json=${exp.json.length} srt=${exp.srt.length} txt=${exp.txt.length}`;
    });
    await check(7, 'GET /sync/{json,srt,vtt} agree with transcript files', async () => {
      const dir = path.join(A.dataDir, 'media', state.LF);
      for (const f of ['json', 'srt', 'vtt']) {
        const r = await req(A.base, `/api/lectures/${state.LF}/sync/${f}`);
        assert.equal(r.status, 200, `sync ${f}`);
        const fileTxt = fs.readFileSync(path.join(dir, `transcript.${f}`), 'utf8');
        if (f === 'json') {
          const a = { ...r.data }, b = JSON.parse(fileTxt);
          delete a.generated_at; delete b.generated_at;
          assert.deepEqual(a, b, 'sync json != transcript.json (ignoring generated_at)');
        }
        else assert.equal(r.data.toString('utf8'), fileTxt, `sync ${f} != transcript.${f}`);
      }
      return 'sync endpoints match on-disk transcript.*';
    });
    await check(7, 'sync/json generated_at matches transcript.json generated_at', async () => {
      const dir = path.join(A.dataDir, 'media', state.LF);
      const r = await req(A.base, `/api/lectures/${state.LF}/sync/json`);
      const file = JSON.parse(fs.readFileSync(path.join(dir, 'transcript.json'), 'utf8'));
      assert.equal(r.data.generated_at, file.generated_at,
        `GENERATED_AT DRIFT: /sync/json=${r.data.generated_at} vs transcript.json=${file.generated_at}`);
      return 'timestamps identical';
    });
    await check(7, '/api/archive/export -> valid ZIP, manifest.json + SHA-256 of every file', async () => {
      const r = await req(A.base, '/api/archive/export', { raw: true });
      assert.equal(r.status, 200, `archive export status=${r.status} body=${r.data.toString().slice(0, 200)}`);
      zipA = r.data;
      assert.equal(zipA.subarray(0, 4).toString(), 'PK\x03\x04');
      const entries = readZipEntries(zipA);
      const manifestEntry = entries.find(e => e.name === 'manifest.json');
      assert.ok(manifestEntry, 'manifest.json missing');
      const manifest = JSON.parse(manifestEntry.data.toString('utf8'));
      assert.equal(manifest.app, 'huwayni-archive');
      assert.ok(manifest.counts.lectures >= 3);
      assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0);
      const byName = new Map(entries.map(e => [e.name, e.data]));
      for (const f of manifest.files) {
        assert.ok(byName.has(f.path), `manifest file missing from ZIP: ${f.path}`);
        const data = byName.get(f.path);
        assert.equal(data.length, f.size, `size mismatch: ${f.path}`);
        assert.equal(sha256(data), f.sha256, `SHA-256 MISMATCH: ${f.path}`);
      }
      assert.ok(!entries.some(e => e.name.includes('.master.key')), 'secret master key leaked into archive');
      assert.ok(byName.has('archive.sqlite'), 'archive.sqlite missing');
      state.manifestA = manifest;
      return `verified ${manifest.files.length} SHA-256 hashes, counts=${JSON.stringify(manifest.counts)}`;
    });

    /* ---------------- G8: archive roundtrip A -> B (merge, then replace) ---------------- */
    /* Keep only one server alive at a time to stay inside the host 195 MiB shared
       exec memory budget: persist ZIP_A under /tmp, stop A (DATA_DIR retained), run B. */
    fs.writeFileSync(path.join(TMP_AUDIO, 'archive-A.zip'), zipA);
    state.statsA = (await req(A.base, '/api/stats')).data;
    state.opusHashA = sha256(fs.readFileSync(path.join(A.dataDir, 'media', state.LF, 'audio.opus')));
    await A.stop(false);
    B = await spawnInstance({ label: 'B', asrConcurrency: 1, keep: KEEP });
    console.log(`Instance B: DATA_DIR=${B.dataDir} PORT=${B.port}`);
    await check(8, 'import merge mode: counts, notes, series, media, safety backup', async () => {
      let r;
      try {
        r = await req(B.base, '/api/archive/import?mode=merge', {
          method: 'POST', body: zipA, headers: { 'Content-Type': 'application/zip' },
        });
      } catch (e) { throw new Error(`merge import fetch failed: ${e.message} cause=${e.cause?.message || ''}`); }
      assert.equal(r.status, 200, `merge import: ${JSON.stringify(r.data)}`);
      assert.ok(r.data.safety_backup && fs.existsSync(r.data.safety_backup), 'safety backup missing');
      assert.ok(readZipEntries(fs.readFileSync(r.data.safety_backup)).some(e => e.name === 'manifest.json'),
        'safety backup is not a valid archive');
      const statsA = state.statsA;
      const statsB = (await req(B.base, '/api/stats')).data;
      assert.equal(statsB.lectures, statsA.lectures, 'lecture count mismatch after merge');
      assert.equal(statsB.notes, statsA.notes, 'note count mismatch after merge');
      assert.equal(statsB.series, statsA.series, 'series count mismatch after merge');
      const lecB = (await req(B.base, `/api/lectures/${state.LF}`)).data;
      assert.equal(lecB.segments.length, FIXTURE_SEGMENTS.length);
      if (!(lecB.has_audio && lecB.has_original)) {
        const d = B.db();
        const row = d.prepare('SELECT original_path, audio_path FROM lectures WHERE id=?').get(state.LF);
        d.close();
        throw new Error(`MEDIA PORTABILITY BUG after merge: has_audio=${lecB.has_audio} has_original=${lecB.has_original}; B DB stores A's absolute paths original_path=${row?.original_path} audio_path=${row?.audio_path}; extracted files live under B DATA_DIR=${B.dataDir}/media/${state.LF}`);
      }
      const mediaB = await req(B.base, `/api/lectures/${state.LF}/media?kind=audio`, { raw: true });
      assert.equal(mediaB.status, 200,
        `MEDIA PORTABILITY BUG: /media?kind=audio -> ${mediaB.status}`);
      const mediaOrig = await req(B.base, `/api/lectures/${state.LF}/media`, { raw: true });
      assert.equal(mediaOrig.status, 200, `original media endpoint -> ${mediaOrig.status}`);
      assert.equal(sha256(mediaB.data), state.opusHashA, 'audio bytes differ');
      const notesB = (await req(B.base, `/api/notes?lecture_id=${state.LF}`)).data;
      assert.ok(notesB.some(n => n.title.includes('ملاحظة على الإيمان')), 'note missing after merge');
      const s = (await req(B.base, `/api/search?q=${encodeURIComponent('المصحح')}`)).data;
      assert.ok(s.segments.some(x => x.lecture_id === state.LF), 'FTS not rebuilt after merge');
      return `merge counts=${statsB.lectures}/${statsB.notes}/${statsB.series}; safety=${path.basename(r.data.safety_backup)}`;
    });
    await check(8, 'replace mode requires confirm=DELETE', async () => {
      const r = await req(B.base, '/api/archive/import?mode=replace', {
        method: 'POST', body: zipA, headers: { 'Content-Type': 'application/zip' },
      });
      assert.equal(r.status, 400, 'replace without confirm must be 400');
      return '400 without token';
    });
    await check(8, 'import replace mode: wipes B extras, restores A state, creates safety backup', async () => {
      const before = fs.readdirSync(path.join(B.dataDir, 'backups')).length;
      /* Add extra data in B that must disappear after replace. */
      const extra = await req(B.base, '/api/series', { method: 'POST', json: { title: 'سلسلة مؤقتة في B' } });
      assert.equal(extra.status, 201);
      let r;
      try {
        r = await req(B.base, '/api/archive/import?mode=replace&confirm=DELETE', {
          method: 'POST', body: zipA, headers: { 'Content-Type': 'application/zip' },
        });
      } catch (e) { throw new Error(`replace import fetch failed: ${e.message} cause=${e.cause?.message || ''}`); }
      assert.equal(r.status, 200, `replace import: ${JSON.stringify(r.data)}`);
      const backups = fs.readdirSync(path.join(B.dataDir, 'backups'));
      assert.ok(backups.length > before, 'safety backup not created for replace');
      const newest = path.join(B.dataDir, 'backups', backups.sort().at(-1));
      assert.ok(readZipEntries(fs.readFileSync(newest)).some(e => e.name === 'manifest.json'));
      const statsA = state.statsA;
      const statsB = (await req(B.base, '/api/stats')).data;
      assert.equal(statsB.lectures, statsA.lectures);
      assert.equal(statsB.notes, statsA.notes);
      assert.equal(statsB.series, statsA.series);
      assert.ok(!(await req(B.base, '/api/series')).data.some(s => s.id === extra.data.id), 'B extra series survived replace');
      const lecB = (await req(B.base, `/api/lectures/${state.LF}`)).data;
      assert.ok(lecB.has_audio && lecB.segments.length === FIXTURE_SEGMENTS.length,
        `MEDIA PORTABILITY BUG after replace: has_audio=${lecB.has_audio}, segments=${lecB.segments.length}`);
      const mediaB = await req(B.base, `/api/lectures/${state.LF}/media?kind=audio`, { raw: true });
      assert.equal(mediaB.status, 200, `MEDIA PORTABILITY BUG after replace: /media -> ${mediaB.status}`);
      return `replace restored ${statsB.lectures}/${statsB.notes}/${statsB.series}; backups=${backups.length}`;
    });
    await B.stop(!KEEP);
    B = null;
    A = await spawnInstance({ label: 'A-restart', dataDir: A.dataDir, port: A.port, keep: KEEP });
    state.A = A;
    console.log('Instance A restarted on retained DATA_DIR for queue/delete checks');

    /* ---------------- G9: queue controls (pause/resume/stop/delete + delete stops running job) ---------------- */
    /* Longer generated audio yields 2 ASR batches so pause/resume has a real cursor. */
    const longPath = path.join(TMP_AUDIO, 'qa-100s.mp3');
    const longBuf = makeAudio(longPath, { durationSec: 100, kind: 'tone' });
    let longId;
    await check(9, 'upload longer lecture (100s, 2 ASR batches) + pipeline done', async () => {
      const u = await uploadAudio(A.base, longBuf, { filename: 'qa-long.mp3', chunks: 3, title: 'درس طويل للطابور' });
      longId = u.lectureId;
      const j = await waitJob(A.base, u.jobId, { timeoutMs: 180000, label: 'long transcribe' });
      assert.equal(j.status, 'done', `long pipeline error=${j.error}`);
      return `lecture=${longId} ${j.message}`;
    });
    await check(9, 'pause -> resume with persisted resume_json cursor', async () => {
      const r = await req(A.base, `/api/lectures/${longId}/retranscribe`, {
        method: 'POST', json: { start_sec: 0, end_sec: 100 },
      });
      assert.equal(r.status, 202);
      const jid = r.data.jobId;
      const paused = await pollUntil(async () => {
        const j = (await req(A.base, `/api/jobs/${jid}`)).data;
        if (j.status === 'done' || j.status === 'error') throw new Error(`job finished before pause: ${j.status} ${j.message}`);
        let resume = null;
        try { resume = j.resume_json ? JSON.parse(j.resume_json) : null; } catch {}
        if (j.status === 'running' && resume && resume.cursorSec >= 90) {
          const p = await req(A.base, `/api/jobs/${jid}/pause`, { method: 'POST', json: {} });
          if (p.status !== 200) return null;
          return { j, p };
        }
        return null;
      }, { timeoutMs: 120000, intervalMs: 100, label: 'pauseable cursor' });
      const pj = await pollUntil(async () => {
        const j = (await req(A.base, `/api/jobs/${jid}`)).data;
        return j.status === 'paused' ? j : null;
      }, { timeoutMs: 30000, intervalMs: 100, label: 'paused status' });
      assert.ok(pj.resume_json, 'resume_json missing when paused');
      const cursor = JSON.parse(pj.resume_json);
      assert.equal(cursor.cursorSec, 90, `unexpected cursorSec=${cursor.cursorSec}`);
      assert.ok(cursor.doneBatches >= 1);
      assert.ok(pj.progress > 0 && pj.progress < 1, `paused progress=${pj.progress}`);
      const res = await req(A.base, `/api/jobs/${jid}/resume`, { method: 'POST', json: {} });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      const done = await waitJob(A.base, jid, { timeoutMs: 120000, label: 'resumed job' });
      assert.equal(done.status, 'done', `resume error=${done.error}`);
      assert.equal(done.progress, 1);
      assert.ok(done.result_json && Array.isArray(done.result_json.segments));
      assert.equal(done.resume_json, null, 'resume_json not cleared on done');
      return `paused cursorSec=90 progress=${pj.progress.toFixed(2)} -> resumed done`;
    });
    await check(9, 'stop + confirmed DELETE job; no orphan .f32 files', async () => {
      const r = await req(A.base, `/api/lectures/${longId}/retranscribe`, {
        method: 'POST', json: { start_sec: 0, end_sec: 100 },
      });
      assert.equal(r.status, 202);
      const jid = r.data.jobId;
      await pollUntil(async () => {
        const j = (await req(A.base, `/api/jobs/${jid}`)).data;
        if (j.status === 'done' || j.status === 'error') throw new Error(`job finished before stop: ${j.status}`);
        return j.status === 'running' && j.progress > 0.02 ? j : null;
      }, { timeoutMs: 120000, intervalMs: 100, label: 'running job to stop' });
      const st = await req(A.base, `/api/jobs/${jid}/stop`, { method: 'POST', json: {} });
      assert.equal(st.status, 200, JSON.stringify(st.data));
      const stopped = await pollUntil(async () => {
        const j = (await req(A.base, `/api/jobs/${jid}`)).data;
        return j.status === 'cancelled' ? j : null;
      }, { timeoutMs: 30000, intervalMs: 100, label: 'cancelled status' });
      assert.equal(stopped.resume_json, null, 'resume_json should be cleared on stop');
      const badDel = await req(A.base, `/api/jobs/${jid}`, { method: 'DELETE' });
      assert.equal(badDel.status, 400, 'job delete without confirm must be 400');
      const del = await req(A.base, `/api/jobs/${jid}?confirm=DELETE`, { method: 'DELETE' });
      assert.equal(del.status, 200);
      assert.equal((await req(A.base, `/api/jobs/${jid}`)).status, 404);
      const orphans = fs.readdirSync(path.join(A.dataDir, 'media')).filter(f => f.endsWith('.f32'));
      assert.equal(orphans.length, 0, `ORPHAN TEMP FILES: ${orphans.join(',')}`);
      return 'cancelled, resume_json cleared, job deleted, no .f32 orphans';
    });
    await check(9, 'lecture deletion stops running job and leaves no orphan files', async () => {
      const r = await req(A.base, `/api/lectures/${longId}/retranscribe`, {
        method: 'POST', json: { start_sec: 0, end_sec: 100 },
      });
      assert.equal(r.status, 202);
      const jid = r.data.jobId;
      await pollUntil(async () => {
        const j = (await req(A.base, `/api/jobs/${jid}`)).data;
        return j.status === 'running' ? j : null;
      }, { timeoutMs: 120000, intervalMs: 100, label: 'running job before lecture delete' });
      const del = await req(A.base, `/api/lectures/${longId}?confirm=DELETE`, { method: 'DELETE' });
      assert.equal(del.status, 200, JSON.stringify(del.data));
      await wait(1500);
      assert.equal((await req(A.base, `/api/lectures/${longId}`)).status, 404);
      assert.equal((await req(A.base, `/api/jobs/${jid}`)).status, 404, 'job row survived lecture deletion');
      assert.equal(fs.existsSync(path.join(A.dataDir, 'media', longId)), false, 'media dir recreated after deletion');
      const orphans = fs.readdirSync(path.join(A.dataDir, 'media')).filter(f => f.endsWith('.f32'));
      assert.equal(orphans.length, 0, `ORPHAN TEMP FILES AFTER DELETE: ${orphans.join(',')}`);
      return 'running job stopped, no media dir / .f32 recreated';
    });

    /* ---------------- G10: delete cascade ---------------- */
    let delLec;
    await check(10, 'prepare lecture with cover, export, note, series link', async () => {
      delLec = (await req(A.base, `/api/lectures/${state.L1}`)).data;
      assert.ok(delLec, 'L1 missing before cascade test');
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
      const cov = await req(A.base, `/api/lectures/${delLec.id}/cover`, { method: 'PUT', body: png, headers: { 'Content-Type': 'image/png' } });
      assert.equal(cov.status, 200);
      const ex = await req(A.base, `/api/lectures/${delLec.id}/export/json`, { raw: true });
      assert.equal(ex.status, 200);
      const n = await req(A.base, '/api/notes', {
        method: 'POST', json: { lecture_id: delLec.id, start_sec: 0, end_sec: 1, title: 'ملاحظة الحذف النهائي', description: 'فريدة' },
      });
      assert.equal(n.status, 201);
      state.DEL_NOTE = n.data.id;
      const s = await req(A.base, '/api/series', { method: 'POST', json: { title: 'سلسلة تبقى بعد الحذف' } });
      assert.equal(s.status, 201);
      state.DEL_SERIES = s.data.id;
      const put = await req(A.base, `/api/series/${state.DEL_SERIES}/items`, {
        method: 'PUT', json: { lecture_ids: [delLec.id] },
      });
      assert.equal(put.status, 200);
      return `cover+export+note+series ready for ${delLec.id}`;
    });
    await check(10, 'DELETE rejects missing/wrong confirm token', async () => {
      assert.equal((await req(A.base, `/api/lectures/${delLec.id}`, { method: 'DELETE' })).status, 400);
      assert.equal((await req(A.base, `/api/lectures/${delLec.id}?confirm=WRONG`, { method: 'DELETE' })).status, 400);
      assert.equal((await req(A.base, `/api/lectures/${delLec.id}`, { method: 'DELETE', json: { confirm: 'DELETE' } })).status, 200);
      return 'guards ok; confirmed delete succeeded';
    });
    await check(10, 'DB rows + media dir + files removed; series row kept; FTS purged', async () => {
      const id = delLec.id;
      assert.equal((await req(A.base, `/api/lectures/${id}`)).status, 404);
      assert.equal(fs.existsSync(path.join(A.dataDir, 'media', id)), false, 'media dir still exists');
      assert.equal(fs.existsSync(path.join(A.dataDir, 'exports', id)), false, 'exports dir still exists');
      assert.ok(!(delLec.cover_path && fs.existsSync(delLec.cover_path)), 'cover file still exists');
      assert.ok(!(delLec.audio_path && fs.existsSync(delLec.audio_path)), 'audio file still exists');
      assert.ok(!(delLec.original_path && fs.existsSync(delLec.original_path)), 'original file still exists');
      const db = A.db();
      for (const [table, col] of [
        ['text_state', 'lecture_id'], ['text_revisions', 'lecture_id'],
        ['sync_segments', 'lecture_id'], ['sync_revisions', 'lecture_id'],
        ['notes', 'lecture_id'], ['series_items', 'lecture_id'], ['jobs', 'lecture_id'],
      ]) {
        assert.equal(db.prepare(`SELECT count(*) n FROM ${table} WHERE ${col}=?`).get(id).n, 0, `${table} rows not cascaded`);
      }
      assert.equal(db.prepare('SELECT count(*) n FROM series WHERE id=?').get(state.DEL_SERIES).n, 1, 'series row deleted');
      assert.equal(db.prepare('SELECT count(*) n FROM fts_lectures WHERE title MATCH ?').get('"محاضرة اختبار القياس"').n, 0,
        'fts_lectures still contains deleted lecture');
      assert.equal(db.prepare('SELECT count(*) n FROM fts_notes WHERE title MATCH ?').get('"الحذف النهائي"').n, 0,
        'fts_notes still contains deleted note');
      db.close();
      const s = (await req(A.base, `/api/search?q=${encodeURIComponent('الحذف النهائي')}`)).data;
      assert.equal(s.notes.length, 0, 'search still returns deleted note');
      const leftovers = [];
      const scan = d => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.name === id) leftovers.push(path.join(d, id));
          else if (e.isDirectory()) scan(path.join(d, e.name));
        }
      };
      for (const d of ['media', 'exports', 'uploads', 'covers']) {
        const p = path.join(A.dataDir, d);
        if (fs.existsSync(p)) scan(p);
      }
      assert.equal(leftovers.length, 0, `ORPHAN FILES/DIRS: ${leftovers.join(',')}`);
      return 'cascade clean: DB + FTS + files, series row retained, no orphans';
    });

    /* ---------------- Summary ---------------- */
    const groups = [...new Set(results.map(r => r.group))].sort((a, b) => a - b);
    console.log('\n=== QA SUMMARY (per group) ===');
    let totalPass = 0, totalFail = 0;
    for (const g of groups) {
      const p = results.filter(r => r.group === g && r.status === 'PASS').length;
      const f = results.filter(r => r.group === g && r.status === 'FAIL').length;
      totalPass += p; totalFail += f;
      console.log(`G${g}: PASS ${p} / FAIL ${f}`);
    }
    console.log(`TOTAL: PASS ${totalPass} / FAIL ${totalFail} / SKIP ${skipped.length}`);
    if (findings.length) {
      console.log('\n=== BUG REPROS ===');
      findings.forEach((x, i) => console.log(`${i + 1}. [G${x.group}] ${x.name}\n   ${x.error}`));
    }
    if (skipped.length) {
      console.log('\n=== SKIPPED / NOTES ===');
      skipped.forEach((x, i) => console.log(`${i + 1}. [G${x.group}] ${x.name}: ${x.reason}`));
    }
    console.log(`\nIsolated DATA_DIRs: A=${A.dataDir}${B ? ' B=' + B.dataDir : ''}`);
    process.exitCode = totalFail ? 1 : 0;
  } finally {
    if (B) await B.stop(!KEEP);
    await A.stop(!KEEP);
    if (!KEEP) { try { fs.rmSync(TMP_AUDIO, { recursive: true, force: true }); } catch {} }
  }
}

main().catch(e => {
  console.error('QA SUITE CRASHED:', e.stack || e.message);
  process.exitCode = 1;
});
