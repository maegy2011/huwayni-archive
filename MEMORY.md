# ذاكرة المشروع — أرشيف الحويني <!-- project: github.com/maegy2011/workspace-backup -->

_العنوان الرسمي: «أرشيف الشيخ أبو إسحاق الحويني – رحمه الله — للمحاضرات والخطب» · أُطلق 30 ديسمبر 2026_

## القرارات المثبّتة (Locked Invariants)

- **اللغة:** العربية فقط · `lang="ar"` في TinyASR (بلا كشف لغة).
- **المحرك:** `TelegramMessenger/TinyASR` (HuggingFace) + `dkaraush/tinyasr` — حزمة `ar.tzf` INT4 (~29.8 MiB gzip / 46 MiB مفكوكة)، Apache-2.0، تعمل عبر الـ WASM الرسمي `web/tinyasr.wasm` في عملية فرعية قصيرة العمر (`scripts/asr-worker.js`) لتحرير ~120MiB بعد كل مهمة.
- **الصوت:** `ffmpeg` يحوّل إلى `f32le 16kHz mono` بـ pipe → `tinyasr_file_push` بدفعات 1ث؛ يُحفظ دائماً كـ Opus مونو 64kbps لوضع «الاستماع بدل المشاهدة». بلا حد أقصى لحجم الملف (رفع مجزّأ قابل للاستئناف).
- **«المتن لا يمس»:** `raw_text` أصل غير قابل للتعديل أبداً. تنسيق AI محمي بحارس بصمة الكلمات (`assertSameWords`)؛ أي إضافة/حذف/تبديل كلمة يُرفض. تصحيحات المستخدم (يدوية أو بإعادة تفريغ مقطع/من ثانية حتى النهاية) تُسجَّل `text_revisions` بـ before/after SHA-256، والنسخة المعتمدة هي ما يُصدَّر.
- **إعادة التفريغ:** وضعان في `RetranscribeSheet` — «مقطع محدد (من ← إلى)» و«من ثانية حتى النهاية» (`end_sec: null` ⇒ بلا `-t` في ffmpeg حتى نهاية الوسائط). دمج النتائج عبر `mergeRetranscribedSegments` يستبدل النطاق فقط ويُبقي ما قبله (وما بعده في الوضع المحدد) بترتيب رتيب بلا تداخل.
- **المزامنة:** جملة بجملة؛ `sync_segments` ← `transcript.json` (الأصل + الملاحظات كـ chapters + فترات الصمت) ← `.srt`/`.vtt`. مراجعة التوقيتات تُحدَّث دون مسّ نص الجملة آلياً.
- **AI:** NVIDIA NIM عبر `https://integrate.api.nvidia.com/v1`؛ مفتاح واحد يُشفَّر محلياً (AES-256-GCM بمفتاح `data/.master.key` بصلاحية 0600) ويُعرض مقنّعاً. قائمة الموديلات كاملة بلا فلترة (قابلة للبحث) + «اختبار الاتصال» بـ `/v1/chat/completions` حقيقي (لأن `/v1/models` يرجع 200 بلا مفتاح). فشل NIM لا يوقف التفريغ.
- **التخزين:** SQLite محلي (`node:sqlite` + FTS5 trigram + تطبيع عربي) + ملفات على القرص؛ نقل كامل `archive.zip` بضغطة (لقطة `VACUUM INTO` + `media/` + `manifest.json` + SHA-256 + نسخة أمان تلقائية قبل الاستيراد، استيراد بثّي عبر `yauzl`).
- **التصدير:** PDF بـ PDFKit + تشكيل عربي (reshaper + bidi-js، بلا متصفح)، DOCX بـ RTL و`w:pgNumType w:fmt="arabicIndic"`، غلاف بعنوان/وصف/فهرس ملاحظات، وتذييل بأرقام عربية هندية `صفحة ٣ من ١٢`.
- **التشغيل:** `SanadStrip` (تقدّم فعلي + نقاط ملاحظات + شارة ✓)، تخطي الصمت، سرعة 0.5x–3x، A→B، استماع فقط، زر مزدوج `ابدأ/إيقاف ملاحظة` + `N`، أوضاع ملاحظة (مرة / N / دائماً)، جلسة مراجعة، وملاحظات مطوية افتراضياً مع بحث شامل.
- **التصميم:** «مكتبة علم بمنطق السند» — خطان (`IBM Plex Sans Arabic` للواجهة + `Noto Naskh Arabic` للمتن) · زيتوني/نحاسي قابل للتخصيص مع حارس AA · ليلي افتراضي + نهاري · كروت أوسع في صفوف داخل «المكتبة» · هيدر 68px + قائمة جانبية + شريط تنقل سفلي.
- **الشعار:** «أَرْشِيف / الْحُوَيْنِي» صفّان بخط Kufam الكوفي المشكّل، مستطيل (`viewBox 240×136`) بخلفية شفافة، يُرسم SVG مضمّناً في الهيدر بألوان تتبع متغيّرات السمة الحيّة (`--brass`/`--ink-1`/`--olive`) فتتغير مع تخصيص الألوان والوضع الليلي/النهاري، مع `logo.svg` مستقل و`favicon.ico` متعدد المقاسات. مولّده `scripts/make_logo.py`.
- **الصور:** لكل مادة صورة يدوية اختيارية (`lectures.cover_path`) أو صورة افتراضية لشيخ مسمّى (`lectures.cover_sheikh` → `settings.sheikh_covers`)؛ تُحفظ في `data/covers/` مع تحقق سحر الصورة (PNG/JPEG/WebP/GIF، ≤20MB)، وتُضمَّن في `archive.zip`. **قاعدة الحذف:** صورة الشيخ لا تُحذف لمجرّد عدم ارتباطها بأي مادة ولا عند استبدالها أو إلغاء ربطها بمادة؛ تُحذف فقط عند حذف بيانات الشيخ نفسها (`DELETE /api/covers/sheikhs/:name`). صورة المادة اليدوية تُحذف عند إزالتها أو حذف المادة. الواجهة: `CoverSheet` + إدارة صور الشيوخ في الإعدادات.
- **السلاسل والوسوم:** قائمة إضافة المواد للسلسلة أصبحت بحثاً وتحديداً متعدداً (`SeriesPickerSheet`) مع بحث داخل مواد السلسلة؛ الوسوم شريط واحد أفقي قابل للسحب (`.tags-strip`) بلا التفاف.
- **الحذف الآمن:** كل مسارات الحذف (`lectures`, `notes`, `series`) تشترط `confirm=DELETE` في الطلب؛ حذف المحاضرة يمسح بالتسلسل `text_state`/`text_revisions`/`sync_segments`/`sync_revisions`/`notes`/`series_items`/`jobs`/FTS ويحذف ملفات `media/<id>` و`exports/<id>` وأي مسار داخل `DATA_DIR` فقط (`removeWithinData`). الواجهة تستخدم `ConfirmDialog` (RTL، آمن على 320px، كتابة «حذف» للمواد والوسائط)، ولا يوجد `window.confirm` متبقٍّ.
- **تخطيط الموبايل والنوافذ:** `.sheet` نظام `flex` بارتفاع `100dvh - safe-area`، رأس/تذييل ثابتان وجسم وحيد قابل للتمرير (`.sheet-head`/`.sheet-body`/`.sheet-foot`)، بلا تجاوز أفقي حتى على 320px أو في الوضع الأفقي القصير.

