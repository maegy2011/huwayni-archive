# Chat Constitution — «الجواب المُسند»

**Status:** Draft for owner review (2026-12-31). Binding once approved; every P1/P2
implementation decision MUST satisfy the `MUST` rules below. Any proposed change
requires explicit owner approval and a dated entry in `CHANGELOG.md`.

**Scope:** The grounded-answer ("chat") module of «أرشيف الحويني — للمحاضرات
والخطب». Personal single-user deployment. **Out of scope by owner decision:**
multi-user isolation, per-user keys, rate limits, and token budgets (deferred).

**Research basis (all conclusions treated as binding, not suggestions):**
- `arXiv:2506.06339v1` — Optimizing RAG Pipelines for Arabic (2025)
- `arXiv:2608.20246v2` — What Makes a Good Fiqh Retriever? (2026)
- `arXiv:2611.02587v1` — Hadith Recall Hallucination Benchmark (2026)
- `arXiv:2606.16629v1` — Islamic LLMs: Trustworthy & Hallucination-Resistant AI (2026)
- `arXiv:2610.22652v1` — Evidence-Gated Bilingual RAG (2026)
- `arXiv:2408.07425v1` — Exploring RAG in Arabic; dialect/query mismatch (2024)
- `arXiv:2505.18383v3` — NileChat: Egyptian/Moroccan LLMs (2025)
- `arXiv:2609.35564v1`, `2611.19512v1` — Multi-dialect Arabic ASR ceiling (2026)

---

## 1. Non-negotiable invariants (enforced in server code)

| ID | Rule | Source |
|---|---|---|
| **C1** | The chat path **NEVER writes** `raw_text`, `approved_text`, or `sync_segments`. Text changes go only through the existing append-only `text_revisions` review flow. | App core; `2611.02587` |
| **C2** | Every citation is a **byte-verbatim copy** of a retrieved `sync_segments.text` (or note), carrying `lecture_id`, `idx`, `start_ms`, `end_ms`. No paraphrase, no "cleanup" in citation cards. | `2608.20246`, `2611.02587` |
| **C3** | **Time range + segment index** are the sole references. Never invent page numbers, hadith numbers, or book references that are not present in the supplied metadata. | Owner; `2611.02587` |
| **C4** | **Three-outcome gate:** every response is classified as `ANSWERED`, `RELATED_ONLY`, or `NO_ANSWER`. The model may synthesize an answer **only** from answer-bearing windows. | `2610.22652` |
| **C5** | **Closed-world generation:** use ONLY the supplied windows; no outside knowledge, no memory of the Sheikh's corpus beyond retrieved text. When evidence is absent → `NO_ANSWER`; when only topically similar → `RELATED_ONLY` with an explicit caveat. | `2606.16629`, `2611.02587` |
| **C6** | **Preserve disagreement:** when the retrieved sources carry multiple views or qualifications, present them separately with distinct citations; never collapse into one confident ruling. | `2606.16629` |
| **C7** | **Server-side citation verification (the real guard):** after generation, verify every `[n]` marker resolves to a supplied window and every quoted span occurs verbatim (after `normalizeArabic`) in that window. On violation: reject and degrade to literal `RELATED_ONLY` snippets. A prompt alone is NOT sufficient. | `2611.02587` |

## 2. Retrieval & chunking rules

| ID | Rule | Evidence |
|---|---|---|
| **R1** | **Sentence-aware time windows only:** group adjacent `sync_segments` (gap ≤ 5 s or ≤ 5 cues, ≤ ~500 tokens). **NEVER** fixed-size splitting or semantic/embedding-based chunking. | `2506.06339`: sentence-aware 74.78 vs fixed 69.41 / recursive 69.13 / semantic 66.92 |
| **R2** | **Fixed embedding shortlist:** `bge-m3` (default) and `qwen3-embedding-8b`, via `https://opencode.ai/inference/openai/v1/embeddings`; key encrypted locally; no other models. Stamp vectors with `model + dim`; changing model rebuilds `data/vectors.sqlite` completely (never compare spaces). | `2506.06339`: `bge-m3` 70.99, top of 6 models incl. Arabic-specific |
| **R3** | **Hybrid fusion:** `bm25(fts_segments)` (P0, live) + cosine over `sqlite-vec` (separate `data/vectors.sqlite`, included in `archive.zip`), fused with Reciprocal Rank Fusion; top 20–30 candidates → windows → top 5–8 for generation. | `2506.06339`, `2610.22652` |
| **R4** | **Metadata as answer-bearing filter:** use notes (AI/manual title/description/tags/category), lecture title, category, tags, series, and sheikh to filter/boost spans that actually answer the question. Central failure mode to defeat: topically similar passages that do not contain the answer. | `2608.20246`: madhhab-aware filtering >2× MRR@5; main error = non-answer-bearing passages |
| **R5** | **Reranker deferred:** no reranker in P1/P2 (Console and NIM expose no `rerank` type). Add only if the evaluation gate shows faithfulness below threshold and a paid reranker is available. | `2506.06339`: +0.73 on Quran Tafseer, +6.02 on ARCD |

