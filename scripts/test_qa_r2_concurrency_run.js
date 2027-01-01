'use strict';
/**
 * QA ROUND 2 — concurrency, resource bounds & crash-recovery stress tests.
 *
 * Run (constrained 195 MiB shared exec host):
 *   node --max-old-space-size=16 scripts/test_qa_r2_concurrency_run.js --group 1..5
 * Full run without --group also works when no sibling QA processes share the host.
 * Every server is an isolated instance (DATA_DIR=mkdtemp /tmp, unique port 3802+,
 * NODE_OPTIONS=--max-old-space-size=32 --require <QA ASR shim>) and is killed in
 * finally. Live server is GET-only whitelisted (4 paths) and never written to.
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const H = require('./test_qa_r2_concurrency_helpers');

const { wait, mkdtemp, sha256, spawnInstance, req, pollUntil, makeTone,
  uploadInit, uploadComplete, waitJob, processAudit, tempInventory, liveWhitelistCheck } = H;

const LEGAL_JOB_STATUSES = new Set(['queued', 'running', 'paused', 'done', 'error', 'cancelled']);
const results = [];
let groupFailures = 0;

function log(group, name, status, detail, error = '') {
  results.push({ group, name, status, detail, error });
  const tag = status === 'PASS' ? '✅ PASS' : status === 'SKIP' ? '⏭️ SKIP' : '❌ FAIL';
  console.log(`${tag} [G${group}] ${name} — ${detail}${error ? '\n    ' + String(error).slice(0, 600) : ''}`);
}

async function group1ConcurrentUploads() {
  const inst = await spawnInstance({ label: 'g1-uploads', asrConcurrency: 2,
    extraEnv: { QA_R2_ASR_DELAY_MS: '250' } });
  const toneDir = mkdtemp('huwayni-r2-tones-');
  try {
    const base = inst.base;
    const freqs = [220, 311, 440, 554, 659, 784, 880, 988];
    const bufs = freqs.map((f, i) => makeTone(path.join(toneDir, `tone-${i}.mp3`), f, 0.9));
    const digests = bufs.map(sha256);
    assert.equal(new Set(digests).size, 8, 'tone buffers must be distinct');

    /* 8 simultaneous upload inits. */
    const initResults = await Promise.all(bufs.map((b, i) => uploadInit(base, `qa-r2-lecture-${i}.mp3`, b.length)));
    const ids = initResults;

    /* Interleaved chunk writes: 4 rounds x 8 parallel PUTs = 32 chunk requests. */
    const CHUNKS = 4;
    let chunkResponses = 0;
    let chunkErrors = [];
    for (let c = 0; c < CHUNKS; c++) {
      const rs = await Promise.all(bufs.map((b, i) => {
        const start = Math.floor(b.length * c / CHUNKS);
        const end = Math.floor(b.length * (c + 1) / CHUNKS);
        return req(base, `/api/uploads/${ids[i]}/chunk?offset=${start}`, {
          method: 'PUT', body: b.subarray(start, end),
          headers: { 'Content-Type': 'application/octet-stream' },
        });
      }));
      rs.forEach((r, i) => {
        chunkResponses++;
        const start = Math.floor(bufs[i].length * c / CHUNKS);
        const end = Math.floor(bufs[i].length * (c + 1) / CHUNKS);
        if (r.status !== 200 || r.data?.received !== end) {
          chunkErrors.push({ upload: i, round: c, status: r.status, data: r.data, expected: end });
        }
      });
    }
    assert.equal(chunkErrors.length, 0, `chunk write errors: ${JSON.stringify(chunkErrors.slice(0, 3))}`);

    const statuses = await Promise.all(ids.map(id => req(base, `/api/uploads/${id}`)));
    const badStatus = statuses.map((r, i) => ({ i, r: r.data })).filter(x => x.r?.received !== bufs[x.i].length);
    assert.equal(badStatus.length, 0, `upload status mismatch: ${JSON.stringify(badStatus)}`);
    log(1, '8 simultaneous init + 32 interleaved chunk writes', 'PASS',
      `inits=8, chunks=${chunkResponses}, offsets_verified=8, errors=0`);

    /* Simultaneous completes + queue sampling. */
    let sampling = true;
    let samples = 0, maxActive = 0;
    const violations = [];
    const sampler = (async () => {
      while (sampling) {
        const q = await req(base, '/api/queue');
        if (q.status === 200) {
          samples++;
          maxActive = Math.max(maxActive, q.data.active);
          if (q.data.active > q.data.max_concurrency) violations.push(q.data);
        }
        await wait(80);
      }
    })();
    const completed = await Promise.all(ids.map((id, i) => uploadComplete(base, id, `QA R2 Lecture ${i}`)));
    const jobIds = completed.map(c => c.jobId);
    const lectureIds = completed.map(c => c.lectureId);
    assert.equal(new Set(jobIds).size, 8, 'duplicate jobIds');
    assert.equal(new Set(lectureIds).size, 8, 'duplicate lectureIds');
    const jobs = await Promise.all(jobIds.map(id => waitJob(base, id, 90000)));
    sampling = false;
    await sampler;
    assert.equal(violations.length, 0, `active > max_concurrency: ${JSON.stringify(violations.slice(0, 3))}`);
    assert.equal(jobs.filter(j => j.status === 'done').length, 8,
      `jobs not all done: ${JSON.stringify(jobs.map(j => j.status))}`);
    log(1, '8 simultaneous completes; queue active <= max_concurrency; all jobs done', 'PASS',
      `jobs_done=8/8, max_concurrency=${(await req(base, '/api/queue')).data.max_concurrency}, ` +
      `samples=${samples}, max_active=${maxActive}, violations=0`);

    /* Per-lecture content integrity (DB path + HTTP media endpoint). */
    const db = inst.db();
    const corrupted = [];
    for (let i = 0; i < 8; i++) {
      const row = db.prepare('SELECT original_path FROM lectures WHERE id=?').get(lectureIds[i]);
      const disk = row?.original_path && fs.existsSync(row.original_path)
        ? sha256(fs.readFileSync(row.original_path)) : null;
      const api = await req(base, `/api/lectures/${lectureIds[i]}/media`, { raw: true });
      const apiDigest = api.status === 200 ? sha256(api.data) : null;
      if (disk !== digests[i] || apiDigest !== digests[i]) {
        corrupted.push({ i, lectureId: lectureIds[i], expected: digests[i].slice(0, 12), disk, apiDigest });
      }
    }
    db.close();
    assert.equal(corrupted.length, 0, `cross-write corruption: ${JSON.stringify(corrupted)}`);

    const inv = tempInventory(inst.dataDir);
    assert.equal(inv.byPattern.part.length, 0, `orphan .part files: ${inv.byPattern.part.map(f => f.rel)}`);
    const q = (await req(base, '/api/queue')).data;
    assert.equal(q.active, 0); assert.equal(q.queued, 0); assert.equal(q.paused, 0);
    const audit = processAudit(inst.proc.pid, inst.dataDir);
    assert.equal(audit.children.length + audit.stray.length, 0, `child leak: ${JSON.stringify(audit)}`);
    log(1, 'content integrity, no orphan .part, no child leak', 'PASS',
      `lectures_verified=8/8 (disk+API sha256), orphan_part=0, queue_active=0, child_leaks=0`);
  } finally {
    await inst.stop();
    try { fs.rmSync(toneDir, { recursive: true, force: true }); } catch {}
  }
}

