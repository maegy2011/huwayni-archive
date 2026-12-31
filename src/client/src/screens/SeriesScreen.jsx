import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, ArrowUp, ArrowDown, X, Check, AlertTriangle, BookOpen, ListChecks, RefreshCw, Search } from 'lucide-react';
import { get, post, patch, put, del } from '../api';
import ConfirmDialog from '../components/ConfirmDialog';
import { SeriesPickerSheet } from '../components/Sheets';

/** Scoped layout rules: tokens only, no theme.css edits. Unlayered so they extend @layer components. */
const SERIES_CSS = `
.sr-screen{--sr-touch:calc(var(--space-10) + var(--space-1));--sr-max:calc(var(--measure) * 2);
  display:flex;flex-direction:column;gap:var(--space-5);max-width:var(--sr-max);width:100%;margin-inline:auto;min-width:0}
.sr-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:var(--space-4);
  padding-block-end:var(--space-4);border-block-end:1px solid var(--sand-line-subtle);min-width:0}
.sr-title-wrap{display:flex;flex-direction:column;gap:var(--space-1);min-width:0;flex:1 1 var(--space-12)}
.sr-kicker{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-sm);font-weight:500;color:var(--ink-2)}
.sr-kicker::before{content:'';width:var(--space-4);height:1px;background:var(--brass);flex:0 0 auto}
.sr-head h1{font-size:var(--text-2xl);font-weight:600;line-height:1.4;color:var(--ink-1)}
.sr-sub{font-size:var(--text-sm);color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.sr-new{flex:0 0 auto;min-height:var(--sr-touch);font-weight:500}
.sr-new:not(:disabled):hover{border-color:var(--olive);color:var(--olive)}
.sr-stack{display:flex;flex-direction:column;gap:var(--space-4);min-width:0;max-width:100%}
.sr-card{padding:var(--space-5);display:flex;flex-direction:column;gap:var(--space-4);min-width:0;max-width:100%}
.sr-card-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:var(--space-3);
  padding-block-end:var(--space-3);border-block-end:1px solid var(--sand-line-subtle);min-width:0}
.sr-card-title-wrap{display:flex;flex-direction:column;gap:var(--space-2);min-width:0;flex:1 1 var(--space-12)}
.sr-card-title{display:inline-flex;align-items:center;gap:var(--space-3);font-size:var(--text-xl);font-weight:600;
  line-height:1.4;color:var(--ink-1);max-width:100%}
.sr-card-title::before{content:'';width:var(--space-1);height:var(--space-6);border-radius:var(--radius-pill);
  background:var(--brass);flex:0 0 auto}
.sr-card-desc{font-size:var(--text-sm);color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.sr-card-meta{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);font-size:var(--text-sm);color:var(--ink-2)}
.sr-count-pill{display:inline-flex;align-items:center;gap:var(--space-1);min-height:var(--space-6);padding-inline:var(--space-2);
  border:1px solid color-mix(in oklch,var(--brass) 38%,transparent);border-radius:var(--radius-pill);
  background:color-mix(in oklch,var(--brass) 12%,transparent);color:var(--ink-1);font-size:var(--text-sm);white-space:nowrap}
.sr-card-actions{display:flex;align-items:center;gap:var(--space-1);flex:0 0 auto}
.sr-card-body{display:flex;flex-direction:column;gap:var(--space-3);min-width:0;max-width:100%}
.sr-search{margin-block-end:0}
.sr-search label{display:inline-flex;align-items:center;gap:var(--space-2);color:var(--ink-2)}
.sr-items-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:var(--space-2);
  font-size:var(--text-sm);color:var(--ink-2);min-width:0}
.sr-items-title{display:inline-flex;align-items:center;gap:var(--space-2);font-weight:500;color:var(--ink-1)}
.sr-items-title::before{content:'';width:var(--space-3);height:1px;background:var(--brass);flex:0 0 auto}
.sr-items{list-style:none;display:flex;flex-direction:column;gap:var(--space-2);min-width:0;max-width:100%}
.sr-item{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);min-height:var(--space-12);
  padding:var(--space-2);border:1px solid var(--sand-line-subtle);border-radius:var(--radius-control);
  background:var(--paper-0);min-width:0;max-width:100%;transition:border-color var(--dur-fast) var(--ease-standard)}
.sr-item:hover{border-color:var(--sand-line-strong)}
.sr-step{display:inline-grid;place-items:center;flex:0 0 auto;min-width:var(--space-8);min-height:var(--space-8);
  padding-inline:var(--space-1);border-radius:var(--radius-pill);
  border:1px solid color-mix(in oklch,var(--brass) 38%,transparent);
  background:color-mix(in oklch,var(--brass) 12%,transparent);color:var(--ink-1);font-size:var(--text-sm)}
.sr-item-link{flex:1 1 var(--space-12);min-width:0;min-height:var(--sr-touch);display:inline-flex;align-items:center;
  padding-inline:var(--space-1);border-radius:var(--radius-control);color:var(--ink-1);font-size:var(--text-base);
  font-weight:500;line-height:1.5;text-align:start;overflow-wrap:anywhere;
  transition:background var(--dur-fast) var(--ease-standard),color var(--dur-fast)}
.sr-item-link:hover{background:color-mix(in oklch,var(--olive) 12%,transparent);color:var(--olive)}
.sr-item-actions{display:flex;align-items:center;gap:var(--space-1);flex:0 0 auto;margin-inline-start:auto}
.sr-item-actions .icon-btn{min-width:var(--sr-touch);min-height:var(--sr-touch)}
.sr-items-empty{display:flex;align-items:center;justify-content:center;gap:var(--space-2);min-height:var(--space-12);
  padding:var(--space-4);border:1px dashed var(--sand-line-strong);border-radius:var(--radius-control);
  background:var(--paper-0);font-size:var(--text-sm);color:var(--ink-2);text-align:center;max-width:100%}
.sr-add{display:inline-flex;align-self:flex-start;min-height:var(--sr-touch);font-weight:500;
  border-style:dashed;border-color:color-mix(in oklch,var(--brass) 42%,var(--sand-line));color:var(--ink-1)}
.sr-add:not(:disabled):hover{border-color:var(--olive);color:var(--olive);
  background:color-mix(in oklch,var(--olive) 10%,var(--paper-1))}
.sr-editor{display:flex;flex-direction:column;gap:var(--space-4);padding:var(--space-5);
  border-inline-start:var(--space-1) solid var(--brass)}
.sr-editor h2{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-lg);font-weight:600;color:var(--ink-1)}
.sr-editor .field{margin-block-end:0}
.sr-editor-actions{display:flex;flex-wrap:wrap;gap:var(--space-2)}
.sr-editor-actions .btn{min-height:var(--sr-touch)}
.sr-state{display:flex;flex-direction:column;align-items:center;gap:var(--space-3);padding:var(--space-10) var(--space-5);
  text-align:center;background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-card);
  max-width:var(--measure);width:100%;margin-inline:auto}
.sr-state-icon{width:var(--space-12);height:var(--space-12);border-radius:var(--radius-pill);display:grid;place-items:center;
  color:var(--olive);background:color-mix(in oklch,var(--olive) 12%,transparent);
  border:1px solid color-mix(in oklch,var(--olive) 28%,transparent);flex:0 0 auto}
.sr-state-title{font-size:var(--text-md);font-weight:600;color:var(--ink-1)}
.sr-state-sub{font-size:var(--text-sm);color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.sr-alert{border-color:color-mix(in oklch,var(--destructive) 35%,transparent)}
.sr-alert .btn{min-height:var(--sr-touch)}
.sr-alert .sr-state-icon{color:var(--destructive);background:color-mix(in oklch,var(--destructive) 14%,transparent);
  border-color:color-mix(in oklch,var(--destructive) 32%,transparent)}
.sr-loading{display:flex;flex-direction:column;gap:var(--space-3);min-width:0}
.sr-skeleton{display:flex;flex-direction:column;gap:var(--space-3);padding:var(--space-5);
  background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-card)}
.sr-skel-line{height:var(--space-3);border-radius:var(--radius-pill);background:var(--paper-2);
  border:1px solid var(--sand-line-subtle)}
@media(max-width:640px){
  .sr-screen{gap:var(--space-4)}
  .sr-card-head{align-items:flex-start}
  .sr-card-title{align-items:flex-start;line-height:1.4}
  .sr-card-title::before{margin-block-start:var(--space-1)}
}
@media(max-width:480px){
  .sr-head{gap:var(--space-3);padding-block-end:var(--space-3)}
  .sr-head h1{font-size:var(--text-xl)}
  .sr-new{width:100%}
  .sr-card{padding:var(--space-4);gap:var(--space-3)}
  .sr-card-actions{width:100%;justify-content:flex-end}
  .sr-item{display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--space-2);padding:var(--space-2) var(--space-3)}
  .sr-step{grid-column:1;grid-row:1}
  .sr-item-link{grid-column:2;grid-row:1;font-size:var(--text-sm);padding-inline:0}
  .sr-item-actions{grid-column:1 / -1;grid-row:2;width:100%;margin-inline-start:0;
    padding-block-start:var(--space-2);border-block-start:1px solid var(--sand-line-subtle)}
  .sr-item-actions .icon-btn{flex:1 1 0}
  .sr-editor{padding:var(--space-4)}
  .sr-editor-actions .btn{flex:1 1 auto}
  .sr-add{width:100%;justify-content:center}
  .sr-state{padding:var(--space-8) var(--space-4)}
}
@media(max-height:480px){
  .sr-head{padding-block-end:var(--space-2)}
  .sr-card{gap:var(--space-3)}
  .sr-state{padding:var(--space-5)}
}
/* ── Volume folios: brass spine, recessed order ledger, brass step tokens ── */
@media(max-width:1023.98px){
  .sr-head{border-block-end:1px solid var(--m-brass-line);padding-block-end:var(--space-4)}
  .sr-head h1{font-weight:700;line-height:1.3}
  .sr-card{border-inline-start:3px solid var(--brass);
    border-block-start-color:var(--m-brass-line);box-shadow:var(--m-folio-shadow)}
  .sr-card-title{font-family:var(--font-read);font-weight:700}
  .sr-count-pill{border-color:var(--m-brass-line);background:var(--m-brass-wash)}
  .sr-search input{background:var(--paper-0);box-shadow:var(--m-well-shadow)}
  .sr-items{background:var(--paper-0);border:1px solid var(--sand-line-subtle);
    border-radius:var(--radius-control);box-shadow:var(--m-well-shadow);padding:var(--space-2)}
  .sr-item{background:var(--paper-1);border-color:var(--sand-line)}
  .sr-step{border-color:var(--m-brass-line)}
  .sr-add{box-shadow:var(--m-well-shadow)}
  .sr-editor{background:var(--paper-0);box-shadow:var(--m-well-shadow)}
  .sr-state{background:var(--paper-0);border-color:var(--m-brass-line);box-shadow:var(--m-well-shadow)}
}
@media(max-width:480px){
  .sr-card{border-inline-start-width:var(--space-1)}
  .sr-items{padding:var(--space-1)}
}
`;

