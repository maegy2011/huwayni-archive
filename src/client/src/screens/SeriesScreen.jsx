import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, ArrowUp, ArrowDown, X, Check } from 'lucide-react';
import { get, post, patch, put, del } from '../api';
import ConfirmDialog from '../components/ConfirmDialog';
import { SeriesPickerSheet } from '../components/Sheets';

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
    <div className="page">
      <div className="row between" style={{ marginBlockEnd: 20 }}>
        <h1 style={{ fontSize: 'var(--text-xl)', fontWeight: 600 }}>السلاسل</h1>
        <button className="btn primary sm" onClick={() => { setEdit({}); setTitle(''); setDesc(''); }}><Plus size={14} /> سلسلة جديدة</button>
      </div>
      {edit !== null && <div className="card" style={{ marginBlockEnd: 20 }}>
        <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600, marginBlockEnd: 12 }}>{edit?.id ? 'تعديل السلسلة' : 'سلسلة جديدة'}</h2>
        <div className="field"><label htmlFor="series-title">اسم السلسلة</label>
          <input id="series-title" value={title} onChange={e => setTitle(e.target.value)} maxLength={200} /></div>
        <div className="field"><label htmlFor="series-desc">الوصف</label>
          <textarea id="series-desc" value={desc} onChange={e => setDesc(e.target.value)} /></div>
        <div className="row"><button className="btn primary sm" onClick={save} disabled={!title.trim() || saving}>
          <Check size={14} /> {saving ? 'جارٍ الحفظ…' : 'حفظ'}</button>
          <button className="btn sm" onClick={() => setEdit(null)} disabled={saving}><X size={14} /> إلغاء</button></div>
      </div>}
      {error && <p className="empty" role="alert">{error}</p>}
      {loading && <p className="small muted">جارٍ التحميل…</p>}
      <div style={{ display: 'grid', gap: 14 }}>
        {series.map(s => {
          const tq = normalizeArabic((itemQuery[s.id] || '').trim());
          const rows = s.items
            .map((it, idx) => ({ it, idx, l: lectureById.get(it.lecture_id) }))
            .filter(({ l }) => l && (!tq ||
              normalizeArabic(l.title).includes(tq) ||
              normalizeArabic(l.description).includes(tq) ||
              (l.tags || []).some(t => normalizeArabic(t).includes(tq))));
          return <section key={s.id} className="card">
            <div className="row wrap between">
              <div style={{ minWidth: 0, flex: '1 1 140px' }}><h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>{s.title}</h2>
                {s.description && <p className="small muted mt-2">{s.description}</p>}</div>
              <div className="row" style={{ gap: 2 }}>
                <button className="icon-btn" title="تعديل" aria-label={`تعديل ${s.title}`}
                  onClick={() => { setEdit(s); setTitle(s.title || ''); setDesc(s.description || ''); }}><Pencil size={15} /></button>
                <button className="icon-btn danger" title="حذف السلسلة" aria-label={`حذف ${s.title}`}
                  onClick={() => setDeleteTarget(s)}><Trash2 size={15} /></button>
              </div>
            </div>
            <div className="field mt-4" style={{ marginBlockEnd: 8 }}>
              <label htmlFor={`series-search-${s.id}`}>بحث في مواد السلسلة</label>
              <input id={`series-search-${s.id}`} value={itemQuery[s.id] || ''}
                onChange={e => setItemQuery(q => ({ ...q, [s.id]: e.target.value }))}
                aria-label={`بحث في ${s.title}`} />
            </div>
            <div style={{ display: 'grid', gap: 6, marginBlockStart: 12 }}>
              {rows.length ? rows.map(({ it, idx, l }) => {
                const disabled = busyId === s.id;
                return <div key={it.lecture_id} className="row wrap between note-card">
                  <button style={{ textAlign: 'right', flex: '1 1 120px', minWidth: 0, overflowWrap: 'anywhere' }}
                    onClick={() => onOpen(l.id)}>{idx + 1}. {l.title}</button>
                  <div className="row" style={{ gap: 2 }}>
                    <button className="icon-btn" style={{ minWidth: 32, minHeight: 32 }}
                      onClick={() => move(s, idx, -1)} disabled={disabled || idx === 0} title="أعلى" aria-label={`تحريك ${l.title} لأعلى`}>
                      <ArrowUp size={14} /></button>
                    <button className="icon-btn" style={{ minWidth: 32, minHeight: 32 }}
                      onClick={() => move(s, idx, 1)} disabled={disabled || idx === s.items.length - 1} title="أسفل"
                      aria-label={`تحريك ${l.title} لأسفل`}><ArrowDown size={14} /></button>
                    <button className="icon-btn danger" style={{ minWidth: 32, minHeight: 32 }}
                      onClick={() => removeItem(s, l.id)} disabled={disabled} title="إزالة من السلسلة"
                      aria-label={`إزالة ${l.title} من ${s.title}`}><X size={14} /></button>
                  </div>
                </div>;
              }) : <p className="small muted">{s.items.length ? 'لا مواد مطابقة للبحث' : 'لا مواد في هذه السلسلة بعد'}</p>}
            </div>
            <button className="btn sm mt-4" onClick={() => setPicker(s)} disabled={busyId === s.id}>
              <Plus size={14} /> إضافة مواد (بحث وتحديد متعدد)
            </button>
          </section>;
        })}
        {!loading && !series.length && <p className="empty">لا سلاسل بعد — أنشئ سلسلة لتنظيم المحاضرات</p>}
      </div>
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
