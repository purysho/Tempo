#!/usr/bin/env node
// Dependency-free static server for the production build, mounted at the same
// /Tempo/ subpath GitHub Pages uses. Playwright and manual checks run against
// this instead of the Vite dev server, so the real base path and service
// worker registration are exercised.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const BASE = '/Tempo/';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

if (!fs.existsSync(path.join(root, 'index.html'))) {
  console.error('serve-dist: dist/index.html is missing. Run "npm run build" first.');
  process.exit(1);
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (!req.url) return send(res, 400, 'Bad request');
  const url = new URL(req.url, `http://${host}:${port}`);
  if (url.pathname === '/' || url.pathname === '/Tempo') {
    return send(res, 302, '', { Location: BASE });
  }
  if (!url.pathname.startsWith(BASE)) {
    return send(res, 404, 'Not found. Tempo is served under /Tempo/.', { 'Content-Type': 'text/plain; charset=utf-8' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
  }

  let relative;
  try {
    relative = decodeURIComponent(url.pathname.slice(BASE.length));
  } catch {
    return send(res, 400, 'Bad request');
  }
  const resolved = path.resolve(root, relative || 'index.html');
  const inside = resolved === root || resolved.startsWith(root + path.sep);
  if (!inside) return send(res, 403, 'Forbidden');

  let filePath = resolved;
  let stat = null;
  try {
    stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      stat = fs.statSync(filePath);
    }
  } catch {
    stat = null;
  }

  if (!stat || !stat.isFile()) {
    // Unknown paths without a file extension fall back to the SPA shell.
    if (!path.extname(relative)) {
      filePath = path.join(root, 'index.html');
      stat = fs.statSync(filePath);
    } else {
      return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    }
  }

  const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  const headers = {
    'Content-Type': type,
    'Content-Length': String(stat.size),
    // The service worker script must be allowed to control the whole scope.
    ...(path.basename(filePath) === 'sw.js' ? { 'Service-Worker-Allowed': BASE } : {}),
  };
  if (req.method === 'HEAD') return send(res, 200, '', headers);
  res.writeHead(200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(port, host, () => {
  console.log(`Tempo production build served at http://${host}:${port}${BASE}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