/** Match server-side normalizeArabic (src/server/crypto.js) for consistent search. */
const normalizeArabic = (input) => String(input || '')
  .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
  .replace(/[أإآٱ]/g, 'ا')
  .replace(/ة/g, 'ه')
  .replace(/ى/g, 'ي')
  .replace(/ؤ/g, 'و')
  .replace(/ئ/g, 'ي')
  .toLowerCase();

export default function SeriesScreen({ onOpen, onToast, onDirty }) {
  const [series, setSeries] = useState([]);
  const [lectures, setLectures] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState(null);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [picker, setPicker] = useState(null);
  const [itemQuery, setItemQuery] = useState({});
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const [s, l] = await Promise.all([get('/api/series'), get('/api/lectures')]);
      setSeries(Array.isArray(s) ? s : []);
      setLectures(Array.isArray(l) ? l : []);
    } catch (e) {
      const msg = e.message || 'تعذّر التحميل';
      setError(msg);
      onToast?.(msg);
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      const payload = { title: title.trim(), description: desc.trim() };
      if (edit?.id) await patch(`/api/series/${edit.id}`, payload);
      else await post('/api/series', payload);
      setEdit(null); setTitle(''); setDesc('');
      await load();
      onDirty?.(); onToast?.('حُفظت السلسلة');
    } catch (e) { onToast?.(e.message); }
    finally { setSaving(false); }
  };

  const remove = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await del(`/api/series/${deleteTarget.id}`, { confirm: 'DELETE' });
      onToast?.('حُذفت السلسلة');
      setDeleteTarget(null);
      if (edit?.id === deleteTarget.id) { setEdit(null); setTitle(''); setDesc(''); }
      if (picker?.id === deleteTarget.id) setPicker(null);
      await load(); onDirty?.();
    } catch (e) { onToast?.(e.message); }
    finally { setDeleting(false); }
  };

  /* Replace the whole order atomically so sort_order stays contiguous after removals. */
  const writeItems = async (s, ids) => {
    setBusyId(s.id);
    try {
      await put(`/api/series/${s.id}/items`, { lecture_ids: ids });
      await load(); onDirty?.();
    } catch (e) { onToast?.(e.message); }
    finally { setBusyId(null); }
  };

  const move = (s, idx, dir) => {
    const ids = s.items.map(i => i.lecture_id);
    const j = idx + dir;
    if (j < 0 || j >= ids.length || busyId) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    return writeItems(s, ids);
  };

  const removeItem = (s, lectureId) => {
    if (busyId) return;
    return writeItems(s, s.items.filter(x => x.lecture_id !== lectureId).map(x => x.lecture_id));
  };

  const lectureById = new Map(lectures.map(l => [l.id, l]));

  return (
    <div className="page sr-screen">
      <style>{SERIES_CSS}</style>

      <header className="sr-head">
        <div className="sr-title-wrap">
          <span className="sr-kicker">مكتبة علم بمنطق السند</span>
          <h1 className="m-display">السلاسل</h1>
          <p className="sr-sub">نظّم المحاضرات في سلاسل مرتّبة، وابحث داخل مواد كل سلسلة أو أعد ترتيبها</p>
        </div>
        <button className="btn primary sr-new" onClick={() => { setEdit({}); setTitle(''); setDesc(''); }}>
          <Plus size={16} aria-hidden="true" /> سلسلة جديدة
        </button>
      </header>

      {edit !== null && <div className="card sr-editor" style={{ marginBlockEnd: 0 }}>
        <h2>{edit?.id ? 'تعديل السلسلة' : 'سلسلة جديدة'}</h2>
        <div className="field"><label htmlFor="series-title">اسم السلسلة</label>
          <input id="series-title" value={title} onChange={e => setTitle(e.target.value)} maxLength={200} /></div>
        <div className="field"><label htmlFor="series-desc">الوصف</label>
          <textarea id="series-desc" value={desc} onChange={e => setDesc(e.target.value)} /></div>
        <div className="row wrap sr-editor-actions"><button className="btn primary sm" onClick={save} disabled={!title.trim() || saving}>
          <Check size={16} aria-hidden="true" /> {saving ? 'جارٍ الحفظ…' : 'حفظ'}</button>
          <button className="btn sm" onClick={() => setEdit(null)} disabled={saving}><X size={16} aria-hidden="true" /> إلغاء</button></div>
      </div>}

      {loading && <section className="sr-loading" role="status" aria-live="polite">
        <span className="small" style={{ color: 'var(--ink-2)' }}>جارٍ تحميل السلاسل…</span>
        {[0, 1].map(i => <div key={i} className="sr-skeleton" aria-hidden="true">
          <div className="sr-skel-line" style={{ width: 'var(--space-12)' }} />
          <div className="sr-skel-line" style={{ width: 'var(--space-10)', height: 'var(--space-4)' }} />
          <div className="sr-skel-line" style={{ width: 'var(--space-8)' }} />
        </div>)}
      </section>}

      {!loading && error && <section className="sr-state sr-alert" role="alert">
        <span className="sr-state-icon" aria-hidden="true"><AlertTriangle size={20} /></span>
        <span className="sr-state-title">تعذّر تحميل السلاسل</span>
        <p className="sr-state-sub">{error}</p>
        <button className="btn" onClick={load}><RefreshCw size={16} aria-hidden="true" /> إعادة المحاولة</button>
      </section>}

      {!loading && <div className="sr-stack">
        {series.map(s => {
          const tq = normalizeArabic((itemQuery[s.id] || '').trim());
          const rows = s.items
            .map((it, idx) => ({ it, idx, l: lectureById.get(it.lecture_id) }))
            .filter(({ l }) => l && (!tq ||
              normalizeArabic(l.title).includes(tq) ||
              normalizeArabic(l.description).includes(tq) ||
              (l.tags || []).some(t => normalizeArabic(t).includes(tq))));
          return <section key={s.id} className="card sr-card">
            <header className="sr-card-head">
              <div className="sr-card-title-wrap">
                <h2 className="sr-card-title">{s.title}</h2>
                {s.description && <p className="sr-card-desc">{s.description}</p>}
                <div className="sr-card-meta">
                  <span className="sr-count-pill"><span className="num">{s.items.length}</span> مادة</span>
                  {tq && <span className="small"><span className="num">{rows.length}</span> مطابقة للبحث</span>}
                </div>
              </div>
              <div className="sr-card-actions">
                <button className="icon-btn" title="تعديل" aria-label={`تعديل ${s.title}`}
                  onClick={() => { setEdit(s); setTitle(s.title || ''); setDesc(s.description || ''); }}><Pencil size={16} /></button>
                <button className="icon-btn danger" title="حذف السلسلة" aria-label={`حذف ${s.title}`}
                  onClick={() => setDeleteTarget(s)}><Trash2 size={16} /></button>
              </div>
            </header>
            <div className="sr-card-body">
              <div className="field sr-search">
                <label htmlFor={`series-search-${s.id}`}><Search size={14} aria-hidden="true" /> بحث في مواد السلسلة</label>
                <input id={`series-search-${s.id}`} value={itemQuery[s.id] || ''}
                  onChange={e => setItemQuery(q => ({ ...q, [s.id]: e.target.value }))}
                  aria-label={`بحث في ${s.title}`} />
              </div>
              <div className="sr-items-head">
                <span className="sr-items-title">ترتيب المواد</span>
                <span className="small">تُحفظ التغييرات فوراً</span>
              </div>
              {rows.length ? <ol className="sr-items">
                {rows.map(({ it, idx, l }) => {
                  const disabled = busyId === s.id;
                  return <li key={it.lecture_id} className="sr-item">
                    <span className="sr-step num" aria-hidden="true">{idx + 1}</span>
                    <button className="sr-item-link" aria-label={`${idx + 1}. ${l.title}`}
                      onClick={() => onOpen(l.id)}>{l.title}</button>
                    <div className="sr-item-actions">
                      <button className="icon-btn"
                        onClick={() => move(s, idx, -1)} disabled={disabled || idx === 0} title="أعلى" aria-label={`تحريك ${l.title} لأعلى`}>
                        <ArrowUp size={16} /></button>
                      <button className="icon-btn"
                        onClick={() => move(s, idx, 1)} disabled={disabled || idx === s.items.length - 1} title="أسفل"
                        aria-label={`تحريك ${l.title} لأسفل`}><ArrowDown size={16} /></button>
                      <button className="icon-btn danger"
                        onClick={() => removeItem(s, l.id)} disabled={disabled} title="إزالة من السلسلة"
                        aria-label={`إزالة ${l.title} من ${s.title}`}><X size={16} /></button>
                    </div>
                  </li>;
                })}
              </ol> : <p className="sr-items-empty">{s.items.length ? 'لا مواد مطابقة للبحث' : 'لا مواد في هذه السلسلة بعد'}</p>}
              <button className="btn sm sr-add" onClick={() => setPicker(s)} disabled={busyId === s.id}>
                <Plus size={16} aria-hidden="true" /> إضافة مواد (بحث وتحديد متعدد)
              </button>
            </div>
          </section>;
        })}
        {!series.length && !error && <section className="sr-state">
          <span className="sr-state-icon" aria-hidden="true"><ListChecks size={22} /></span>
          <span className="sr-state-title">لا سلاسل بعد</span>
          <p className="sr-state-sub">أنشئ سلسلة لتنظيم المحاضرات، ثم أضف المواد إليها ورتّبها بالترتيب الذي تريده.</p>
        </section>}
      </div>}

      {picker && <SeriesPickerSheet key={picker.id} series={picker} lectures={lectures}
        onClose={() => setPicker(null)}
        onSaved={async () => { await load(); setItemQuery(q => ({ ...q, [picker.id]: '' })); onDirty?.(); }}
        onToast={onToast} />}
      <ConfirmDialog open={!!deleteTarget} danger title="حذف السلسلة؟"
        message="تُحذف السلسلة وترتيبها فقط؛ المواد وملفاتها تبقى محفوظة في المكتبة."
        details={deleteTarget?.title}
        confirmLabel="حذف السلسلة" busy={deleting}
        onConfirm={remove} onClose={() => setDeleteTarget(null)} />
    </div>
  );
}