async function group2JobControlRaces() {
  const inst = await spawnInstance({ label: 'g2-controls', asrConcurrency: 2,
    extraEnv: { QA_R2_ASR_DELAY_MS: '900' } });
  const toneDir = mkdtemp('huwayni-r2-tones2-');
  try {
    const base = inst.base;
    const tone = makeTone(path.join(toneDir, 'tone.mp3'), 440, 0.9);
    const rounds = [
      { name: 'pause+resume+stop', controls: ['pause', 'resume', 'stop'] },
      { name: 'pause+stop+delete', controls: ['pause', 'stop', 'delete'] },
      { name: 'resume+stop+pause+delete', controls: ['resume', 'stop', 'pause', 'delete'] },
      { name: 'pause+resume+stop+delete', controls: ['pause', 'resume', 'stop', 'delete'] },
    ];
    let total500 = 0, totalRequests = 0, illegalStatuses = [], consistencyErrors = [];
    let f32Leaks = 0, childLeaks = 0;

    for (let r = 0; r < rounds.length; r++) {
      const id = await uploadInit(base, `race-${r}.mp3`, tone.length);
      await req(base, `/api/uploads/${id}/chunk?offset=0`, {
        method: 'PUT', body: tone, headers: { 'Content-Type': 'application/octet-stream' },
      });
      const done = await uploadComplete(base, id, `Race Round ${r}`);
      const jobId = done.jobId;
      await pollUntil(async () => {
        const j = await req(base, `/api/jobs/${jobId}`);
        return j.data?.status === 'running' && j.data.progress >= 0.38;
      }, { timeoutMs: 45000, intervalMs: 50, label: `job ${jobId} running ASR` });

      const calls = rounds[r].controls.map(control => {
        if (control === 'delete') return req(base, `/api/jobs/${jobId}?confirm=DELETE`, { method: 'DELETE' });
        return req(base, `/api/jobs/${jobId}/${control}`, { method: 'POST' });
      });
      const rs = await Promise.all(calls);
      totalRequests += rs.length;
      const s500 = rs.filter(x => x.status >= 500);
      total500 += s500.length;
      if (s500.length) throw new Error(`round ${r} 500s: ${JSON.stringify(s500)}`);

      /* Settle: summary idle, or paused state stable for >=700ms (no active workers). */
      let q;
      await pollUntil(async () => {
        q = (await req(base, '/api/queue')).data;
        return q.active === 0 && q.queued === 0;
      }, { timeoutMs: 20000, intervalMs: 100, label: `round ${r} queue settle` });
      await wait(250);
      q = (await req(base, '/api/queue')).data;

      const db = inst.db();
      const jobRow = db.prepare('SELECT status FROM jobs WHERE id=?').get(jobId);
      if (jobRow && !LEGAL_JOB_STATUSES.has(jobRow.status)) illegalStatuses.push({ round: r, status: jobRow.status });
      const dbCounts = db.prepare(`SELECT
        sum(CASE WHEN status='queued' THEN 1 ELSE 0 END) AS queued,
        sum(CASE WHEN status='running' THEN 1 ELSE 0 END) AS running,
        sum(CASE WHEN status='paused' THEN 1 ELSE 0 END) AS paused
        FROM jobs`).get();
      db.close();
      const exp = { queued: dbCounts.queued || 0, running: dbCounts.running || 0, paused: dbCounts.paused || 0 };
      const got = { queued: q.queued, running: q.active, paused: q.paused };
      if (exp.queued !== got.queued || exp.running !== got.running || exp.paused !== got.paused) {
        consistencyErrors.push({ round: r, expected: exp, got });
      }
      if (q.active > q.max_concurrency) consistencyErrors.push({ round: r, overCapacity: q });

      const inv = tempInventory(inst.dataDir);
      f32Leaks += inv.byPattern.f32.length;
      const audit = processAudit(inst.proc.pid, inst.dataDir);
      childLeaks += audit.children.length + audit.stray.length;
      log(2, `race ${r}: ${rounds[r].name}`, 'PASS',
        `http=${JSON.stringify(rs.map(x => x.status))}, db_status=${jobRow ? jobRow.status : 'deleted'}, ` +
        `queue=${JSON.stringify(got)}, db=${JSON.stringify(exp)}, f32=${inv.byPattern.f32.length}, children=${audit.children.length + audit.stray.length}`);
    }
    assert.equal(total500, 0);
    assert.equal(illegalStatuses.length, 0, `illegal statuses: ${JSON.stringify(illegalStatuses)}`);
    assert.equal(consistencyErrors.length, 0, `queue/DB mismatch: ${JSON.stringify(consistencyErrors)}`);
    assert.equal(f32Leaks, 0, `.f32 leaks=${f32Leaks}`);
    assert.equal(childLeaks, 0, `child leaks=${childLeaks}`);
    log(2, 'race summary', 'PASS',
      `rounds=${rounds.length}, concurrent_requests=${totalRequests}, 500s=${total500}, ` +
      `illegal_statuses=0, consistency_mismatches=0, f32_leaks=0, zombie_children=0`);
  } finally {
    await inst.stop();
    try { fs.rmSync(toneDir, { recursive: true, force: true }); } catch {}
  }
}

