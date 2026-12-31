'use strict';
/** One-off idempotent migration: reassemble existing piece-level sync_segments into sentences.
 *  Takes a consistent SQLite backup first; never modifies raw audio or deletes lectures. */
const fs = require('node:fs');
const path = require('node:path');
const { db, DATA_DIR, now, uid, rebuildSearchIndex, listLectures } = require('../src/server/db');
const { reassemblePieces, REASSEMBLE_DEFAULTS } = require('../src/server/tinyasr');
const { sha256Text } = require('../src/server/crypto');
const { writeSyncFiles } = require('../src/server/exporters');

const BACKUPS = path.join(DATA_DIR, 'backups');
fs.mkdirSync(BACKUPS, { recursive: true });
const backup = path.join(BACKUPS, `archive-before-sentence-backfill-${Date.now()}.sqlite`);
db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
console.log('backup:', backup);

let migrated = 0;
for (const lec of listLectures()) {
  const pieces = db.prepare('SELECT idx, start_ms, end_ms, text FROM sync_segments WHERE lecture_id=? ORDER BY idx').all(lec.id);
  if (!pieces.length) { console.log(`skip ${lec.id.slice(0, 8)}: no segments`); continue; }
  const sentences = reassemblePieces(
    pieces.map(s => ({ start: s.start_ms / 1000, end: s.end_ms / 1000, text: s.text })),
    REASSEMBLE_DEFAULTS
  );
  if (!sentences.length) continue;
  if (sentences.length === pieces.length && sentences[0].text === pieces[0].text) {
    console.log(`skip ${lec.id.slice(0, 8)}: already sentence-level (${pieces.length})`);
    continue;
  }
  const before = db.prepare('SELECT approved_text, formatted_text, raw_text FROM text_state WHERE lecture_id=?').get(lec.id);
  const beforeText = before?.approved_text || before?.formatted_text || before?.raw_text || '';
  const rawText = sentences.map(s => s.text).join('\n');
  const hash = sha256Text(rawText);

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM sync_segments WHERE lecture_id=?').run(lec.id);
    const ins = db.prepare('INSERT INTO sync_segments (lecture_id, idx, start_ms, end_ms, text) VALUES (?,?,?,?,?)');
    sentences.forEach((s, idx) => ins.run(lec.id, idx, s.start_ms, s.end_ms, s.text));
    db.prepare(`INSERT INTO text_state (lecture_id, raw_text, formatted_text, approved_text, revision_no, word_hash)
      VALUES (?, ?, ?, ?, 1, ?)
      ON CONFLICT(lecture_id) DO UPDATE SET raw_text=excluded.raw_text,
        formatted_text=excluded.formatted_text, approved_text=excluded.approved_text,
        revision_no=1, word_hash=excluded.word_hash`).run(lec.id, rawText, rawText, rawText, hash);
    db.prepare('INSERT INTO text_revisions (id, lecture_id, kind, before_hash, after_hash, diff_json, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(uid(), lec.id, 're_asr', sha256Text(beforeText), hash,
        JSON.stringify({ note: 'piece-to-sentence reassembly', from_pieces: pieces.length, to_sentences: sentences.length }), now());
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  writeSyncFiles(lec.id);
  console.log(`migrated ${lec.id.slice(0, 8)}: ${pieces.length} pieces -> ${sentences.length} sentences`);
  sentences.forEach((s, i) => console.log(`  [${i}] ${(s.start_ms / 1000).toFixed(2)}-${(s.end_ms / 1000).toFixed(2)}  ${s.text}`));
  migrated++;
}
rebuildSearchIndex();
console.log('DONE, migrated lectures:', migrated);