## النشر والتشغيل

- **الرابط العام:** https://mohamedadel.cfd/AlHuwainiArchive/ (عبر Cloudflare Tunnel → nginx `127.0.0.1:8080` على `100.82.226.34`).
- nginx: `location = /AlHuwainiArchive` (301) و`location ^~ /AlHuwainiArchive/` → `proxy_pass http://127.0.0.1:3780/` في كتلتي `:8080` و`:8443` داخل `/etc/nginx/sites-enabled/barakat`؛ نسخة قبل التعديل في `data/backups/barakat-nginx-before-alhuwaini.conf`.
- الخادم يعمل تحت **PM2** باسم `huwayni-archive` (`--max-memory-restart 400M` + `pm2 save`) — **مهم:** تشغيله داخل جلسة `exec` يُعرّضه للقتل بسقف ذاكرة ١٩٥MiB فيؤدي إلى 502.
- الواجهة تبني بحزمة esbuild منخفضة الذاكرة (`npm run build:client:lowmem`) مع cache-bust `?v=<ts>` لتجاوز كاش Cloudflare (4 ساعات)؛ البناء الرسمي على جهاز عادي: `BASE_PATH=/AlHuwainiArchive npm --prefix src/client run build`.

## دروس مستفادة

- `api.js` يجب ألا يضيف `/api` فوق مسار يبدأ به أصلاً (سبق أن تسبب في `/api/api/*` 404).
- في المسارات الفرعية، كل أصول HTML/CSS يجب أن تكون نسبية (`./app.js`, `./app.css`, `fonts/...`) مع `BASE` في JS.
- توليد الخطوط بـ Pillow مع RAQM يلزمه تناسب حجم الخط مع عرضCanvas لا مع `scale` مستقل (lest يُقتطص الشعار المصغّر).
- لفحص نشر مسار فرعي: تحقق من `<title>` والـ API JSON، لا من `HTTP 200` وحده (الـ SPA catch-all يرجع 200 لكل شيء).
