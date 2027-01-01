# أرشيف الشيخ أبو إسحاق الحويني – رحمه الله — للمحاضرات والخطب

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Arabic](https://img.shields.io/badge/العربية-أولاً-5f8a66)](README.md)
[![Live](https://img.shields.io/badge/live-mohamedadel.cfd%2FAlHuwainiArchive-c59a54)](https://mohamedadel.cfd/AlHuwainiArchive/)
[![Version](https://img.shields.io/badge/version-1.2.3-c59a54)](CHANGELOG.md)

Local-first, mobile-first Arabic lecture & khutba archive (v1.2.3): verbatim on-device
TinyASR transcription with calibrated sentence reassembly, parallel upload/transcription
queue, protected AI formatting, timestamped notes, notebook-roll synced playback,
searchable library, and portable export/import.

**Security (v1.2.x):** when the local passphrase lock is enabled, all `/api/*`
routes require a signed HttpOnly `SameSite=Strict` session cookie obtained from
`/api/lock/verify`; cookies are bound to the passphrase epoch so changing the
passphrase revokes them, and imported archives cannot set `lock_hash`. The lock
is a real server-side gate, not just a UI screen. If deployed behind a public
reverse proxy, keep HTTPS termination and restrict Origin/Host as configured in
`src/server/index.js`.

**Live:** <https://mohamedadel.cfd/AlHuwainiArchive/> · **Quick start:**
`npm install && npm start` → `http://127.0.0.1:3780` ·
`bash scripts/download-models.sh` (Arabic TinyASR models).

---

## Languages / اللغات / 语言 / Языки / Langues

| | | | |
|---|---|---|---|
| [العربية](#العربية) | [English](#english) | [中文](#中文) | [हिन्दी](#हिन्दी) |
| [Español](#español) | [Français](#français) | [বাংলা](#বাংলা) | [Português](#português) |
| [Русский](#русский) | [日本語](#日本語) | [Deutsch](#deutsch) | [한국어](#한국어) |
| [Türkçe](#türkçe) | [Italiano](#italiano) | [Bahasa Indonesia](#bahasa-indonesia) | [Tiếng Việt](#tiếng-việt) |
| [Polski](#polski) | [اردو](#اردو) | [Kiswahili](#kiswahili) | [فارسی](#فارسی) |
| [Bahasa Melayu](#bahasa-melayu) | [ਪੰਜਾਬੀ / پنجابی](#پنجابی--ਪੰਜਾਬੀ) | [Hausa](#hausa) | [Soomaali](#soomaali) |
| [አማርኛ](#አማርኛ) | [Oʻzbek](#oʻzbek) | [Azərbaycan](#azərbaycan) | [Қазақша](#қазақша) |
| [پښتو](#پښتو) | [Kurdî](#kurdî) | | |

---

## العربية

**أرشيف الشيخ أبو إسحاق الحويني – رحمه الله — للمحاضرات والخطب** · تطبيق ويب شخصي، موبايل أولاً، يعمل محلياً بالكامل لتفريغ المحاضرات والدروس والخطب الصوتية والمرئية إلى نص عربي، مع أرشيف منظّم ومفهرس ومزامنة النص مع الصوت والصورة (الإصدار 1.1.0).

- **التفريغ:** محرك `TinyASR` العربي (INT4، Apache-2.0) محلياً على المعالج بلا GPU وبلا إرسال الصوت للخارج؛ تجميع جمل مُعاير على علامات الترقيم ووقفات ≥3ث ودفعات ≤90ث لا تُفكّ ملفاً طويلاً كاملاً في الذاكرة، وصوت Opus محفوظ دائماً للاستماع بدل المشاهدة، ورفع مجزّأ قابل للاستئناف بلا حد لحجم الملف.
- **الرفع المتعدد والطابور المتوازي:** اختيار عدة ملفات دفعة واحدة، جلستان ASR متوازيتان افتراضياً مع حارس ذاكرة، تقدّم وحالة حيّة على الكروت والطابور، إيقاف مؤقت مع حفظ موضع الاستئناف، استئناف بعد إعادة التشغيل، إيقاف نهائي، وحذف مؤكّد للعملية فقط، مع تصفية وفرز وبحث عربي في كل العمليات.
- **المتن لا يمس:** يُحفظ `raw_text` كما هو للأبد، وتنسيق الـ AI محمي بحارس يرفض أي تغيير في تسلسل الكلمات؛ أي تصحيح من المستخدم يُسجَّل كمراجعة ببصمة قبل/بعد، والنسخة المعتمدة هي ما يُصدَّر إلى PDF/DOCX مع غلاف يحمل العنوان والوصف.
- **التشغيل ورول الدفتر:** `transcript.json` هو الأصل، ويُولَّد منه `.srt`/`.vtt`؛ **رول دفتر** بارتفاع ثابت تحت الوسيط بسطور تتحرك مع النص (ورق كريمي نهاري ورقّ داكن ليلي، هامش نحاسي، عدّاد، شريط تقدّم، ونقطة ملاحظة) بلا تحريك للصفحة، وزر شبه شفاف للسلسلة المتصلة/المقطوعة يبدّل المتابعة التلقائية ويُحفظ مع آخر موضع استماع. تخطي الصمت، السرعة، تكرار A→B، واستماع فقط تبقى كما هي.
- **التصميم للموبايل «مخطوطة السند»:** هوية بصرية موحّدة لكل الشاشات الست بثلاث مستويات سطح وخط نسخ للعناوين وحواف نحاسية وأهداف لمس 44px، متوافقة مع 320px والمنظر الأفقي القصير والوضعين الليلي والنهاري (المواصفة في `docs/MOBILE_REDESIGN_SPEC.md`).
- **الملاحظات والسلاسل:** زر مزدوج لبدء/إيقاف ملاحظة عند ثانية محددة، عنوان/وصف/وسوم/تصنيف يدوياً أو باقتراح NIM، أوضاع تشغيل (مرة / عدد مرات / دائماً)، قائمة مطوية افتراضياً، بحث شامل، وجلسة مراجعة متسلسلة، وإدارة كاملة للسلاسل.
- **AI:** NVIDIA NIM (مفتاح مشفّر محلياً، قائمة موديلات حية كاملة قابلة للبحث، اختبار اتصال فعلي، وعمل كامل دون اتصال عند غيابه).
- **البحث والنقل:** فهرس FTS5 ثلاثي الحروف (`bm25`) على الجمل والملاحظات مع عرض «مقاطع مطابقة»؛ و`archive.zip` بضغطة واحدة يشمل قاعدة SQLite والوسائط والملاحظات والسلاسل مع تحقق SHA-256 ونسخة أمان تلقائية.

## English

**Al-Huwayni Archive — Lectures & Khutbas** · A personal, mobile-first,
local-first Arabic web app that transcribes lectures, lessons and spoken sermons
into verbatim text, with an organised searchable archive and synced playback.

- **On-device ASR:** Arabic TinyASR INT4 (Apache-2.0) on CPU — no GPU, no cloud
  audio upload, punctuation-led sentence reassembly calibrated on real audio,
  ≤90 s batched decoding for long lectures, sentence-level timestamps, permanent
  64 kbps Opus audio, and resumable chunked uploads with no file-size cap.
- **Multi-file upload & parallel queue:** batch selection, 2 concurrent ASR
  sessions by default (memory-guarded), live progress/status on every card and
  job row, cooperative pause/resume across restarts, stop, confirmed job-only
  delete, and Arabic filter/sort/search over all operations.
- **Verbatim guarantee:** immutable `raw_text`; AI formatting is gated by a
  deterministic word-sequence fingerprint that rejects any rewritten word.
  User corrections are append-only revisions with before/after SHA-256; exports
  render only the approved revision with a metadata cover (title + description).
- **Sync & notebook roll:** canonical `transcript.json` → derived `.srt`/`.vtt`;
  a fixed-height notebook roll under the media with ruled lines moving with the
  text, prev/active/next peek, sentence counter, progress and note dot, plus a
  ghost `Link2`/`Unlink` auto-follow toggle persisted with last listening
  position (no page scrolling). Skip silence, 0.5x–3x speed, A→B repeat,
  listen-only mode, and note markers remain intact.
- **Mobile visual identity («مخطوطة السند»):** cohesive manuscript design across
  all six screens with three surface planes, Naskh editorial titles, brass
  hairlines and active bottom-nav indicator, 44 px targets, AA contrast in dark
  and light, 320 px→1440 px and short-landscape safe — CSS-only over existing
  tokens (`docs/MOBILE_REDESIGN_SPEC.md`).
- **Notes & series:** dual start/stop note button (`N` shortcut), optional AI
  title/description/tags/category, once / N-times / infinite note looping,
  collapsed note cards, global search, review session, and full series CRUD.
- **AI metadata:** NVIDIA NIM with an encrypted local key, full live searchable
  model list, real chat-completion connection test, and graceful offline fallback.
- **Search & portability:** FTS5 trigram `bm25()` over sentences and notes with
  «مقاطع مطابقة» results; one-click `archive.zip` (SQLite snapshot + media +
  SHA-256 manifest), streaming verified import with automatic safety backup.
- **Exports:** Arabic-shaped PDF & RTL DOCX with Hindi-Indic footer page numbers,
  plus `transcript.json`, `.srt`, `.vtt`, `.txt`.

## 中文

**侯韦尼档案馆 — 讲座与讲道** · 一款以移动端优先、本地优先的阿拉伯语个人 Web 应用，可将讲座、课程与讲道的音视频逐字转录为阿拉伯语文本，并建立可检索的归档与音视频同步播放。

- **本地语音识别：** 使用 TinyASR 阿拉伯语 INT4 模型（Apache-2.0），纯 CPU 运行，无需 GPU，音频不上传云端；按句输出时间戳，永久保存 Opus 音频，支持可续传的分块上传且无文件大小上限。
- **原文不可篡改：** `raw_text` 永久只读；AI 排版受词序指纹保护，任何增删改词都会被拒绝；用户修订以带 SHA-256 前后哈希的修订记录保存，仅导出已核准版本并附标题与简介封面。
- **同步播放：** `transcript.json` 为源文件并派生 `.srt`/`.vtt`；支持当前句高亮、点击跳转、跳过静音、0.5x–3x 倍速、A→B 复读与纯音频模式。
- **笔记与系列：** 双按钮起止记录时间笔记（`N` 快捷键）、可选 AI 建议标题/简介/标签、单次/N 次/循环播放、默认折叠的笔记卡片、全局搜索、复习会话与完整系列管理。
- **AI 与导出：** NVIDIA NIM（本地加密密钥、实时可搜索模型列表、真实连通性测试）；全量 `archive.zip` 一键导入导出（SHA-256 校验）；阿拉伯语 PDF/RTL DOCX 含印地数字页码。

## हिन्दी

**अल-हुवैनी आर्काइव — व्याख्यान एवं खुतबा** · एक व्यक्तिगत, मोबाइल-प्रथम, स्थानीय-प्रथम अरबी वेब ऐप जो व्याख्यानों, पाठों और धार्मिक भाषणों के ऑडियो/वीडियो को शब्दशः अरबी पाठ में बदलता है, साथ ही खोज योग्य संग्रह और समन्वित प्लेबैक प्रदान करता है।

- **स्थानीय ASR:** TinyASR अरबी INT4 मॉडल (Apache-2.0), CPU पर चलता है, GPU या क्लाउड अपलोड नहीं; वाक्य-वार टाइमस्टैम्प, स्थायी Opus ऑडियो, और बिना आकार सीमा के पुनः शुरू होने वाला अपलोड।
- **मूल पाठ अपरिवर्तनीय:** `raw_text` हमेशा सुरक्षित; AI स्वरूपण शब्द-क्रम फ़िंगरप्रिंट से सुरक्षित है जो किसी भी शब्द परिवर्तन को अस्वीकार करता है; उपयोगकर्ता संशोधन SHA-256 इतिहास में दर्ज होते हैं।
- **समन्वय:** `transcript.json` आधार, `.srt`/`.vtt` व्युत्पन्न; सक्रिय वाक्य हाइलाइट, क्लिक-टू-सीक, मौन छोड़ें, 0.5x–3x गति, A→B दोहराव, केवल-ऑडियो मोड।
- **नोट्स व श्रृंखला:** दो-बटन समय-नोट (`N`), वैकल्पिक AI शीर्षक/विवरण/टैग, 1 बार / N बार / अनंत दोहराव, डिफ़ॉल्ट रूप से संक्षिप्त नोट सूची, पूर्ण खोज, और श्रृंखला प्रबंधन।
- **AI व निर्यात:** NVIDIA NIM ( स्थानीय एन्क्रिप्टेड कुंजी, लाइव मॉडल सूची, वास्तविक कनेक्शन परीक्षण); एक-क्लिक `archive.zip`; अरबी PDF/RTL DOCX।

## Español

**Archivo Al-Huwaini — Conferencias y Jutbas** · Aplicación web personal,
móvil primero y local primero, para transcribir conferencias, lecciones y
sermones en árabe de forma literal, con archivo indexado y reproducción sincronizada.

- **ASR en el dispositivo:** TinyASR árabe INT4 (Apache-2.0) en CPU, sin GPU ni
  subida de audio a la nube; marcas de tiempo por frase, audio Opus permanente y
  subida por fragmentos reanudable sin límite de tamaño.
- **Texto inalterable:** `raw_text` es inmutable; el formateo con IA está protegido
  por una huella del orden de palabras que rechaza cualquier cambio léxico; las
  correcciones del usuario se registran con hash SHA-256 antes/después.
- **Sincronización:** `transcript.json` es la fuente y genera `.srt`/`.vtt`;
  resaltado de frase activa, salto al hacer clic, omisión de silencios, velocidad
  0.5x–3x, repetición A→B y modo solo audio.
- **Notas y series:** botón dual de inicio/fin de nota (`N`), sugerencias
  opcionales de IA, repetición (una / N veces / infinita), lista plegada por
  defecto, búsqueda global y gestión completa de series.
- **IA y exportación:** NVIDIA NIM con clave cifrada localmente, lista de modelos
  en vivo y prueba de conexión real; `archive.zip` de un clic con SHA-256;
  PDF/DOCX RTL en árabe con numeración india en el pie.

## Français

**Archives Al-Huwaini — Conférences et Khoutbas** · Application web personnelle,
mobile-first et locale, qui transcrit conférences, cours et prêches arabes de
façon littérale, avec archive indexée et lecture synchronisée.

- **Reconnaissance locale :** TinyASR arabe INT4 (Apache-2.0) sur CPU, sans GPU
  ni envoi de l'audio dans le cloud ; horodatage par phrase, audio Opus conservé
  et téléversement par morceaux reprenable sans limite de taille.
- **Texte intact :** `raw_text` est immuable ; la mise en forme par IA est
  protégée par une empreinte de séquence des mots qui rejette toute réécriture ;
  les corrections utilisateur sont tracées par empreintes SHA-256.
- **Synchronisation :** `transcript.json` source → `.srt`/`.vtt` ; surlignage de
  la phrase active, clic pour sauter, saut des silences, vitesse 0,5x–3x,
  répétition A→B et mode audio seul.
- **Notes et séries :** bouton double début/fin de note (`N`), suggestions IA
  optionnelles, lecture (1 fois / N fois / en boucle), liste repliée par défaut,
  recherche globale et gestion complète des séries.
- **IA et exports :** NVIDIA NIM (clé chiffrée localement, liste de modèles en
  direct, test de connexion réel), `archive.zip` en un clic avec SHA-256,
  PDF/DOCX RTL arabe avec pagination en chiffres indiens.

## বাংলা

**আল-হুয়াইনি আর্কাইভ — বক্তৃতা ও খুতবা** · একটি ব্যক্তিগত, মোবাইল-প্রথম, স্থানীয় অ্যাপ যা আরবি বক্তৃতা, পাঠ ও ধর্মোপদেশের অডিও/ভিডিওকে অক্ষরতঃ আরবি পাঠে রূপান্তর করে, সাথে খোঁজযোগ্য সংরক্ষণাগার ও সমন্বিত প্লেব্যাক রয়েছে।

- **স্থানীয় ASR:** TinyASR আরবি INT4 (Apache-2.0), CPU-তে চলে, GPU বা ক্লাউড আপলোড নেই; বাক্য-ভিত্তিক সময়চিহ্ন, স্থায়ী Opus অডিও, এবং আকারের সীমা ছাড়াই পুনরায় শুরুযোগ্য আপলোড।
- **মূল পাঠ অপরিবর্তনীয়:** `raw_text` চিরকাল সুরক্ষিত; শব্দ-ক্রম ফিঙ্গারপ্রিন্ট দ্বারা AI বিন্যাস সুরক্ষিত, যেকোনো শব্দ পরিবর্তন প্রত্যাখ্যাত; ব্যবহারকারী সংশোধন SHA-256 দিয়ে নথিভুক্ত।
- **সিঙ্ক ও প্লেব্যাক:** `transcript.json` উৎস, `.srt`/`.vtt` উদ্ভূত; সক্রিয় বাক্য হাইলাইট, ক্লিকে ঝাঁপ, নীরবতা এড়ানো, 0.5x–3x গতি, A→B পুনরাবৃত্তি, শুধু-অডিও মোড।
- **নোট ও সিরিজ:** দ্বি-বোতাম সময়-নোট (`N`), ঐচ্ছিক AI শিরোনাম/বিবরণ/ট্যাগ, ১ বার / N বার / অসীম পুনরাবৃত্তি, ডিফল্টভাবে সংকুচিত তালিকা, গ্লোবাল খোঁজ ও সিরিজ ব্যবস্থাপনা।
- **AI ও রপ্তানি:** NVIDIA NIM (স্থানীয় এনক্রিপ্টেড কী, লাইভ মডেল তালিকা), এক-ক্লিক `archive.zip`, আরবি PDF/RTL DOCX।

## Português

**Arquivo Al-Huwaini — Palestras e Khutbas** · Aplicativo web pessoal,
mobile-first e local-first para transcrever palestras, aulas e sermões em árabe
de forma literal, com arquivo indexado e reprodução sincronizada.

- **ASR local:** TinyASR árabe INT4 (Apache-2.0) em CPU, sem GPU nem envio de
  áudio à nuvem; timestamps por frase, áudio Opus permanente e upload em partes
  retomável sem limite de tamanho.
- **Texto imutável:** `raw_text` nunca é alterado; a formatação por IA é protegida
  por impressão digital da sequência de palavras que rejeita qualquer reescrita;
  correções do usuário ficam em revisões com SHA-256 antes/depois.
- **Sincronia:** `transcript.json` é a fonte → `.srt`/`.vtt`; destaque da frase
  ativa, clique para navegar, pular silêncio, 0,5x–3x, repetição A→B e só áudio.
- **Notas e séries:** botão duplo iniciar/parar nota (`N`), sugestões opcionais
  de IA, reprodução (1x / Nx / infinita), lista recolhida por padrão, busca
  global e gestão completa de séries.
- **IA e exportação:** NVIDIA NIM (chave criptografada localmente, lista de
  modelos ao vivo, teste real de conexão), `archive.zip` com SHA-256 e
  PDF/DOCX RTL em árabe com paginação em algarismos indianos.

## Русский

**Архив Аль-Хувайни — Лекции и Хутбы** · Личное, мобильное и локальное веб-приложение для дословной расшифровки арабских лекций, уроков и проповедей с индексированным архивом и синхронным воспроизведением.

- **Локальное распознавание:** TinyASR (арабская модель INT4, Apache-2.0) на CPU, без GPU и без отправки аудио в облако; временные метки по предложениям, постоянное сохранение Opus, возобновляемая загрузка без ограничения размера.
- **Неизменность текста:** `raw_text` неизменен; ИИ-форматирование защищено отпечатком последовательности слов, отклоняющим любую переделку; правки пользователя фиксируются с SHA-256 до/после.
- **Синхронизация:** источник `transcript.json` → `.srt`/`.vtt`; подсветка активного предложения, переход по клику, пропуск тишины, скорость 0.5x–3x, повтор A→B, режим «только аудио».
- **Заметки и серии:** двойная кнопка начала/конца заметки (`N`), опциональные подсказки ИИ, повтор (1 / N / бесконечно), свёрнутый список, глобальный поиск и полное управление сериями.
- **ИИ и экспорт:** NVIDIA NIM (локально зашифрованный ключ, живой список моделей, реальная проверка соединения), `archive.zip` с SHA-256, арабский PDF/DOCX с индийскими цифрами в колонтитуле.

## 日本語

**アル＝フワイニー文庫 — 講義・説教** · アラビア語の講義、授業、説教の音声・動画を逐語的に文字起こし、検索可能なアーカイブと同期再生を備えた、モバイル優先・ローカル優先の個人用 Web アプリです。

- **端末内音声認識：** TinyASR アラビア語 INT4 モデル（Apache-2.0）を CPU で動作、GPU や音声のクラウド送信は不要。文単位のタイムスタンプ、Opus 音声の永久保存、サイズ上限なしのレジューム対応分割アップロード。
- **原文不変：** `raw_text` は永久に不変。AI 整形は語順フィンガープリントで保護され、語句の追加・削除・変更を拒否します。ユーザー修正は SHA-256 付き改訂履歴に記録されます。
- **同期再生：** `transcript.json` が原本で `.srt`/`.vtt` を生成。現在文のハイライト、クリックでシーク、無音スキップ、0.5x–3x 速度、A→B リピート、音声のみモード。
- **ノートとシリーズ：** 開始/停止の二段ボタン（`N`）、任意の AI 見出し・説明・タグ、1回 / N回 / 無限ループ、既定で折りたたまれたノート一覧、全体検索、シリーズ管理。
- **AI と書き出し：** NVIDIA NIM（ローカル暗号化キー、ライブモデル一覧、実接続テスト）、ワンクリック `archive.zip`（SHA-256）、インド数字ページ番号付きアラビア語 PDF/RTL DOCX。

## Deutsch

**Al-Huwaini-Archiv — Vorträge und Khutbas** · Eine persönliche,
mobil-first und lokal-first Web-App zur wortgetreuen Transkription arabischer
Vorträge, Lektionen und Predigten, mit durchsuchbarem Archiv und synchroner Wiedergabe.

- **Lokale Spracherkennung:** TinyASR Arabisch INT4 (Apache-2.0) auf der CPU,
  ohne GPU und ohne Cloud-Upload; Satz-Zeitstempel, dauerhafte Opus-Audiodatei
  und fortsetzbarer Chunk-Upload ohne Größenlimit.
- **Unveränderlicher Text:** `raw_text` bleibt für immer erhalten; die KI-Formatierung
  ist durch einen Wortfolgen-Fingerabdruck geschützt, der jede Umformulierung
  ablehnt; Korrekturen werden mit SHA-256-protokolliert.
- **Synchronisation:** `transcript.json` als Quelle → `.srt`/`.vtt`; aktiver Satz
  hervorgehoben, Klick zum Springen, Stille überspringen, 0,5x–3x, A→B-Schleife,
  Nur-Audio-Modus.
- **Notizen & Serien:** Doppelknopf Start/Stopp (`N`), optionale KI-Vorschläge,
  1× / N× / endlos, standardmäßig eingeklappte Liste, globale Suche, Serienverwaltung.
- **KI & Export:** NVIDIA NIM (lokal verschlüsselter Schlüssel, Live-Modellliste,
  echter Verbindungstest), `archive.zip` mit SHA-256, arabisches PDF/DOCX (RTL)
  mit indischen Ziffern im Fuß.

## 한국어

**알-후와이니 아카이브 — 강의 및 설교** · 아랍어 강의, 수업, 설교 음성·영상을 원문 그대로 전사하고 검색 가능한 보관소와 동기화 재생을 제공하는 개인용 모바일 우선·로컬 우선 웹 앱입니다.

- **기기 내 음성 인식:** TinyASR 아랍어 INT4(Apache-2.0)를 CPU에서 실행, GPU나 클라우드 업로드 불필요; 문장 단위 타임스탬프, Opus 오디오 영구 보관, 용량 제한 없는 재개 가능 청크 업로드.
- **원문 불변:** `raw_text`는 영구 보존; AI 서식은 어순 지문으로 보호되어 단어의 추가·삭제·변경을 거부하며, 사용자 수정은 SHA-256 개정 기록으로 남습니다.
- **동기화 재생:** `transcript.json`이 원본이며 `.srt`/`.vtt`를 생성; 현재 문장 강조, 클릭 이동, 침묵 건너뛰기, 0.5x–3x 속도, A→B 반복, 오디오 전용 모드.
- **노트와 시리즈:** 시작/종료 이중 버튼(`N`), 선택적 AI 제목·설명·태그, 1회 / N회 / 무한 반복, 기본 접힘 목록, 전체 검색, 시리즈 관리.
- **AI 및 내보내기:** NVIDIA NIM(로컬 암호화 키, 실시간 모델 목록, 실제 연결 테스트), 원클릭 `archive.zip`(SHA-256), 인도 숫자 페이지 번호가 있는 아랍어 PDF/RTL DOCX.

## Türkçe

**El-Huveyni Arşivi — Dersler ve Hutbeler** · Arapça ders, vaaz ve hutbeleri
kelimesi kelimesine metne döştüren, aranabilir arşiv ve senkron oynatma sunan
kişisel, mobil öncelikli, yerel öncelikli bir web uygulamasıdır.

- **Cihaz içi ASR:** TinyASR Arapça INT4 (Apache-2.0), GPU veya bulut yüklemesi
  olmadan CPU'da çalışır; cümle bazlı zaman damgaları, kalıcı Opus ses ve boyut
  sınırı olmayan devam ettirilebilir parça yükleme.
- **Metin dokunulmaz:** `raw_text` sonsuza dek sabit; AI biçimlendirme kelime sırası
  parmak iziyle korunur ve herhangi bir kelime değişikliğini reddeder; kullanıcı
  düzeltmeleri SHA-256 kayıtlarıyla saklanır.
- **Senkronizasyon:** kaynak `transcript.json` → `.srt`/`.vtt`; etkin cümle
  vurgusu, tıklayarak atlama, sessizliği atlama, 0.5x–3x hız, A→B tekrarı,
  yalnızca ses modu.
- **Notlar ve seriler:** başlat/durdur çift düğmesi (`N`), isteğe bağlı AI
  başlık/açıklama/etiket, 1 kez / N kez / sonsuz tekrar, varsayılan kapalı liste,
  genel arama ve tam seri yönetimi.
- **AI ve dışa aktarma:** NVIDIA NIM (yerel şifreli anahtar, canlı model listesi,
  gerçek bağlantı testi), tek tıkla `archive.zip` (SHA-256), Hint rakamlı
  Arapça PDF/RTL DOCX.

## Italiano

**Archivio Al-Huwaini — Lezioni e Khutba** · Applicazione web personale,
mobile-first e local-first per trascrivere letteralmente lezioni, corsi e
sermoni in arabo, con archivio indicizzato e riproduzione sincronizzata.

- **ASR locale:** TinyASR arabo INT4 (Apache-2.0) su CPU, senza GPU né invio
  dell'audio al cloud; timestamp per frase, audio Opus permanente e caricamento
  a blocchi riprendibile senza limiti di dimensione.
- **Testo intoccabile:** `raw_text` è immutabile; la formattazione AI è protetta
  da un'impronta della sequenza di parole che rifiuta qualsiasi riscrittura; le
  correzioni utente sono registrate con hash SHA-256 prima/dopo.
- **Sincronizzazione:** `transcript.json` sorgente → `.srt`/`.vtt`; evidenziazione
  della frase attiva, clic per saltare, salto del silenzio, 0,5x–3x, ripetizione
  A→B e modalità solo audio.
- **Note e serie:** doppio pulsante avvia/ferma nota (`N`), suggerimenti AI
  opzionali, ripetizione (1 / N / infinita), elenco chiuso di default, ricerca
  globale e gestione completa delle serie.
- **AI ed export:** NVIDIA NIM (chiave cifrata localmente, elenco modelli live,
  test reale di connessione), `archive.zip` con SHA-256 e PDF/DOCX RTL arabo
  con numerazione indiana nel piè di pagina.

## Bahasa Indonesia

**Arsip Al-Huwaini — Kuliah & Khutbah** · Aplikasi web pribadi, mobile-first dan
local-first untuk menyalin kuliah, pelajaran, dan khutbah berbahasa Arab secara
kata demi kata, dengan arsip terindeks dan pemutaran tersinkron.

- **ASR di perangkat:** TinyASR Arab INT4 (Apache-2.0) di CPU, tanpa GPU dan tanpa
  mengunggah audio ke cloud; capaian waktu per kalimat, audio Opus disimpan
  permanen, dan unggah bertahap yang dapat dilanjutkan tanpa batas ukuran.
- **Teks tidak diubah:** `raw_text` kekal; pemformatan AI dilindungi sidik jari
  urutan kata yang menolak perubahan kata; koreksi pengguna dicatat dengan
  SHA-256 sebelum/sesudah.
- **Sinkronisasi:** `transcript.json` sumber → `.srt`/`.vtt`; sorotan kalimat
  aktif, klik untuk lompat, lewati hening, kecepatan 0,5x–3x, ulang A→B, mode
  audio saja.
- **Catatan & seri:** tombol ganda mulai/berhenti catatan (`N`), saran AI
  opsional, ulang (1 / N / selamanya), daftar terlipat bawaan, pencarian global,
  dan pengelolaan seri lengkap.
- **AI & ekspor:** NVIDIA NIM (kunci terenkripsi lokal, daftar model langsung,
  uji koneksi nyata), `archive.zip` sekali klik dengan SHA-256, PDF/DOCX RTL
  Arab dengan nomor halaman angka India.

## Tiếng Việt

**Kho lưu trữ Al-Huwaini — Bài giảng & Khutbah** · Ứng dụng web cá nhân, ưu tiên
di động và lưu trữ cục bộ, chuyển bài giảng, bài học và thuyết giáo tiếng Ả Rập
thành văn bản sát chữ, kèm kho lưu trữ có chỉ mục và phát đồng bộ.

- **Nhận diện giọng nói tại máy:** TinyASR tiếng Ả Rập INT4 (Apache-2.0) chạy
  CPU, không cần GPU hay tải âm thanh lên đám mây; dấu thời gian theo câu,
  lưu âm thanh Opus vĩnh viễn, tải theo đoạn có thể tiếp tục không giới hạn dung lượng.
- **Văn bản bất biến:** `raw_text` vĩnh viễn không đổi; định dạng AI được bảo vệ
  bằng dấu vân tay trình tự từ, từ chối mọi sửa đổi từ ngữ; chỉnh sửa của người
  dùng ghi lại với SHA-256 trước/sau.
- **Đồng bộ:** nguồn `transcript.json` → `.srt`/`.vtt`; tô sáng câu đang phát,
  nhấp để tua, bỏ qua đoạn im lặng, tốc độ 0,5x–3x, lặp A→B, chế độ chỉ âm thanh.
- **Ghi chú & chuỗi:** nút kép bắt đầu/kết thúc ghi chú (`N`), gợi ý AI tùy chọn,
  lặp 1 / N / vô hạn, danh sách thu gọn mặc định, tìm kiếm toàn cục, quản lý chuỗi.
- **AI & xuất:** NVIDIA NIM (khóa mã hóa cục bộ, danh sách mô hình trực tiếp, kiểm
  tra kết nối thực), `archive.zip` một chạm với SHA-256, PDF/DOCX RTL tiếng Ả Rập
  có số trang bằng chữ số Ấn Độ.

## Polski

**Archiwum Al-Huwaini — Wykłady i Chutby** · Osobista, mobilna i lokalna aplikacja
webowa do dosłownej transkrypcji arabskich wykładów, lekcji i kazań, z
przeszukiwalnym archiwum i zsynchronizowanym odtwarzaniem.

- **ASR na urządzeniu:** TinyASR Arabski INT4 (Apache-2.0) na CPU, bez GPU i bez
  wysyłania audio do chmury; znaczniki czasu dla zdań, trwałe audio Opus oraz
  wznawialny przesyłanie fragmentów bez limitu rozmiaru.
- **Nienaruszalny tekst:** `raw_text` pozostaje niezmienny; formatowanie AI jest
  chronione odciskiem kolejności słów odrzucającym każdą zmianę; poprawki użytkownika
  zapisywane są z hashem SHA-256 przed/po.
- **Synchronizacja:** źródło `transcript.json` → `.srt`/`.vtt`; podświetlenie
  aktywnego zdania, kliknięcie aby przewinąć, pomijanie ciszy, 0,5x–3x, pętla
  A→B, tryb tylko audio.
- **Notatki i serie:** podwójny przycisk start/stop notatki (`N`), opcjonalne
  sugestie AI, powtórzenie (1 / N / nieskończoność), domyślnie zwinięta lista,
  wyszukiwanie globalne i pełne zarządzanie seriami.
- **AI i eksport:** NVIDIA NIM (lokalnie zaszyfrowany klucz, lista modeli na
  żywo, prawdziwy test połączenia), `archive.zip` jednym kliknięciem z SHA-256,
  arabski PDF/DOCX RTL z indyjskimi cyframi w stopce.

## اردو

**الحوینی آرکائیو — لیکچرز اور خطبات** · ایک ذاتی، موبائل فرسٹ، لوکل فرسٹ ویب ایپ جو عربی لیکچرز، سبق اور خطبات کی آواز/ویڈیو کو لفظ بہ لفظ عربی متن میں بدلتی ہے، قابلِ تلاش آرکائیو اور ہم آہنگ پلے بیک کے ساتھ۔

- **مقامی ASR:** TinyASR عربی INT4 (Apache-2.0) سی پی یو پر، بغیر GPU اور بغیر کلاؤڈ اپ لوڈ؛ جملہ بہ جملہ ٹائم اسٹیمپ، مستقل Opus آڈیو، اور بغیر سائز کی حد کے دوبارہ شروع ہونے والا اپ لوڈ۔
- **متن محفوظ:** `raw_text` ہمیشہ غیر تبدیل شدہ؛ AI فارمیٹنگ الفاظ کی ترتیب کے فنگر پرنٹ سے محفوظ ہے اور کسی بھی لفظی تبدیلی کو مسترد کرتی ہے؛ صارف کی تصحیح SHA-256 ریکارڈ میں محفوظ۔
- **ہم آہنگی:** `transcript.json` اصل، `.srt`/`.vtt` اس سے نکلتے ہیں؛ فعال جملے کی نشاندہی، کلک پر منتقل ہونا، خاموشی چھوڑنا، 0.5x–3x رفتار، A→B دہرائی، صرف آڈیو موڈ۔
- **نوٹس و سلسلے:** نوٹ شروع/ختم کرنے کا دوہرا بٹن (`N`)، اختیاری AI عنوان/تفصیل/ٹیگ، ایک / N / لامحدود دہرائی، پہلے سے سمٹی فہرست، عالمی تلاش، اور مکمل سلسلہ انتظام۔
- **AI و برآمد:** NVIDIA NIM (مقامی خفیہ شدہ کلید، براہِ راست ماڈل فہرست، حقیقی کنکشن ٹیسٹ)، ایک کلک میں `archive.zip`، اور عربی PDF/RTL DOCX۔

## Kiswahili

**Hifadhi ya Al-Huwaini — Mihadhara na Khutba** · Programu ya wavuti ya kibinafsi,
inayotanguliza simu na kuhifadhi kwenye kifaa, inayobadilisha mihadhara, masomo
na hotuba za Kiarabu kuwa maandishi halisi, pamoja na hifadhi inayotafutwa na
uchezaji uliosawazishwa.

- **Utambuzi wa sauti kwenye kifaa:** TinyASR Kiarabu INT4 (Apache-2.0) kwenye
  CPU, bila GPU wala kupakia sauti wingu; muda kwa kila sentensi, sauti ya Opus
  ihifadhiwa kudumu, na upakiaji wa vipande unaoweza kuendelezwa bila kikomo cha ukubwa.
- **Maandishi hayabadiliki:** `raw_text` ni ya kudumu; uumbizaji wa AI unalindwa
  na alama ya mpangilio wa maneno inayokataa mabadiliko yoyote ya neno; marekebisho
  ya mtumiaji huhifadhiwa na SHA-256.
- **Usawazishaji:** `transcript.json` ndio chanzo → `.srt`/`.vtt`; kuangazia
  sentensi inayocheza, kubofya kuruka, kuruka ukimya, kasi 0.5x–3x, kurudia A→B,
  na hali ya sauti pekee.
- **Madokezo na mfululizo:** kitufe maradufu kuanza/kumaliza dokezo (`N`),
  mapendekezo ya AI yakihitajika, kurudia (mara 1 / N / daima), orodha iliyokunjwa
  kwa chaguo-msingi, utafutaji wa jumla, na usimamizi kamili wa mfululizo.
- **AI na usafirishaji:** NVIDIA NIM (funguo iliyosimbwa kwenye kifaa, orodha
  ya mifano moja kwa moja, jaribio halisi la muunganisho), `archive.zip` kwa
  mbofyo mmoja yenye SHA-256, na PDF/DOCX ya Kiarabu yenye nambari za Kihindi.

## فارسی

**آرشیو الحوینی — سخنرانی‌ها و خطبه‌ها** · یک برنامه وب شخصی، موبایل‌محور و محلی‌محور برای رونویسی دقیق سخنرانی‌ها، درس‌ها و خطبه‌های عربی به متن، همراه با آرشیو قابل جستجو و پخش هماهنگ.

- **تشخیص گفتار محلی:** TinyASR عربی INT4 (Apache-2.0) روی CPU، بدون GPU و بدون ارسال صوت به ابر؛ زمان‌بندی جمله‌به‌جمله، نگهداری دائمی صوت Opus و بارگذاری تکه‌ای قابل ادامه بدون محدودیت حجم.
- **متن دست‌نخورده:** `raw_text` همیشه ثابت است؛ قالب‌بندی AI با اثر انگشت ترتیب کلمات محافظت می‌شود و هر تغییر واژه را رد می‌کند؛ اصلاحات کاربر با SHA-256 ثبت می‌شود.
- **هماهنگی:** منبع `transcript.json` ← `.srt`/`.vtt`؛ برجسته‌سازی جمله فعال، پرش با کلیک، رد کردن سکوت، سرعت 0.5x–3x، تکرار A→B و حالت فقط صوت.
- **یادداشت و مجموعه‌ها:** دکمه دوگانه شروع/پایان یادداشت (`N`)، پیشنهاد اختیاری AI، تکرار (1 / N / نامحدود)، فهرست پیش‌فرض جمع‌شده، جستجوی فراگیر و مدیریت کامل مجموعه‌ها.
- **AI و خروجی:** NVIDIA NIM (کلید رمزنگاری‌شده محلی، فهرست زنده مدل‌ها، تست واقعی اتصال)، `archive.zip` تک‌کلیکه با SHA-256 و PDF/DOCX راست‌به‌چپ عربی با شماره صفحه هندی.

## Bahasa Melayu

**Arkib Al-Huwaini — Kuliah & Khutbah** · Aplikasi web peribadi, mengutamakan
telefon dan storan tempatan, untuk menyalin kuliah, pengajaran dan khutbah Arab
secara kata demi kata, bersama arkib boleh cari dan mainan segerak.

- **ASR pada peranti:** TinyASR Arab INT4 (Apache-2.0) pada CPU, tanpa GPU dan
  tanpa muat naik audio ke awan; cap masa mengikut ayat, audio Opus kekal, dan
  muat naik berbahagian boleh sambung tanpa had saiz.
- **Teks tidak diubah:** `raw_text` kekal selamanya; pemformatan AI dilindungi
  cap jari turutan perkataan yang menolak sebarang suntingan; pembetulan pengguna
  direkod dengan SHA-256.
- **Segerak:** `transcript.json` punca → `.srt`/`.vtt`; sorotan ayat aktif, klik
  untuk lompat, langkau senyap, kelajuan 0,5x–3x, ulang A→B, mod audio sahaja.
- **Nota & siri:** butang ganda mula/tamat nota (`N`), cadangan AI pilihan,
  ulang (1 / N / selamanya), senarai dilipat secara lalai, carian global,
  dan pengurusan siri lengkap.
- **AI & eksport:** NVIDIA NIM (kunci disulitkan setempat, senarai model langsung,
  ujian sambungan sebenar), `archive.zip` satu klik dengan SHA-256, PDF/DOCX RTL
  Arab dengan nombor halaman angka India.

## پنجابی / ਪੰਜਾਬੀ

**الحوینی آرکائیو — لیکچر تے خطبے** · اک نجی، موبائل پہل، مقامی ویب ایپ جہڑی عربی لیکچر، سبق تے خطبےآں دی آواز/ویڈیو کو لفظ بہ لفظ عربی متن وچ بدلدی اے، تلاشnable آرکائیو تے ہم آہنگ پلے بیک نال۔

- **مقامی ASR:** TinyASR عربی INT4 (Apache-2.0) CPU اُتے، بغیر GPU تے بغیر کلاؤڈ اپ لوڈ؛ جملہ وار ٹائم اسٹیمپ، مستقل Opus آڈیو، تے بغیر سائز حد دے دوبارہ شروع ہون والا اپ لوڈ۔
- **متن محفوظ:** `raw_text` ہمیشہ نہیں بدلدا؛ AI فارمیٹنگ لفظ ترتیب دے فنگر پرنٹ نال محفوظ اے تے ہر لفظی تبدیلی رد کردی اے؛ صارف دی تصحیح SHA-256 نال درج ہوندی اے۔
- **ہم آہنگی:** `transcript.json` اصل ← `.srt`/`.vtt`؛ فعال جملے دی نشاندہی، کلک نال اگے جانا، خاموشی چھوڑنا، 0.5x–3x رفتار، A→B دہرائی، صرف آڈیو موڈ۔
- **نوٹس تے سلسلے:** دوہرا بٹن (`N`)، اختیاری AI تجویز، 1 / N / بے حد دہرائی، سمٹی ہوئی فہرست، عالمی تلاش، تے مکمل سلسلہ انتظام۔
- **AI تے برآمد:** NVIDIA NIM (مقامی خفیہ کلید، لائیو ماڈل فہرست، حقیقی کنکشن ٹیسٹ)، اک کلک `archive.zip`، تے عربی PDF/RTL DOCX۔

## Hausa

**Rumbun Adana Bayanai na Al-Huwaini — Laccoci da Khutba** · Aikace-aikacen
yanar gizo na keɓaɓɓe, wanda ya fi dacewa da wayar hannu kuma yana ajiyewa a
na'urar, don rubuta laccoci, darussa da wa'azin Larabci kalma da kalma, tare da
rumbun bincike da kunna sauti da hoto daidai da rubutu.

- **Gane magana a na'ura:** TinyASR Larabci INT4 (Apache-2.0) akan CPU, ba tare
  da GPU ko aika sauti zuwa gajimare ba; lokuta ga kowace jumla, adana sauti na
  Opus dindindin, da lodin sassa masu ci gaba ba tare da iyakar girman fayil ba.
- **Rubutu ba ya canzawa:** `raw_text` yana dindindin; tsarin AI yana kariya ta
  sawun jerin kalmomi wanda ke ƙin duk wani canjin kalma; gyaran mai amfani yana
  da rikodin SHA-256.
- **Daidaitawa:** `transcript.json` tushe → `.srt`/`.vtt`; haskaka jumla mai
  gudana, danna don tsalle, tsallake shiru, sauri 0.5x–3x, maimaita A→B, yanayin
  sauti kaɗai.
- **Bayanai da jerin:** maɓalli biyu don fara/ƙare bayani (`N`), shawarwarin AI
  na zaɓi, maimaita (sau 1 / N / har abada), jerin da aka nannaɗe ta tsoho,
  bincike gaba ɗaya, da cikakken sarrafa jerin.
- **AI da fitarwa:** NVIDIA NIM (maɓalli boye a gida, jerin samfura kai tsaye,
  gwajin haɗi na gaskiya), `archive.zip` danna ɗaya tare da SHA-256, da PDF/DOCX
  Larabci masu lambar shafi ta Indiya.

## Soomaali

**Kaydka Al-Huwaini — Muxaadarooyin iyo Khudbooyin** · App web shaqsiyeed,
mobile-ku-horreeya oo maxalli ah, oo u beddela muxaadarooyin, duruus iyo
khudbooyin Carabi qoraal sax ah, iyadoo la raadin karo kayd iyo dib-u-ciyaar
isku mid ah.

- **Cod aqoonsi qalabka ku jira:** TinyASR Carabi INT4 (Apache-2.0) CPU, la'aan
  GPU ama cod daruur loo dirin; waqti jumlad kasta, cod Opus si joogto ah loo
  kaydiyo, iyo soo-rar qaybo ah oo la sii wadi karo iyada oo aan xad cabbir ah.
- **Qoraalku isma beddelo:** `raw_text` weligeed ma beddesho; habaynta AI waxaa
  ilaaliya faraha isku xigxiga ereyada oo diida isbeddel kasta; sixitaanka
  isticmaalaha waxaa lagu diiwaangeliyaa SHA-256.
- **Isku-dubbarid:** `transcript.json` ayaa isha ah → `.srt`/`.vtt`; muujinta
  jumlada socota, gujin si loo boodo, ka-boodidda aamusnaanta, xawaare 0.5x–3x,
  ku celcelinta A→B, iyo qaabka codka keliya.
- **Qoraallo & taxane:** badhanka laba-geesoodka ah bilow/jooji (`N`), talooyin
  AI oo ikhtiyaari ah, ku celin (1 / N / weligeed), liis la laabay si caadi ah,
  raadin guud, iyo maamul buuxa oo taxane ah.
- **AI & dhoofin:** NVIDIA NIM (fure maxalli ah oo sir ah, liis moodel toos ah,
  tijaabo xiriir oo dhab ah), `archive.zip` hal gujin ah oo SHA-256 ah, iyo
  PDF/DOCX Carabi ah oo lambarrada bogga Hindida ah.

## አማርኛ

**የአል-ሁዋይኒ ማህደር — ንግግሮችና ኹትባዎች** · የአረብኛ ንግግሮች፣ ትምህርቶችና ሃይማኖታዊ ስብከቶችን ቃል በቃል ወደ ጽሑፍ የሚቀይር፣ የሚፈለግ ማህደርና የተመሳሰለ መጫወት ያለው የግል፣ ሞባይል-ቀዳሚ፣ አካባቢያዊ የድር መተግበሪያ።

- **በመሣሪያው ላይ የንግግር ማወቂያ:** TinyASR አረብኛ INT4 (Apache-2.0) በ CPU፣ ያለ GPU ወይም ድምፅ ወደ ደመና ሳይልክ፤ በዓረፍተ-ነገር ጊዜ ምልክት፣ ቋሚ Opus ድምፅ፣ እና ያለ መጠን ገደብ ሊቀጥል የሚችል ክፍል-በክፍል መስቀል።
- **ጽሑፉ አይቀየርም:** `raw_text` ለዘላለም ይጠበቃል፤ የ AI ቅርጸት የቃላት ቅደም ተከተል ጣት አሻራ ይጠብቃል እና ማንኛውንም የቃል ለውጥ ውድቅ ያደርጋል፤ የተጠቃሚ እርማት በ SHA-256 ይመዘገባል።
- **ማመሳሰል:** `transcript.json` ምንጭ → `.srt`/`.vtt`፤ ንቁ አረፍተ-ነገር ማጉላት፣ ጠቅታ ዝላይ፣ ጸጥታ መዝለል፣ 0.5x–3x ፍጥነት፣ A→B ድግግሞሽ፣ ድምፅ-ብቻ ሁነታ።
- **ማስታወሻዎችና ተከታታይ:** ድርብ ቁልፍ ጀምር/አቁም (`N`)፣ አማራጭ የ AI ጥቆማ፣ 1 / N / ዘላለማዊ ድግግሞሽ፣ በነባሪነት የታጠፈ ዝርዝር፣ አጠቃላይ ፍለጋና ሙሉ ተከታታይ አስተዳደር።
- **AIና ወደ ውጭ መላክ:** NVIDIA NIM (በአካባቢ የተመሰጠረ ቁልፍ፣ ቀጥታ የሞዴል ዝርዝር፣ እውነተኛ የግንኙነት ሙከራ)፣ በአንድ ጠቅታ `archive.zip`፣ እና የህንድ ቁጥር ገጽ ቁጥር ያለው የአረብኛ PDF/RTL DOCX።

## Oʻzbek

**Al-Huvayni arxivi — Maʼruzalar va Xutbalar** · Arabcha maʼruzalar, darslar
va xutbalarni soʻzma-soʻz matnga oʻgiruvchi, qidiruvchan arxiv va sinxron
ijroga ega shaxsiy, mobil birinchi, mahalliy veb-ilova.

- **Qurilmada ASR:** TinyASR Arabcha INT4 (Apache-2.0) CPU da, GPU yoki bulutga
  audio yuborishsiz; jumla boʻyicha vaqt belgilari, doimiy Opus audio va hajm
  chegarasisiz davom ettiriladigan boʻlakli yuklash.
- **Matn oʻzgarmas:** `raw_text` abadiy saqlanadi; AI formatlash soʻzlar tartibi
  barmoq izi bilan himoyalangan va har qanday soʻz oʻzgarishini rad etadi;
  foydalanuvchi tuzatishlari SHA-256 bilan qayd etiladi.
- **Sinxronlik:** manba `transcript.json` → `.srt`/`.vtt`; faol jumla ajratilishi,
  bosish bilan oʻtish, jimlikni oʻtkazib yuborish, 0.5x–3x tezlik, A→B takrorlash,
  faqat audio rejimi.
- **Eslatmalar va seriyalar:** boshlash/toʻxtatish ikki tugmasi (`N`), ixtiyoriy
  AI tavsiyalari, 1 / N / cheksiz takror, standart yigʻilgan roʻyxat, umumiy
  qidiruv va toʻliq seriya boshqaruvi.
- **AI va eksport:** NVIDIA NIM (mahalliy shifrlangan kalit, jonli model roʻyxati,
  haqiqiy ulanish sinovi), bir bosishda `archive.zip` (SHA-256), arabcha
  PDF/RTL DOCX hind raqamli sahifa nomerlari bilan.

## Azərbaycan

**Al-Huveyni Arxivi — Mühazirələr və Xütbələr** · Ərəb dilli mühazirələr,
dərslər və xütbələri söz-söz mətnə çevirən, axtarıla bilən arxiv və sinxron
oxutma təmin edən şəxsi, mobil-öncə, lokal-öncə veb tətbiq.

- **Cihazda ASR:** TinyASR Ərəb INT4 (Apache-2.0) CPU üzərində, GPU və ya bulud
  yükləməsi olmadan; cümlə üzrə vaxt damğaları, daimi Opus səs və ölçü limitsiz
  davam etdirilən hissə-hissə yükləmə.
- **Mətn dəyişməz:** `raw_text` əbədi qorunur; AI formatlaşdırma söz sırası barmaq
  izi ilə qorunur və hər hansı söz dəyişikliyini rədd edir; istifadəçi düzəlişləri
  SHA-256 ilə qeyd olunur.
- **Sinxronlaşdırma:** mənbə `transcript.json` → `.srt`/`.vtt`; aktiv cümlənin
  vurğulanması, kliklə keçid, sükutun ötürülməsi, 0.5x–3x sürət, A→B təkrar,
  yalnız səs rejimi.
- **Qeydlər və seriyalar:** başlat/dayandır ikili düyməsi (`N`), istəyə bağlı AI
  təklifləri, 1 / N / sonsuz təkrar, standart bağlı siyahı, qlobal axtarış və
  tam seriya idarəetməsi.
- **AI və ixrac:** NVIDIA NIM (lokal şifrlənmiş açar, canlı model siyahısı, real
  bağlantı testi), tıkla `archive.zip` (SHA-256), hind rəqəmli səhifə nömrəli
  ərəb PDF/RTL DOCX.

## Қазақша

**Әл-Хуайни мұрағаты — Дәрістер мен Хұтбалар** · Арабша дәрістер, сабақтар мен
хұтбаларды сөзбе-сөз мәтінге түсіріп, іздеуге болатын мұрат пен синхронды
ойнатуды ұсынатын жеке, мобильді-бірінші, жергілікті веб-қосымша.

- **Құрылғыдағы ASR:** TinyASR Араб INT4 (Apache-2.0) CPU-да, GPU не бұлтқа
  аудио жіберусіз; сөйлем бойынша уақыт белгілері, тұрақты Opus аудио және
  көлем шектеусіз жалғастырылатын бөліктеп жүктеу.
- **Мәтін өзгермейді:** `raw_text` мәңгі сақталады; AI пішімдеу сөздер ретінің
  саусақ ізімен қорғалып, кез келген сөз өзгерісін қабылдамайды; пайдаланушы
  түзетулері SHA-256мен тіркеледі.
- **Синхрондау:** көз `transcript.json` → `.srt`/`.vtt`; белсенді сөйлемді
  бөлектеу, басу арқылы өту, тыныштықты өткізу, 0.5x–3x жылдамдық, A→B
  қайталау, тек аудио режимі.
- **Жазбалар мен сериялар:** бастау/тоқтату қос түймесі (`N`), қосымша AI
  ұсыныстары, 1 / N / шексіз қайталау, әдепкі жиналған тізім, жалпы іздеу
  және толық серия басқаруы.
- **AI және экспорт:** NVIDIA NIM (жергілікті шифрланған кілт, тірі модель
  тізімі, нақты байланыс сынағы), бір басумен `archive.zip` (SHA-256), үнді
  цифрлы бет нөмірлері бар араб PDF/RTL DOCX.

## پښتو

**الحویني ارشیف — لیکچرونه او خطبې** · یو شخصي، موبایل-لومړی، محلي ویب اپلیکیشن چې عربی لیکچرونه، درسونه او خطبې کلمه په کلمه عربی متن ته اړوي، د لټون وړ ارشیف او همغږي پلې بیک سره.

- **محلي ASR:** TinyASR عربی INT4 (Apache-2.0) په CPU، بې له GPU او بې له کلاوډ اپلوډ؛ د جملې وخت نښې، دایمي Opus آډیو، او بې حده اندازې د دوام وړ برخه يي اپلوډ.
- **متن نه بدلېږي:** `raw_text` تر ابده خوندي؛ د AI بڼه د کلمو ترتیب د ګوتو نښې ساتي او هره کلمه يي بدلون ردوي؛ د کارونکي سمونې په SHA-256 ثبتېږي.
- **همغږي:** سرچینه `transcript.json` ← `.srt`/`.vtt`؛ فعالې جملې نښه، کلیک ته ټوپ، خاموشي پريښودل، 0.5x–3x سرعت، A→B تکرار، یوازې آډیو حالت.
- **یادښتونه او لړۍ:** د پیل/بند دوه تڼۍ (`N`)، اختیاري AI وړاندیز، 1 / N / بې حده تکرار، په اصل کې راټول شوی لیست، نړیوال لټون، او بشپړ لړۍ اداره.
- **AI او صادرول:** NVIDIA NIM (محلي کوډ شوی کیلی، ژوندی ماډل لیست، ریښتینی اړیکه ازموینه)، یو کلیک `archive.zip`، او عربی PDF/RTL DOCX.

## Kurdî

**Arşîva Al-Huwainî — Ders û Xutbe** · Serlêdaneke webê ya kesane, mobîl-pêşîn
û herêmî-pêşîn ku ders û xutbeyên Erebî peyv bi peyv ji bo nivîsê vediguherîne,
bi arşîveke lêgerînbar û lêdana hevdem.

- **ASR li ser cîhazê:** TinyASR Erebî INT4 (Apache-2.0) li ser CPU, bê GPU û bê
  şandina deng bo ewr; demnîşanên hevokê, dengê Opus ê mayînde, û barkirina
  perçeyî ya domdar bê sînorê mezinahiyê.
- **Nivîs nayê guhertin:** `raw_text` herdem sabit e; bêşikirkirina AI bi şopa
  rêza peyvan tê parastin û her guhertina peyvê red dike; sererastkirinên
  bikarhêner bi SHA-256 têne tomarkirin.
- **Hevdemî:** çavkanî `transcript.json` → `.srt`/`.vtt`; ronîkirina hevoka
  çalak, bitikîne da bikeve, derbaskirina bêdengiyê, leza 0.5x–3x, dubarekirina
  A→B û moda tenê-deng.
- **Têbînî û rêze:** bişkoka duqat a destpêk/rawestandinê (`N`), pêşniyarên AI
  yên bijarte, dubare (1 / N / bêdawî), lîsteya pêçayî ya xwerû, lêgerîna
  giştî û birêvebirina tevahî ya rêzeyan.
- **AI û hinardekirin:** NVIDIA NIM (mifteya şîfrekirî ya herêmî, lîsteya modelan
  a zindî, ceribandina girêdanê ya rast), `archive.zip` bi yek bitikînê bi
  SHA-256, û PDF/DOCX-a Erebî ya RTL bi hejmarên rûpelê yên Hindî.

---

## Repository structure

| Path | Purpose |
|---|---|
| `src/server/` | Express API, `node:sqlite` DB, TinyASR WASM wrapper, pipeline, NIM proxy, exporters |
| `src/client/` | React 19 PWA (RTL, mobile-first, dark default, Tiptap block editor) |
| `native/models/` | Prebuilt `tinyasr.wasm` + downloaded `ar.tzf`, `silero_vad.onnx`, `tinypar.tpar` |
| `scripts/` | `download-models.sh`, `asr-worker.js`, `make_logo.py`, 19 test suites (`test*.js`: original + QA rounds 1–3) |
| `docs/` | `system.md`, `ia.md`, `deploy.md`, `CHAT_CONSTITUTION.md`, `MOBILE_REDESIGN_SPEC.md` |
| `memory.md`, `MEMORY.md`, `memory/` | Project invariants, delivery log, and dated implementation records |
| `data/` | Runtime SQLite, encrypted key, fonts, media, uploads, exports, backups (gitignored) |

## Setup

```bash
npm install
bash scripts/download-models.sh
npm start                 # http://127.0.0.1:3780
npm run build:client:lowmem   # or: BASE_PATH=/AlHuwainiArchive npm --prefix src/client run build
```

`DATA_DIR` and `PORT` are optional env overrides. NVIDIA NIM key is configured
in-app (Settings), encrypted at rest — never committed.

### Testing

19 suites (original + three specialist QA rounds: black-box/E2E, fuzz/concurrency/UI,
live-data snapshot/red-team/performance). Run sequentially on memory-tight hosts:

```bash
for t in scripts/test_*.js; do NODE_OPTIONS=--max-old-space-size=24 node "$t" || break; done
```

Round-3 live-data findings awaiting owner approval are recorded in
`memory/QA-ROUNDS-2027-01-01.md`.
