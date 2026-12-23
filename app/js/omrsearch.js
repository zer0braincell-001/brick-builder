// Search over the OMR set list. Used by the local server and, on static hosting, by the page itself.
export function searchSets(sets, q = '', theme = '', from = 0, n = 48) {
  const w = q.toLowerCase().split(/\s+/).filter(Boolean), hit = sets.filter(s => (!theme || s.theme.split(' > ')[0] === theme) && w.every(x => `${s.number} ${s.name} ${s.theme} ${s.year}`.toLowerCase().includes(x)));
  if (q) { const l = q.toLowerCase().trim(), r = s => s.number === l || s.number.split('-')[0] === l ? 0 : s.name.toLowerCase().includes(l) ? 1 : 2; hit.sort((a, b) => r(a) - r(b) || (b.year ?? 0) - (a.year ?? 0)); } else hit.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  return { found: hit.length, sets: hit.slice(from, from + n), themes: [...new Set(sets.map(s => s.theme.split(' > ')[0]).filter(Boolean))].sort() };
}
/** "1303/164-1" from a picture address. The OMR keeps a model's file and pictures side by side, under the same name. */
export const fileKey = img => img?.match(/^https:\/\/library\.ldraw\.org\/media\/omr_models\/(\d+\/)(?:conversions\/)?([\w.%-]+?)(?:-thumb)?\.png(?:\?|$)/)?.slice(1).join('') ?? null;
export const setFiles = s => s.files ?? (fileKey(s.img) ? [{ name: s.name, key: fileKey(s.img) }] : []);
export const OMR_MEDIA = 'https://library.ldraw.org/media/omr_models/';
/** Files can also hold a copy of every library part they use. Keep the model, its sub-models and shortcuts; drop the copies. */
export function slim(text) {
  return text.split(/^(?=[ \t]*0 FILE )/m).filter(b => !/^[ \t]*0 !LDRAW_ORG[ \t]+(Unofficial_)?((8|48)_)?(Part|Subpart|Primitive)\b/m.test(b)).join('');
}
