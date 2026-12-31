# ذاكرة المشروع — أرشيف الحويني <!-- project: github.com/maegy2011/workspace-backup -->

_العنوان الرسمي: «أرشيف الشيخ أبو إسحاق الحويني – رحمه الله — للمحاضرات والخطب» · أُطلق 30 ديسمبر 2026 · آخر تحديث 31 ديسمبر 2026_

> هذا الملف و`MEMORY.md` نسختان متطابقتان من ذاكرة المشروع؛ أي تحديث يُزامَن بينهما.

## القرارات المثبّتة (Locked Invariants)

- **اللغة:** العربية فقط · `lang="ar"` في TinyASR (بلا كشف لغة).
- **المحرك:** `TelegramMessenger/TinyASR` (HuggingFace) + `dkaraush/tinyasr` — حزمة `ar.tzf` INT4، Apache-2.0، عبر `web/tinyasr.wasm` في عملية فرعية قصيرة العمر (`scripts/asr-worker.js`) لتحرير ~120MiB بعد كل مهمة.
- **الصوت وعدم حجز event loop:** `ffmpeg` يحوّل إلى `f32le 16kHz mono` → `tinyasr_file_push`؛ كل استدعاءات ASR/ffmpeg في `pipeline.js` **Async** (`spawn` + Promise + timeout)، لأن `spawnSync` كان يحجز الـ event loop دقائق فيُنتج 524 من Cloudflare. `batchedAsrSegments()` موحّدة للإدخال الكامل وإعادة التفريغ: دفعات ≤90ث بنقل الجملة المفتوحة بين الدفعات، فلا يُفكّ ملف طويل كاملاً في WASM ولا يتجاوز سقف ذاكرة `exec` (١٩٥MiB)؛ المهام الطويلة تُشغَّل داخل طابور PM2 لا من `exec`. يُحفظ Opus مونو 64kbps دائماً؛ رفع مجزّأ بلا حد لحجم الملف.
- **تجميع الجمل (إصلاح جذري + معايرة 31/12):** `tinyasr_file_next()` يُرجع **كلمات/أجزاء زمنية** لا جمل، ومع ذلك يُرفق `[.؟!]` بنهاية الجملة الحقيقية. `reassemblePieces()` في `src/server/tinyasr.js` يجمّعها بـ `{gapMs:3000, maxMs:30000, maxWords:60, minSoftWords:8}`: الحد الأساسي `[.؟!]`، ثم وقفة حقيقية ≥3ث، وإذا طالت الجملة يُقسَّم عند آخر حد `[،:]` لا في وسط جملة. السبب: فحص ١٠٤ كلمة من مادة حقيقية أثبت أن وقفات الكلام داخل الجملة تصل إلى ٢٫٠٤ث، فالحد القديم ١٥٠٠ms كان يكسر كل شقّ جملة (٤١ شظية). مع ضبط المسافة قبل `[،.؟!؛:]` **وبلا أي تغيير في ترتيب الكلمات** (`wordFingerprint`/`assertSameWords`). يُطبَّق على `processLecture` و`retranscribeRange` و`retranscribeBatches`. اختبارات `scripts/test_reassembly.js` مع عيّنات حقيقية في `scripts/fixtures/` تمرّ بتطابق كلمات تام.
- **إعادة التفريغ «من ثانية حتى النهاية»:** `POST /api/lectures/:id/retranscribe` يُرجع **202 `{jobId}`** فوراً؛ `retranscribeBatches()` تقسّم النطاق لدفعات ≤90ث مع نقل الجملة المفتوحة بين الدفعات (carry-over)، وتسجّل التقدّم في `jobs` وتخزّن المقترح في `jobs.result_json`؛ `GET /api/jobs/:id` + استطلاع في `RetranscribeSheet` حتى اكتماله. دمج المقترح عبر `mergeRetranscribedSegments` بلا مساس بالأصل.
- **استعادة عند الإقلاع:** وظائف `queued/running` المعلّقة → `error: interrupted by restart`؛ `audio_path` يُربط بـ `data/media/<id>/audio.opus` إن غاب؛ `duration_sec=0` يُحسب بـ `ffprobe`؛ يُعاد بناء فهرس FTS5. قبل أي ترحيل بيانات: نسخة احتياطية `VACUUM INTO` في `data/backups/`.
- **«المتن لا يمس»:** `raw_text` أصل ثابت. تنسيق AI محمي بـ `assertSameWords`؛ تصحيحات المستخدم تُسجَّل `text_revisions` بـ before/after SHA-256، والنسخة المعتمدة هي ما يُصدَّر. `applyApprovedText()` يستخدم **UPSERT** لأن إدخالاً توقّف بـ restart قد لا يملك صف `text_state` فتصبح السطور `UPDATE` بلا أثر صامتاً.
- **المزامنة:** جملة بجملة؛ `sync_segments` ← `transcript.json` (الأصل + الملاحظات كـ chapters + الصمت) ← `.srt`/`.vtt`.
- **AI:** NVIDIA NIM (مفتاح مشفّر محلياً، قائمة حية كاملة بلا فلترة، اختبار اتصال حقيقي) + **OpenCode Console** للـ embedding والدردشة (مفاتيح مشفّرة منفصلة، موديلات مدفوعة فقط). فشل أي مزوّد لا يوقف التفريغ.
- **التخزين:** SQLite (`node:sqlite` + FTS5 trigram + `normalizeArabic`) + ملفات محلية؛ `archive.zip` واحد بالـ manifest وSHA-256 ونسخة أمان تلقائية قبل الاستيراد.
- **التصدير:** PDF/DOCX RTL بـ PDFKit/reshaper/bidi-js، أرقام عربية هندية في التذييل، غلاف بعنوان/وصف؛ بلا متصفح ولا AI في مسار التصدير.
- **الحذف:** كل مسارات الحذف تشترط `confirm=DELETE`؛ حذف المحاضرة ينظّف CASCADE + FTS + `media/<id>` + `exports/<id>` + `cover_path` داخل `DATA_DIR` فقط. **صورة الشيخ لا تُحذف إلا عند حذف بيانات الشيخ نفسها**، ولا عند فك ربطها بأي مادة أو استبدالها.
- **التصميم:** «مكتبة علم بمنطق السند» — خطان (`IBM Plex Sans Arabic` + `Noto Naskh Arabic`)، زيتوني/نحاسي قابل للتخصيص مع حارس AA، ليلي/نهاري، هيدر 72px، شعار SVG مستطيل شفاف بألوان تتبع السمة، `.tags-strip` صف واحد قابل للسحب، أهداف لمس 44px.
- **شاشة العرض — رول الدفتر (31/12):** «منصة المادة + الرول» — منطقة وسائط مستقلة (`PlayerDeck`) يليها مباشرة `SentenceBox` بارتفاع ثابت لا يمرّر الصفحة: لمحة سطر واحد للسابقة/Tالية + الجملة النشطة كاملة (بصمام تمرير داخلي للجمل الاستثنائية). **السطور المسطّرة تتحرك مع النص** داخل `.lec-sentence-sheet` (ورق كريمي نهاري / رقّ داكن دافئ ليلي، خط نحاسي للهامش، عدّاد بـ`--font-time`، شريط تقدّم داخل الجملة، نقطة ملاحظة، وزر «علامة على هذه الجملة» يفتح محرر الملاحظة على توقيتها). زر شبه شفاف `Link2`/`Unlink` يبدّل **المتابعة التلقائية** للرول فقط دون إيقاف الصوت، ويُحفظ مع `last_position_sec` في `playback_prefs`؛ السحب اليدوي يُوقف المتابعة تلقائياً، والسابقة/التالية تنقل الرول حتى وهي موقوفة، وتشغيل المتابعة يرجع فوراً للجملة المنطوقة. أُزيل `scrollIntoView` من `SyncView` نهائياً فلا تتحرك الصفحة تلقائياً. على الموبايل ≤640px: شريط علوي ← لافتة حالة ← الوسيط + الرول (فوق الطيّة) ← بطاقة المادة ← التبويبات، مع احترام `initialSec` عند فتح نتيجة بحث.
- **النطاق الحالي:** تطبيق **شخصي للتجربة فقط**؛ لا تصميم متعدد المستخدمين ولا per-user keys ولا rate-limit حالياً (قرار المالك 31/12 برفض نقطة التوسّع المقترحة).
- **الرفع المتعدد وطابور التفريغ متعدد الجلسات (31/12):** شاشة «الرفع وطابور التفريغ» تختار عدة ملفات دفعة واحدة وترفعها تباعاً، ثم يُشغَّل التفريغ عبر `src/server/queue.js` بـ **جلسلتين متوازيتين** افتراضياً (`ASR_CONCURRENCY` 1–3، حارس ذاكرة ≥350MB؛ عامل TinyASR ~120–210MB والمضيف ~2GB متاح). كل مهمة تدعم **إيقافاً مؤقتاً تعاونياً عند حد الدفعة** مع حفظ `cursor_sec` و`carry` والجمل المكتملة في `jobs.resume_json`، و**استئنافاً** من نقطة التوقف (حتى بعد restart)، و**إيقافاً** يقتل عملية ffmpeg/ASR، و**حذفاً مؤكَّداً** (`confirm=DELETE`) للعملية فقط دون مساس بالمادة. `/api/queue` يُرجع السعة والشغل والذاكرة الحرة؛ `/api/jobs` يدعم `status|kind|q|sort|limit` و`lecture_title`؛ `/api/lectures` يُرجع `segment_count` و`job` و`transcript_status` (`queued|transcribing|paused|cancelled|error|no_text|ready`). الواجهة تعرض تصفية وفرزاً وبحثاً عربياً على كل العمليات مع أزرار تحكم لكل صف، وحالة وتقدّماً على كروت المكتبة وشاشة المادة.

