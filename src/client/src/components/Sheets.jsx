import React, { useEffect, useRef, useState } from 'react';
import { X, Download, FileText, FileAudio, Trash2, RefreshCw, Check, Search, ImagePlus, Upload } from 'lucide-react';
import { get, post, put, patch, del, sendBlob, url } from '../api';
import ConfirmDialog from './ConfirmDialog';
import CoverImage from './CoverImage';
import { JOB_LABELS, formatJobMessage } from '../jobStatus';
import { hms, mergeRetranscribedSegments } from '../utils';

/** Scoped mobile rules for shared sheets: 44px targets and wrap-safe Arabic rows. */
const SHEETS_CSS = `
.sy-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);padding:var(--space-2) var(--space-3)}
.sy-time{flex:0 1 76px;width:auto;max-width:88px;min-width:0;min-height:calc(var(--space-10) + var(--space-1))}
.sy-text{flex:1 1 120px;min-width:0;min-height:calc(var(--space-10) + var(--space-1));margin:0}
.sy-del{flex:0 0 auto;min-width:44px;min-height:44px;margin-inline-start:auto}
.srch-result{min-height:44px;width:100%;text-align:right;padding:var(--space-3);marginBlockEnd:var(--space-2)}
.cv-preview{flex:0 0 auto;width:min(148px,42vw);height:auto;aspect-ratio:148/86}
.cv-file{width:100%;min-width:0;max-width:100%}
@media(max-width:480px){
  .sy-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:var(--space-2)}
  .sy-text{grid-column:1 / -1;grid-row:2}
  .sy-del{grid-column:3;grid-row:1;margin-inline-start:0}
  .sy-arrow{display:none}
  .cv-preview{width:100%;max-width:180px}
  .cv-file{flex:1 1 100%;font-size:var(--text-sm)}
}
/* ── Shared sheet grammar: recessed rows, brass hairlines, framed previews ── */
@media(max-width:1023.98px){
  .sy-row{background:var(--paper-0);box-shadow:var(--m-well-shadow);
    border-block-start-color:var(--m-brass-line)}
  .sy-time,.sy-text{background:var(--paper-1);box-shadow:none}
  .srch-result{background:var(--paper-0);border-block-start-color:var(--m-brass-line);
    box-shadow:var(--m-well-shadow)}
  .cv-preview{box-shadow:inset 0 0 0 1px color-mix(in oklch,var(--brass) 34%,transparent)}
  .cv-file{box-shadow:var(--m-well-shadow)}
}
`;

/** Escape-to-close + Tab focus trap for modal sheets; restores focus on unmount. */
export function useSheetFocusTrap(ref, onClose, busy = false) {
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  onCloseRef.current = onClose;
  busyRef.current = busy;
  useEffect(() => {
    const prev = document.activeElement;
    const root = ref.current;
    const focusables = () => Array.from(root?.querySelectorAll(
      'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
    ) || []).filter(el => el.getClientRects().length > 0);
    const timer = window.setTimeout(() => focusables()[0]?.focus(), 0);
    const onKey = (e) => {
      /* A nested ConfirmDialog owns keyboard handling while open. */
      if (document.querySelector('.confirm-dialog[role="dialog"]')) return;
      if (e.key === 'Escape') {
        if (busyRef.current) return;
        e.preventDefault(); e.stopPropagation();
        onCloseRef.current?.();
        return;
      }
      if (e.key !== 'Tab' || !root) return;
      const list = focusables();
      if (!list.length) { e.preventDefault(); return; }
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
        e.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKey, true);
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) prev.focus();
    };
  }, [ref]);
}

const Backdrop = ({ children, onClose, busy = false }) => {
  const ref = useRef(null);
  useSheetFocusTrap(ref, onClose, busy);
  return (
    <div className="sheet-backdrop" onClick={e => e.target === e.currentTarget && !busy && onClose?.()}>
      <div className="sheet" ref={ref} role="dialog" aria-modal="true" style={{ maxWidth: 'min(760px, 100%)' }}>
        <style>{SHEETS_CSS}</style>
        {children}
      </div>
    </div>
  );
};
const Head = ({ title, onClose }) => (
  <div className="sheet-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="إغلاق"><X size={18} /></button></div>
);

