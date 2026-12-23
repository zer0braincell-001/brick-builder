import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeServer } from '../server.mjs';
import { parseList, parseSet, parseModel } from '../omr.mjs';

// A stand-in for library.ldraw.org with the same page structure and made-up sets.
const cell = (id, k, v) => `<td wire:key="x.table.record.${id}.column.${k}" class="c"> <a href="https://library.ldraw.org/omr/sets/${id}"> <div>${v}</div> </a> </td>`;
const row = (id, n) => `<tr wire:key="x.table.records.${id}" class="fi-ta-row"> <!--[if BLOCK]><![endif]--> <td wire:key="x.table.record.${id}.column.image"><a href="https://library.ldraw.org/omr/sets/${id}"><img alt="" src="https://library.ldraw.org/media/omr_models/${id}/t.png?v=1"/></a></td>${cell(id, 'number', n + '-1')}${cell(id, 'name', `Test &amp; Set ${n}`)}${cell(id, 'theme.name', n % 2 ? 'Town &gt; Classic' : 'Space')}${cell(id, 'year', 1980 + n % 40)}${cell(id, 'models_count', id === 1 ? 2 : 1)}</tr>`;
const list = p => `<table><tbody>${Array.from({ length: p === 3 ? 10 : 25 }, (_, i) => { const n = (p - 1) * 25 + i + 1; return row(n, 100 + n); }).join('\n')}</tbody></table><span>Showing <b>${p * 25 - 24}</b> to <b>${Math.min(60, p * 25)}</b> of <b>60</b> results</span>`;
const tile = (id, n) => `<button type="button" wire:click="openModal(${id})" wire:key="model-tile-${id}"> <div class="b"> ${n} </div> <img class="p" src="https://library.ldraw.org/media/omr_models/${id}/a.png"> </button>`;
const LDR = '0 FILE a.ldr\r\n1 4 0 -24 0 1 0 0 0 1 0 0 0 1 3001.dat\r\n0 STEP\r\n1 1 0 -48 0 1 0 0 0 1 0 0 0 1 3001.dat\r\n';
const PARTS = '0 FILE 3001.dat\r\n0 Brick\r\n0 !LDRAW_ORG Part UPDATE 2004-03\r\n4 16 0 0 0 1 0 0 1 1 0 0 1 0\r\n0 FILE stud.dat\r\n0 !LDRAW_ORG 48_Primitive UPDATE\r\n0 FILE 243c02.dat\r\n0 !LDRAW_ORG Shortcut\r\n', KEPT = LDR + '0 FILE 243c02.dat\r\n0 !LDRAW_ORG Shortcut\r\n';      // library copies the viewer adds
const data = t => 'data:text/plain;base64,' + Buffer.from(t).toString('base64');
let up, srv, dir, url, hits = {};
before(async () => {
  up = createServer((q, r) => {
    hits[q.url] = (hits[q.url] || 0) + 1; const u = new URL(q.url, 'http://x'); let m;
    if (u.pathname === '/omr/sets') return r.end(list(+u.searchParams.get('page')));
    if (m = u.pathname.match(/^\/omr\/sets\/(\d+)$/)) return m[1] === '9' ? (r.statusCode = 404, r.end()) : r.end(m[1] === '1' ? tile(11, 'Main Model') + tile(12, 'Coach') : tile(+m[1], 'Main Model'));
    if (u.pathname.startsWith('/webgl/omr/')) return r.end(JSON.stringify({ '101-1.mpd': data(LDR + PARTS), 'ldconfig.ldr': data('0 x') })); r.statusCode = 404; r.end();
  }); await new Promise(o => up.listen(0, '127.0.0.1', o));
  dir = await mkdtemp(join(tmpdir(), 'bata-')); ({ server: srv } = await makeServer({ dir, base: 'http://127.0.0.1:' + up.address().port, gap: 1 }));
  await new Promise(o => srv.listen(0, '127.0.0.1', o)); url = 'http://127.0.0.1:' + srv.address().port;
});
after(async () => { up.close(); srv.close(); await rm(dir, { recursive: true, force: true }); });
const get = async p => { const r = await fetch(url + p); return [r.status, await r.json()]; };

test('reads the list, set and model formats', () => {
  const l = parseList(list(1)); assert.equal(l.total, 60); assert.equal(l.sets.length, 25); assert.deepEqual(l.sets[0], { id: 1, number: '101-1', name: 'Test & Set 101', theme: 'Town > Classic', year: 2001, models: 2, img: 'https://library.ldraw.org/media/omr_models/1/t.png?v=1' });
  assert.deepEqual(parseSet(tile(11, 'Main Model') + tile(12, 'Coach')).models.map(m => [m.id, m.name]), [[11, 'Main Model'], [12, 'Coach']]); assert.throws(() => parseModel({ 'ldconfig.ldr': data('x') }));
});
test('builds the index, then searches it', async () => {
  await get('/api/omr/status'); let s; for (let i = 0; i < 200; i++) { [, s] = await get('/api/omr/status'); if (!s.loading) break; await new Promise(r => setTimeout(r, 10)); }
  assert.equal(s.count, 60); assert.ok(s.updated); assert.equal(s.error, null);
  const [, r] = await get('/api/omr/search?q=103'); assert.equal(r.sets[0].number, '103-1'); const [, t] = await get('/api/omr/search?theme=Space'); assert.equal(t.found, 30); assert.deepEqual(t.themes, ['Space', 'Town']);
});
test('fetches each model once and keeps it', async () => {
  const [, s] = await get('/api/omr/set/1'); assert.equal(s.models.length, 2); for (let i = 0; i < 2; i++) { const [c, m] = await get('/api/omr/model/11'); assert.equal(c, 200); assert.equal(m.text, KEPT); } assert.equal(hits['/webgl/omr/11'], 1);
  assert.equal((await get('/api/omr/set/9'))[0], 502);
});
test('stays local and inside the app folder', async () => {
  const raw = (path, headers) => new Promise(o => request({ host: '127.0.0.1', port: srv.address().port, path, headers }, r => { r.resume(); o(r.statusCode); }).end());
  assert.equal(await raw('/api/omr/status', { host: 'evil.example' }), 403); assert.equal(await raw('/api/omr/status', { host: 'localhost', 'sec-fetch-site': 'cross-site' }), 403);
  for (const p of ['/../server.mjs', '/%2e%2e/server.mjs', '/..%2fserver.mjs', '/%2e%2e%2fpackage.json', '/%']) assert.equal(await raw(p, { host: 'localhost' }), 404, p);
  assert.equal(await raw('/', { host: 'localhost' }), 200); assert.equal((await get('/api/omr/set/abc'))[0], 404);
});