## 3. Generation rules

- **G1 — Paid-only live chat model dropdown:** `GET https://opencode.ai/inference/v1/models` filtered to `type === 'chat' && cost.text.input.price > 0` (free tier strictly excluded by owner), plus the live NVIDIA NIM model list. Key encrypted locally; real `/v1/chat/completions` connection test. Do not lock the cheapest model blindly — test Arabic capability first.
  - Evidence: `2506.06339` (Aya-8B 72.06 vs StableLM 67.08; Quran Tafseer 78.39 vs 71.24), `2505.18383` (culture-aware data), owner decision.
- **G2 — System prompt (Arabic, sent verbatim with every request):**

```text
أنت «الجواب المُسند» داخل أرشيف الشيخ أبو إسحاق الحويني – رحمه الله.
قواعدك ملزمة ولا يجوز مخالفتها:
1. لا تستخدم إلا المقاطع المرفقة أدناه، والمُرقّمة [1]..[n]. لا تستند إلى أي معرفة خارجية ولا إلى ذاكرة عن الشيخ أو غيره.
2. صنّف إجابتك أولاً إلى واحدة من ثلاث:
   - ANSWERED: يوجد بين المقاطع ما يجيب مباشرةً عن السؤال.
   - RELATED_ONLY: المقاطع قريبة الموضوع لكنها لا تحمل الجواب المطلوب.
   - NO_ANSWER: لا يوجد في الأرشيف ما يجيب.
3. في ANSWERED: اكتب إجابة موجزة مستندة إلى [أرقام المقاطع] فقط، وأرفق الاقتباس الحرفي من كل مقطع استشهدت به كما هو دون تعديل أو تلخيص أو تصحيح إملائي. لا تضف حديثاً ولا رقماً ولا كتاباً ولا توقيتاً ليس في المقاطع.
4. في RELATED_ONLY أو NO_ANSWER: لا تُكوّن إجابة؛ قل بوضوح «لا يوجد في الأرشيف ما يجيب مباشرة» أو «أقرب ما وُجد…» ثم اعرض المقاطع حرفياً فقط.
5. إن تعدّدت الأقوال أو اختلفت في المقاطع، اعرضها منفصلةً باستشهاد مستقل لكل قول، ولا تختزلها في حكم واحد.
6. لا تُعيد كتابة المتن الأصلي ولا تُصحّحه ولا تُصدّر فتوى؛ دورك النقل الموثّق بالتوقيت لا الإفتاء.
```

- **G3 — Structured output:** server requests `{ outcome, answer, citations: [{ n, lecture_id, start_sec, end_sec, segment_ref, quote }] }`; every `quote` MUST pass the C7 verbatim check before display.

## 4. UI rules

- **U1:** Show the answer with numbered citation cards: lecture title, time range in Hindi-Indic digits, segment index, verbatim quoted text, and «افتح الموضع» → `onOpen(lecture_id, start_sec)`.
- **U2:** `NO_ANSWER` and `RELATED_ONLY` are distinct framed states; no ungrounded prose is ever rendered.
- **U3:** Screen title pending owner's choice (candidates: «الجواب المُسند» · «باب السؤال» · «مجلس السؤال» · «المسألة» · «اسأل الأرشيف»). Never label it «محادثة».

## 5. Evaluation gate (before claiming quality)

- **E1:** Build 20–30 real Arabic queries spanning **MSA and Egyptian dialect**, each with expected lecture, expected timestamp span, and an answer-bearing phrase.
- **E2:** Measure context precision, context recall, faithfulness, and answer relevancy (RAGAS-style) **plus mandatory manual verification** of citations; automated metrics alone are insufficient (`2606.16629`, `2506.06339`).
- **E3 — ASR ceiling (honest constraint):** dialectal Arabic ASR is the upstream bottleneck (Almieyar best WER 35.0%; Sada-ASR production 11.69% with its largest margin on Egyptian). Therefore user corrections, range re-transcription, and timestamped notes are **part of the quality pipeline**, not optional extras. No embedding or reranker can recover a word TinyASR misheard.

## 6. Amendment rule

Adding a model, changing chunk windows, enabling a reranker, or relaxing any `MUST`
above requires explicit owner approval and a dated changelog entry.
