// Lets the hosted app read model files from the LDraw OMR, which does not send CORS headers itself.
// It only passes on OMR model files, and only names the app's own address as allowed to read them.
export default {
  async fetch(req, env, ctx) {
    const from = req.headers.get('origin'), ok = env.ALLOWED.split(',').includes(from), head = { 'access-control-allow-origin': ok ? from : env.ALLOWED.split(',')[0], vary: 'origin', 'x-content-type-options': 'nosniff' };
    const say = (code, text) => new Response(text, { status: code, headers: { ...head, 'content-type': 'text/plain; charset=utf-8' } });
    const p = new URL(req.url).pathname; if (p === '/') return say(200, 'Perantara Bengkel Bata siap');
    const m = p.match(/^\/(\d{1,9}\/[\w.%-]{1,120}\.mpd)$/); if (req.method !== 'GET' || !m || m[1].includes('..') || /%2f|%5c/i.test(m[1])) return say(404, 'Tidak ada');
    const r = await fetch('https://library.ldraw.org/media/omr_models/' + m[1], { headers: { 'user-agent': 'BengkelBata/1.0 (personal brick builder)' }, cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 2592000, '300-599': 0 } } });
    if (!r.ok) return say(502, `OMR menjawab ${r.status}`);
    return new Response(r.body, { headers: { ...head, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=2592000' } });
  },
};
