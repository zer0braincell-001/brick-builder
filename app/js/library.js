// Part library: decodes the packed LDraw data, builds meshes, and works out how connectors fit.
// All coordinates are LDraw units: 1 stud = 20, 1 plate = 8, Y points DOWN.
import * as THREE from 'three';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
THREE.Mesh.prototype.raycast = acceleratedRaycast;

export const lib = { parts: new Map(), alias: {}, colors: new Map(), groups: [], popular: [], core: null, order: [] };
let version = ''; const shards = new Map(), built = new Map();

// ---- number stream -------------------------------------------------------
const DIGIT = new Uint8Array(128);
[...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'].forEach((c, i) => DIGIT[c.charCodeAt(0)] = i);
class Reader {
  constructor(s) { this.s = s; this.i = 0; }
  u() { let r = 0, m = 1, d; do { d = DIGIT[this.s.charCodeAt(this.i++)]; r += (d & 31) * m; m *= 32; } while (d & 32); return r; }
  n() { const v = this.u(); return v % 2 ? -(v - 1) / 2 : v / 2; }
}
function decode(str) {
  const r = new Reader(str), k = 10 ** r.u(), refs = [], nr = r.u();
  for (let i = 0; i < nr; i++) {
    const f = r.u(), col = r.n(), inv = r.u(), m = [];
    for (let j = 0; j < 12; j++) m.push(r.n() / (j < 3 ? 1000 : 10000));
    refs.push({ f, col, inv, m });
  }
  const nv = r.u(), pos = new Float32Array(nv * 3), p = [0, 0, 0];
  for (let i = 0; i < nv; i++) for (let j = 0; j < 3; j++) pos[i * 3 + j] = (p[j] += r.n()) / k;
  const groups = []; let last = 0;
  for (let g = r.u(); g > 0; g--) {
    const col = r.n(), tri = [];
    for (let i = r.u() * 3; i > 0; i--) tri.push(last += r.n());
    for (let i = r.u(); i > 0; i--) {
      const a = last += r.n(), b = last += r.n(), c = last += r.n(), d = last += r.n();
      tri.push(a, b, c, a, c, d);
    }
    groups.push({ col, tri });
  }
  const edge = [];
  for (let i = r.u() * 2; i > 0; i--) edge.push(last += r.n());
  return { refs, pos, groups, edge };
}

// ---- loading -------------------------------------------------------------
async function json(url, opt) { const r = await fetch(url, opt); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }
export async function loadCatalog() {
  const [cat, core] = await Promise.all([json('data/catalog.json', { cache: 'no-cache' }), json('data/core.json', { cache: 'no-cache' })]); version = cat.v;
  for (const [id, title, cate, group, shard] of cat.parts) {
    const p = { id, title, cat: cate, group, shard, find: (id + ' ' + title).toLowerCase() };
    lib.parts.set(id, p); lib.order.push(p);
  }
  // parts that sets use but the list leaves out: inner halves, superseded moulds, hose segments, stickers
  for (const [n, l] of Object.entries(cat.hidden ?? {})) for (const [id, title = 'Stiker', cate = 'Sticker'] of l) lib.parts.set(id, { id, title, cat: cate, group: 'Lainnya', shard: +n, hidden: true });
  (cat.prims ?? '').split(' ').forEach((n, i) => prims.set(n, i));
  Object.assign(lib, { alias: cat.alias, groups: cat.groups, popular: cat.popular, core });
  for (const [code, name, hex, edge, alpha, finish] of cat.colors) lib.colors.set(code, { code, name, hex: '#' + hex, rgb: new THREE.Color('#' + hex), edge: new THREE.Color(/^[0-9a-f]{6}$/i.test(edge) ? '#' + edge : '#333333'), alpha: alpha / 255, finish });
}
export function resolveId(name) {
  let id = name.toLowerCase().replace(/\.dat$/, '').replace(/^.* - /, '');      // "42082 - 18575.dat": a copy packed with the model
  for (let i = 0; i < 6; i++) {
    if (lib.parts.has(id)) return id;
    if (lib.alias[id]) { id = lib.alias[id]; continue; }
    const base = id.replace(/(p[0-9a-z]{1,4}|d[0-9a-z]{2})$/, '');   // printed version -> plain mould
    if (base !== id && base) { id = base; continue; }
    for (const s of 'abc') if (lib.parts.has(id + s)) return id + s;
    if (/\d[a-d]$/.test(id)) { id = id.slice(0, -1); continue; }      // newer releases add a variant letter: 3023b was 3023
    return null;
  }
  return null;
}
// ---- shapes that come with a model file ------------------------------------
const prims = new Map();
/** Index of a drawing primitive (cylinder, edge, stud...) in the core data, or -1. */
export const primOf = name => { const n = name.replace(/\.dat$/, ''); return prims.get(n) ?? prims.get(n.replace(/^(48|8)\//, '')) ?? -1; };
export const custom = new Map();      // id -> { title, lines, uses: ids of other custom shapes }
/** Keep raw LDraw lines as a part of their own. The id follows from the shape, so saving and opening again gives the same one. */
export function addCustom(title, lines, uses = []) {
  let a = 5381, b = 52711; for (const l of lines) for (let i = 0; i < l.length; i++) { const c = l.charCodeAt(i); a = a * 33 ^ c; b = b * 31 + c | 0; }
  const id = 'bb-' + (a >>> 0).toString(36) + (b >>> 0).toString(36);
  if (!custom.has(id)) { custom.set(id, { title, lines, uses }); lib.parts.set(id, { id, title, cat: '', group: 'Lainnya', hidden: true, custom: true }); } return id;
}
function decodeText(lines, sub) {
  const refs = [], pos = [], edge = [], by = new Map(); let ccw = true, inv = 0;
  for (const ln of lines) {
    const s = ln.trim().split(/\s+/), t = s[0];
    if (t === '0') { if (s[1] === 'BFC') { if (s.includes('CW')) ccw = false; if (s.includes('CCW')) ccw = true; if (s.includes('INVERTNEXT')) inv = 1; } continue; }
    const v = s.slice(2).map(Number), col = Number(s[1]);
    if (t === '1') { const n = refName(ln), f = sub(n); if (f >= 0) refs.push({ f, col, inv, m: v.slice(0, 12) }); }
    else if (t === '2') { edge.push(pos.length / 3, pos.length / 3 + 1); pos.push(...v.slice(0, 6)); }
    else if (t === '3' || t === '4') {
      const n = +t, o = pos.length / 3; pos.push(...v.slice(0, n * 3)); if (!by.has(col)) by.set(col, []); const w = ccw ? [0, 1, 2, 3] : n === 4 ? [3, 2, 1, 0] : [2, 1, 0];
      by.get(col).push(o + w[0], o + w[1], o + w[2]); if (n === 4) by.get(col).push(o + w[0], o + w[2], o + w[3]);
    }
    inv = 0;
  }
  return { refs, pos: new Float32Array(pos), edge, groups: [...by].map(([col, tri]) => ({ col, tri })) };
}
/** File name at the end of a type 1 line, lower case, with single spaces and forward slashes. */
export const refName = ln => ln.trim().split(/\s+/).slice(14).join(' ').toLowerCase().replace(/\\/g, '/');
function customShard(id) {
  const n = lib.core.length, dec = [], at = new Map(), add = i => { if (!at.has(i)) { const k = dec.push(null) - 1; at.set(i, n + k); dec[k] = decodeText(custom.get(i).lines, x => { const c = x.replace(/\.dat$/, ''); return custom.has(c) ? add(c) : primOf(x); }); } return at.get(i); };
  return { dec, files: [], prof: [], parts: { [id]: [add(id), []] } };
}
function shard(n) {
  if (!shards.has(n)) shards.set(n, json(`data/s${String(n).padStart(3, '0')}.json?v=${version}`).then(d => {
    d.dec = []; d.prof = d.prof.map(internProfile); return d;
  }).catch(e => { shards.delete(n); throw e; }));
  return shards.get(n);
}
const pending = new Map();
export function getPart(id) {
  if (built.has(id)) return Promise.resolve(built.get(id));
  if (custom.has(id)) { const p = build(id, customShard(id)); built.set(id, p); return Promise.resolve(p); }
  if (!pending.has(id)) pending.set(id, shard(lib.parts.get(id).shard).then(s => {
    const p = build(id, s); built.set(id, p); return p;
  }).finally(() => pending.delete(id)));
  return pending.get(id);
}
export const partNow = id => built.get(id);

// ---- geometry ------------------------------------------------------------
const coreDec = [];
function fileAt(i, s) {
  const n = lib.core.length;
  return i < n ? (coreDec[i] ??= decode(lib.core[i])) : (s.dec[i - n] ??= decode(s.files[i - n]));
}
function flatten(root, s) {
  const P = [], C = [], E = [];
  (function walk(fi, m, col, flip) {
    const f = fileAt(fi, s), q = f.pos, n = q.length / 3, w = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = q[i * 3], y = q[i * 3 + 1], z = q[i * 3 + 2];
      w[i * 3] = m[3] * x + m[4] * y + m[5] * z + m[0]; w[i * 3 + 1] = m[6] * x + m[7] * y + m[8] * z + m[1]; w[i * 3 + 2] = m[9] * x + m[10] * y + m[11] * z + m[2];
    }
    for (const g of f.groups) {
      const c = g.col === 16 || g.col === 24 ? col : g.col, t = g.tri;
      for (let i = 0; i < t.length; i += 3) {
        const a = t[i] * 3, b = t[flip ? i + 2 : i + 1] * 3, d = t[flip ? i + 1 : i + 2] * 3;
        const ux = w[b] - w[a], uy = w[b + 1] - w[a + 1], uz = w[b + 2] - w[a + 2], vx = w[d] - w[a], vy = w[d + 1] - w[a + 1], vz = w[d + 2] - w[a + 2];
        if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-5) continue;
        P.push(w[a], w[a + 1], w[a + 2], w[b], w[b + 1], w[b + 2], w[d], w[d + 1], w[d + 2]); C.push(c);
      }
    }
    for (const i of f.edge) E.push(w[i * 3], w[i * 3 + 1], w[i * 3 + 2]);
    for (const r of f.refs) {
      const a = r.m, o = new Array(12);
      for (let i = 0; i < 3; i++) {
        const j = 3 + i * 3;
        o[i] = m[j] * a[0] + m[j + 1] * a[1] + m[j + 2] * a[2] + m[i];
        for (let k = 0; k < 3; k++) o[j + k] = m[j] * a[3 + k] + m[j + 1] * a[6 + k] + m[j + 2] * a[9 + k];
      }
      const det = a[3] * (a[7] * a[11] - a[8] * a[10]) - a[4] * (a[6] * a[11] - a[8] * a[9]) + a[5] * (a[6] * a[10] - a[7] * a[9]);
      walk(r.f, o, r.col === 16 || r.col === 24 ? col : r.col, flip ^ r.inv ^ (det < 0 ? 1 : 0));
    }
  })(root, [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], 16, 0);
  return { P, C, E };
}
// Smooth shading that stops at the part's drawn edges, so slopes stay flat and tubes stay round.
function normals(P, E) {
  const nt = P.length / 9, ids = new Map(), vid = new Int32Array(nt * 3), Q = 20, H = 65536, S = 131072;
  const key = (x, y, z) => (Math.round(x * Q) + H) * S * S + (Math.round(y * Q) + H) * S + Math.round(z * Q) + H;
  const id = (x, y, z) => { const k = key(x, y, z); let v = ids.get(k); if (v === undefined) ids.set(k, v = ids.size); return v; };
  for (let i = 0; i < nt * 3; i++) vid[i] = id(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
  const ek = (a, b) => a < b ? a * 4194304 + b : b * 4194304 + a, hard = new Set();
  for (let i = 0; i < E.length; i += 6) hard.add(ek(id(E[i], E[i + 1], E[i + 2]), id(E[i + 3], E[i + 4], E[i + 5])));
  const fn = new Float32Array(nt * 3), par = new Int32Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    const i = t * 9, ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2], vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
    fn[t * 3] = x / l; fn[t * 3 + 1] = y / l; fn[t * 3 + 2] = z / l;
    par[t * 3] = t * 3; par[t * 3 + 1] = t * 3 + 1; par[t * 3 + 2] = t * 3 + 2;
  }
  const root = a => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; }, open = new Map();
  for (let t = 0; t < nt; t++) for (let c = 0; c < 3; c++) {
    const a = t * 3 + c, b = t * 3 + (c + 1) % 3, k = ek(vid[a], vid[b]);
    if (hard.has(k)) continue;
    const o = open.get(k);
    if (o === undefined) { open.set(k, a); continue; }
    const u = o / 3 | 0, ob = u * 3 + (o % 3 + 1) % 3;
    if (fn[t * 3] * fn[u * 3] + fn[t * 3 + 1] * fn[u * 3 + 1] + fn[t * 3 + 2] * fn[u * 3 + 2] < .62) continue;
    const same = vid[o] === vid[a];
    par[root(a)] = root(same ? o : ob); par[root(b)] = root(same ? ob : o);
  }
  const acc = new Float32Array(nt * 9), N = new Float32Array(nt * 9);
  for (let i = 0; i < nt * 3; i++) {
    const t = i / 3 | 0, a = t * 3 + (i + 1) % 3, q = i * 3, b1 = (t * 3 + (i % 3 + 1) % 3) * 3, b2 = (t * 3 + (i % 3 + 2) % 3) * 3;
    const ux = P[b1] - P[q], uy = P[b1 + 1] - P[q + 1], uz = P[b1 + 2] - P[q + 2], vx = P[b2] - P[q], vy = P[b2 + 1] - P[q + 1], vz = P[b2 + 2] - P[q + 2];
    const w = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz) || 1)))), r = root(i) * 3;
    for (let j = 0; j < 3; j++) acc[r + j] += fn[t * 3 + j] * w;
  }
  for (let i = 0; i < nt * 3; i++) {
    const r = root(i) * 3, l = Math.hypot(acc[r], acc[r + 1], acc[r + 2]) || 1;
    for (let j = 0; j < 3; j++) N[i * 3 + j] = acc[r + j] / l;
  }
  return { N, fn };
}
function build(id, s) {
  const [file, con] = s.parts[id], { P, C, E } = flatten(file, s), { N, fn } = normals(P, E), nt = C.length;
  const geo = new THREE.BufferGeometry(), fix = new Uint8Array(nt * 12), pos = new Float32Array(P);
  for (let t = 0; t < nt; t++) if (C[t] !== 16) {
    const v = C[t], c = lib.colors.get(v)?.rgb ?? new THREE.Color(v >= 0x2000000 ? v & 0xffffff : 0x888888);
    for (let j = 0; j < 3; j++) fix.set([c.r * 255, c.g * 255, c.b * 255, 255], t * 12 + j * 4);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geo.setAttribute('fix', new THREE.BufferAttribute(fix, 4, true));
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  const cons = [];
  for (const [p, x, y, z, ...q] of con) for (let i = 0; i < q.length; i += 3)
    cons.push({ prof: s.prof[p], p: new THREE.Vector3(q[i] / 100, q[i + 1] / 100, q[i + 2] / 100), d: new THREE.Vector3(x, y, z).normalize() });
  const rim = rimOf(lib.parts.get(id).cat, geo);
  if (rim) { for (let i = cons.length; i--;) if (cons[i].prof.grp.startsWith('rim')) cons.splice(i, 1); cons.push(rim); }
  return { id, info: lib.parts.get(id), rim: rim?.prof.g, gear: gearOf(lib.parts.get(id).title, geo), geo, edges: new Float32Array(E), box: geo.boundingBox, fn, tris: nt, cons, _bvh: null, _in: null };
}
// Rims and tyres: measured from the shape, since few have published connection data.
function rimOf(cat, geo) {
  const kind = /^Tyre/.test(cat) ? 'F' : /^Wheel/.test(cat) ? 'M' : null; if (!kind) return null;
  const P = geo.attributes.position.array, b = geo.boundingBox, c = b.getCenter(new THREE.Vector3()); let r = kind === 'F' ? 1e9 : 0;
  if (Math.abs((b.max.x - b.min.x) - (b.max.y - b.min.y)) > 3) return null;
  for (let i = 0; i < P.length; i += 3) { const d = Math.hypot(P[i] - c.x, P[i + 1] - c.y); r = kind === 'F' ? Math.min(r, d) : Math.max(r, d); }
  if (kind === 'F' && r < 3) return null;
  return { prof: internProfile(['W', kind, 'none', '', [['R', +r.toFixed(1), +(b.max.z - b.min.z).toFixed(1)]]]), p: c, d: new THREE.Vector3(0, 0, 1) };
}
// Gears: tooth count from the name, pitch radius 1.25 per tooth, tooth position measured from the shape.
function gearOf(title, geo) {
  const t = title.match(/^Technic Gear (\d+) Tooth/), worm = /^Technic Worm Gear/.test(title), b = geo.boundingBox, c = b.getCenter(new THREE.Vector3());
  if (!t && !worm) return null; if (worm) return { worm: true, n: 1, r: 10, half: (b.max.z - b.min.z) / 2, c };
  const n = +t[1], P = geo.attributes.position.array; let R = 0, x = 0, y = 0;
  for (let i = 0; i < P.length; i += 3) R = Math.max(R, Math.hypot(P[i] - c.x, P[i + 1] - c.y));
  if (Math.abs(R - n * 1.25) > 4) return null;
  for (let i = 0; i < P.length; i += 3) if (Math.hypot(P[i] - c.x, P[i + 1] - c.y) > R - .8) { const a = n * Math.atan2(P[i + 1] - c.y, P[i] - c.x); x += Math.cos(a); y += Math.sin(a); }
  return { n, r: n * 1.25, c, bevel: /Bevel/.test(title), tooth: Math.atan2(y, x) / n };
}
export const isMotor = part => part.info.cat.startsWith('Electric') && /Motor/.test(part.info.title) && !/(Case|Body|Hub|Bush|Holder|Base|Rudder|Propeller|Connecting|Switch|- Axle|Decorative|Micromotor (Axle|Pulley))/.test(part.info.title);
/** How a mated pair behaves: 'spin' (round in round), 'lock' (cross axle in cross hole), or 'fixed'. */
export function jointKind(a, b) {
  const M = a.prof.g === 'M' ? a : b, F = M === a ? b : a, k = M.prof.kind;
  if (k === 'H') return 'spin'; if (k !== 'C' || M.prof.stud) return 'fixed';
  const same = M.d.dot(F.d) > 0, t = (M.p.x - F.p.x) * F.d.x + (M.p.y - F.p.y) * F.d.y + (M.p.z - F.p.z) * F.d.z, fs = same ? F.prof.secs : [...F.prof.secs].reverse();
  let x = same ? t : F.prof.len - t;
  for (const m of M.prof.secs) { let y = 0; for (const f of fs) { if (m[0] === f[0] && m[0] !== 'R' && m[0][0] !== '_' && m[0][1] !== '_' && Math.min(x + m[2], y + f[2]) - Math.max(x, y) > 1) return 'lock'; y += f[2]; } x += m[2]; }
  return 'spin';
}
export const fits = (M, F) => { const r = M.secs[0], t = F.secs[0]; return t[1] <= r[1] + .6 && t[1] >= r[1] * .62 && Math.abs(r[2] - t[2]) < 16; };
export function bvhOf(part) {
  if (!part._bvh) { part._bvh = new MeshBVH(part.geo, { indirect: true }); part.geo.boundsTree = part._bvh; }
  return part._bvh;
}

// ---- "is this point inside plastic?" --------------------------------------
const ray = new THREE.Ray(), DIRS = [new THREE.Vector3(.5377, .7421, .4001).normalize(), new THREE.Vector3(-.6113, -.2917, .7357).normalize()];
export function insidePlastic(part, pt) {
  const b = bvhOf(part);
  for (const d of DIRS) {
    ray.origin.copy(pt); ray.direction.copy(d);
    const h = b.raycastFirst(ray, THREE.DoubleSide);
    if (!h) return false;
    const f = h.faceIndex * 3;
    if (part.fn[f] * d.x + part.fn[f + 1] * d.y + part.fn[f + 2] * d.z <= 0) return false;
  }
  return true;
}
// Points just under the surface. Two parts clash when one's points sit in the other's plastic.
export function innerPoints(part) {
  if (part._in) return part._in;
  const P = part.geo.attributes.position.array, area = [], out = [], n = part.tris, v = new THREE.Vector3(); let sum = 0;
  for (let t = 0; t < n; t++) {
    const i = t * 9, ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2], vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
    sum += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx); area.push(sum);
  }
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, want = Math.min(420, Math.max(160, sum / 60 | 0));
  for (let k = 0, t = 0; k < want; k++) {
    const a = (k + .5) / want * sum; while (area[t] < a) t++;
    let r1 = rnd(), r2 = rnd(); if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
    const i = t * 9, r0 = 1 - r1 - r2;
    v.set(P[i] * r0 + P[i + 3] * r1 + P[i + 6] * r2 - part.fn[t * 3] * 1.3, P[i + 1] * r0 + P[i + 4] * r1 + P[i + 7] * r2 - part.fn[t * 3 + 1] * 1.3, P[i + 2] * r0 + P[i + 5] * r1 + P[i + 8] * r2 - part.fn[t * 3 + 2] * 1.3);
    if (insidePlastic(part, v)) out.push(v.clone());
  }
  return part._in = out;
}

