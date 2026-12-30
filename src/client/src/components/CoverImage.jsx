import React, { useEffect, useState } from 'react';

/** Cover image with one automatic retry on transient 502/503 and a branded placeholder fallback. */
export default function CoverImage({ src, alt = '', className = '', style, placeholder = true }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { setFailed(false); setAttempt(0); }, [src]);
  useEffect(() => {
    if (!failed || attempt >= 1 || !src) return;
    const t = setTimeout(() => { setFailed(false); setAttempt(a => a + 1); }, 900);
    return () => clearTimeout(t);
  }, [failed, attempt, src]);

  if (!src || (failed && attempt >= 1)) {
    return placeholder ? <div className={`cover-placeholder ${className}`} style={style}><span>أ</span></div> : null;
  }
  const retrySrc = attempt ? `${src}${src.includes('?') ? '&' : '?'}retry=${attempt}` : src;
  return <img className={className} style={style} src={retrySrc} alt={alt} loading="lazy"
    onError={() => setFailed(true)} />;
}
