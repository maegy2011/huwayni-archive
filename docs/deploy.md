# Deployment behind `mohamedadel.cfd/AlHuwainiArchive`

Public entry: Cloudflare DNS Only → VPS `93.127.132.24` → Cloudflare Tunnel →
nginx `127.0.0.1:8080` (`sites-enabled/barakat`). Direct port 80/443 is not exposed.

## Deployed (2026-12-30 07:57 Africa/Cairo) ✅

The `location` block below was merged into `/etc/nginx/sites-enabled/barakat`
(both `:8080` and `:8443` server blocks), validated with `nginx -t`, and reloaded.
Backup before change: `data/backups/barakat-nginx-before-alhuwaini.conf`.
App runs on this host (`100.82.226.34`) at `127.0.0.1:3780` via the background
server session. Live verification:

- `https://mohamedadel.cfd/AlHuwainiArchive` → 301 → `.../AlHuwainiArchive/`
- `/AlHuwainiArchive/` → 200, `<title>أرشيف الحويني — للمحاضرات والخطب</title>`
- `app.js`, `app.css`, `fonts/*`, `manifest.webmanifest`, `api/health` → all 200
- `https://mohamedadel.cfd/` → Barakat healthcare SPA unchanged ✅

## Initial live check (2026-12-30 07:34 Africa/Cairo)

- `GET https://mohamedadel.cfd/AlHuwainiArchive` → 200 but serves the **Barakat
  healthcare SPA** (`<title>بركات | دليلك للمنشآت الطبية في مصر</title>`).
- `/AlHuwainiArchive/app.js` → 404; `/AlHuwainiArchive/api/health` → SPA HTML.
- Conclusion: the path prefix is not yet routed to this app. **No VPS/Cloudflare
  changes have been applied** (requires owner approval per TOOLS.md).

## Proposed nginx location (add to `sites-enabled/barakat` BEFORE the SPA catch-all)

```nginx
location ^~ /AlHuwainiArchive {
    return 301 /AlHuwainiArchive/;
}
location ^~ /AlHuwainiArchive/ {
    proxy_pass http://127.0.0.1:3780/;   # trailing slash strips the prefix
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 0;               # no upload size cap
    proxy_request_buffering off;          # stream large resumable uploads
    proxy_buffering off;                  # stream Range media + SSE
    proxy_read_timeout 3600s;
}
```

Validate before reload: `nginx -t && systemctl reload nginx`.

## App-side prefix support (already implemented)

- `src/client/src/api.js`: `BASE` = `/AlHuwainiArchive` when the first path
  segment matches; all API calls and export links use `${BASE}/api/...`.
- Built `index.html` uses `./app.js` and `./manifest.webmanifest`; `app.css`
  uses relative `fonts/...`; so assets resolve under the prefix automatically.
- Official Vite build under the prefix: `BASE_PATH=/AlHuwainiArchive npm --prefix src/client run build`.

## VPS run (after approval)

Copy/sync the project to e.g. `/var/www/huwayni-archive`, then:

```bash
cd /var/www/huwayni-archive
npm install
npm start   # or: pm2 start src/server/index.js --name huwayni-archive
```

`DATA_DIR` should point to a persistent directory with enough disk for
unlimited-size uploads (e.g. `/var/lib/huwayni-archive`).
