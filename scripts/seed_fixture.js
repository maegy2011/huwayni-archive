'use strict';
/** Seed a verified standalone ASR result into the archive (for API tests under low-memory sandboxes). */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { db, DATA_DIR, now, uid, rebuildSearchIndex } = require('../src/server/db');
const { sha256Text } = require('../src/server/crypto');
const { writeSyncFiles } = require('../src/server/exporters');
const { detectSilence } = require('../src/server/pipeline');

const asrJson = process.argv[2], mediaFile = process.argv[3];
if (!asrJson || !mediaFile) { console.error('usage: node scripts/seed_fixture.js <asr.json> <media.mp3>'); process.exit(2); }
const res = JSON.parse(fs.readFileSync(asrJson, 'utf8'));
const id = uid(), dir = path.join(DATA_DIR, 'media', id);
fs.mkdirSync(dir, { recursive: true });
const original = path.join(dir, 'original.mp3');
const audio = path.join(dir, 'audio.opus');
fs.copyFileSync(mediaFile, original);
const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', original, '-vn', '-c:a', 'libopus', '-b:a', '64k', '-ac', '1', audio], { stdio: 'inherit' });
if (r.status !== 0) process.exit(1);
const gaps = detectSilence(audio);
const segs = res.segments.map((s, idx) => ({
  idx, start_ms: Math.round(s.start * 1000), end_ms: Math.round(s.end * 1000),
  text: String(s.text).replace(/\n+/g, ' ').trim(),
}));
const raw = segs.map(s => s.text).join('\n');
const h = sha256Text(raw), ts = now();
db.prepare(`INSERT INTO lectures (id, title, description, category, tags_json, media_state,
  original_path, audio_path, original_mime, duration_sec, last_position_sec, silence_gaps_json, created_at, updated_at)
  VALUES (?,?,?,?,?,'full',?,?,'audio/mpeg',?,0,?,?,?)`)
  .run(id, 'الفاتحة — اختبار التفريغ', 'تجربة تفريغ عربي حرفي', 'قرآن', '["اختبار"]',
    original, audio, Math.max(...segs.map(s => s.end_ms)) / 1000, JSON.stringify(gaps), ts, ts);
db.prepare('INSERT INTO text_state (lecture_id, raw_text, formatted_text, approved_text, revision_no, word_hash) VALUES (?,?,?,?,1,?)')
  .run(id, raw, raw, raw, h);
const ins = db.prepare('INSERT INTO sync_segments (lecture_id, idx, start_ms, end_ms, text) VALUES (?,?,?,?,?)');
for (const s of segs) ins.run(id, s.idx, s.start_ms, s.end_ms, s.text);
db.prepare('INSERT INTO text_revisions (id, lecture_id, kind, before_hash, after_hash, diff_json, created_at) VALUES (?,?,?,?,?,?,?)')
  .run(uid(), id, 'raw', '', h, JSON.stringify({ words: segs.length }), ts);
rebuildSearchIndex();
writeSyncFiles(id);
console.log(id);
