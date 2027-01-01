/* QA R2 — Lecture deep-link / PlayerDeck initial seek via full interactive app.js flows.
 * Approach: the interactive DOM stub (test_qa_r2_ui_dom.js) boots the REAL production
 * src/client/dist/app.js and drives real UI navigation (lecture card, global search result),
 * so no esbuild/React host harness is needed for these interaction checks.
 */
'use strict';
const { read, Suite, assert } = require('./test_qa_client_lib');
const { StubEvent, createEnv, typeInto } = require('./test_qa_r2_ui_dom');

const seq = [];
const s = {
  check(name, fn) { seq.push({ name, fn }); },
  async run() {
    const suite = new Suite('R2-B. Lecture deep-link / PlayerDeck initial seek (interactive app.js)');
    for (const { name, fn } of seq) {
      try {
        const out = await fn();
        const ok = out === true || out === undefined;
        suite.results.push({ name, ok, detail: ok ? '' : String(out || 'assertion failed') });
      } catch (e) { suite.results.push({ name, ok: false, detail: String(e.message) }); }
    }
    return suite.report();
  },
};

const APP_CODE = read('src/client/dist/app.js');

const baseLecture = {
  id: 'lec-deep', title: 'محاضرة الاختبار', duration_sec: 7200,
  has_audio: true, has_original: true, media_state: 'audio_only',
  last_position_sec: 45, segments: [], notes: [], jobs: [],
  transcript_status: 'ready',
};

function boot(stateOverrides = {}) {
  const state = Object.assign({
    locked: false, authenticated: true, requests: [],
    settings: { theme: { mode: 'dark' } },
    lectures: [baseLecture], series: [],
    stats: { lectures: 1, total_hours: 2, notes: 0, series: 0 },
    lectureDetail: baseLecture,
    search: { lectures: [{ id: 'lec-deep', title: 'محاضرة الاختبار', hit_sec: 123, hit_text: 'مطابقة نصية' }], notes: [], segments: [] },
  }, stateOverrides);
  const env = createEnv(APP_CODE, state);
  return env;
}

/** Collect currentTime writes from mount effects, then dispatch loadedmetadata to exercise onLoadedMetadata. */
function spyMedia(env, duration = 7200) {
  const media = env.find('video, audio');
  assert(media, `no video/audio element rendered (errors: ${env.errors.join('; ')})`);
  media.duration = duration;
  const mountSeeks = env.timeWrites().map(x => x.value);
  env.win.__QA_TIME_WRITES.length = 0;
  media.dispatchEvent(new StubEvent('loadedmetadata', { bubbles: false, cancelable: false }));
  const metadataSeeks = env.timeWrites().map(x => x.value);
  return { media, mountSeeks, metadataSeeks, seeks: [...mountSeeks, ...metadataSeeks] };
}

async function openFromCard(env) {
  await env.settle(180);
  const card = env.find('.lecture-card');
  assert(card, `lecture card absent (errors: ${env.errors.join('; ')})`);
  card.click();
  await env.settle(180);
  assert(env.find('.lec-screen'), `Lecture screen did not open (errors: ${env.errors.join('; ')})`);
}

async function openFromSearch(env, query = 'السند') {
  await env.settle(180);
  const input = env.find('.global-search input');
  assert(input, 'global search input absent');
  typeInto(env, input, query);
  await env.settle(260); // SearchOverlay's 180ms debounce + fetch
  const result = env.find('.srch-result');
  assert(result, `search deep-link result absent (errors: ${env.errors.join('; ')})`);
  result.click();
  await env.settle(180);
  assert(env.find('.lec-screen'), `Lecture screen did not open from search (errors: ${env.errors.join('; ')})`);
}

s.check('library card -> Lecture: last_position_sec=45 sets media.currentTime on loadedmetadata', async () => {
  const env = boot();
  try {
    await openFromCard(env);
    const { seeks, media } = spyMedia(env);
    assert(media.tagName === 'AUDIO', `expected audio deck for audio_only lecture, got ${media.tagName}`);
    assert(seeks.includes(45), `expected currentTime=45, got ${JSON.stringify(seeks)}`);
    assert(env.errors.length === 0, `runtime errors: ${env.errors.join('; ')}`);
    return true;
  } finally { env.dispose(); }
});

s.check('global search deep-link (hit_sec=123) sets media.currentTime on loadedmetadata', async () => {
  const env = boot();
  try {
    await openFromSearch(env);
    const { seeks } = spyMedia(env);
    assert(seeks.includes(123), `expected currentTime=123, got ${JSON.stringify(seeks)}`);
    assert(env.errors.length === 0, `runtime errors: ${env.errors.join('; ')}`);
    return true;
  } finally { env.dispose(); }
});

s.check('deep-link overrides last_position_sec when hit_sec provided', async () => {
  const env = boot();
  try {
    await openFromSearch(env);
    const { seeks } = spyMedia(env);
    assert(seeks.includes(123) && !seeks.includes(45),
      `hit_sec should win over last_position_sec; got ${JSON.stringify(seeks)}`);
    return true;
  } finally { env.dispose(); }
});

s.check('loadedmetadata seek clamps to media duration (7200s)', async () => {
  const lecture = { ...baseLecture, last_position_sec: 99999 };
  const env = boot({ lectures: [lecture], lectureDetail: lecture });
  try {
    await openFromCard(env);
    const { seeks } = spyMedia(env);
    assert(seeks.includes(7200), `expected clamped currentTime=7200, got ${JSON.stringify(seeks)}`);
    return true;
  } finally { env.dispose(); }
});

s.check('full media (media_state=full) renders <video> and seeks on loadedmetadata', async () => {
  const lecture = { ...baseLecture, media_state: 'full', has_original: 1, last_position_sec: 77 };
  const env = boot({ lectures: [lecture], lectureDetail: lecture });
  try {
    await openFromCard(env);
    const { seeks, media } = spyMedia(env);
    assert(media.tagName === 'VIDEO', `expected <video>, got ${media.tagName}`);
    assert(seeks.includes(77), `expected currentTime=77, got ${JSON.stringify(seeks)}`);
    return true;
  } finally { env.dispose(); }
});

s.run().then(r => { process.exitCode = r.fail ? 1 : 0; process.exit(process.exitCode); });
