'use strict';
/**
 * QA Round-2 low-memory ASR child shim (loaded via NODE_OPTIONS=--require).
 *
 * Deterministic Arabic piece generator driven by real PCM byte length, with a
 * controllable delay and optional start marker so crash-recovery tests can
 * SIGKILL the server at a known mid-job point. Replaces ONLY the
 * scripts/asr-worker.js child; ffmpeg decode/encode, SQLite, FTS, queue and
 * exports stay genuine. NEVER loaded by the production server.
 */
const fs = require('node:fs');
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

function fakeWorker(pcmPath, delayMs) {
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
  const marker = process.env.QA_R2_ASR_START_MARKER;
  if (marker) {
    try { fs.writeFileSync(marker, JSON.stringify({ pid: process.pid, pcmPath, at: Date.now() })); } catch {}
  }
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
    const delayMs = Math.max(0, Number(process.env.QA_R2_ASR_DELAY_MS ?? 400));
    return fakeWorker(args[2], delayMs);
  }
  return realSpawn(cmd, args, opts);
};
