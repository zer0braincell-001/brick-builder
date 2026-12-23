// What the graphics card gets for a part: shared corners stored once, lighter versions for when it is small on
// screen, and edge lines sorted so the short ones can be left out. The full shape stays in part.geo for picking.
import * as THREE from 'three';
import { MeshoptSimplifier as S } from '../vendor/meshopt_simplifier.js';

// Level 1 keeps the corners' own directions, so it shades like the full part. Levels 2 and 3 don't, and are shaded flat.
/** Allowed deviation per level in LDraw units (a stud is 4 high), but never much of a small part. A level is used while that is about a pixel on screen. */
const ERR = [0, .45, 1.3, 3.6], MOST = [0, .02, .05, .09];
const views = new WeakMap(), queue = []; let ready = false, busy = false, wake = () => {};
export const onLighter = f => { wake = f; };
S.ready.then(() => { ready = S.supported; run(); }, () => {});

const attr = (a, n) => new THREE.BufferAttribute(a, n);
export function viewOf(part) {
  let v = views.get(part); if (v) return v;
  const { position, normal, fix } = part.geo.attributes, P = position.array, N = normal.array, F = new Uint32Array(fix.array.buffer, fix.array.byteOffset, position.count), nv = position.count;
  let cap = 16; while (cap < nv * 2) cap *= 2; const slot = new Int32Array(cap).fill(-1), from = [], idx = new Uint32Array(nv), q = new Int32Array(6);
  const same = (i, j) => { for (let k = 0; k < 3; k++) if (Math.abs(P[i * 3 + k] - P[j * 3 + k]) > .004 || Math.abs(N[i * 3 + k] - N[j * 3 + k]) > .02) return false; return F[i] === F[j]; };
  for (let i = 0; i < nv; i++) {
    let h = F[i] | 0; for (let k = 0; k < 3; k++) { q[k] = Math.round(P[i * 3 + k] * 50); q[k + 3] = Math.round(N[i * 3 + k] * 8); } for (let k = 0; k < 6; k++) h = Math.imul(h ^ q[k], 0x5bd1e995) ^ h >>> 13;
    h = (h ^ h >>> 15) & cap - 1; while (slot[h] >= 0 && !same(i, from[slot[h]])) h = h + 1 & cap - 1;
    if (slot[h] < 0) { slot[h] = from.length; from.push(i); } idx[i] = slot[h];
  }
  const n = from.length, p = new Float32Array(n * 3), m = new Float32Array(n * 3), f = new Uint32Array(n);
  from.forEach((i, j) => { for (let k = 0; k < 3; k++) { p[j * 3 + k] = P[i * 3 + k]; m[j * 3 + k] = N[i * 3 + k]; } f[j] = F[i]; });
  const A = { position: attr(p, 3), normal: attr(m, 3), fix: new THREE.BufferAttribute(new Uint8Array(f.buffer), 4, true) };
  const size = part.box.getSize(new THREE.Vector3()).length() || 1;
  const err = ERR.map((e, l) => Math.min(e, size * MOST[l])), geo = ix => { const g = new THREE.BufferGeometry(); for (const k in A) g.setAttribute(k, A[k]); g.setIndex(attr(n < 65536 ? new Uint16Array(ix) : ix, 1)); g.boundingBox = part.geo.boundingBox; g.boundingSphere = part.geo.boundingSphere; return g; };
  // edges: each once, longest first
  const E = part.edges, seen = new Set(), len = []; const r = x => Math.round(x * 20);
  for (let i = 0; i < E.length; i += 6) {
    const a = `${r(E[i])},${r(E[i + 1])},${r(E[i + 2])}`, b = `${r(E[i + 3])},${r(E[i + 4])},${r(E[i + 5])}`, k = a < b ? a + ' ' + b : b + ' ' + a; if (seen.has(k)) continue; seen.add(k);
    len.push([Math.hypot(E[i] - E[i + 3], E[i + 1] - E[i + 4], E[i + 2] - E[i + 5]), i]);
  }
  len.sort((a, b) => b[0] - a[0]); const e = new Float32Array(len.length * 6); len.forEach(([, i], j) => e.set(E.subarray(i, i + 6), j * 6));
  const upTo = t => { let c = len.findIndex(x => x[0] < t); return (c < 0 ? len.length : c) * 2; };
  v = { part, geo: [geo(idx)], edge: attr(e, 3), err, cut: [len.length * 2, upTo(err[1] * 1.6), upTo(err[2] * 1.6), upTo(50)], make: geo, idx, pos: p };
  views.set(part, v); if (part.tris > 24) { queue.push(v); run(); } return v;
}
function run() {      // lighter versions are made between frames
  if (!ready || busy || !queue.length) return; busy = true;
  setTimeout(function go() {
    const t = performance.now(); while (queue.length && performance.now() - t < 7) { const v = queue.shift(); let ix = v.idx; for (let l = 1; l < 4; l++) { ix = S.simplify(v.idx, v.pos, 3, 0, v.err[l], l > 1 ? ['Prune', 'Permissive', 'ErrorAbsolute'] : ['Prune', 'ErrorAbsolute'])[0]; if (ix.length < 36) ix = v.geo[l - 1].index.array; v.geo[l] = v.make(new Uint32Array(ix)); } v.idx = v.pos = null; }
    if (queue.length) setTimeout(go, 4); else { busy = false; wake(); }
  });
}
/** Best version we have at this level. */
export const geoAt = (v, l) => v.geo[l] ?? v.geo[0];
