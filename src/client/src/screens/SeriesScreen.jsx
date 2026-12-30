import React, { useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, ArrowUp, ArrowDown, X, Check } from 'lucide-react';
import { get, post, patch, put, del } from '../api';
import ConfirmDialog from '../components/ConfirmDialog';
import { SeriesPickerSheet } from '../components/Sheets';

export default function SeriesScreen({ onOpen, onToast, onDirty }) {
  const [series, setSeries] = useState([]);
  const [lectures, setLectures] = useState([]);
  const [edit, setEdit] = useState(null);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [picker, setPicker] = useState(null);
  const [itemQuery, setItemQuery] = useState({});
  const load = () => Promise.all([get('/api/series'), get('/api/lectures')]).then(([s, l]) => { setSeries(s); setLectures(l); });
  useEffect(() => { load(); }, []);
  const save = async () => {
    if (!title.trim()) return;
    if (edit?.id) await patch(`/api/series/${edit.id}`, { title, description: desc });
    else await post('/api/series', { title, description: desc });
    setEdit(null); setTitle(''); setDesc(''); load(); onDirty?.(); onToast?.('حُفظت السلسلة');
  };
  const remove = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await del(`/api/series/${deleteTarget.id}`, { confirm: 'DELETE' });
      onToast?.('حُذفت السلسلة'); setDeleteTarget(null); load(); onDirty?.();
    } catch (e) { onToast?.(e.message); }
    finally { setDeleting(false); }
  };
  const move = async (s, idx, dir) => {
    const ids = s.items.map(i => i.lecture_id);
    const j = idx + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    await put(`/api/series/${s.id}/items`, { lecture_ids: ids }); load();
  };
  return (
    <div className="page">
      <div className="row between" style={{ marginBlockEnd: 20 }}>
        <h1 style={{ fontSize: 'var(--text-xl)', fontWeight: 600 }}>السلاسل</h1>
        <button className="btn primary sm" onClick={() => { setEdit({}); setTitle(''); setDesc(''); }}><Plus size={14} /> سلسلة جديدة</button>
      </div>
      {edit !== null && <div className="card" style={{ marginBlockEnd: 20 }}>
        <div className="field"><label>اسم السلسلة</label><input value={title} onChange={e => setTitle(e.target.value)} /></div>
        <div className="field"><label>الوصف</label><textarea value={desc} onChange={e => setDesc(e.target.value)} /></div>
        <div className="row"><button className="btn primary sm" onClick={save}><Check size={14} /> حفظ</button>
          <button className="btn sm" onClick={() => setEdit(null)}><X size={14} /> إلغاء</button></div>
      </div>}
      <div style={{ display: 'grid', gap: 14 }}>
        {series.map(s => (
          <section key={s.id} className="card">
            <div className="row wrap between">
              <div style={{ minWidth: 0, flex: '1 1 140px' }}><h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>{s.title}</h2>
                {s.description && <p className="small muted mt-2">{s.description}</p>}</div>
              <div className="row" style={{ gap: 2 }}>
                <button className="icon-btn" title="تعديل" onClick={() => { setEdit(s); setTitle(s.title); setDesc(s.description); }}><Pencil size={15} /></button>
                <button className="icon-btn" title="حذف السلسلة" onClick={() => setDeleteTarget(s)}><Trash2 size={15} /></button>
              </div>
            </div>
            <div className="field mt-4" style={{ marginBlockEnd: 8 }}>
              <input value={itemQuery[s.id] || ''} onChange={e => setItemQuery(q => ({ ...q, [s.id]: e.target.value }))}
                placeholder="ابحث في مواد السلسلة…" aria-label={`بحث في ${s.title}`} />
            </div>
            <div style={{ display: 'grid', gap: 6, marginBlockStart: 12 }}>
              {s.items.map((it, idx) => {
                const l = lectures.find(x => x.id === it.lecture_id);
                if (!l) return null;
                const tq = (itemQuery[s.id] || '').trim();
                if (tq && !(l.title || '').includes(tq) && !(l.description || '').includes(tq) && !(l.tags || []).some(t => t.includes(tq))) return null;
                return <div key={it.lecture_id} className="row wrap between note-card">
                  <button style={{ textAlign: 'right', flex: '1 1 120px', minWidth: 0, overflowWrap: 'anywhere' }} onClick={() => onOpen(l.id)}>{idx + 1}. {l.title}</button>
                  <div className="row" style={{ gap: 2 }}>
                    <button className="icon-btn" style={{ minWidth: 32, minHeight: 32 }} onClick={() => move(s, idx, -1)} title="أعلى"><ArrowUp size={14} /></button>
                    <button className="icon-btn" style={{ minWidth: 32, minHeight: 32 }} onClick={() => move(s, idx, 1)} title="أسفل"><ArrowDown size={14} /></button>
                    <button className="icon-btn" style={{ minWidth: 32, minHeight: 32 }} onClick={async () => {
                      await put(`/api/series/${s.id}/items`, { lecture_ids: s.items.filter(x => x.lecture_id !== l.id).map(x => x.lecture_id) }); load();
                    }} title="إزالة من السلسلة"><X size={14} /></button>
                  </div>
                </div>;
              })}
            </div>
            <button className="btn sm mt-4" onClick={() => setPicker(s)}><Plus size={14} /> إضافة مواد (بحث وتحديد متعدد)</button>
          </section>
        ))}
        {!series.length && <p className="empty">لا سلاسل بعد — أنشئ سلسلة لتنظيم المحاضرات</p>}
      </div>
      {picker && <SeriesPickerSheet series={picker} lectures={lectures} onClose={() => setPicker(null)}
        onSaved={() => { load(); onDirty?.(); }} onToast={onToast} />}
      <ConfirmDialog open={!!deleteTarget} danger title="حذف السلسلة؟"
        message="تُحذف السلسلة وترتيبها فقط؛ المواد وملفاتها تبقى محفوظة في المكتبة."
        details={deleteTarget?.title}
        confirmLabel="حذف السلسلة" busy={deleting}
        onConfirm={remove} onClose={() => setDeleteTarget(null)} />
    </div>
  );
}
