'use strict';
/**
 * QA ROUND 3 — realistic archive seeder for isolated DATA_DIR.
 * Seeds directly into the app's own SQLite schema (WAL + FTS5 trigram) and measures
 * seeding + rebuildSearchIndex() + resulting DB/WAL sizes.
 * Prints one JSON line for the parent benchmark.
 */
const fs = require('node:fs');
const path = require('node:path');
const { db, DATA_DIR, rebuildSearchIndex, uid } = require('../src/server/db');

const LECTURES = 150;
const SEGMENTS_PER_LECTURE = 60;
const NOTES = 300;
const SERIES = 20;
const ITEMS_PER_SERIES = 5;
const JOBS = 200;

const TOPICS = [
  'العلم نور والقلم ميزان في طلب الأمانة',
  'العبادة على بصيرة واتباع السنة والجماعة',
  'فضل طلب العلم ولة الحديث وحفظ الأمانة',
  'تزكية النفس بالعبادة والذكر والتلاوة',
  'منهج أهل السنة في العقيدة والعبادة',
  'أدب الطالب مع الشيخ والعلم النافع',
  'الزهد والورع في طلب العلم والعبادة',
  'القرآن الكريم وتدبر معانيه في العبادة',
];
const CATEGORIES = ['العقيدة', 'الحديث', 'الفقه', 'السيرة', 'التزكية', 'القرآن'];
const TAGS = ['العلم', 'العبادة', 'السنة', 'الحديث', 'القرآن', 'الأمانة'];
const PHRASES = [
  'إنما العلم بالتعلم وإنما العبادة بالبصيرة والاتباع',
  'قال النبي صلى الله عليه وسلم من يرد الله به خيرا يفقهه في الدين',
  'العبادة مبنية على العلم الخالص والنية الصادقة والعمل بالسنة',
  'طلب العلم فريضة على كل مسلم ومسلمه ولا يزال العالم متواضعا',
  'أئمة أهل السنة والجماعة حفظوا الحديث وضبطوا الأصول والفروع',
  'القلب السليم لا يسلم إلا بذكر الله ومحبة العبادة والخشوع',
  'تجدد العبادة بكل وقت وإن قل العمل فالنية الصالحة تبلغ البلاغ',
  'العلم النافع ما نفع صاحبه في دينه ودنياه وورثه الخشية والتقى',
  'التمسك بالجماعة والاعتصام بالعروة الوثقى سبب النجاة والبركة',
  'حفظ الأمانة في العلم والفتوى والعبادة من أعظم ما يوصى به',
];
const NOTE_TITLES = [
  'فائدة في طلب العلم', 'مسألة في العبادة', 'تنبيه على الأمانة',
  'دليل من السنة', 'لزمة في التزكية', 'جمع بين العلم والعمل',
];
const pad = n => String(n).padStart(3, '0');
const iso = i => new Date(Date.UTC(2025, 0, 1, 0, 0, 0) + i * 60000).toISOString();