async function group3ConcurrentCrud() {
  const inst = await spawnInstance({ label: 'g3-crud', asrConcurrency: 2,
    extraEnv: { QA_R2_ASR_DELAY_MS: '150' } });
  const toneDir = mkdtemp('huwayni-r2-tones3-');
  try {
    const base = inst.base;
    const tone = makeTone(path.join(toneDir, 'seed.mp3'), 440, 0.9);
    const id = await uploadInit(base, 'seed.mp3', tone.length);
    await req(base, `/api/uploads/${id}/chunk?offset=0`, {
      method: 'PUT', body: tone, headers: { 'Content-Type': 'application/octet-stream' },
    });
    const done = await uploadComplete(base, id, 'QA R2 CRUD Seed');
    await waitJob(base, done.jobId, 60000);
    const lecIds = [done.lectureId];

    /* Seed 9 additional lectures directly into the isolated DB (no pipeline needed). */
    const db = inst.db();
    const ts = new Date().toISOString();
    const insLec = db.prepare(`INSERT INTO lectures (id,title,description,category,tags_json,media_state,
      duration_sec,last_position_sec,playback_prefs_json,silence_gaps_json,created_at,updated_at)
      VALUES (?,'QA R2 Seed ' || ?, '', '', '[]', 'text_only', 600, 0, '{}', '[]', ?, ?)`);
    for (let k = 1; k < 10; k++) {
      const lid = `qa-r2-crud-lec-${k}`;
      insLec.run(lid, k, ts, ts);
      lecIds.push(lid);
    }
    assert.equal(lecIds.length, 10);
    const sRes = await req(base, '/api/series', { method: 'POST', json: { title: 'QA R2 Series', description: '' } });
    assert.equal(sRes.status, 201);
    const seriesId = sRes.data.id;
    let allStatuses = [];

    /* 10 parallel note creates. */
    const noteRs = await Promise.all(Array.from({ length: 10 }, (_, k) => req(base, '/api/notes', {
      method: 'POST', json: {
        lecture_id: lecIds[0], start_sec: k * 5, end_sec: k * 5 + 3,
        title: `qaR2Note${k}`, description: `ملاحظة تجريبية رقم ${k}`, tags: [`tag${k}`],
      },
    })));
    allStatuses.push(...noteRs.map(r => r.status));
    assert.equal(noteRs.filter(r => r.status === 201).length, 10,
      `note creates: ${JSON.stringify(noteRs.map(r => r.status))}`);
    assert.equal(new Set(noteRs.map(r => r.data.id)).size, 10, 'duplicate note ids');

    /* FTS matches DB counts + every unique note token searchable. */
    const fts1 = db.prepare('SELECT (SELECT count(*) FROM fts_notes) AS fnotes, (SELECT count(*) FROM notes) AS notes').get();
    assert.equal(fts1.fnotes, fts1.notes, `fts_notes=${fts1.fnotes} != notes=${fts1.notes}`);
    const searchRs = await Promise.all(Array.from({ length: 10 }, (_, k) => req(base, `/api/search?q=qaR2Note${k}`)));
    const searchHits = searchRs.filter((r, k) => r.status === 200 && r.data.notes.some(n => n.title === `qaR2Note${k}`)).length;
    assert.equal(searchHits, 10, `search misses for notes: ${JSON.stringify(searchRs.map(r => r.status))}`);
    log(3, '10 parallel note creates + FTS/search consistency', 'PASS',
      `created=10/10, unique_ids=10, fts_notes=${fts1.fnotes}, notes=${fts1.notes}, search_hits=${searchHits}/10`);

    /* 10 parallel series item PUTs with conflicting permutations. */
    const perms = Array.from({ length: 10 }, (_, k) => {
      const arr = lecIds.slice();
      /* rotate + reverse for distinct conflicting orders */
      const rot = arr.slice(k).concat(arr.slice(0, k));
      return k % 2 ? rot.reverse() : rot;
    });
    assert.equal(new Set(perms.map(p => p.join(','))).size, 10);
    const putRs = await Promise.all(perms.map(ids => req(base, `/api/series/${seriesId}/items`, {
      method: 'PUT', json: { lecture_ids: ids },
    })));
    allStatuses.push(...putRs.map(r => r.status));
    assert.equal(putRs.filter(r => r.status === 200).length, 10,
      `series PUTs: ${JSON.stringify(putRs.map(r => r.status))}`);
    const items = db.prepare('SELECT lecture_id, sort_order FROM series_items WHERE series_id=? ORDER BY sort_order').all(seriesId);
    assert.equal(items.length, 10, `series_items count=${items.length}`);
    assert.equal(new Set(items.map(x => x.lecture_id)).size, 10, 'duplicate/series lost rows');
    assert.deepEqual(items.map(x => x.sort_order), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 'sort_order not contiguous');
    const apiSeries = (await req(base, '/api/series')).data.find(s => s.id === seriesId);
    assert.equal(apiSeries.items.length, 10);
    assert.deepEqual(apiSeries.items.map(x => x.sort_order), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    log(3, '10 parallel conflicting series PUTs', 'PASS',
      `put_200=10/10, items=10, unique=10, sort_order=0..9 contiguous, api_agrees=true`);

    /* 10 parallel /progress updates on distinct lectures + 10 on the same lecture. */
    const progDistinct = await Promise.all(lecIds.map((lid, k) => req(base, `/api/lectures/${lid}/progress`, {
      method: 'POST', json: { position_sec: (k + 1) * 3, playback_prefs: { speed: k + 1 } },
    })));
    allStatuses.push(...progDistinct.map(r => r.status));
    assert.equal(progDistinct.filter(r => r.status === 200).length, 10);
    /* Legitimate clamp: POST /progress clamps to duration_sec when duration > 0. */
    const lostProgress = lecIds.filter((lid, k) => {
      const row = db.prepare('SELECT last_position_sec, duration_sec, playback_prefs_json FROM lectures WHERE id=?').get(lid);
      const expected = row?.duration_sec > 0 ? Math.min((k + 1) * 3, row.duration_sec) : (k + 1) * 3;
      return !row || row.last_position_sec !== expected || JSON.parse(row.playback_prefs_json).speed !== k + 1;
    });
    assert.equal(lostProgress.length, 0, `lost progress rows: ${JSON.stringify(lostProgress)}`);

    const progSame = await Promise.all(Array.from({ length: 10 }, (_, k) => req(base, `/api/lectures/${lecIds[0]}/progress`, {
      method: 'POST', json: { position_sec: k + 1 },
    })));
    allStatuses.push(...progSame.map(r => r.status));
    assert.equal(progSame.filter(r => r.status === 200).length, 10);
    const finalRow = db.prepare('SELECT last_position_sec, duration_sec FROM lectures WHERE id=?').get(lecIds[0]);
    const finalPos = finalRow.last_position_sec;
    const allowed = finalRow.duration_sec > 0 && finalRow.duration_sec < 10
      ? Math.abs(finalPos - finalRow.duration_sec) < 1e-6
      : Number.isInteger(finalPos) && finalPos >= 1 && finalPos <= 10;
    assert.ok(allowed, `unexpected final position ${finalPos} (duration=${finalRow.duration_sec})`);
    log(3, '20 parallel /progress updates (10 distinct + 10 same lecture)', 'PASS',
      `responses_200=20/20, lost_rows=0, same_lecture_final_position=${finalPos}`);

    /* Final FTS counts vs DB counts. */
    const fts = db.prepare(`SELECT
      (SELECT count(*) FROM fts_lectures) AS fl, (SELECT count(*) FROM lectures) AS l,
      (SELECT count(*) FROM fts_notes) AS fn, (SELECT count(*) FROM notes) AS n,
      (SELECT count(*) FROM fts_segments) AS fs, (SELECT count(*) FROM sync_segments) AS s`).get();
    db.close();
    assert.equal(fts.fl, fts.l, `fts_lectures ${fts.fl} != lectures ${fts.l}`);
    assert.equal(fts.fn, fts.n, `fts_notes ${fts.fn} != notes ${fts.n}`);
    assert.equal(fts.fs, fts.s, `fts_segments ${fts.fs} != sync_segments ${fts.s}`);
    assert.equal(allStatuses.filter(s => s >= 500).length, 0, `500s: ${JSON.stringify(allStatuses)}`);
    const busy = (inst.stderr.match(/SQLITE_BUSY/g) || []).length;
    assert.equal(busy, 0, `SQLITE_BUSY in stderr=${busy}: ${inst.stderr.slice(-600)}`);
    log(3, 'final FTS/DB parity and zero SQLITE_BUSY / 500s', 'PASS',
      `requests=${allStatuses.length}, 500s=0, SQLITE_BUSY=0, ` +
      `fts_lectures=${fts.fl}/${fts.l}, fts_notes=${fts.fn}/${fts.n}, fts_segments=${fts.fs}/${fts.s}`);
  } finally {
    await inst.stop();
    try { fs.rmSync(toneDir, { recursive: true, force: true }); } catch {}
  }
}

async function group4CrashRecovery() {
  const toneDir = mkdtemp('huwayni-r2-tones4-');
  const marker = path.join(toneDir, 'asr-started.marker');
  const extraEnv = { QA_R2_ASR_DELAY_MS: '25000', QA_R2_ASR_START_MARKER: marker };
  let inst = await spawnInstance({ label: 'g4-crash-a', asrConcurrency: 1, extraEnv });
  try {
    const base = inst.base;
    const tone = makeTone(path.join(toneDir, 'crash.mp3'), 440, 1.2);
    const upId = await uploadInit(base, 'qa-r2-crash.mp3', tone.length);
    await req(base, `/api/uploads/${upId}/chunk?offset=0`, {
      method: 'PUT', body: tone, headers: { 'Content-Type': 'application/octet-stream' },
    });
    const done = await uploadComplete(base, upId, 'QA R2 Crash Lecture');
    const lecId = done.lectureId, runningJobId = done.jobId;

    /* Wait until ASR child marker proves we are mid-job (audio extracted, before DB finalization). */
    await pollUntil(() => fs.existsSync(marker), { timeoutMs: 45000, intervalMs: 50, label: 'ASR start marker' });
    await pollUntil(async () => (await req(base, `/api/jobs/${runningJobId}`)).data?.status === 'running',
      { timeoutMs: 10000, intervalMs: 50, label: 'running job' });
    /* Queue a second job behind ASR_CONCURRENCY=1 so both 'running' and 'queued' go stale. */
    const retr = await req(base, `/api/lectures/${lecId}/retranscribe`, {
      method: 'POST', json: { start_sec: 0, end_sec: 1 },
    });
    assert.equal(retr.status, 202, `retranscribe: ${retr.status} ${JSON.stringify(retr.data)}`);
    const queuedJobId = retr.data.jobId;
    await pollUntil(async () => (await req(base, `/api/jobs/${queuedJobId}`)).data?.status === 'queued',
      { timeoutMs: 5000, intervalMs: 50, label: 'queued job' });

    /* Record pre-crash state and deliberately clear FTS to prove boot rebuild. */
    const db = inst.db();
    const pre = db.prepare('SELECT audio_path, duration_sec, media_state FROM lectures WHERE id=?').get(lecId);
    assert.ok(!pre.audio_path, 'audio_path should still be NULL mid-pipeline');
    assert.equal(pre.duration_sec, 0, 'duration_sec should still be 0 mid-pipeline');
    assert.ok(fs.existsSync(path.join(inst.dataDir, 'media', lecId, 'audio.opus')), 'audio.opus must exist before ASR');
    const lecCount = db.prepare('SELECT count(*) AS n FROM lectures').get().n;
    db.exec('DELETE FROM fts_lectures;');
    assert.equal(db.prepare('SELECT count(*) AS n FROM fts_lectures').get().n, 0);
    db.close();

    await inst.killHard();
    const crashAudit = processAudit(undefined, inst.dataDir);
    assert.equal(crashAudit.stray.length, 0, `stray children after SIGKILL: ${JSON.stringify(crashAudit.stray)}`);
    log(4, 'SIGKILL mid-job (running + queued jobs, FTS cleared)', 'PASS',
      `running_job=${runningJobId.slice(0, 8)}, queued_job=${queuedJobId.slice(0, 8)}, ` +
      `pre_crash audio_path=NULL,duration_sec=0,fts_lectures=0,stray_children=0`);

    /* Restart on SAME DATA_DIR with short ASR delay so boot recovery runs deterministically. */
    inst = await spawnInstance({
      label: 'g4-crash-b', port: inst.port, dataDir: inst.dataDir, asrConcurrency: 1,
      extraEnv: { QA_R2_ASR_DELAY_MS: '200' },
    });
    const db2 = inst.db();
    await pollUntil(() => {
      const r1 = db2.prepare('SELECT status, message, error FROM jobs WHERE id=?').get(runningJobId);
      const r2 = db2.prepare('SELECT status, message, error FROM jobs WHERE id=?').get(queuedJobId);
      const fl = db2.prepare('SELECT count(*) AS n FROM fts_lectures').get().n;
      return r1?.status === 'error' && r2?.status === 'error' && fl === lecCount;
    }, { timeoutMs: 20000, intervalMs: 100, label: 'boot recovery' });

    const staleJobs = [runningJobId, queuedJobId].map(id => db2.prepare('SELECT status, message, error FROM jobs WHERE id=?').get(id));
    const staleOk = staleJobs.every(j => j.status === 'error' && j.message === 'interrupted by restart' && j.error === 'interrupted by restart');
    assert.ok(staleOk, `stale jobs not marked correctly: ${JSON.stringify(staleJobs)}`);

    const repaired = db2.prepare('SELECT audio_path, duration_sec, media_state FROM lectures WHERE id=?').get(lecId);
    assert.ok(repaired.audio_path && fs.existsSync(repaired.audio_path), `audio_path not repaired: ${JSON.stringify(repaired)}`);
    assert.ok(repaired.duration_sec > 0, `duration_sec not repaired: ${JSON.stringify(repaired)}`);
    assert.equal(path.resolve(repaired.audio_path), path.join(inst.dataDir, 'media', lecId, 'audio.opus'));

    const counts = db2.prepare(`SELECT
      (SELECT count(*) FROM fts_lectures) AS fl, (SELECT count(*) FROM lectures) AS l,
      (SELECT count(*) FROM fts_notes) AS fn, (SELECT count(*) FROM notes) AS n,
      (SELECT count(*) FROM fts_segments) AS fs, (SELECT count(*) FROM sync_segments) AS s`).get();
    assert.equal(counts.fl, counts.l, 'fts_lectures not rebuilt');
    assert.equal(counts.fn, counts.n, 'fts_notes mismatch');
    assert.equal(counts.fs, counts.s, 'fts_segments mismatch');
    db2.close();

    const health = await req(base, '/api/health');
    const lectures = await req(base, '/api/lectures');
    const search = await req(base, '/api/search?q=Crash%20Lecture');
    assert.equal(health.status, 200, 'health failed after restart');
    assert.equal(lectures.status, 200, 'GET /api/lectures failed');
    assert.ok(lectures.data.some(l => l.id === lecId), 'seeded lecture missing after restart');
    assert.equal(search.status, 200, 'GET /api/search failed');
    assert.ok(search.data.lectures.some(l => l.id === lecId), 'lecture not searchable after FTS rebuild');
    const audit = processAudit(inst.proc.pid, inst.dataDir);
    assert.equal(audit.children.length + audit.stray.length, 0, `child leak after restart: ${JSON.stringify(audit)}`);
    log(4, 'boot recovery: stale jobs, metadata repair, FTS5 rebuild, API functional', 'PASS',
      `stale_jobs_error=2/2 ('interrupted by restart'), audio_path=media/${lecId.slice(0, 8)}/audio.opus, ` +
      `duration_sec=${repaired.duration_sec}, fts=${counts.fl}/${counts.l}, ` +
      `GET health/lectures/search=200/200/200, child_leaks=0`);
  } finally {
    await inst.stop();
    try { fs.rmSync(toneDir, { recursive: true, force: true }); } catch {}
  }
}

async function group5ResourceBounds() {
  /* copyFonts=false keeps the isolated server under the 195 MiB shared exec cap during repeated ZIP cycles. */
  const inst = await spawnInstance({ label: 'g5-resource', asrConcurrency: 2, copyFonts: false,
    extraEnv: { QA_R2_ASR_DELAY_MS: '80' } });
  const toneDir = mkdtemp('huwayni-r2-tones5-');
  try {
    const base = inst.base;
    const tone = makeTone(path.join(toneDir, 'seed.mp3'), 440, 0.9);
    const upId = await uploadInit(base, 'res-seed.mp3', tone.length);
    await req(base, `/api/uploads/${upId}/chunk?offset=0`, {
      method: 'PUT', body: tone, headers: { 'Content-Type': 'application/octet-stream' },
    });
    const done = await uploadComplete(base, upId, 'Resource Seed');
    await waitJob(base, done.jobId, 60000);
    const baseline = tempInventory(inst.dataDir);

    /* 3 export / archive-import cycles. */
    let maxZipBytes = 0;
    const cycleResults = [];
    for (let c = 0; c < 3; c++) {
      const exp = await req(base, '/api/archive/export', { raw: true, timeoutMs: 60000 });
      assert.equal(exp.status, 200, `archive export ${c}: ${exp.status} ${JSON.stringify(exp.data)}`);
      assert.ok(exp.data.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])), 'invalid ZIP magic');
      maxZipBytes = Math.max(maxZipBytes, exp.data.length);
      const imp = await req(base, '/api/archive/import?mode=merge', {
        method: 'POST', body: exp.data, headers: { 'Content-Type': 'application/zip' }, timeoutMs: 60000,
      });
      assert.equal(imp.status, 200, `archive import ${c}: ${imp.status} ${JSON.stringify(imp.data)}`);
      assert.equal(imp.data.ok, true);
      /* Allow the server's import finally{} unlink to finish after res.json() flushes. */
      let inv;
      try {
        await pollUntil(() => {
          inv = tempInventory(inst.dataDir);
          return inv.byPattern.importZip.length === 0;
        }, { timeoutMs: 2000, intervalMs: 50, label: `import temp cleanup cycle ${c}` });
      } catch (e) {
        throw new Error(`unlinked import temp missing after 2s (cycle ${c}): ${JSON.stringify(inv.byPattern.importZip)}`);
      }
      assert.equal(inv.byPattern.part.length + inv.byPattern.f32.length +
        inv.byPattern.snapshotSqlite.length + inv.byPattern.importSqlite.length, 0,
        `temp leak after cycle ${c}: ${JSON.stringify(inv.byPattern)}`);
      assert.ok(inv.byPattern.preImportZip.length <= c + 1, 'unbounded pre-import backups');
      cycleResults.push({ cycle: c + 1, zipBytes: exp.data.length, safetyBackups: inv.byPattern.preImportZip.length });
    }
    log(5, '3x archive export/import cycles', 'PASS',
      `cycles=3, zip_bytes=${maxZipBytes}, pre_import_backups=${cycleResults[2].safetyBackups}, ` +
      `temp_leftovers=0`);

    /* 20x upload init + chunk + cancel. */
    let initOk = 0, chunkOk = 0, cancelOk = 0, partAfterCancel = 0;
    for (let i = 0; i < 20; i++) {
      const id = await uploadInit(base, `cancel-${i}.bin`, 8192);
      initOk++;
      const cr = await req(base, `/api/uploads/${id}/chunk?offset=0`, {
        method: 'PUT', body: Buffer.alloc(1024, 0x41 + (i % 26)),
        headers: { 'Content-Type': 'application/octet-stream' },
      });
      if (cr.status === 200) chunkOk++;
      const del = await req(base, `/api/uploads/${id}`, { method: 'DELETE' });
      if (del.status === 200) cancelOk++;
      partAfterCancel += tempInventory(path.join(inst.dataDir, 'uploads')).byPattern.part.length;
    }
    assert.equal(initOk, 20); assert.equal(chunkOk, 20); assert.equal(cancelOk, 20);
    assert.equal(partAfterCancel, 0, `orphan .part during cancel cycles=${partAfterCancel}`);
    await wait(300);
    const db = inst.db();
    const openUploads = db.prepare("SELECT count(*) AS n FROM uploads WHERE status='open'").get().n;
    db.close();
    assert.equal(openUploads, 0, `open uploads lingering=${openUploads}`);
    log(5, '20x upload init/chunk/cancel cycles', 'PASS',
      `init=${initOk}, chunks=${chunkOk}, cancels=${cancelOk}, orphan_part_checks=20/20 clean, open_uploads=0`);

    /* Final bounded inventory + no leaked children. */
    const final = tempInventory(inst.dataDir);
    const p = final.byPattern;
    const hardLeaks = p.part.length + p.f32.length + p.importZip.length +
      p.snapshotSqlite.length + p.importSqlite.length;
    assert.equal(hardLeaks, 0, `temp leftovers: ${JSON.stringify(p)}`);
    assert.ok(p.preImportZip.length <= 3, `pre-import backups=${p.preImportZip.length}`);
    const bound = baseline.totalBytes + 5 * maxZipBytes + 2 * 1024 * 1024;
    assert.ok(final.totalBytes <= bound, `DATA_DIR grew unbounded: ${final.totalBytes} > ${bound}`);
    const audit = processAudit(inst.proc.pid, inst.dataDir);
    assert.equal(audit.children.length + audit.stray.length, 0, `child leak before teardown: ${JSON.stringify(audit)}`);
    await inst.stop();
    const afterStop = processAudit(undefined, inst.dataDir);
    assert.equal(afterStop.children.length + afterStop.stray.length, 0,
      `child leak after teardown: ${JSON.stringify(afterStop)}`);
    log(5, 'bounded DATA_DIR + no child leaks after teardown', 'PASS',
      `baseline_bytes=${baseline.totalBytes}, final_bytes=${final.totalBytes}, bound=${bound}, ` +
      `part=0, f32=0, import_zip=0, snapshot=0, pre_import_backups=${p.preImportZip.length}, ` +
      `child_leaks_before=0, child_leaks_after=0`);
  } finally {
    await inst.stop();
    try { fs.rmSync(toneDir, { recursive: true, force: true }); } catch {}
  }
}