## خطة «البحث» والدستور (P0 / P1 / P2)

**الاسم المعتمد:** الشاشة/التبويب **«البحث»**، زر الإرسال **«اسأل»** فقط. لا يُسمّى «محادثة».

**الدستور الملزم:** `docs/CHAT_CONSTITUTION.md` — يُعامل كقانون لا كاقتراح؛ أي تعديل يحتاج موافقة المالك وتوثيق في `CHANGELOG.md`. أهم قواعده:
- **C1–C8:** عدم الكتابة في `raw_text`/`approved_text`/`sync_segments` · استشهاد حرفي بـ `lecture_id, idx, start_ms, end_ms` · الزمن بدل رقم الصفحة · **بوابة ٤ مخرجات بالترتيب** `ANSWERED > CLARIFY > RELATED_ONLY > NO_ANSWER` · توليد من المقاطع المرفقة فقط · عرض الخلاف الفقهي منفصلاً · **C7 تحقق سيرفر من كل `[n]` ومن المطابقة الحرفية للاقتباس** · **C8 «هل تقصد…؟» مشتقة من مفردات الأرشيف فقط، ≤3 شرائح، بلا أي معلومة أو استشهاد**.
- **R1–R5:** تجميع جملّي sentence-aware فقط (لا fixed-size ولا semantic chunking) · `bge-m3` أساسي · هجين `bm25 + sqlite-vec` بـ RRF · تصفية بالملاحظات/البيانات الوصفية كـ «تصفية السند» · تأجيل reranker.
- **E1–E3:** ٢٠–٣٠ استعلام فصحى + مصرية بمادة/توقيت متوقعين، مقاييس RAGAS + تحقق بشري، والاعتراف إن **دقة ASR هي سقف الجودة** فالتصحيح والملاحظات جزء من المنظومة.