function run() {
  const t0 = performance.now();
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA cache_size = -2048;
  `);

  const insLec = db.prepare(`INSERT INTO lectures
    (id, title, description, category, tags_json, media_state, original_path, audio_path,
     cover_path, cover_sheikh, original_mime, duration_sec, last_position_sec,
     playback_prefs_json, silence_gaps_json, created_at, updated_at)
    VALUES (?,?,?,?,?,'full',NULL,NULL,NULL,'','audio/mpeg',?,0,'{}','[]',?,?)`);
  const insText = db.prepare(`INSERT INTO text_state
    (lecture_id, raw_text, formatted_text, approved_text, revision_no, word_hash)
    VALUES (?,'','','',0,'')`);
  const insSeg = db.prepare('INSERT INTO sync_segments (lecture_id, idx, start_ms, end_ms, text) VALUES (?,?,?,?,?)');
  const insNote = db.prepare(`INSERT INTO notes
    (id, lecture_id, start_sec, end_sec, title, description, tags_json, category, origin, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,'manual',?,?)`);
  const insSeries = db.prepare('INSERT INTO series (id, title, description, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?)');
  const insItem = db.prepare('INSERT INTO series_items (series_id, lecture_id, sort_order) VALUES (?,?,?)');
  const insJob = db.prepare(`INSERT INTO jobs
    (id, lecture_id, kind, status, progress, message, error, created_at, updated_at)
    VALUES (?,?,'transcribe','done',1.0,?,'',?,?)`);

  const lecIds = [];
  const noteIds = [];
  const seriesIds = [];

  /* Single transaction: deterministic insert order + minimal fsync overhead. */
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let i = 0; i < LECTURES; i++) {
      const id = `lec-${pad(i + 1)}`;
      lecIds.push(id);
      const ts = iso(i);
      const topic = TOPICS[i % TOPICS.length];
      const title = `محاضرة ${i + 1}: ${topic}`;
      const description = `شرح مسائل العلم والعبادة والسنة والجماعة في ${topic} مع ذكر الأدلة من القرآن والحديث والأمانة في النقل.`;
      const category = CATEGORIES[i % CATEGORIES.length];
      const tags = JSON.stringify([TAGS[i % TAGS.length], TAGS[(i + 2) % TAGS.length], TAGS[(i + 4) % TAGS.length]]);
      insLec.run(id, title, description, category, tags, 2400 + (i % 40) * 180, ts, ts);
      insText.run(id);
      for (let j = 0; j < SEGMENTS_PER_LECTURE; j++) {
        const p1 = PHRASES[(i + j) % PHRASES.length];
        const text = `${p1}، في الدرس ${pad(i + 1)} من ${topic}.`;
        const start = j * 60000;
        insSeg.run(id, j, start, start + 58000, text);
      }
      for (let k = 0; k < 2; k++) {
        const nid = `note-${pad(i * 2 + k + 1)}`;
        noteIds.push(nid);
        const nts = iso(LECTURES + i * 2 + k);
        insNote.run(nid, id, (k + 1) * 600, (k + 1) * 600 + 180,
          `${NOTE_TITLES[(i + k) % NOTE_TITLES.length]} ${i + 1}`,
          `فائدة في العلم والعبادة والأمانة: ${PHRASES[(i + k) % PHRASES.length]}.`,
          JSON.stringify([TAGS[(i + k) % TAGS.length], 'العبادة']), category, nts, nts);
      }
    }
    for (let s = 0; s < SERIES; s++) {
      const sid = `series-${pad(s + 1)}`;
      seriesIds.push(sid);
      const sts = iso(s);
      insSeries.run(sid, `سلسلة ${s + 1}: ${TOPICS[s % TOPICS.length]}`,
        `مجموعة محاضرات في العلم والعبادة والسنة ${s + 1}`, s, sts, sts);
      for (let j = 0; j < ITEMS_PER_SERIES; j++) {
        insItem.run(sid, lecIds[(s * 7 + j * 3) % LECTURES], j);
      }
    }
    for (let j = 0; j < JOBS; j++) {
      const jts = iso(1000 + j);
      insJob.run(`job-${pad(j + 1)}`, lecIds[j % LECTURES],
        `أتمّت المعالجة ${j + 1}: العلم والعبادة`, jts, jts);
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }
  const seedMs = performance.now() - t0;

  const t1 = performance.now();
  rebuildSearchIndex();
  const rebuildMs = performance.now() - t1;

  const counts = {
    lectures: db.prepare('SELECT count(*) n FROM lectures').get().n,
    segments: db.prepare('SELECT count(*) n FROM sync_segments').get().n,
    notes: db.prepare('SELECT count(*) n FROM notes').get().n,
    series: db.prepare('SELECT count(*) n FROM series').get().n,
    series_items: db.prepare('SELECT count(*) n FROM series_items').get().n,
    jobs: db.prepare('SELECT count(*) n FROM jobs').get().n,
    fts_lectures: db.prepare('SELECT count(*) n FROM fts_lectures').get().n,
    fts_notes: db.prepare('SELECT count(*) n FROM fts_notes').get().n,
    fts_segments: db.prepare('SELECT count(*) n FROM fts_segments').get().n,
  };
  const sizes = {};
  for (const suffix of ['archive.sqlite', 'archive.sqlite-wal', 'archive.sqlite-shm']) {
    const p = path.join(DATA_DIR, suffix);
    try { sizes[suffix] = fs.statSync(p).size; } catch { sizes[suffix] = 0; }
  }
  sizes.total = sizes['archive.sqlite'] + sizes['archive.sqlite-wal'] + sizes['archive.sqlite-shm'];
  const rssKb = Number(/^VmRSS:\s+(\d+)/m.exec(fs.readFileSync('/proc/self/status', 'utf8'))?.[1] || 0);
  console.log(JSON.stringify({
    seed_ms: +seedMs.toFixed(2),
    rebuild_search_index_ms: +rebuildMs.toFixed(2),
    counts, sizes, seeder_rss_mb: +(rssKb / 1024).toFixed(2),
  }));
}

run();
