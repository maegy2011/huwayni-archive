import { toHindiDigits } from './utils';

/** Arabic labels for transcription job and lecture states. */
export const JOB_LABELS = {
  queued: 'في الطابور',
  running: 'جارٍ التفريغ',
  done: 'مكتمل',
  error: 'فشل',
};
export const KIND_LABELS = {
  transcribe: 'تفريغ',
  retranscribe: 'إعادة تفريغ',
};
export const TRANSCRIPT_LABELS = {
  queued: 'في طابور التفريغ',
  transcribing: 'جارٍ التفريغ',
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
