import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';

/** Arabic RTL confirmation dialog for destructive actions, viewport-safe at 320px+ and short heights. */
export default function ConfirmDialog({
  open,
  title = 'تأكيد الحذف',
  message,
  details,
  confirmLabel = 'حذف نهائي',
  cancelLabel = 'إلغاء',
  danger = true,
  requireText,
  onConfirm,
  onClose,
  busy = false,
}) {
  const [typed, setTyped] = useState('');
  const inputRef = useRef(null);
  const cancelRef = useRef(null);
  const dialogRef = useRef(null);
  const restoreRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const uid = useId();
  const titleId = `${uid}-title`;
  const descId = `${uid}-desc`;
  const inputId = `${uid}-input`;
  const hintId = `${uid}-hint`;

  useEffect(() => {
    if (!open) { setTyped(''); return; }
    restoreRef.current = document.activeElement;
    const timer = window.setTimeout(() => {
      if (requireText) inputRef.current?.focus();
      else cancelRef.current?.focus();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      const prev = restoreRef.current;
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) prev.focus();
    };
  }, [open, requireText]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (busy) return;
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current?.();
        return;
      }
      if (e.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const focusables = Array.from(
        root.querySelectorAll('button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!root.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, busy]);

  if (!open) return null;

  const matched = !requireText || typed.trim() === requireText.trim();
  const canConfirm = matched && !busy;

  return (
    <div className="sheet-backdrop"
      onClick={e => { if (e.target === e.currentTarget && !busy) onClose?.(); }}>
      <div ref={dialogRef} className="sheet confirm-dialog" dir="rtl" lang="ar"
        role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={message ? descId : undefined}>
        <div className="sheet-head">
          <h2 id={titleId} className="confirm-title">{title}</h2>
          <button type="button" className="icon-btn" aria-label="إغلاق" disabled={busy}
            onClick={() => onClose?.()}><X size={18} /></button>
        </div>
        <div className="sheet-body confirm-body">
          {danger && <div className="confirm-icon" aria-hidden="true"><AlertTriangle size={20} /></div>}
          {message && <p id={descId} className="confirm-message">{message}</p>}
          {details != null && details !== '' && <div className="confirm-details">{details}</div>}
          {requireText && (
            <div className="field confirm-field">
              <label htmlFor={inputId} className="confirm-label">اكتب «{requireText}» للتأكيد</label>
              <input id={inputId} ref={inputRef} className="confirm-input" dir="rtl" autoComplete="off"
                placeholder={requireText} value={typed} disabled={busy}
                onChange={e => setTyped(e.target.value)} aria-describedby={hintId} />
              <span id={hintId} className="confirm-hint">لا يمكن التراجع عن هذا الإجراء.</span>
            </div>
          )}
        </div>
        <div className="sheet-foot confirm-actions">
          <button type="button" className={`btn ${danger ? 'confirm-danger' : 'primary'}`}
            disabled={!canConfirm} onClick={() => onConfirm?.()}>
            {busy ? 'جارٍ التنفيذ…' : confirmLabel}
          </button>
          <button ref={cancelRef} type="button" className="btn" disabled={busy}
            onClick={() => onClose?.()}>{cancelLabel}</button>
        </div>
      </div>
    </div>
  );
}