async function main() {
  const t0 = Date.now();
  const live = await liveWhitelistCheck();
  console.log('=== QA ROUND 2: CONCURRENCY, RESOURCE & CRASH RECOVERY ===');
  console.log('Live whitelist GETs (127.0.0.1:3780 only):', JSON.stringify(live));
  console.log('Isolated instances: DATA_DIR=/tmp mkdtemp, PORT=3802+, NODE_OPTIONS=--max-old-space-size=32 + ASR shim\n');

  const groups = [
    [1, 'Concurrent uploads & queue', group1ConcurrentUploads],
    [2, 'Job-control races', group2JobControlRaces],
    [3, 'Concurrent CRUD', group3ConcurrentCrud],
    [4, 'Crash recovery', group4CrashRecovery],
    [5, 'Resource bounds', group5ResourceBounds],
  ];
  /* Optional single-group mode for constrained hosts: node ... --group 2 */
  const gi = process.argv.indexOf('--group');
  const onlyGroup = gi >= 0 ? Number(process.argv[gi + 1]) : null;
  const selected = onlyGroup ? groups.filter(([n]) => n === onlyGroup) : groups;
  if (!selected.length) throw new Error(`unknown --group ${onlyGroup}`);
  for (const [num, title, fn] of selected) {
    try { await fn(); }
    catch (e) {
      groupFailures++;
      log(num, `GROUP ${num} FAILURE (${title})`, 'FAIL', 'aborted', e.stack || e.message);
    }
    console.log('');
  }
  const pass = results.filter(r => r.status === 'PASS').length;
  const fail = results.filter(r => r.status === 'FAIL').length;
  const skip = results.filter(r => r.status === 'SKIP').length;
  console.log('=== SUMMARY ===');
  console.log(`checks: pass=${pass}, fail=${fail}, skip=${skip}; groups_failed=${groupFailures}`);
  console.log(`elapsed_ms=${Date.now() - t0}`);
  console.log(JSON.stringify({ live, groups_failed: groupFailures, pass, fail, skip, results }, null, 2));
  if (fail || groupFailures) process.exitCode = 1;
}

main().catch(e => { console.error(e); process.exitCode = 1; });
