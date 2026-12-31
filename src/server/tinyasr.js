'use strict';
/**
 * TinyASR Arabic ASR via the official prebuilt WASM C-API (web/tinyasr.wasm).
 * No Rust toolchain required at runtime; ~120 MiB RAM, streaming 16 kHz f32le mono.
 * Model: TelegramMessenger/TinyASR models/ar.tzf (Apache-2.0).
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const WASM_PATH = path.join(ROOT, 'native', 'models', 'tinyasr.wasm');
const ASR_PATH = path.join(ROOT, 'native', 'models', 'ar.tzf');
const VAD_PATH = path.join(ROOT, 'native', 'models', 'silero_vad.onnx');
const PARA_PATH = path.join(ROOT, 'native', 'models', 'tinypar.tpar');

const CHUNK_SAMPLES = 16000; // 1 s at 16 kHz
let instance = null;
let modelsPtr = 0;

function readCString(exports, ptr) {
  if (!ptr) return '';
  const mem = new Uint8Array(exports.memory.buffer);
  let end = ptr;
  while (end < mem.length && mem[end] !== 0) end++;
  return new TextDecoder('utf-8').decode(mem.subarray(ptr, end));
}

function copyIntoWasm(exports, bytes) {
  const ptr = exports.tinyasr_alloc(bytes.length);
  if (!ptr) throw new Error('tinyasr_alloc failed');
  new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
  return ptr;
}

/** Stream a file directly into WASM memory without holding a full JS Buffer. */
async function copyFileIntoWasm(exports, filePath) {
  const size = fs.statSync(filePath).size;
  const ptr = exports.tinyasr_alloc(size);
  if (!ptr) throw new Error('tinyasr_alloc failed');
  let off = 0;
  for await (const chunk of fs.createReadStream(filePath, { highWaterMark: 1 << 18 })) {
    new Uint8Array(exports.memory.buffer, ptr + off, chunk.length).set(chunk);
    off += chunk.length;
  }
  return { ptr, size };
}

async function loadModel() {
  if (instance && modelsPtr) return { exports: instance.exports, modelsPtr };
  const bytes = fs.readFileSync(WASM_PATH);
  const { instance: inst } = await WebAssembly.instantiate(bytes, {
    env: { now: () => Date.now() / 1000 },
  });
  const e = inst.exports;
  const errPtr = e.tinyasr_alloc(1024);
  const asr = await copyFileIntoWasm(e, ASR_PATH);
  const vad = await copyFileIntoWasm(e, VAD_PATH);
  const para = await copyFileIntoWasm(e, PARA_PATH);
  const m = e.tinyasr_load(asr.ptr, asr.size, vad.ptr, vad.size, errPtr, 1024);
  e.tinyasr_dealloc(asr.ptr, asr.size);
  e.tinyasr_dealloc(vad.ptr, vad.size);
  if (!m) {
    const err = readCString(e, errPtr);
    e.tinyasr_dealloc(para.ptr, para.size);
    e.tinyasr_dealloc(errPtr, 1024);
    throw new Error(`tinyasr_load: ${err}`);
  }
  if (!e.tinyasr_set_para(m, para.ptr, para.size, errPtr, 1024)) {
    const err = readCString(e, errPtr);
    e.tinyasr_dealloc(para.ptr, para.size);
    e.tinyasr_dealloc(errPtr, 1024);
    e.tinyasr_free(m);
    throw new Error(`tinyasr_set_para: ${err}`);
  }
  e.tinyasr_dealloc(para.ptr, para.size);
  e.tinyasr_dealloc(errPtr, 1024);
  instance = inst;
  modelsPtr = m;
  return { exports: e, modelsPtr: m };
}

/**
 * Transcribe a stream of f32le mono 16 kHz audio chunks.
 * @param {AsyncIterable<Buffer>|Buffer} input
 * @param {{lang?:string, beam?:number}} opts
 * @returns {Promise<{version:number, lang:string, segments:Array<{text:string,start:number,end:number}>}>}
 */
