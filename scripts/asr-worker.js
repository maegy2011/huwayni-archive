'use strict';
/** Short-lived ASR child process: loads TinyASR WASM, transcribes one f32le PCM file, exits (releases ~120 MiB). */
const fs = require('node:fs');
const { transcribe } = require('../src/server/tinyasr');

const pcmPath = process.argv[2];
if (!pcmPath) { console.error('usage: node scripts/asr-worker.js <pcm.f32>'); process.exit(2); }
transcribe(fs.createReadStream(pcmPath, { highWaterMark: 1 << 16 }), { lang: 'ar', beam: 4 })
  .then(res => { process.stdout.write(JSON.stringify(res)); })
  .catch(err => { console.error(err.stack || err.message); process.exit(1); });