**الأساس البحثي:** `arXiv:2506.06339` (sentence-aware 74.78، bge-m3 70.99، reranker +0.73 على Tafseer، Aya-8B 72.06) · `2608.20246` (التصفية >2× MRR@5، خطأ الجمل القريبة غير الجوابية) · `2611.02587` (أي انحراف عن النص = اختلاق) · `2606.16629` (الطلاقة لا تكفي، استشهاد + خلاف) · `2610.22652` (بوابة الإجابة/القريب/لا إجابة) · `2408.07425` و`2505.18383` (فجوة الفصحى/المصرية وNileChat) · `2609.35564`/`2611.19512` (سقف ASR اللهجي).

**اختيارات P2 المثبّتة من المالك:**
- مزوّد التضمين الأساسي **OpenCode Console**: `POST https://opencode.ai/inference/openai/v1/embeddings`، **قائمة ثابتة بنموذجين فقط** `bge-m3` و`qwen3-embedding-8b` ($0.01/1M لكل منهما).
- قاعدة المتجهات: **ملف منفصل `data/vectors.sqlite` عبر `sqlite-vec`** (لا LanceDB)، تدخل `archive.zip`، كل متجه مختوم بـ `model+dim` وتُعاد عند تغيير الموديل.
- موديلات الدردشة: قائمة حية قابلة للبحث من `GET https://opencode.ai/inference/v1/models` مُرشّحة بـ `type==='chat' && cost.text.input.price>0` (**استبعاد المجاني نهائياً**) بجانب قائمة NIM الحية؛ لا تثبيت أرخص موديل بلا اختبار عربي.
- التكلفة: تضمين **تزايدي فوري** بعد كل تفريغ/تعديل (الساعة ≈ $0.0002)، مع مهمة «استكمال التضمين» بالدفعات كـ safety net؛ لا إعادة تضمين ما لم يتغيّر.

**حالة التنفيذ:** P0 مكتمل لايف (`fts_segments` + `bm25()` + `fts_notes.body` + `/api/search/windows` + عرض «مقاطع مطابقة»). الجمل اعتمدت فعلياً في المواد الثلاث (١٥ + ١١١ + ١١١ جملة)؛ P1 وP2 **لم يُنفّذا بعد** بانتظار بدء الإشارة.

## سجل تحسينات 31/12 (مُنفَّذة ومُختبرة لايف)

