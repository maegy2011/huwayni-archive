'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

/** Normalize Arabic for search and word-fidelity comparison (never mutates stored text). */
function normalizeArabic(input) {
  return String(input || '')
    /* Strip control chars (incl. NUL) before FTS5 MATCH phrase quoting. */
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(ARABIC_DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ـ/g, '')
    .toLowerCase();
}

/** Word-sequence fingerprint: punctuation/whitespace-insensitive, order-sensitive. */
function wordFingerprint(text) {
  const norm = normalizeArabic(text).replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
  const words = norm.split(/\s+/).filter(Boolean);
  return {
    hash: crypto.createHash('sha256').update(words.join(' ')).digest('hex'),
    count: words.length,
    words,
  };
}

/** Deterministic guard: AI may format, never add/drop/reorder a word. */
function assertSameWords(raw, formatted) {
  const a = wordFingerprint(raw);
  const b = wordFingerprint(formatted);
  if (a.hash !== b.hash) {
    return {
      ok: false,
      rawWords: a.count,
      formattedWords: b.count,
      reason: `word sequence differs (${a.count} vs ${b.count})`,
    };
  }
  return { ok: true, words: a.count };
}

function sha256File(filePath) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(1 << 18);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

function sha256Text(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

/** Local master key (0600) for encrypting the NIM API key in SQLite. */
function loadOrCreateMasterKey(dataDir) {
  const keyPath = path.join(dataDir, '.master.key');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (fs.existsSync(keyPath)) {
    return Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'hex');
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, key.toString('hex') + '\n', { mode: 0o600 });
  return key;
}

function encryptSecret(plaintext, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64');
}

function decryptSecret(b64, key) {
  const raw = Buffer.from(b64, 'base64');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const enc = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

function maskSecret(secret) {
  if (!secret) return '';
  const s = String(secret);
  return s.length <= 10 ? '••••' : `${s.slice(0, 6)}••••${s.slice(-4)}`;
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** HMAC-signed, expiring session token bound to the master key and a lock epoch.
 *  Changing the passphrase changes the epoch, revoking all previously issued cookies. */
function signSession(key, ttlMs = SESSION_TTL_MS, epoch = '') {
  const payload = Buffer.from(JSON.stringify({ v: 1, exp: Date.now() + ttlMs, e: String(epoch || '') })).toString('base64url');
  const sig = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySession(token, key, epoch = '') {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const [payload, sig] = parts;
  let actual, expected;
  try {
    actual = Buffer.from(sig, 'base64url');
    expected = crypto.createHmac('sha256', key).update(payload).digest();
  } catch { return false; }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.v === 1 && Number.isFinite(data.exp) && data.exp > Date.now() && data.e === String(epoch || '');
  } catch { return false; }
}

module.exports = {
  normalizeArabic, wordFingerprint, assertSameWords,
  sha256File, sha256Text, loadOrCreateMasterKey, encryptSecret, decryptSecret, maskSecret,
  signSession, verifySession, SESSION_TTL_MS,
};
