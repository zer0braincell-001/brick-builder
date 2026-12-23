// Refreshes app/data/omr.json, the set list that the hosted version searches: node tools/omr-index.mjs [existing omr-index.json]
// Sets with several models also get `files`, read from their set page, since the list only shows the first one.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Omr } from '../omr.mjs';
import { fileKey } from '../app/js/omrsearch.js';
const o = new Omr({ dir: fileURLToPath(new URL('../.cache', import.meta.url)) }); let index;
if (process.argv[2]) index = JSON.parse(await readFile(process.argv[2], 'utf8')); else { await o.crawl(); index = o.index; }
const many = index.sets.filter(s => s.models > 1); let n = 0;
for (const s of many) {
  try { const f = (await o.set(s.id)).models.map(m => ({ name: m.name, key: fileKey(m.img) })).filter(m => m.key); if (f.length) s.files = f; } catch (e) { console.log(s.number, e.message); }
  if (++n % 25 === 0) console.log(`${n}/${many.length}`);
}
await writeFile(new URL('../app/data/omr.json', import.meta.url), JSON.stringify(index)); console.log('selesai', index.sets.length, 'set');
