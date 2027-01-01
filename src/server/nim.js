'use strict';
const { loadOrCreateMasterKey, encryptSecret, decryptSecret, maskSecret, assertSameWords } = require('./crypto');
const { DATA_DIR, db, getSetting, setSetting } = require('./db');

const NIM_BASE = 'https://integrate.api.nvidia.com/v1';
const key = loadOrCreateMasterKey(DATA_DIR);

function getStoredKey() {
  const enc = getSetting('nim_api_key_enc');
  return enc ? decryptSecret(enc, key) : '';
}
function setStoredKey(secret) {
  if (!secret) db.prepare("DELETE FROM settings WHERE key = 'nim_api_key_enc'").run();
  else setSetting('nim_api_key_enc', encryptSecret(secret, key));
}
function getStoredModel() {
  return getSetting('nim_model', 'qwen/qwen4-35b-a3b');
}
function setStoredModel(model) {
  setSetting('nim_model', model);
}
function keyStatus() {
  return { configured: !!getStoredKey(), masked: maskSecret(getStoredKey()), model: getStoredModel() };
}

async function fetchModels() {
  const r = await fetch(`${NIM_BASE}/models`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`NIM /models HTTP ${r.status}`);
  let data;
  try { data = await r.json(); } catch { throw new Error('invalid response from NIM'); }
  const models = (data.data || []).map(m => m.id).sort();
  setSetting('nim_models_cache', JSON.stringify({ fetched_at: Date.now(), models }));
  return { models, fetched_at: Date.now(), source: 'live' };
}
async function getModels(refresh = false) {
  const cache = getSetting('nim_models_cache');
  if (!refresh && cache) {
    const parsed = JSON.parse(cache);
    if (Date.now() - parsed.fetched_at < 10 * 60 * 1000) return { ...parsed, source: 'cache' };
  }
  try { return await fetchModels(); }
  catch (err) {
    const safe = safeError(err);
    if (cache) return { ...JSON.parse(cache), source: 'stale', error: safe };
    throw new Error(safe);
  }
}

async function chat(apiKey, model, system, user, opts = {}) {
  if (!apiKey) throw new Error('NIM API key is not configured');
  if (!model) throw new Error('NIM model is not selected');
  const started = Date.now();
  const r = await fetch(`${NIM_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      temperature: opts.temperature ?? 0.2,
      max_tokens: opts.max_tokens ?? 1024,
      stream: false,
    }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 45000),
  });
  /* Never echo raw upstream response bodies to clients (may contain keys, HTML, or prompts). */
  const text = await r.text();
  if (!r.ok) throw new Error(`NIM HTTP ${r.status}`);
  let json;
  try { json = JSON.parse(text); } catch { throw new Error('invalid response from NIM'); }
  return { content: (json.choices?.[0]?.message?.content || '').trim(), latency_ms: Date.now() - started, model };
}

/** Only known-safe, local error messages may reach HTTP clients. */
function safeError(err) {
  const msg = String(err?.message || err || 'upstream AI service error');
  if (/^NIM (\/models )?HTTP \d{3}$/.test(msg) ||
      msg === 'NIM API key is not configured' ||
      msg === 'NIM model is not selected' ||
      msg === 'invalid response from NIM' ||
      /timeout|aborted|fetch failed|network/i.test(err?.name || '')) return msg;
  return 'upstream AI service error';
}

/** Real auth + model probe. /v1/models returns 200 even without a key, so we must use chat completions. */
async function testConnection(apiKey = getStoredKey(), model = getStoredModel()) {
  try {
    const res = await chat(apiKey, model, 'Reply with exactly one word: ok', 'ping', { max_tokens: 8, timeoutMs: 20000 });
    return { ok: true, model: res.model, latency_ms: res.latency_ms, reply: res.content };
  } catch (err) {
    return { ok: false, model, error: safeError(err) };
  }
}

/** Formatting-only AI pass, protected by deterministic word-sequence fingerprint. */
async function suggestFormat(rawText, apiKey = getStoredKey(), model = getStoredModel()) {
  const system = `You are an Arabic transcript formatter. Return ONLY the same text with improved paragraph breaks and punctuation.
HARD RULES: Do NOT add, remove, paraphrase, summarize, correct, or reorder ANY word. Preserve the exact word sequence and wording. No headings, no commentary, no markdown fences.`;
  const res = await chat(apiKey, model, system, rawText, { max_tokens: Math.min(8192, Math.max(256, rawText.length * 2)), temperature: 0 });
  const cleaned = res.content.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim();
  const guard = assertSameWords(rawText, cleaned);
  return { ok: guard.ok, text: guard.ok ? cleaned : rawText, reason: guard.reason, words: guard.words || guard.rawWords, latency_ms: res.latency_ms };
}

/** Metadata suggestions (title/description/tags/category) — never touches the transcript body. */
async function suggestMetadata({ filename = '', title = '', text = '', kind = 'lecture' }, apiKey = getStoredKey(), model = getStoredModel()) {
  const system = kind === 'note'
    ? 'You are an Arabic archive assistant. Given a short excerpt, return ONLY JSON: {"title":string,"description":string,"tags":string[],"category":string}. Title <= 8 words, description <= 25 words, 1-4 tags. No markdown.'
    : 'You are an Arabic archive assistant. Given the beginning of a lecture/khutba transcript, return ONLY JSON: {"title":string,"description":string,"tags":string[],"category":string}. Title <= 10 words, description <= 30 words, 1-5 tags. No markdown. Do not alter or quote long passages of the transcript.';
  const snippet = String(text || '').slice(0, 4000);
  const res = await chat(apiKey, model, system, `filename: ${filename}\nexisting title: ${title}\n---\n${snippet}`,
    { max_tokens: 400, temperature: 0.3 });
  try {
    const parsed = JSON.parse(res.content.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim());
    return {
      ok: true,
      title: String(parsed.title || '').trim(),
      description: String(parsed.description || '').trim(),
      tags: Array.isArray(parsed.tags) ? parsed.tags.map(String).slice(0, 6) : [],
      category: String(parsed.category || '').trim(),
      latency_ms: res.latency_ms,
    };
  } catch (err) {
    return { ok: false, raw: res.content, error: 'invalid JSON from model' };
  }
}

module.exports = {
  getStoredKey, setStoredKey, getStoredModel, setStoredModel, keyStatus,
  fetchModels, getModels, chat, testConnection, suggestFormat, suggestMetadata, safeError,
};
