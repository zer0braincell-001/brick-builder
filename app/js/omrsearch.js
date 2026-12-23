// Search over the OMR set list. Used by the local server and, on static hosting, by the page itself.
export function searchSets(sets, q = '', theme = '', from = 0, n = 48) {
  const w = q.toLowerCase().split(/\s+/).filter(Boolean), hit = sets.filter(s => (!theme || s.theme.split(' > ')[0] === theme) && w.every(x => `${s.number} ${s.name} ${s.theme} ${s.year}`.toLowerCase().includes(x)));
  if (q) { const l = q.toLowerCase().trim(), r = s => s.number === l || s.number.split('-')[0] === l ? 0 : s.name.toLowerCase().includes(l) ? 1 : 2; hit.sort((a, b) => r(a) - r(b) || (b.year ?? 0) - (a.year ?? 0)); } else hit.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  return { found: hit.length, sets: hit.slice(from, from + n), themes: [...new Set(sets.map(s => s.theme.split(' > ')[0]).filter(Boolean))].sort() };
}
