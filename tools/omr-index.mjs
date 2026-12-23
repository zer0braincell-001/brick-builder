// Refreshes app/data/omr.json, the set list that the statically hosted version searches: node tools/omr-index.mjs [existing omr-index.json]
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Omr } from '../omr.mjs';
let index; if (process.argv[2]) index = JSON.parse(await readFile(process.argv[2], 'utf8'));
else { const o = new Omr({ dir: fileURLToPath(new URL('../.cache', import.meta.url)) }); await o.crawl(); index = o.index; }
await writeFile(new URL('../app/data/omr.json', import.meta.url), JSON.stringify(index)); console.log(index.sets.length + ' set');
