import React, { useEffect, useState } from 'react';
import { X, Download, FileText, FileAudio, Trash2, RefreshCw, Check, Search } from 'lucide-react';
import { get, post, put, del, url } from '../api';
import ConfirmDialog from './ConfirmDialog';
import { hms, mergeRetranscribedSegments } from '../utils';

const Backdrop = ({ children, onClose }) => (
  <div className="sheet-backdrop" onClick={e => e.target === e.currentTarget && onClose?.()}>
    <div className="sheet" role="dialog" aria-modal="true" style={{ maxWidth: 'min(760px, 100%)' }}>
      {children}
    </div>
  </div>
);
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
  const change = (i, k, v) => setSegs(a => a.map((s, j) => j === i ? { ...s, [k]: v } : s));
  const save = async () => {
    try {
      await put(`/api/lectures/${lecture.id}/segments`, { segments: segs.map((s, idx) => ({
        idx, start_ms: Math.round(Number(s.start) * 1000), end_ms: Math.round(Number(s.end) * 1000), text: s.text,
      })) });
      onToast?.('حُفظت مراجعة المزامنة وأُعيد توليد JSON/SRT'); onSaved?.(); onClose?.();
    } catch (e) { onToast?.(e.message); }
  };
  return (
    <Backdrop onClose={onClose}>
      <Head title="مراجعة وتصحيح ملف المزامنة" onClose={onClose} />
      <div className="sheet-body">
        <p className="small muted" style={{ marginBlockEnd: 12 }}>تعديل التوقيتات والربط بالمقطع فقط — لا يمس نص الجملة آلياً.</p>
        <div style={{ display: 'grid', gap: 8, minWidth: 0 }}>
          {segs.map((s, i) => (
            <div key={i} className="card row wrap" style={{ gap: 6, padding: 8 }}>
              <input className="chip num" style={{ width: 64, flex: '0 0 64px', minWidth: 0 }} value={s.start} onChange={e => change(i, 'start', e.target.value)} aria-label="بداية بالثواني" />
              <span className="small muted">→</span>
              <input className="chip num" style={{ width: 64, flex: '0 0 64px', minWidth: 0 }} value={s.end} onChange={e => change(i, 'end', e.target.value)} aria-label="نهاية بالثواني" />
              <input className="field" style={{ flex: '1 1 120px', margin: 0, minHeight: 34, minWidth: 0 }} value={s.text} onChange={e => change(i, 'text', e.target.value)} />
              <button className="icon-btn" style={{ minWidth: 32, minHeight: 32, marginInlineStart: 'auto' }} title="حذف الجملة"
                onClick={() => setSegs(a => a.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
      </div>
      <div className="sheet-foot row wrap"><button className="btn primary" onClick={save}><Check size={14} /> حفظ المزامنة</button>
        <button className="btn" onClick={onClose}>إلغاء</button></div>
    </Backdrop>
  );
}

export function RetranscribeSheet({ lecture, onClose, onToast, onSaved }) {
  const [mode, setMode] = useState('range'); // range | to_end
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(Math.min(30, lecture.duration_sec || 30));
  const [proposal, setProposal] = useState(null);
  const [busy, setBusy] = useState(false);
  const startSec = Number(start);
  const endSec = mode === 'to_end' ? null : Number(end);
  const valid = Number.isFinite(startSec) && startSec >= 0 &&
    (mode === 'to_end' || (Number.isFinite(endSec) && endSec > startSec));
  const run = async () => {
    if (!valid || busy) return;
    setBusy(true); setProposal(null);
    try {
      const r = await post(`/api/lectures/${lecture.id}/retranscribe`, { start_sec: startSec, end_sec: endSec });
      setProposal(r.segments);
    } catch (e) { onToast?.(e.message); } finally { setBusy(false); }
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
    <Backdrop onClose={onClose}>
      <Head title="إعادة تفريغ مقطع" onClose={onClose} />
      <div className="sheet-body">
        <p className="small muted" style={{ marginBlockEnd: 12 }}>يعيد TinyASR على النطاق المحدد من الصوت الأصلي فقط، ثم يعرض المقترح قبل التطبيق.</p>
        <div className="row wrap" style={{ marginBlockEnd: 12, gap: 6 }}>
          <button className={`chip ${mode === 'range' ? 'active' : ''}`} onClick={() => { setMode('range'); setProposal(null); }}>مقطع محدد (من ← إلى)</button>
          <button className={`chip ${mode === 'to_end' ? 'active' : ''}`} onClick={() => { setMode('to_end'); setProposal(null); }}>من ثانية حتى النهاية</button>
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
    <Backdrop onClose={onClose}>
      <Head title="التصدير وإدارة الوسائط" onClose={onClose} />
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

export function SearchOverlay({ query, onClose, onOpen }) {
  const [res, setRes] = useState({ lectures: [], notes: [] });
  useEffect(() => {
    if (!query.trim()) return setRes({ lectures: [], notes: [] });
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
            {res.lectures.map(l => <button key={l.id} className="note-card" style={{ width: '100%', textAlign: 'right', marginBlockEnd: 6 }}
              onClick={() => { onClose(); onOpen(l.id, l.hit_sec); }}>
              <strong>{l.title}</strong>
              <span className="small muted">{l.hit_text?.slice(0, 140)}</span>
              {l.hit_sec != null && <span className="small" style={{ color: 'var(--brass)' }}>الانتقال إلى <span className="num">{hms(l.hit_sec)}</span></span>}
            </button>)}
          </div>
          <div>
            <div className="row wrap small muted" style={{ marginBlockEnd: 8 }}>الملاحظات ({res.notes.length})</div>
            {res.notes.map(n => <button key={n.id} className="note-card" style={{ width: '100%', textAlign: 'right', marginBlockEnd: 6 }}
              onClick={() => { onClose(); onOpen(n.lecture_id, n.start_sec); }}>
              <span className="num small" style={{ color: 'var(--brass)' }}>{hms(n.start_sec)}</span>
              <strong>{n.title || 'ملاحظة'}</strong>
              <span className="small muted">{n.description?.slice(0, 120)}</span>
            </button>)}
          </div>
          {!res.lectures.length && !res.notes.length && <p className="empty">لا نتائج مطابقة</p>}
        </div>
      </div>
    </Backdrop>
  );
}