// ---- connector fitting ---------------------------------------------------
const profiles = new Map();
function internProfile(p) {
  const k = JSON.stringify(p);
  if (!profiles.has(k)) {
    const [kind, g, caps, grp, secs] = p;
    profiles.set(k, { n: profiles.size, kind, g, caps, grp, secs, len: secs.reduce((a, s) => a + s[2], 0), shutA: 'one a two'.includes(caps) && caps !== 'none', shutB: 'one b two'.includes(caps) && caps !== 'none' });
    const q = profiles.get(k);
    if (g === 'M') { q.shutA = caps === 'one' || caps === 'a' || caps === 'two'; q.shutB = caps === 'b' || caps === 'two'; }
    else { q.shutA = caps === 'a' || caps === 'two'; q.shutB = caps === 'one' || caps === 'b' || caps === 'two'; }
    q.stud = kind === 'C' && g === 'M' && secs.length === 1 && secs[0][0] === 'R' && secs[0][1] === 6 && secs[0][2] <= 4.5;
  }
  return profiles.get(k);
}
const rad = s => s[0][0] === '_' || s[0][1] === '_' ? s[1] - .25 : s[1];
// How many units of the shaft M are held snugly by the hole F when M starts `off` along F. 0 = does not fit.
function grip(M, F, off, rev) {
  let tight = 0, a = off; const fs = rev ? [...F.secs].reverse() : F.secs;
  for (const m of M.secs) {
    const a1 = a + m[2]; let b = 0;
    for (const f of fs) {
      const b1 = b + f[2], o = Math.min(a1, b1) - Math.max(a, b); b = b1;
      if (o < .05) continue;
      const sm = m[0], sf = f[0], rm = rad(m), rf = rad(f);
      if (sf === 'A' ? sm !== 'A' : sm === 'S' && sf !== 'S') return 0;
      if (rm > rf + .3) return 0;
      if (Math.abs(rm - rf) <= .3) tight += o;
    }
    a = a1;
  }
  return tight;
}
const offs = new Map();
/** Offsets (distance of M's start past F's mouth) at which shaft M sits properly in hole F. same: both axes point the same way. */
export function offsets(M, F, same) {
  const k = M.n * 1048576 + F.n * 2 + (same ? 1 : 0);
  if (offs.has(k)) return offs.get(k);
  const out = [], inA = same ? F.shutA : F.shutB, inB = same ? F.shutB : F.shutA, L = M.len, D = F.len, need = Math.min(3, L * .7, D * .7);
  const add = o => { if (grip(M, F, o, !same) >= need && !out.some(x => Math.abs(x - o) < .5)) out.push(o); };
  if (M.kind === 'C' && F.kind === 'C' && M.grp === F.grp) {
    if (M.shutA && !M.shutB) { if (!inA && (!inB || L <= D + .6)) add(0); }
    else if (M.shutA && M.shutB) { if (!inA && !inB && D <= L + .1) { add((D - L) / 2); add(0); add(D - L); } }
    else if (!M.shutA && !M.shutB) {
      if (inB && !inA) add(D - L); else if (inA && !inB) add(0);
      else if (!inA && !inB) { add((D - L) / 2); add(0); add(D - L); for (let o = (D - L) / 2; o > -L + 4; o -= 10) add(o); for (let o = (D - L) / 2; o < D - 4; o += 10) add(o); }
    }
  }
  offs.set(k, out); return out;
}
/** Do two placed connectors hold each other? a,b: {prof, p, d} in world space. */
export function mated(a, b) {
  if (a.prof.g === b.prof.g || a.prof.kind !== b.prof.kind) return false;
  const M = a.prof.g === 'M' ? a : b, F = M === a ? b : a, dot = M.d.dot(F.d);
  const dx = M.p.x - F.p.x, dy = M.p.y - F.p.y, dz = M.p.z - F.p.z, k = M.prof.kind;
  if (k === 'W') return dx * dx + dy * dy + dz * dz < 2 && Math.abs(dot) > .999 && fits(M.prof, F.prof);
  if (k !== 'C') return dx * dx + dy * dy + dz * dz < 2 && (k === 'S' ? Math.abs(M.prof.secs[0][1] - F.prof.secs[0][1]) < 1 : Math.abs(dot) > .999 && M.prof.grp === F.prof.grp && (k !== 'H' || Math.abs(M.prof.len - F.prof.len) < 1.5));
  if (Math.abs(dot) < .999 || M.prof.grp !== F.prof.grp) return false;
  const t = dx * F.d.x + dy * F.d.y + dz * F.d.z, px = dx - t * F.d.x, py = dy - t * F.d.y, pz = dz - t * F.d.z;
  if (px * px + py * py + pz * pz > .5) return false;
  const same = dot > 0, off = same ? t : F.prof.len - t, inA = same ? F.prof.shutA : F.prof.shutB, inB = same ? F.prof.shutB : F.prof.shutA;
  if (M.prof.shutA && !M.prof.shutB && Math.abs(off) > .6) return false;
  if (inA && off < -.6 || inB && off + M.prof.len > F.prof.len + .6) return false;
  return grip(M.prof, F.prof, off, !same) >= Math.min(2, M.prof.len * .5, F.prof.len * .5);
}
