'use strict';
/** Low-memory production bundle fallback (esbuild) for constrained hosts.
 *  Official build on normal hosts remains `npm run build` (Vite). */
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });

(async () => {
  await esbuild.build({
    entryPoints: [path.join(root, 'src', 'main.jsx')],
    bundle: true,
    outfile: path.join(dist, 'app.js'),
    format: 'esm',
    jsx: 'automatic',
    loader: { '.js': 'jsx', '.jsx': 'jsx', '.css': 'css' },
    define: { 'process.env.NODE_ENV': '"production"' },
    minify: true,
    external: ['/fonts/*'],
    logLevel: 'info',
  });
  /* Relative asset URLs so the bundle works at root or under /AlHuwainiArchive */
  const cssPath = path.join(dist, 'app.css');
  if (fs.existsSync(cssPath)) {
    fs.writeFileSync(cssPath, fs.readFileSync(cssPath, 'utf8').replace(/url\(\/fonts\//g, 'url(fonts/'));
  }
  const v = Date.now();
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
    .replace('/src/main.jsx', `./app.js?v=${v}`)
    .replace('</head>', `  <link rel="stylesheet" href="./app.css?v=${v}" />\n</head>`);
  fs.writeFileSync(path.join(dist, 'index.html'), html);
  const copyDir = (src, dst) => {
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const a = path.join(src, e.name), b = path.join(dst, e.name);
      if (e.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
    }
  };
  copyDir(path.join(root, 'public'), dist);
  console.log('esbuild bundle ready in', dist);
})().catch(e => { console.error(e); process.exit(1); });
