// Reads the LDraw Official Model Repository (OMR). The site has no public API, so this
// reads its set list and set pages, and takes model files from the address its own 3D viewer uses.
// It goes slowly on purpose and keeps what it fetched, so each thing is asked for once.
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

const WEEK = 7 * 24 * 3600e3;
const plain = s => s.replace(/<[^>]*>/g, ' ').replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, c) => c[0] === '#' ? String.fromCodePoint(c[1] === 'x' ? parseInt(c.slice(2), 16) : +c.slice(1)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[c] ?? m).replace(/\s+/g, ' ').trim();

export function parseList(html) {
  const sets = [];
  for (const [row] of html.matchAll(/<tr\b[^>]*wire:key="[^"]*table\.records\.\d+"[\s\S]*?<\/tr>/g)) {
    const id = row.match(/\/omr\/sets\/(\d+)"/)?.[1]; if (!id) continue;
    const cell = n => plain(row.match(new RegExp(`<td\\b[^>]*column\\.${n}"[\\s\\S]*?</td>`))?.[0] ?? '');
    sets.push({ id: +id, number: cell('number'), name: cell('name'), theme: cell('theme\\.name'), year: +cell('year') || null, models: +cell('models_count') || 1, img: row.match(/src="(https:\/\/[^"]+)"/)?.[1] ?? null });
  }
  const total = +(plain(html.match(/Showing[\s\S]{0,400}?results/)?.[0] ?? '').match(/of ([\d,]+) results/)?.[1] ?? '0').replace(/,/g, '');
  return { sets, total };
}
export function parseSet(html) {
  const models = [];
  for (const m of html.matchAll(/openModal\((\d+)\)"[\s\S]*?<div[^>]*>([\s\S]*?)<\/div>[\s\S]*?(?:<img[^>]*src="([^"]*)"|<\/button>)/g)) if (!models.some(x => x.id === +m[1])) models.push({ id: +m[1], name: plain(m[2]), img: m[3] ?? null });
  return { models };
}
/** The viewer's file also holds a copy of every library part it uses. Keep the model, its sub-models and shortcuts; drop the copies. */
export function slim(text) {
  return text.split(/^(?=[ \t]*0 FILE )/m).filter(b => !/^[ \t]*0 !LDRAW_ORG[ \t]+(Unofficial_)?((8|48)_)?(Part|Subpart|Primitive)\b/m.test(b)).join('');
}
export function parseModel(json) {
  const name = Object.keys(json).find(k => /\.(mpd|ldr)$/i.test(k) && k.toLowerCase() !== 'ldconfig.ldr'); if (!name) throw new Error('model file missing');
  const v = String(json[name]), i = v.indexOf('base64,'), body = i < 0 ? '' : Buffer.from(v.slice(i + 7), 'base64').toString('utf8'); if (!body) throw new Error('model file empty');
  return { name: name.replace(/\.(mpd|ldr)$/i, ''), text: slim(body) };
}

export class Omr {
  constructor({ base = 'https://library.ldraw.org', dir, gap = 900 }) { Object.assign(this, { base, dir, gap, index: { sets: [], total: 0, at: 0 }, busy: null, error: null, next: 0 }); }
  async get(path, json) {             // one request at a time, spaced out
    const wait = Math.max(0, this.next - Date.now()); this.next = Date.now() + wait + this.gap; if (wait) await new Promise(r => setTimeout(r, wait));
    const r = await fetch(this.base + path, { headers: { 'user-agent': 'BengkelBata/1.0 (personal brick builder)' }, signal: AbortSignal.timeout(30000) });
    if (r.status === 429) this.next = Date.now() + 60000; if (!r.ok) throw new Error(`OMR menjawab ${r.status}`); return json ? r.json() : r.text();
  }
  async start() { try { this.index = JSON.parse(await readFile(join(this.dir, 'omr-index.json'), 'utf8')); } catch {} }
  status() { return { count: this.index.sets.length, total: this.index.total, updated: this.index.at || null, loading: !!this.busy, error: this.error }; }
  refresh(force) {
    if (this.busy || !force && this.index.at && Date.now() - this.index.at < WEEK) return;
    this.error = null; this.busy = this.crawl().catch(e => { this.error = String(e.message ?? e); }).finally(() => { this.busy = null; });
  }
  async crawl() {
    const seen = new Map(), old = this.index; let pages = 1, total = 0;
    for (let p = 1; p <= pages; p++) {
      const r = parseList(await this.get('/omr/sets?page=' + p)); if (!r.sets.length) { if (p === 1) throw new Error('Daftar OMR tidak terbaca. Mungkin tampilan situsnya berubah.'); break; }
      if (p === 1) { total = r.total; pages = Math.min(400, Math.ceil(total / r.sets.length)); } for (const s of r.sets) seen.set(s.id, s);
      if (!old.at) this.index = { sets: [...seen.values()], total, at: 0 };      // first run: searchable while it fills
    }
    this.index = { sets: [...seen.values()], total, at: Date.now() }; await this.save('omr-index.json', this.index);
  }
  async save(name, data) { const f = join(this.dir, name); await mkdir(join(f, '..'), { recursive: true }); await writeFile(f + '.tmp', JSON.stringify(data)); await rename(f + '.tmp', f); }
  search(q = '', theme = '', from = 0, n = 48) {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean), hit = this.index.sets.filter(s => (!theme || s.theme.split(' > ')[0] === theme) && w.every(x => `${s.number} ${s.name} ${s.theme} ${s.year}`.toLowerCase().includes(x)));
    if (q) { const l = q.toLowerCase().trim(), r = s => s.number === l || s.number.split('-')[0] === l ? 0 : s.name.toLowerCase().includes(l) ? 1 : 2; hit.sort((a, b) => r(a) - r(b) || (b.year ?? 0) - (a.year ?? 0)); } else hit.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    return { found: hit.length, sets: hit.slice(from, from + n), themes: [...new Set(this.index.sets.map(s => s.theme.split(' > ')[0]).filter(Boolean))].sort() };
  }
  async cached(name, make) { try { return JSON.parse(await readFile(join(this.dir, name), 'utf8')); } catch {} const d = await make(); await this.save(name, d); return d; }
  set(id) { return this.cached(`sets/${id}.json`, async () => { const r = parseSet(await this.get('/omr/sets/' + id)); if (!r.models.length) throw new Error('Set ini tidak punya berkas model'); return r; }); }
  model(id) { return this.cached(`models/${id}.v2.json`, async () => parseModel(await this.get('/webgl/omr/' + id, true))); }
}
