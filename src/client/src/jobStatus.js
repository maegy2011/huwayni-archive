import { toHindiDigits } from './utils';

/** Arabic labels for transcription job and lecture states. */
export const JOB_LABELS = {
  queued: 'في الطابور',
  running: 'جارٍ التفريغ',
  paused: 'متوقف مؤقتاً',
  cancelled: 'أُلغي',
  done: 'مكتمل',
  error: 'فشل',
};
export const STATUS_FILTERS = [
  { id: 'all', label: 'الكل' },
  { id: 'active', label: 'نشط' },
  { id: 'queued', label: 'في الطابور' },
  { id: 'paused', label: 'متوقف' },
  { id: 'done', label: 'مكتمل' },
  { id: 'error', label: 'فشل' },
  { id: 'cancelled', label: 'أُلغي' },
];
export const KIND_LABELS = {
  transcribe: 'تفريغ',
  retranscribe: 'إعادة تفريغ',
};
export const TRANSCRIPT_LABELS = {
  queued: 'في طابور التفريغ',
  transcribing: 'جارٍ التفريغ',
  paused: 'تفريغ متوقف مؤقتاً',
  cancelled: 'أُلغي التفريغ',
  error: 'فشل التفريغ',
  no_text: 'بلا تفريغ',
  ready: 'مفرَّغة',
};

/** Turn terse server job messages into readable Arabic progress text. */
export function formatJobMessage(job) {
  if (!job) return '';
  if (job.status === 'error') return job.error || job.message || 'تعذّر التفريغ';
  const m = String(job.message || '');
  const batch = m.match(/\((\d+)\/(\d+)\)/);
  if (batch) {
    const span = m.match(/(\d+)–(\d+)s/);
    const p = `الدفعة ${toHindiDigits(batch[1])} من ${toHindiDigits(batch[2])}`;
    return span ? `${p} · ${toHindiDigits(span[1])}–${toHindiDigits(span[2])} ث` : p;
  }
  const sentences = m.match(/(\d+) sentences/);
  if (sentences) {
    const batches = m.match(/(\d+) batches/);
    return `${toHindiDigits(sentences[1])} جملة${batches ? ` · ${toHindiDigits(batches[1])} دفعات` : ''}`;
  }
  const segments = m.match(/(\d+) segments/);
  if (segments) return `${toHindiDigits(segments[1])} مقطعاً`;
  return m;
}

/** Active job first, then waiting jobs in FIFO order, then finished jobs newest first. */
export function orderQueue(jobs = []) {
  const rank = j => (j.status === 'running' ? 0 : j.status === 'queued' ? 1 : 2);
  const byTime = (a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''));
  return [...jobs].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r) return r;
    return rank(a) === 1 ? byTime(a, b) : -byTime(a, b);
  });
}

/** Normalize Arabic for search: strip diacritics and unify alef/ya/ta-marbuta. */
export function normAr(s) {
  return String(s || '').toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ').trim();
}

/** Client-side filter + sort over all operations. */
export function filterJobs(jobs = [], { status = 'all', kind = 'all', q = '', sort = 'queue' } = {}) {
  const needle = normAr(q);
  let out = jobs.filter(j => {
    if (status === 'active' ? !['queued', 'running', 'paused'].includes(j.status) : status !== 'all' && j.status !== status) return false;
    if (kind !== 'all' && j.kind !== kind) return false;
    if (needle) {
      const hay = normAr([j.lecture_title, j.message, formatJobMessage(j), j.error, KIND_LABELS[j.kind], JOB_LABELS[j.status], j.id]
        .filter(Boolean).join(' '));
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
  if (sort === 'newest') out.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  else if (sort === 'oldest') out.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  else if (sort === 'progress') out.sort((a, b) => (b.progress || 0) - (a.progress || 0));
  else if (sort === 'title') out.sort((a, b) => normAr(a.lecture_title).localeCompare(normAr(b.lecture_title), 'ar'));
  else out = orderQueue(out);
  return out;
}
