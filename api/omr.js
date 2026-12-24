// On Vercel: passes on model files from the LDraw OMR, which does not let other sites read them directly.
// It only fetches OMR model files, and only answers the app's own pages.
const PAGES = 'https://zer0braincell-001.github.io';
export default async function handler(req, res) {
  const say = (code, text) => { res.statusCode = code; res.setHeader('content-type', 'text/plain; charset=utf-8'); res.setHeader('x-content-type-options', 'nosniff'); res.end(text); };
  const from = req.headers.origin, site = req.headers['sec-fetch-site']; res.setHeader('vary', 'origin'); if (from === PAGES) res.setHeader('access-control-allow-origin', PAGES);
  if (site && site !== 'same-origin' && site !== 'none' && from !== PAGES) return say(403, 'Tidak boleh');
  const q = new URL(req.url, 'http://x').searchParams, id = req.query?.id ?? q.get('id') ?? '', name = req.query?.name ?? q.get('name') ?? '';
  if (req.method !== 'GET' || !/^\d{1,9}$/.test(id) || !/^[\w.'-]{1,120}\.mpd$/.test(name) || name.includes('..')) return say(404, 'Tidak ada');
  try {
    const r = await fetch(`https://library.ldraw.org/media/omr_models/${id}/${name.replace(/'/g, '%27')}`, { headers: { 'user-agent': 'BrickBuilder/1.0 (personal brick builder)' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return say(502, 'OMR menjawab ' + r.status); const text = await r.text(); if (!/^\s*0\s/.test(text)) return say(502, 'Bukan berkas model');
    res.setHeader('cache-control', 'public, max-age=86400, s-maxage=2592000'); say(200, text);
  } catch (e) { say(502, 'OMR tidak menjawab'); }
}
