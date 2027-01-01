'use strict';
/* Read-only exploratory snapshot inspector for R3 live data integrity audit. */
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const LIVE = '/home/administrator/.openclaw/workspace/projects/huwayni-archive/data/archive.sqlite';
const snap = `/tmp/huwayni-r3-snapshot-${process.pid}.sqlite`;
if (fs.existsSync(snap)) fs.unlinkSync(snap);
const live = new DatabaseSync(LIVE, { readOnly: true });
try {
  live.exec(`VACUUM INTO '${snap}'`);
} finally { live.close(); }
try {
  const db = new DatabaseSync(snap, { readOnly: true });
  const tables = db.prepare("SELECT name, type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_data' AND name NOT LIKE '%_idx' AND name NOT LIKE '%_content' ORDER BY name").all();
  console.log('OBJECTS:', tables.map(t => `${t.type}:${t.name}`).join(', '));
  for (const t of tables.filter(t => t.type === 'table')) {
    try { console.log('COUNT', t.name, db.prepare(`SELECT COUNT(*) AS c FROM "${t.name}"`).get().c); }
    catch (e) { console.log('COUNT', t.name, 'ERR', e.message); }
  }
  console.log('--- settings ---');
  for (const r of db.prepare('SELECT key, length(value) AS len, substr(value,1,60) AS preview FROM settings ORDER BY key').all()) {
    console.log('SETTING', r.key, r.len, JSON.stringify(r.preview));
  }
  console.log('--- jobs ---');
  for (const r of db.prepare('SELECT id, lecture_id, kind, status, progress, length(resume_json) AS rlen, length(result_json) AS jlen FROM jobs').all()) console.log('JOB', JSON.stringify(r));
  console.log('--- text_state ---');
  for (const r of db.prepare('SELECT lecture_id, revision_no, word_hash, length(raw_text) AS raw_len, length(formatted_text) AS fmt_len, length(approved_text) AS app_len FROM text_state').all()) console.log('TS', JSON.stringify(r));
  console.log('--- text_revisions ---');
  for (const r of db.prepare('SELECT id, lecture_id, kind, before_hash, after_hash, diff_json FROM text_revisions ORDER BY lecture_id, created_at').all()) console.log('TR', JSON.stringify(r));
  console.log('--- series/settings/uploads ---');
  console.log('SERIES', JSON.stringify(db.prepare('SELECT * FROM series').all()));
  console.log('UPLOADS', JSON.stringify(db.prepare('SELECT id, filename, total_size, received, status FROM uploads').all()));
  console.log('--- sample lecture ---');
  const lec = db.prepare('SELECT * FROM lectures LIMIT 3').all();
  for (const l of lec) console.log('LEC', JSON.stringify({ id: l.id, title: l.title, media_state: l.media_state, original_path: l.original_path, audio_path: l.audio_path, cover_path: l.cover_path, cover_sheikh: l.cover_sheikh, duration_sec: l.duration_sec, last_position_sec: l.last_position_sec }));
  db.close();
} finally {
  fs.unlinkSync(snap);
}
