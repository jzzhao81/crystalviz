/**
 * Read-only static preview server for hosted/online preview environments.
 *
 * CrystalViz itself runs 100% locally in the browser via the offline bundle
 * `dist/CrystalViz.html` (CSP `connect-src 'none'`). This script exposes no
 * APIs, accepts no request bodies, and performs no per-request file I/O.
 */
import http from 'node:http';
import { buildOffline } from './build/offline.js';

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const { html: cachedHtml, bytes } = await buildOffline();
console.log(`Built CrystalViz offline bundle (${(bytes / 1024 / 1024).toFixed(2)} MB)`);

const COMMON_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { ...COMMON_HEADERS, Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const pathname = (req.url || '/').split('?', 1)[0];

  if (pathname === '/health') {
    res.writeHead(200, { ...COMMON_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(req.method === 'HEAD' ? undefined : '{"ok":true}');
    return;
  }

  if (pathname === '/' || pathname === '/index.html' || pathname === '/CrystalViz.html') {
    res.writeHead(200, { ...COMMON_HEADERS, 'Content-Type': 'text/html; charset=utf-8' });
    res.end(req.method === 'HEAD' ? undefined : cachedHtml);
    return;
  }

  res.writeHead(404, { ...COMMON_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(req.method === 'HEAD' ? undefined : 'Not Found');
});

server.listen(PORT, HOST, () => {
  console.log(`CrystalViz read-only preview server running at http://localhost:${PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