| المرحلة | الإنجاز | الاختبار / الدليل |
| --- | --- | --- |
| معايرة تجميع الجمل v2 + `batchedAsrSegments()` الموحّدة | `b30fcf8`, `8acc053` | `scripts/test_reassembly.js` + عيّنات `scripts/fixtures/`؛ ٤١ شظية → ١٥ جملة في مادة ٤٫٩د، ١١١ جملة في مادة ٢٤٫٥د |
| إصلاح `applyApprovedText()` UPSERT | `6bc96dd` | استعادة `text_state` لمادة إدخال متوقف + `word_hash` مطابق |
| رفع متعدد + حالة المادة + طابور عربي | `bffb855` | `scripts/test_queue_status.js`؛ `/api/lectures` يُرجع `transcript_status` و`segment_count` و`job` |
| جلسات ASR متوازية (٢) مع pause/resume/stop/delete + فلترة/فرز/بحث | `abdba28` | `scripts/test_parallel_queue.js` + برهان لايف: `active:2`، حفظ `cursorSec`، استئناف، إيقاف، حذف |
| تنظيم شاشة العرض للموبايل (منصة المادة + `SentenceBox`) | `cf1a936` | بناء `v=1798720323224`؛ ترتيب flex `order` فوق الطيّة |
| رول الدفتر + السطور المتحركة + زر المتابعة الشبه شفاف | `68a36b1` | بناء `v=1798729255656`؛ إزالة `scrollIntoView` من `SyncView`؛ `auto_follow` في `playback_prefs` |

**مجموعة الاختبارات المعزولة (كلها تمرّ):** `test_reassembly.js` · `test_queue_status.js` · `test_parallel_queue.js` · `test_search_p0.js` · `test_delete.js` · `test_covers.js` — تُشغَّل بـ `NODE_OPTIONS=--max-old-space-size=48`.

## النشر والتشغيل

- **الرابط العام:** https://mohamedadel.cfd/AlHuwainiArchive/ (Cloudflare Tunnel → nginx `127.0.0.1:8080` على `100.82.226.34`).
- nginx: `location = /AlHuwainiArchive` (301) و`location ^~ /AlHuwainiArchive/` → `proxy_pass http://127.0.0.1:3780/` في كتلتي `:8080` و`:8443` بـ `/etc/nginx/sites-enabled/barakat`؛ نسخة قبل التعديل في `data/backups/`.
- **PM2** باسم `huwayni-archive` (`--max-memory-restart 400M` + `pm2 save`) — تشغيله داخل `exec` يُقتل بسقف ١٩٥MiB فيُسبب 502/524.
- بناء الواجهة: `NODE_OPTIONS=--max-old-space-size=48 node src/client/scripts/build-esbuild.cjs` (cache-bust تلقائي)؛ البناء الرسمي: `BASE_PATH=/AlHuwainiArchive npm --prefix src/client run build`.
- تحذير «Banner not shown»: سكربت inline في `index.html` ينادي `e.prompt()` داخل `beforeinstallprompt` + أيقونات PWA 192/512 في `manifest.webmanifest`.

## دروس مستفادة

- `api.js` لا يضيف `/api` فوق مسار يبدأ به أصلاً؛ وكل `src` لـ `/api/...` في الواجهة يُمرَّر عبر `url()` (BASE) وإلا أعطى 502 خارج `/AlHuwainiArchive`.
- في المسارات الفرعية: أصول HTML/CSS نسبية (`./app.js`, `./app.css`, `fonts/...`) و`BASE` في JS.
- `spawnSync` في خادم HTTP يجمّد كل الـ API أثناء المهام الطويلة → 524؛ دائماً `spawn` Async + صف `jobs` + تقدّم.
- `sync_segments.id` هو `rowid` الحقيقي (`SELECT rowid` لا يُرجعه `node:sqlite` عند وجود `INTEGER PRIMARY KEY`)؛ يُستخدم `SELECT id` عند ملء `fts_segments.rowid`.
- فحص نشر مسار فرعي: `<title>` + API JSON، لا `HTTP 200` وحده.
- توليد الخطوط بـ Pillow/RAQM: تناسب حجم الخط مع عرض Canvas لا مع `scale` مستقل.
- عند تكليف وكيل فرعي بتصميم واجهة: راجع دائماً **`initialSec`/deep-link** (مؤثر تحميل الابن قد يصفّر توقيت البحث)، و**اتساق حالة التجميد مقابل الحيّة** (العداد والتوقيت وشريط التقدّم وأزرار السابقة/التالية يجب أن تتبع الجملة المعروضة لا المنطوقة عند إيقاف المتابعة).
- إعادة تشغيل PM2 تقطع أي مهمة ASR نشطة (`interrupted by restart`)؛ تحقق من `/api/queue` قبل أي restart، أو استخدم الاستئناف من `jobs.resume_json`.
