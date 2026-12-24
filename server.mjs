// Serves the app and the OMR connector, on this computer only.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Omr } from './omr.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url)), APP = join(HERE, 'app');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };

export async function makeServer({ dir = join(HERE, '.cache'), base, gap } = {}) {
  const omr = new Omr({ dir, base, gap }); await omr.start();
  const server = createServer(async (req, res) => {
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': type.includes('html') || code !== 200 ? 'no-store' : 'no-cache', 'x-content-type-options': 'nosniff' }); res.end(Buffer.isBuffer(body) ? body : typeof body === 'string' ? body : JSON.stringify(body)); };
    // only answer pages opened from this computer, not other sites pointing a name here
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')) return send(403, { error: 'host' });
    if (req.method !== 'GET') return send(405, { error: 'method' });
    try {
      const u = new URL(req.url, 'http://localhost'), p = u.pathname, q = u.searchParams; let m;
      if (p.startsWith('/api/') && !['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site'])) return send(403, { error: 'site' });
      if (p === '/api/omr/status') { omr.refresh(false); return send(200, omr.status()); }
      if (p === '/api/omr/refresh') { omr.refresh(true); return send(200, omr.status()); }
      if (p === '/api/omr/search') return send(200, omr.search(q.get('q') ?? '', q.get('theme') ?? '', Math.max(0, parseInt(q.get('from')) || 0)));
      if (m = p.match(/^\/api\/omr\/set\/(\d{1,9})$/)) return send(200, await omr.set(m[1]));
      if ((m = p.match(/^\/api\/omr\/file\/(\d{1,9}\/[\w.%-]{1,120})\.mpd$/)) && !/\.\.|%2f|%5c/i.test(m[1])) return send(200, await omr.file(m[1]), TYPES['.txt']);
      if (p.startsWith('/api/')) return send(404, { error: 'Tidak ada' });
      const file = normalize(join(APP, decodeURIComponent(p === '/' ? '/index.html' : p))); if (!file.startsWith(APP + sep)) return send(404, 'Tidak ada', TYPES['.txt']);
      send(200, await readFile(file), TYPES[extname(file)] ?? 'application/octet-stream');
    } catch (e) { if (req.url.startsWith('/api/')) send(502, { error: String(e.message ?? e) }); else send(404, 'Tidak ada', TYPES['.txt']); }
  });
  return { server, omr };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = +process.env.PORT || 5178, { server } = await makeServer();
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} sedang dipakai. Coba: PORT=5180 npm start` : e.message); process.exit(1); });
  server.listen(port, '127.0.0.1', () => console.log(`Brick Builder siap di http://localhost:${port}`));
}
