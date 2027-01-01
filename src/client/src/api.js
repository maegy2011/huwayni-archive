/** Supports deployment at root or under a path prefix such as /AlHuwainiArchive. */
export const BASE = (() => {
  const seg = window.location.pathname.split('/')[1];
  return seg === 'AlHuwainiArchive' ? '/AlHuwainiArchive' : '';
})();

export async function api(path, opts = {}) {
  const method = String(opts.method || 'GET').toUpperCase();
  const mutating = method !== 'GET' && method !== 'HEAD';
  const r = await fetch(BASE + path, {
    ...opts,
    credentials: 'same-origin',
    headers: {
      ...(mutating ? { 'X-Requested-With': 'huwayni-archive' } : {}),
      ...(opts.body instanceof FormData || opts.raw
        ? { ...(opts.headers || {}) }
        : { 'Content-Type': 'application/json', ...(opts.headers || {}) }),
    },
  });
  const text = await r.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
  return data;
}
export const get = (p) => api(p);
export const post = (p, body) => api(p, { method: 'POST', body: JSON.stringify(body ?? {}) });
export const put = (p, body) => api(p, { method: 'PUT', body: body instanceof Blob || typeof body === 'string' ? body : JSON.stringify(body ?? {}) });
export const patch = (p, body) => api(p, { method: 'PATCH', body: JSON.stringify(body ?? {}) });
export const del = (p, body) => api(p, { method: 'DELETE', ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
export const sendBlob = (p, blob, method = 'POST', contentType = 'application/octet-stream') =>
  api(p, { method, body: blob, raw: true, headers: { 'Content-Type': contentType } });
export const url = (p) => BASE + p;
