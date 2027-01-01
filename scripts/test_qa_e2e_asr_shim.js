'use strict';
/**
 * QA-ONLY low-memory ASR child shim (loaded via NODE_OPTIONS=--require).
 *
 * Environment constraint: the shared exec memory budget on this host is 195 MiB,
 * while TinyASR's WASM child reaches ~169 MiB RSS by itself and the 48 MiB-capped
 * server uses ~71 MiB RSS. Genuine ASR via the server therefore cannot run here
 * (240 MiB > 195 MiB). This shim replaces ONLY the `scripts/asr-worker.js` child
 * with a deterministic Arabic piece generator driven by the real PCM byte length.
 *
 * Everything else stays genuine: ffmpeg decode/opus encoding/silencedetect,
 * batched ASR queue + resume_json cursor, pause/resume/stop, SQLite, FTS,
 * transcript.* sync files, exports and ZIP import/export.
 *
 * NEVER loaded by the production server.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn: realSpawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

const WORD_BANK = [
  'أحمدُ إبراهيمَ', 'آيةَ هبةِ', 'الْعِلْمُ نُورٌ', 'وَالْقَلَمُ مِيزانُ',
  'موسىٰ بنُ', 'عمرانَ عليه', 'السلامُ.', 'مدرسةُ الإيمانِ',
  'بالآخرةِ.', 'تيمّموا بالصعيدِ', 'الطيبِ.', 'أئمةُ أهلِ',
  'السنةِ والجماعةِ.', 'الحمدُ للهِ', 'ربِّ العالمينَ.', 'إنما الأعمالُ',
  'بالنياتِ.',
];

function fakeWorker(pcmPath, delayMs = 400) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = -1;
  let timer = null;
  let done = false;
  const finish = (code, signal) => {
    if (done) return;
    done = true;
    if (timer) clearTimeout(timer);
    child.emit('close', code, signal);
  };
  child.kill = () => { finish(null, 'SIGKILL'); return true; };
  timer = setTimeout(() => {
    if (done) return;
    try {
      const size = fs.statSync(pcmPath).size;
      const durationSec = Math.max(0.2, size / (16000 * 4));
      const step = 1.2;
      const segments = [];
      let i = 0;
      for (let t = 0; t < durationSec; t += step, i++) {
        const end = Math.min(durationSec, t + 1.0);
        if (end <= t) break;
        segments.push({
          start: +t.toFixed(3),
          end: +end.toFixed(3),
          text: WORD_BANK[i % WORD_BANK.length],
        });
      }
      child.stdout.end(JSON.stringify({ version: 10, lang: 'ar', qa_shim: true, segments }));
      child.stderr.end('');
      setImmediate(() => finish(0, null));
    } catch (e) {
      child.stderr.end(String(e.message));
      child.stdout.end('');
      setImmediate(() => finish(1, null));
    }
  }, delayMs);
  return child;
}

require('node:child_process').spawn = function qaSpawn(cmd, args, opts) {
  if (cmd === process.execPath && Array.isArray(args) &&
      typeof args[1] === 'string' && args[1].replace(/\\/g, '/').endsWith('/scripts/asr-worker.js')) {
    return fakeWorker(args[2]);
  }
  return realSpawn(cmd, args, opts);
};

/* Avoid unused-import warning if path is not referenced elsewhere. */
void path;
