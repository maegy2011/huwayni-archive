import React, { useEffect, useMemo, useRef } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Save, Sparkles, Bold, Italic, List, Quote, Heading2, Undo, Redo } from 'lucide-react';
import { put, post } from '../api';
import { hms } from '../utils';

/** Advanced RTL block editor (Tiptap) with explicit-revision saving; raw text is never touched. */
export default function BlockEditor({ lecture, text, activeSec, onSaved, onToast }) {
  const editor = useEditor({
    extensions: [StarterKit.configure({ heading: { levels: [2, 3] } })],
    content: (text?.approved_text || text?.formatted_text || text?.raw_text || '').split('\n').join('<br>'),
    editorProps: { attributes: { dir: 'rtl', class: 'reader', spellcheck: 'false' } },
  });
  const latest = useRef('');
  useEffect(() => { latest.current = editor?.getText('\n') || ''; }, [editor]);
  useEffect(() => {
    if (!editor) return;
    const html = (text?.approved_text || text?.formatted_text || text?.raw_text || '').split('\n').join('<br>');
    if (editor.getHTML() !== html && !editor.isFocused) editor.commands.setContent(html);
  }, [text?.approved_text, editor]);

  const save = async () => {
    const body = editor.getText('\n');
    await put(`/api/lectures/${lecture.id}/approved`, { text: body, kind: 'manual', note: { source: 'block_editor' } });
    onSaved?.(); onToast?.('حُفظت نسخة معتمدة جديدة · الأصل محفوظ دون مساس');
  };
  const aiFormat = async () => {
    try {
      const r = await post(`/api/lectures/${lecture.id}/ai/format`);
      onToast?.(r.ok ? `تنسيق AI محمي ✓ (${r.words} كلمة مطابقة)` : `رُفض ناتج AI: ${r.reason}`);
      onSaved?.();
    } catch (e) { onToast?.(e.message); }
  };
  const btn = (Icon, label, action) => (
    <button type="button" className="icon-btn" style={{ minWidth: 36, minHeight: 36 }} title={label} aria-label={label}
      onClick={() => action?.()}><Icon size={16} /></button>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="row wrap" style={{ gap: 4 }}>
        {btn(Bold, 'عريض', () => editor?.chain().focus().toggleBold().run())}
        {btn(Italic, 'مائل', () => editor?.chain().focus().toggleItalic().run())}
        {btn(Heading2, 'عنوان فرعي', () => editor?.chain().focus().toggleHeading({ level: 2 }).run())}
        {btn(Quote, 'اقتباس', () => editor?.chain().focus().toggleBlockquote().run())}
        {btn(List, 'قائمة', () => editor?.chain().focus().toggleBulletList().run())}
        {btn(Undo, 'تراجع', () => editor?.chain().focus().undo().run())}
        {btn(Redo, 'إعادة', () => editor?.chain().focus().redo().run())}
        <span style={{ flex: 1 }} />
        <button className="btn sm" onClick={aiFormat}><Sparkles size={14} /> تنسيق AI محمي</button>
        <button className="btn sm primary" onClick={save}><Save size={14} /> حفظ نسخة معتمدة</button>
      </div>
      <div className="card reader" style={{ padding: 20 }}>
        <EditorContent editor={editor} />
      </div>
      <p className="small muted">الـ <code>raw_text</code> ثابت للأبد؛ أي تعديل للصياغة يُسجَّل كمراجعة صريحة بسجل قبل/بعد.</p>
    </div>
  );
}

/** Sentence-by-sentence synced reading view with click-to-seek and active highlight. */
export function SyncView({ segments = [], activeSec = 0, onSeek, onReview }) {
  const activeIdx = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i].start_ms / 1000, e = segments[i].end_ms / 1000;
      if (activeSec >= s && activeSec <= e + 0.4) idx = i;
    }
    return idx;
  }, [segments, activeSec]);
  const ref = useRef(null);
  useEffect(() => {
    if (activeIdx >= 0 && ref.current?.children[activeIdx]) {
      ref.current.children[activeIdx].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeIdx]);
  return (
    <div>
      <div className="row between" style={{ marginBlockEnd: 12 }}>
        <span className="small muted">المزامنة جملة بجملة · {segments.length} جملة</span>
        <button className="btn sm" onClick={onReview}>مراجعة التوقيتات</button>
      </div>
      <div ref={ref} className="card reader" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {segments.map((s, i) => (
          <p key={i} className={i === activeIdx ? 'active-sentence' : ''} dir="rtl"
            onClick={() => onSeek?.(s.start_ms / 1000)} style={{ cursor: 'pointer', margin: 0, padding: 4 }}>
            <span className="num small muted" style={{ marginInlineEnd: 8 }}>{hms(s.start_ms / 1000)}</span>{s.text}
          </p>
        ))}
        {!segments.length && <p className="muted">لا توجد جمل مُفرَّغة بعد.</p>}
      </div>
    </div>
  );
}
