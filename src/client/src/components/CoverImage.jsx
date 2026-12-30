import React, { useEffect, useState } from 'react';
import { url } from '../api';

/** Cover image with subpath-aware URL, one retry on transient 502/503, and placeholder fallback. */
export default function CoverImage({ src, alt = '', className = '', style, placeholder = true }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /* Server returns root-relative /api/... URLs; prefix BASE for /AlHuwainiArchive deployments. */
  const resolved = src && src.startsWith('/api/') ? url(src) : (src || '');
  useEffect(() => { setFailed(false); setAttempt(0); }, [resolved]);
  useEffect(() => {
    if (!failed || attempt >= 1 || !resolved) return;
    const t = setTimeout(() => { setFailed(false); setAttempt(a => a + 1); }, 900);
    return () => clearTimeout(t);
  }, [failed, attempt, resolved]);

  if (!resolved || (failed && attempt >= 1)) {
    return placeholder ? <div className={`cover-placeholder ${className}`} style={style}><span>أ</span></div> : null;
  }
  const retrySrc = attempt ? `${resolved}${resolved.includes('?') ? '&' : '?'}retry=${attempt}` : resolved;
  return <img className={className} style={style} src={retrySrc} alt={alt} loading="lazy"
    onError={() => setFailed(true)} />;
}