export function DiffSheet({ lecture, onClose, onToast }) {
  const [revs, setRevs] = useState(lecture.revisions || []);
  useEffect(() => { get(`/api/lectures/${lecture.id}/revisions`).then(setRevs).catch(() => {}); }, [lecture.id]);
  const t = lecture.text || {};
  return (
    <Backdrop onClose={onClose}>
      <Head title="سجل النسخ والتطابق" onClose={onClose} />
      <div className="sheet-body">
        <p className="small muted" style={{ marginBlockEnd: 12 }}>
          <span className="seal"><Check size={14} /> الأصل <code>raw</code> غير قابل للتعديل</span> · كل تغيير يُسجَّل ببصمة SHA-256.
        </p>
        <div className="diff-table">
          {[['raw · الأصل الثابت', t.raw_text], ['formatted · تنسيق محمي', t.formatted_text], ['approved · النسخة المعتمدة للتصدير', t.approved_text]]
            .map(([label, text]) => (
              <div key={label} className="field" style={{ margin: 0 }}>
                <label>{label}</label><div className="diff-box reader">{text || '—'}</div>
              </div>
            ))}
        </div>
        <h3 style={{ marginBlock: '16px 8px', fontSize: '1rem' }}>سجل المراجعات ({revs.length})</h3>
        <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
          {revs.map(r => <div key={r.id} className="row wrap between small" style={{ padding: 8, border: '1px solid var(--sand-line-subtle)', borderRadius: 8 }}>
            <span>{r.kind}</span><span className="num muted">{r.created_at?.slice(0, 19)}</span>
          </div>)}
        </div>
      </div>
    </Backdrop>
  );
}

