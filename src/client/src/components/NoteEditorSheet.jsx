import React, { useRef, useState } from 'react';
import { X, Sparkles, Save } from 'lucide-react';
import { post, patch } from '../api';
import { useSheetFocusTrap } from './Sheets';

export default function NoteEditorSheet({ draft, lectureId, onClose, onSaved, onToast }) {
  const isNew = !draft.id;
  const [form, setForm] = useState({
    title: draft.title || '', description: draft.description || '',
    tags: (draft.tags || []).join('، '), category: draft.category || '',
    start_sec: draft.start_sec || 0, end_sec: draft.end_sec || 1,
  });
  const [id, setId] = useState(draft.id || null);
  const [busy, setBusy] = useState(false);
  const sheetRef = useRef(null);
  useSheetFocusTrap(sheetRef, onClose, busy);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const parseTags = s => s.split(/[،,]/).map(x => x.trim()).filter(Boolean);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const body = { ...form, tags: parseTags(form.tags), lecture_id: lectureId };
      const r = id ? await patch(`/api/notes/${id}`, body) : await post('/api/notes', body);
      setId(r.id);
      onSaved?.(r); onToast?.('حُفظت الملاحظة'); onClose?.();
    } catch (e) { onToast?.(e.message); } finally { setBusy(false); }
  };
  const suggest = async () => {
    if (busy) return;
    if (!id) { onToast?.('احفظ الملاحظة أولاً ثم اطلب الاقتراح'); return; }
    setBusy(true);
    try {
      const r = await post(`/api/notes/${id}/suggest`);
      if (r.ok) {
        setForm(f => ({ ...f, title: r.title || f.title, description: r.description || f.description,
          tags: (r.tags || parseTags(f.tags)).join('، '), category: r.category || f.category }));
        onSaved?.(); onToast?.('اقترح AI العنوان والوصف والوسوم');
      } else onToast?.(r.error || 'تعذّر الاقتراح');
    } catch (e) { onToast?.(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="sheet-backdrop" onClick={e => e.target === e.currentTarget && !busy && onClose?.()}>
      <div className="sheet" ref={sheetRef} role="dialog" aria-modal="true" aria-label="ملاحظة زمنية">
        <div className="sheet-head"><h2>{isNew ? 'ملاحظة جديدة' : 'تعديل الملاحظة'}</h2>
          <button className="icon-btn" onClick={onClose} disabled={busy} aria-label="إغلاق"><X size={18} /></button></div>
        <div className="sheet-body">
          <div className="row wrap small muted" style={{ marginBlockEnd: 12 }}>
            <span>البداية <span className="num">{form.start_sec.toFixed(1)}ث</span></span>
            <span>النهاية <span className="num">{form.end_sec.toFixed(1)}ث</span></span>
            <span style={{ flex: '1 1 0' }} />
            <button className="btn sm" onClick={suggest} disabled={busy}><Sparkles size={13} /> {busy ? 'جارٍ…' : 'اقتراح AI'}</button>
          </div>
          <div className="field"><label>العنوان</label><input value={form.title} onChange={e => set('title', e.target.value)} placeholder="عنوان مختصر للملاحظة" /></div>
          <div className="field"><label>الوصف</label><textarea value={form.description} onChange={e => set('description', e.target.value)} placeholder="وصف مختصر…" /></div>
          <div className="field"><label>الوسوم (افصل بفاصلة)</label><input value={form.tags} onChange={e => set('tags', e.target.value)} /></div>
          <div className="field" style={{ marginBlockEnd: 0 }}><label>التصنيف</label><input value={form.category} onChange={e => set('category', e.target.value)} /></div>
        </div>
        <div className="sheet-foot row wrap">
          <button className="btn primary" onClick={save} disabled={busy}><Save size={14} /> حفظ</button>
          <button className="btn" onClick={onClose} disabled={busy}>إلغاء</button>
        </div>
      </div>
    </div>
  );
}