async function transcribe(input, opts = {}) {
  const { exports: e, modelsPtr: m } = await loadModel();
  const lang = opts.lang || 'ar';
  const beam = opts.beam ?? 4;
  const errPtr = e.tinyasr_alloc(1024);
  const langBytes = Buffer.from(lang + '\0', 'utf-8');
  const langPtr = copyIntoWasm(e, langBytes);
  const f = e.tinyasr_file_new(m, langPtr, beam, errPtr, 1024);
  e.tinyasr_dealloc(langPtr, langBytes.length);
  if (!f) {
    const err = readCString(e, errPtr);
    e.tinyasr_dealloc(errPtr, 1024);
    throw new Error(`tinyasr_file_new: ${err}`);
  }
  const segments = [];
  const drain = () => {
    let out;
    while ((out = e.tinyasr_file_next(f)) !== 0) {
      const s = readCString(e, out);
      if (!s || s === 'null') break;
      const arr = JSON.parse(s);
      for (const seg of arr) segments.push(seg);
    }
  };
  const bufPtr = e.tinyasr_alloc(CHUNK_SAMPLES * 4);
  let pending = Buffer.alloc(0);
  const pushFloats = (floatBuf) => {
    const n = floatBuf.length;
    new Float32Array(e.memory.buffer, bufPtr, n).set(floatBuf);
    e.tinyasr_file_push(f, bufPtr, n);
    drain();
  };

  const chunks = Buffer.isBuffer(input) ? [input] : input;
  for await (const chunk of chunks) {
    pending = Buffer.concat([pending, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    const wholeFloats = Math.floor(pending.length / 4);
    for (let off = 0; off + CHUNK_SAMPLES <= wholeFloats; off += CHUNK_SAMPLES) {
      const slice = new Float32Array(pending.buffer, pending.byteOffset + off * 4, CHUNK_SAMPLES);
      pushFloats(slice);
    }
    const consumed = Math.floor(wholeFloats / CHUNK_SAMPLES) * CHUNK_SAMPLES * 4;
    pending = pending.subarray(consumed);
  }
  if (pending.length >= 4) {
    const n = Math.floor(pending.length / 4);
    pushFloats(new Float32Array(pending.buffer, pending.byteOffset, n));
  }
  e.tinyasr_file_finish(f);
  drain();
  e.tinyasr_file_free(f);
  e.tinyasr_dealloc(bufPtr, CHUNK_SAMPLES * 4);
  e.tinyasr_dealloc(errPtr, 1024);
  return { version: e.tinyasr_version(), lang, segments };
}

/* ---------------------------------------------------------------------------
 * TinyASR's `tinyasr_file_next()` emits word/piece-level timed units, not
 * sentences. Reassemble them into sentence-aligned sync_segments without ever
 * changing the word sequence (C1/C2 invariants: verbatim, order-preserving).
 * ------------------------------------------------------------------------- */
/* Calibrated on a 90 s real Arabic lecture probe (104 word-level pieces):
 * TinyASR already emits [.؟!] at true sentence ends; intra-sentence pauses reach
 * 2.04 s, so a 1.5 s gap threshold split every clause. 3 s is a genuine pause.
 * Length caps only guard run-on speech and prefer a clause [،:] boundary. */
const REASSEMBLE_DEFAULTS = { gapMs: 3000, maxMs: 30000, maxWords: 60, minSoftWords: 8 };
const SENTENCE_END = /[.؟!]$/;
const CLAUSE_END = /[،:]$/;
const PUNCT_PREFIX = /[،.؟!؛:]/;

function cleanPieceText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}
function groupWordCount(group) {
  let n = 0;
  for (const p of group) n += cleanPieceText(p.text).split(/\s+/).filter(Boolean).length;
  return n;
}
function groupEndMs(group) {
  return group.reduce((max, p) => Math.max(max, p.end_ms), group[0].start_ms);
}

/** Split an over-long group at its last [،:] clause boundary (never mid-clause). */
function splitAtClause(group, minWords) {
  for (let i = group.length - 1; i >= 1; i--) {
    if (CLAUSE_END.test(cleanPieceText(group[i - 1].text))
      && groupWordCount(group.slice(0, i)) >= minWords) {
      return [group.slice(0, i), group.slice(i)];
    }
  }
  return [group, []];
}

/**
 * Group timed word/piece objects into sentence spans (no text rewriting).
 * Primary boundary: piece ending in [.؟!]. Fallback: pause >= gapMs.
 * Run-on guard: maxMs/maxWords, splitting at the last [،:] clause boundary
 * so clauses stay intact. Word order is never changed.
 * @param {Array<{start:number,end:number,text:string}>} pieces (seconds)
 * @param {{gapMs?:number,maxMs?:number,maxWords?:number,minSoftWords?:number}} opts
 * @returns {Array<Array<{start_ms:number,end_ms:number,text:string}>>}
 */
function groupPieces(pieces, opts = {}) {
  const { gapMs, maxMs, maxWords, minSoftWords } = { ...REASSEMBLE_DEFAULTS, ...opts };
  const groups = [];
  let cur = [];
  for (const raw of pieces || []) {
    const text = cleanPieceText(raw.text);
    if (!text) continue;
    /* Accept seconds ({start,end}) or already-converted ms ({start_ms,end_ms}) for batch carry-over. */
    const startSec = raw.start_ms !== undefined ? (Number(raw.start_ms) || 0) / 1000 : (Number(raw.start) || 0);
    const endSec = raw.end_ms !== undefined ? (Number(raw.end_ms) || 0) / 1000 : (Number(raw.end) || 0);
    const piece = {
      start_ms: Math.max(0, Math.round(startSec * 1000)),
      end_ms: Math.max(0, Math.round(endSec * 1000)),
      text,
    };
    if (cur.length) {
      const prev = cur[cur.length - 1];
      const curEnd = groupEndMs(cur);
      const curWords = groupWordCount(cur);
      const nextWords = cleanPieceText(piece.text).split(/\s+/).filter(Boolean).length;
      if (SENTENCE_END.test(prev.text) || (piece.start_ms - curEnd) >= gapMs) {
        groups.push(cur); cur = [];
      } else if ((curEnd - cur[0].start_ms) >= maxMs || curWords >= maxWords || curWords + nextWords > maxWords) {
        const [head, tail] = splitAtClause(cur, minSoftWords);
        groups.push(head);
        cur = tail;
      }
    }
    cur.push(piece);
  }
  if (cur.length) groups.push(cur);
  return groups;
}

/** Join a piece group into one sentence: single spaces, no space before punctuation. */
function formatGroup(group) {
  const text = group.map(p => cleanPieceText(p.text)).filter(Boolean).join(' ')
    .replace(new RegExp(`\\s+(${PUNCT_PREFIX.source})`, 'g'), '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return { start_ms: group[0].start_ms, end_ms: groupEndMs(group), text };
}

/**
 * Reassemble piece-level ASR output into sentence-level segments (ms).
 * Pure, deterministic; never reorders, adds, or drops words.
 * @param {Array<{start:number,end:number,text:string}>} pieces (seconds)
 * @param {{gapMs?:number,maxMs?:number,maxWords?:number}} opts
 * @returns {Array<{start_ms:number,end_ms:number,text:string}>}
 */
function reassemblePieces(pieces, opts = {}) {
  return groupPieces(pieces, opts).map(formatGroup).filter(s => s.text);
}

module.exports = {
  loadModel, transcribe, reassemblePieces, groupPieces, formatGroup, splitAtClause, REASSEMBLE_DEFAULTS,
  WASM_PATH, ASR_PATH, VAD_PATH, PARA_PATH,
};