export function SyncReviewSheet({ lecture, onClose, onSaved, onToast }) {
  const [segs, setSegs] = useState((lecture.segments || []).map(s => ({ ...s, start: (s.start_ms / 1000).toFixed(2), end: (s.end_ms / 1000).toFixed(2) })));
  const [saving, setSaving] = useState(false);
  const change = (i, k, v) => setSegs(a => a.map((s, j) => j === i ? { ...s, [k]: v } : s));
  const invalidIdx = segs.findIndex(s => {
    const a = Number(s.start), b = Number(s.end);
    return !Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b <= a;
  });
  const save = async () => {
    if (saving || invalidIdx >= 0) return;
    setSaving(true);
    try {
      await put(`/api/lectures/${lecture.id}/segments`, { segments: segs.map((s, idx) => ({
        idx, start_ms: Math.round(Number(s.start) * 1000), end_ms: Math.round(Number(s.end) * 1000), text: s.text,
      })) });
      onToast?.('حُفظت مراجعة المزامنة وأُعيد توليد JSON/SRT'); onSaved?.(); onClose?.();
    } catch (e) { onToast?.(e.message); }
    finally { setSaving(false); }
  };
  return (
    <Backdrop onClose={onClose} busy={saving}>
      <Head title="مراجعة وتصحيح ملف المزامنة" onClose={saving ? () => {} : onClose} />
      <div className="sheet-body">
        <p className="small muted" style={{ marginBlockEnd: 12 }}>تعديل التوقيتات والربط بالمقطع فقط — لا يمس نص الجملة آلياً.</p>
        <div style={{ display: 'grid', gap: 8, minWidth: 0 }}>
          {segs.map((s, i) => (
            <div key={i} className="card sy-row" style={{ padding: 'var(--space-2) var(--space-3)' }}>
              <input className="chip num sy-time" value={s.start} onChange={e => change(i, 'start', e.target.value)} aria-label="بداية بالثواني" />
              <span className="small muted sy-arrow" aria-hidden="true">→</span>
              <input className="chip num sy-time" value={s.end} onChange={e => change(i, 'end', e.target.value)} aria-label="نهاية بالثواني" />
              <input className="field sy-text" value={s.text} onChange={e => change(i, 'text', e.target.value)} aria-label="نص الجملة" />
              <button className="icon-btn sy-del" title="حذف الجملة" aria-label="حذف الجملة"
                onClick={() => setSegs(a => a.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
        {invalidIdx >= 0 && <p className="small mt-4" role="alert" style={{ color: 'var(--destructive)' }}>
          تحقق من التوقيتات: بداية ونهاية الجملة رقم {invalidIdx + 1} يجب أن تكونا أرقاماً محدودة، والنهاية أكبر من البداية.
        </p>}
      </div>
      <div className="sheet-foot row wrap"><button className="btn primary" onClick={save} disabled={saving || invalidIdx >= 0}>
        <Check size={14} /> {saving ? 'جارٍ الحفظ…' : 'حفظ المزامنة'}</button>
        <button className="btn" onClick={onClose} disabled={saving}>إلغاء</button></div>
    </Backdrop>
  );
}

export function RetranscribeSheet({ lecture, onClose, onToast, onSaved }) {
  const [mode, setMode] = useState('range'); // range | to_end
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(Math.min(30, lecture.duration_sec || 30));
  const [proposal, setProposal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState(null);
  const [jobProgress, setJobProgress] = useState(0);
  const [jobMessage, setJobMessage] = useState('');
  const [jobStatus, setJobStatus] = useState('');
  const startSec = Number(start);
  const endSec = mode === 'to_end' ? null : Number(end);
  const valid = Number.isFinite(startSec) && startSec >= 0 &&
    (mode === 'to_end' || (Number.isFinite(endSec) && endSec > startSec));
  /* Poll the queued batched ASR job every 1.5s, up to 10 minutes.
     Stop immediately on terminal/non-running states instead of spinning. */
  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    let polls = 0;
    let inFlight = false;
    const MAX_POLLS = 400; // 400 × 1.5s = 10 min
    const poll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      polls += 1;
      try {
        const j = await get(`/api/jobs/${jobId}`);
        if (cancelled) return;
        setJobProgress(j.progress || 0);
        setJobMessage(j.message || '');
        if (j.status === 'done') {
          setProposal(j.result_json?.segments || []);
          setJobStatus(''); setJobId(null); setBusy(false);
          return;
        }
        if (j.status === 'paused' || j.status === 'cancelled') {
          setJobStatus(j.status);
          setJobMessage(formatJobMessage(j));
          setJobId(null); setBusy(false);
          return;
        }
        if (j.status === 'error') {
          setJobStatus('error');
          setJobMessage(j.error || formatJobMessage(j) || 'تعذّر إعادة التفريغ');
          onToast?.(j.error || 'تعذّر إعادة التفريغ');
          setJobId(null); setBusy(false);
          return;
        }
      } catch (e) {
        if (cancelled) return;
        setJobStatus('error');
        setJobMessage(e.message);
        onToast?.(e.message);
        setJobId(null); setBusy(false);
        return;
      } finally { inFlight = false; }
      if (cancelled) return;
      if (polls >= MAX_POLLS) {
        onToast?.('انتهت مهلة الانتظار (10 دقائق) — تابع المهمة في شاشة الطابور');
        setJobId(null); setBusy(false);
      }
    };
    poll();
    const timer = setInterval(poll, 1500);
    return () => { cancelled = true; clearInterval(timer); };
  }, [jobId]);
  const run = async () => {
    if (!valid || busy) return;
    setBusy(true); setProposal(null); setJobStatus(''); setJobProgress(0); setJobMessage('');
    try {
      const r = await post(`/api/lectures/${lecture.id}/retranscribe`, { start_sec: startSec, end_sec: endSec });
      setJobId(r.jobId);
    } catch (e) { onToast?.(e.message); setBusy(false); }
  };
  const apply = async () => {
    if (!proposal?.length || busy) return;
    setBusy(true);
    try {
      const normalized = mergeRetranscribedSegments(
        lecture.segments || [], proposal,
        Math.round(startSec * 1000), endSec == null ? null : Math.round(endSec * 1000));
      await put(`/api/lectures/${lecture.id}/segments`, { segments: normalized });
      await put(`/api/lectures/${lecture.id}/approved`, {
        text: normalized.map(s => s.text).join('\n'), kind: 're_asr',
        note: { start_sec: startSec, end_sec: endSec, mode },
      });
      onToast?.(mode === 'to_end' ? 'طُبّق إعادة التفريغ حتى النهاية كمراجعة صريحة · الأصل محفوظ'
        : 'طُبّق تصحيح إعادة التفريغ كمراجعة صريحة · الأصل محفوظ');
      onSaved?.(); onClose?.();
    } catch (e) { onToast?.(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Backdrop onClose={onClose} busy={busy}>
      <Head title="إعادة تفريغ مقطع" onClose={busy ? () => {} : onClose} />
      <div className="sheet-body">
        <p className="small muted" style={{ marginBlockEnd: 12 }}>يعيد TinyASR على النطاق المحدد من الصوت الأصلي فقط، ثم يعرض المقترح قبل التطبيق.</p>
        <div className="row wrap" style={{ marginBlockEnd: 12, gap: 6 }}>
          <button className={`chip ${mode === 'range' ? 'active' : ''}`} style={{ minHeight: 44 }} onClick={() => { setMode('range'); setProposal(null); }}>مقطع محدد (من ← إلى)</button>
          <button className={`chip ${mode === 'to_end' ? 'active' : ''}`} style={{ minHeight: 44 }} onClick={() => { setMode('to_end'); setProposal(null); }}>من ثانية حتى النهاية</button>
        </div>
        <div className="row wrap">
          <div className="field" style={{ margin: 0, flex: '1 1 96px' }}><label>من (ثانية)</label><input type="number" min="0" step="0.5" value={start} onChange={e => { setStart(e.target.value); setProposal(null); }} /></div>
          {mode === 'range' && <div className="field" style={{ margin: 0, flex: '1 1 96px' }}><label>إلى (ثانية)</label><input type="number" min="0" step="0.5" value={end} onChange={e => { setEnd(e.target.value); setProposal(null); }} /></div>}
        </div>
        <p className="small muted mt-2">
          {mode === 'to_end'
            ? `سيُعاد التفريغ من ${hms(startSec)} حتى نهاية المادة${lecture.duration_sec ? ` (${hms(lecture.duration_sec)})` : ''}، مع استبدال الجمل من هذه النقطة فصاعداً.`
            : `سيُعاد التفريغ من ${hms(startSec)} إلى ${hms(endSec)} فقط، مع الإبقاء على ما قبله وبعده.`}
        </p>
        {!valid && <p className="small" style={{ color: 'var(--destructive)' }}>تحقق من الثواني: «إلى» يجب أن تكون أكبر من «من».</p>}
        {jobId && <div className="mt-4" role="status" aria-live="polite">
          <div className="row wrap between small muted" style={{ marginBlockEnd: 6 }}>
            <span>جارٍ التفريغ على دفعات… {jobMessage}</span>
            <span className="num">{Math.round(jobProgress * 100)}%</span>
          </div>
          <div className="sanad"><div className="sanad-fill" style={{ width: `${Math.round(jobProgress * 100)}%` }} /></div>
        </div>}
        {jobStatus && <p className="mt-4 small" role="status" aria-live="polite"
          style={{ color: jobStatus === 'paused' ? 'var(--ink-2)' : 'var(--destructive)' }}>
          {JOB_LABELS[jobStatus] || jobStatus}{jobMessage ? ` · ${jobMessage}` : ''} — تابع المهمة من شاشة «الرفع وطابور التفريغ» أو أعد المحاولة.
        </p>}
        {proposal && <div className="mt-4">
          <h3 className="small">المقترح ({proposal.length} جملة)</h3>
          <div className="diff-box reader mt-2">{proposal.map(p => `${hms(p.start_ms / 1000)}  ${p.text}`).join('\n') || 'لم يُتعرف على كلام في هذا النطاق'}</div>
        </div>}
      </div>
      <div className="sheet-foot">
        <button className="btn primary" onClick={run} disabled={!valid || busy}><RefreshCw size={14} /> {busy ? 'جارٍ التفريغ…' : 'تفريغ'}</button>
        {proposal && <button className="btn" onClick={apply} disabled={!proposal.length || busy}>تطبيق كمراجعة صريحة</button>}
        <button className="btn" onClick={onClose} disabled={busy}>إلغاء</button>
      </div>
    </Backdrop>
  );
}

export function ExportSheet({ lecture, onClose, onToast }) {
  const [mediaState, setMediaState] = useState(null);
  const [mediaBusy, setMediaBusy] = useState(false);
  const setMedia = async (state) => {
    if (state !== 'full') { setMediaState(state); return; }
    await applyMedia(state);
  };
  const applyMedia = async (state) => {
    setMediaBusy(true);
    try { await post(`/api/lectures/${lecture.id}/media-state`, { media_state: state });
      onToast?.('حُدّثت حالة الوسائط · النص وملف المزامنة محفوظان'); setMediaState(null); onClose?.(); }
    catch (e) { onToast?.(e.message); }
    finally { setMediaBusy(false); }
  };
  const formats = [
    ['pdf', 'PDF · غلاف وفهرس وتذييل بأرقام عربية هندية'],
    ['docx', 'Word (.docx) · RTL وترقيم صفحات عربي هندي'],
    ['json', 'transcript.json · الأصل مع التوقيتات والملاحظات'],
    ['srt', 'transcript.srt · للمشغلات الخارجية'],
    ['txt', 'نص معتمد فقط (.txt)'],
  ];
  return (
    <>
    <Backdrop onClose={onClose} busy={mediaBusy}>
      <Head title="التصدير وإدارة الوسائط" onClose={mediaBusy ? () => {} : onClose} />
      <div className="sheet-body">
        <div style={{ display: 'grid', gap: 8, minWidth: 0 }}>
          {formats.map(([fmt, label]) => (
            <a key={fmt} className="btn" href={url(`/api/lectures/${lecture.id}/export/${fmt}`)} style={{ justifyContent: 'flex-start' }}>
              <Download size={15} /> {label}
            </a>
          ))}
        </div>
        <h3 style={{ marginBlock: '20px 8px', fontSize: '1rem' }}>الاحتفاظ بالوسائط</h3>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className={`btn sm ${lecture.media_state === 'full' ? 'primary' : ''}`} onClick={() => setMedia('full')} disabled={!lecture.has_original}>
            <FileText size={14} /> كامل (فيديو + صوت)
          </button>
          <button className={`btn sm ${lecture.media_state === 'audio_only' ? 'primary' : ''}`} onClick={() => setMedia('audio_only')} disabled={!lecture.has_audio}>
            <FileAudio size={14} /> صوت فقط (حذف الفيديو)
          </button>
          <button className={`btn sm ${lecture.media_state === 'text_only' ? 'primary' : ''}`} onClick={() => setMedia('text_only')}>
            <Trash2 size={14} /> نص فقط (حذف الصوت والفيديو)
          </button>
        </div>
        <p className="small muted mt-2">في كل الحالات يبقى: <code>raw</code> + المنسّق + المعتمد + <code>json</code>/<code>srt</code>.</p>
      </div>
    </Backdrop>
      <ConfirmDialog
        open={!!mediaState}
        title={mediaState === 'text_only' ? 'حذف الصوت والفيديو؟' : 'حذف ملف الفيديو؟'}
        message="سيُحذف ملف الوسائط المرتبط نهائياً من الجهاز؛ يبقى النص الأصلي والمعتمد وملف المزامنة والملاحظات محفوظة."
        details={lecture.title}
        requireText="حذف"
        confirmLabel="حذف الملف"
        busy={mediaBusy}
        onClose={() => setMediaState(null)}
        onConfirm={() => applyMedia(mediaState)}
      />
    </>
  );
}

const MAX_COVER_IMAGE_BYTES = 20 * 1024 * 1024;
const ALLOWED_COVER_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const checkCoverImage = (f) => {
  if (f.size > MAX_COVER_IMAGE_BYTES) return 'حجم الصورة كبير جداً (الحد ٢٠ ميغابايت)';
  if (f.type && !ALLOWED_COVER_TYPES.includes(f.type)) return 'صيغة الصورة غير مدعومة (PNG/JPEG/WebP/GIF)';
  return '';
};

/** Manual cover per lecture + named sheikh default covers. */
export function CoverSheet({ lecture, onClose, onSaved, onToast }) {
  const [sheikhs, setSheikhs] = useState([]);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [name, setName] = useState('');
  const [sheikhFile, setSheikhFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [removeConfirm, setRemoveConfirm] = useState(false);
  const loadSheikhs = () => get('/api/covers/sheikhs').then(r => setSheikhs(r.sheikhs || [])).catch(() => {});
  useEffect(() => { loadSheikhs(); }, []);
  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  const saveManual = async () => {
    if (!file || busy) return;
    const err = checkCoverImage(file);
    if (err) return onToast?.(err);
    setBusy(true);
    try {
      await sendBlob(`/api/lectures/${lecture.id}/cover`, file, 'PUT', file.type || 'application/octet-stream');
      onToast?.('حُفظت صورة المادة'); onSaved?.(); onClose?.();
    } catch (e) { onToast?.(e.message); } finally { setBusy(false); }
  };
  const removeManual = async () => {
    setBusy(true);
    try {
      await del(`/api/lectures/${lecture.id}/cover`, { confirm: 'DELETE' });
      setRemoveConfirm(false); onToast?.('أُزيلت صورة المادة'); onSaved?.();
    } catch (e) { onToast?.(e.message); } finally { setBusy(false); }
  };
  const chooseSheikh = async (sh) => {
    try {
      await patch(`/api/lectures/${lecture.id}`, { cover_sheikh: sh });
      onToast?.(sh ? `صورة «${sh}» هي الآن الافتراضية لهذه المادة` : 'أُلغيت الصورة الافتراضية');
      onSaved?.();
    } catch (e) { onToast?.(e.message); }
  };
  const addSheikh = async () => {
    const n = name.trim();
    if (!n || !sheikhFile || busy) return;
    const err = checkCoverImage(sheikhFile);
    if (err) return onToast?.(err);
    setBusy(true);
    try {
      await sendBlob(`/api/covers/sheikhs?name=${encodeURIComponent(n)}`, sheikhFile, 'POST', sheikhFile.type || 'application/octet-stream');
      setName(''); setSheikhFile(null); loadSheikhs();
      onToast?.(`حُفظت صورة «${n}» كصورة افتراضية`);
    } catch (e) { onToast?.(e.message); } finally { setBusy(false); }
  };
  return (
    <>
    <Backdrop onClose={onClose} busy={busy}>
      <Head title="صورة المادة والصور الافتراضية" onClose={busy ? () => {} : onClose} />
      <div className="sheet-body">
        <h3 className="small" style={{ marginBlockEnd: 8 }}>صورة يدوية لهذه المادة</h3>
        <div className="row wrap" style={{ gap: 10 }}>
          <div className="cover-frame cv-preview">
            {preview ? <img src={preview} alt="معاينة الصورة" /> : <CoverImage src={lecture.cover_url} alt="غلاف المادة" />}
          </div>
          <div style={{ flex: '1 1 160px', minWidth: 0, display: 'grid', gap: 8 }}>
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="cv-file"
              onChange={e => { const f = e.target.files?.[0] || null; const err = f ? checkCoverImage(f) : ''; if (err) onToast?.(err); setFile(f); }} aria-label="اختيار صورة المادة" />
            <div className="row wrap" style={{ gap: 6 }}>
              <button className="btn sm primary" onClick={saveManual} disabled={!file || busy}><ImagePlus size={14} /> حفظ صورة المادة</button>
              {lecture.has_manual_cover && <button className="btn sm danger" onClick={() => setRemoveConfirm(true)} disabled={busy}><Trash2 size={14} /> إزالة</button>}
            </div>
          </div>
        </div>

        <h3 className="small" style={{ marginBlock: '18px 8px' }}>صورة افتراضية لشيخ</h3>
        <div className="row wrap between" style={{ gap: 6, marginBlockEnd: 8 }}>
          <button className={`chip ${!lecture.cover_sheikh ? 'active' : ''}`} style={{ minHeight: 44 }} onClick={() => chooseSheikh('')}>بدون صورة شيخ</button>
          <span className="small muted">الصورة اليدوية للمادة تتقدّم على صورة الشيخ</span>
        </div>
        <div style={{ display: 'grid', gap: 6 }}>
          {sheikhs.map(s => (
            <div key={s.name} className="picker-row">
              <CoverImage src={s.url} alt="" style={{ width: 44, height: 44, borderRadius: 6, objectFit: 'cover', flex: '0 0 auto' }} placeholder={false} />
              <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{s.name}</span>
              <button className={`btn sm ${lecture.cover_sheikh === s.name ? 'primary' : ''}`}
                onClick={() => chooseSheikh(s.name)}>{lecture.cover_sheikh === s.name ? 'مطبّقة' : 'تطبيق'}</button>
            </div>
          ))}
          {!sheikhs.length && <p className="small muted">لا صور شيوخ محفوظة بعد — أضف صورة أدناه (مثل «الحويني» أو أي شيخ آخر).</p>}
        </div>
        <div className="field mt-4" style={{ marginBlockEnd: 0 }}>
          <label>إضافة صورة شيخ جديد</label>
          <div className="row wrap" style={{ gap: 6 }}>
            <input value={name} onChange={e => setName(e.target.value)} placeholder="اسم الشيخ (مثلاً: الحويني)" style={{ flex: '1 1 140px', minWidth: 0 }} />
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="cv-file"
              onChange={e => { const f = e.target.files?.[0] || null; const err = f ? checkCoverImage(f) : ''; if (err) onToast?.(err); setSheikhFile(f); }} aria-label="صورة الشيخ" style={{ flex: '1 1 140px' }} />
            <button className="btn sm primary" onClick={addSheikh} disabled={!name.trim() || !sheikhFile || busy}><Upload size={14} /> حفظ</button>
          </div>
        </div>
      </div>
      <div className="sheet-foot"><button className="btn" onClick={onClose} disabled={busy}>إغلاق</button></div>
    </Backdrop>
      <ConfirmDialog open={removeConfirm} title="إزالة صورة المادة؟"
        message="تُحذف صورة هذه المادة من الجهاز؛ وإن كانت مضبوطة على صورة شيخ ستظهر صورة الشيخ بدلاً منها."
        confirmLabel="إزالة الصورة" busy={busy} onClose={() => setRemoveConfirm(false)} onConfirm={removeManual} />
    </>
  );
}

/** Searchable multi-select picker for adding lectures to a series. */
const normalizePickerArabic = (input) => String(input || '')
  .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
  .replace(/[أإآٱ]/g, 'ا')
  .replace(/ة/g, 'ه')
  .replace(/ى/g, 'ي')
  .replace(/ؤ/g, 'و')
  .replace(/ئ/g, 'ي')
  .toLowerCase();

/** Scoped layout rules for the series picker: tokens only, no theme.css edits. */
const SERIES_PICKER_CSS = `
.sp-search{margin-block-end:var(--space-3)}
.sp-summary{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-2);
  margin-block-end:var(--space-3);min-width:0}
.sp-summary .chip{min-height:var(--space-8)}
.sp-selected{color:var(--olive);border-color:color-mix(in oklch,var(--olive) 45%,transparent);
  background:color-mix(in oklch,var(--olive) 12%,transparent);font-weight:600}
.sp-list{display:flex;flex-direction:column;gap:var(--space-2);min-width:0;max-width:100%}
.sp-row{min-height:var(--space-12);padding:var(--space-3);background:var(--paper-0);
  transition:border-color var(--dur-fast) var(--ease-standard),background var(--dur-fast) var(--ease-standard)}
.sp-row:hover{border-color:color-mix(in oklch,var(--olive) 45%,transparent)}
.sp-row:has(input:checked){border-color:var(--olive);
  background:color-mix(in oklch,var(--olive) 10%,var(--paper-0))}
.sp-row input[type=checkbox]{width:var(--space-5);height:var(--space-5);margin:0;accent-color:var(--olive)}
.sp-row-text{display:flex;flex-direction:column;gap:var(--space-1);min-width:0;flex:1 1 auto}
.sp-row-title{font-size:var(--text-base);font-weight:600;line-height:1.4;color:var(--ink-1);max-width:var(--measure)}
.sp-row-meta{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);font-size:var(--text-sm);color:var(--ink-2)}
.sp-empty{display:flex;flex-direction:column;align-items:center;gap:var(--space-2);
  padding:var(--space-8) var(--space-4);text-align:center;border:1px dashed var(--sand-line-strong);
  border-radius:var(--radius-control);background:var(--paper-0);color:var(--ink-2);font-size:var(--text-sm)}
@media(max-width:1023.98px){
  .sp-list{background:var(--paper-0);border-radius:var(--radius-control);
    box-shadow:var(--m-well-shadow);padding:var(--space-2)}
  .sp-row{background:var(--paper-1);border-block-start-color:var(--m-brass-line)}
  .sp-selected{border-color:var(--brass)}
  .sp-empty{background:var(--paper-1);border-color:var(--m-brass-line)}
}
`;

export function SeriesPickerSheet({ series, lectures, onClose, onSaved, onToast }) {
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  const existing = new Set((series.items || []).map(i => i.lecture_id));
  const term = normalizePickerArabic(q.trim());
  const candidates = lectures.filter(l => !existing.has(l.id) && (!term ||
    normalizePickerArabic(l.title).includes(term) ||
    normalizePickerArabic(l.description).includes(term) ||
    normalizePickerArabic(l.category).includes(term) ||
    (Array.isArray(l.tags) ? l.tags : []).some(t => normalizePickerArabic(t).includes(term))));
  const toggle = id => setSelected(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]);
  const save = async () => {
    if (!selected.length || busy) return;
    const count = selected.length;
    const title = series.title;
    setBusy(true);
    try {
      const ids = [...(series.items || []).map(i => i.lecture_id)];
      const seen = new Set(ids);
      for (const id of selected) if (!seen.has(id)) { seen.add(id); ids.push(id); }
      await put(`/api/series/${series.id}/items`, { lecture_ids: ids });
      onToast?.(`أُضيفت ${count} مادة إلى «${title}»`);
      onSaved?.(); onClose?.();
    } catch (e) { onToast?.(e.message); }
    finally { setBusy(false); }
  };
  return (
    <>
      <style>{SERIES_PICKER_CSS}</style>
      <Backdrop onClose={onClose} busy={busy}>
        <Head title={`إضافة مواد إلى «${series.title}»`} onClose={busy ? () => {} : onClose} />
        <div className="sheet-body">
          <div className="field sp-search"><label htmlFor="series-picker-search">بحث في العنوان والوصف والتصنيف والوسوم</label>
            <input id="series-picker-search" value={q} onChange={e => setQ(e.target.value)}
              aria-label="بحث المواد" autoFocus disabled={busy} />
          </div>
          <div className="sp-summary">
            <span className="chip"><span className="num">{candidates.length}</span> مادة متاحة</span>
            <span className={`chip ${selected.length ? 'sp-selected' : ''}`}>المحدد: <span className="num">{selected.length}</span></span>
          </div>
          <div className="sp-list">
            {candidates.map(l => (
              <label key={l.id} className="picker-row sp-row">
                <input type="checkbox" checked={selected.includes(l.id)} disabled={busy}
                  onChange={() => toggle(l.id)} aria-label={`تحديد ${l.title}`} />
                <span className="sp-row-text">
                  <strong className="sp-row-title">{l.title}</strong>
                  <span className="sp-row-meta">{l.category || 'مادة'} · <span className="num">{hms(l.duration_sec)}</span></span>
                </span>
              </label>
            ))}
            {!candidates.length && <p className="sp-empty">لا مواد مطابقة للبحث</p>}
          </div>
        </div>
        <div className="sheet-foot">
          <button className="btn primary" onClick={save} disabled={!selected.length || busy}>
            <Check size={14} /> {busy ? 'جارٍ الإضافة…' : `إضافة المحدد (${selected.length})`}
          </button>
          <button className="btn" onClick={onClose} disabled={busy}>إلغاء</button>
        </div>
      </Backdrop>
    </>
  );
}

export function SearchOverlay({ query, onClose, onOpen }) {
  const [res, setRes] = useState({ lectures: [], notes: [], segments: [] });
  useEffect(() => {
    if (!query.trim()) return setRes({ lectures: [], notes: [], segments: [] });
    const t = setTimeout(() => get(`/api/search?q=${encodeURIComponent(query)}`).then(setRes).catch(() => {}), 180);
    return () => clearTimeout(t);
  }, [query]);
  return (
    <Backdrop onClose={onClose}>
      <Head title={`نتائج البحث: ${query}`} onClose={onClose} />
      <div className="sheet-body">
        <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
          <div>
            <div className="row wrap small muted" style={{ marginBlockEnd: 8 }}><Search size={13} /> المواد ({res.lectures.length})</div>
            {res.lectures.map(l => <button key={l.id} className="note-card srch-result"
              onClick={() => { onClose(); onOpen(l.id, l.hit_sec); }}>
              <strong>{l.title}</strong>
              <span className="small muted">{l.hit_text?.slice(0, 140)}</span>
              {l.hit_sec != null && <span className="small" style={{ color: 'var(--brass)' }}>الانتقال إلى <span className="num">{hms(l.hit_sec)}</span></span>}
            </button>)}
          </div>
          {(res.segments || []).length > 0 && <div>
            <div className="row wrap small muted" style={{ marginBlockEnd: 8 }}>مقاطع مطابقة · مرتّبة بالأهمية ({res.segments.length})</div>
            {res.segments.slice(0, 8).map((s, i) => <button key={`${s.lecture_id}-${s.segment_id}-${i}`} className="note-card srch-result"
              onClick={() => { onClose(); onOpen(s.lecture_id, s.start_sec); }}>
              <span className="row wrap between small muted">
                <strong style={{ color: 'var(--ink-1)' }}>{s.lecture_title}</strong>
                <span className="num" style={{ color: 'var(--brass)' }}>{hms(s.start_sec)} – {hms(s.end_sec)}</span>
              </span>
              <span className="small" style={{ color: 'var(--ink-2)' }}>{s.text?.slice(0, 180)}</span>
            </button>)}
          </div>}
          <div>
            <div className="row wrap small muted" style={{ marginBlockEnd: 8 }}>الملاحظات ({res.notes.length})</div>
            {res.notes.map(n => <button key={n.id} className="note-card srch-result"
              onClick={() => { onClose(); onOpen(n.lecture_id, n.start_sec); }}>
              <span className="num small" style={{ color: 'var(--brass)' }}>{hms(n.start_sec)}</span>
              <strong>{n.title || 'ملاحظة'}</strong>
              <span className="small muted">{n.description?.slice(0, 120)}</span>
            </button>)}
          </div>
          {!res.lectures.length && !res.notes.length && !(res.segments || []).length && <p className="empty">لا نتائج مطابقة</p>}
        </div>
      </div>
    </Backdrop>
  );
}
