'use strict';
/** Phase-1 verification: ffmpeg -> f32le 16 kHz mono temp file -> TinyASR WASM. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { transcribe } = require('../src/server/tinyasr');

const file = process.argv[2];
if (!file) { console.error('usage: node scripts/test_asr.js <audio-file>'); process.exit(2); }
const tmp = path.join(os.tmpdir(), `tinyasr-${process.pid}.f32`);
try {
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', '16000', tmp], {
    stdio: 'inherit',
  });
  if (r.status !== 0) process.exit(r.status || 1);
  transcribe(fs.createReadStream(tmp, { highWaterMark: 1 << 16 }))
    .then((res) => console.log(JSON.stringify(res, null, 2)))
    .catch((err) => { console.error(err); process.exitCode = 1; });
} finally {
  /* cleaned after transcribe settles via process exit hook */
  process.on('exit', () => { try { fs.unlinkSync(tmp); } catch {} });
}
