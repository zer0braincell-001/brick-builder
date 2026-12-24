// The model: placed bricks, their connections, collision checks and snapping.
import * as THREE from 'three';
import { lib, custom, addCustom, primOf, refName, getPart, partNow, resolveId, bvhOf, innerPoints, insidePlastic, offsets, mated, fits, jointKind } from './library.js';
import { placeGear, meshing } from './motion.js';

export const bricks = new Map();
export const GROUND = 0;
const CELL = 24, hash = new Map();
const hk = (x, y, z) => (Math.floor(x / CELL) + 4096) * 67108864 + (Math.floor(y / CELL) + 4096) * 8192 + Math.floor(z / CELL) + 4096;
let nextId = 1;
const V = () => new THREE.Vector3();

export function worldCons(part, m) {
  return part.cons.map(c => ({ prof: c.prof, p: c.p.clone().applyMatrix4(m), d: c.d.clone().transformDirection(m) }));
}
function samples(c) {              // points where a connector is listed in the spatial index
  const L = c.prof.len, s = [c.p];
  if (c.prof.kind === 'C' && L > 6 && !(c.prof.g === 'M' && c.prof.shutA)) for (let t = 8; t < L + 7; t += 8) s.push(c.p.clone().addScaledVector(c.d, Math.min(t, L)));
  return s;
}
export function makeBrick(part, col, m, id, step) {
  if (id) nextId = Math.max(nextId, id + 1); else id = nextId++;
  const b = { id, part, col, m: m.clone(), step, links: new Map() };
  b.inv = b.m.clone().invert(); b.box = part.box.clone().applyMatrix4(b.m); b.cons = worldCons(part, b.m);
  for (const c of b.cons) c.b = b;
  return b;
}
export function addBrick(b) {
  bricks.set(b.id, b); b.links = new Map();
  for (const c of b.cons) for (const o of near(c)) if (o.b !== b && mated(c, o)) {
    link(b, o.b, c, o); link(o.b, b, o, c);
  }
  b.keys = [];
  for (const c of b.cons) for (const s of samples(c)) {
    const k = hk(s.x, s.y, s.z); let l = hash.get(k); if (!l) hash.set(k, l = []);
    if (!l.includes(c)) { l.push(c); b.keys.push([k, c]); }
  }
}
function link(a, b, ca, cb) { if (!a.links.has(b.id)) a.links.set(b.id, []); a.links.get(b.id).push([ca, cb]); }
export function removeBrick(b) {
  bricks.delete(b.id);
  for (const [k, c] of b.keys) { const l = hash.get(k), i = l.indexOf(c); if (i >= 0) l.splice(i, 1); if (!l.length) hash.delete(k); }
  for (const id of b.links.keys()) bricks.get(id)?.links.delete(b.id);
}
function near(c) {
  const out = new Set();
  for (const s of samples(c)) for (let x = -1; x < 2; x += 2) for (let y = -1; y < 2; y += 2) for (let z = -1; z < 2; z += 2) {
    const l = hash.get(hk(s.x + x, s.y + y, s.z + z)); if (l) for (const o of l) out.add(o);
  }
  return out;
}
export function linksOf(cons) {     // connections a not-yet-placed set of connectors would make
  let n = 0; for (const c of cons) for (const o of near(c)) if (mated(c, o)) n++; return n;
}
/** Bricks not joined to the biggest connected group. */
export function loose() {
  const seen = new Set(); let best = [], all = [];
  for (const b of bricks.values()) {
    if (seen.has(b.id)) continue;
    const g = [], st = [b]; seen.add(b.id);
    while (st.length) { const c = st.pop(); g.push(c); for (const id of c.links.keys()) if (!seen.has(id)) { seen.add(id); st.push(bricks.get(id)); } }
    all.push(g); if (g.length > best.length) best = g;
  }
  return all.filter(g => g !== best).flat();
}

// ---- collision -----------------------------------------------------------
const tmp = V(), tmp2 = V(), rel = new THREE.Matrix4();
export function clash(part, m, inv, box, b) {
  const x = Math.min(box.max.x, b.box.max.x) - Math.max(box.min.x, b.box.min.x), y = Math.min(box.max.y, b.box.max.y) - Math.max(box.min.y, b.box.min.y), z = Math.min(box.max.z, b.box.max.z) - Math.max(box.min.z, b.box.min.z);
  if (x < 1.6 || y < 1.6 || z < 1.6) return false;
  if (part.rim && b.part.rim && part.rim !== b.part.rim && box.getCenter(tmp).distanceTo(b.box.getCenter(tmp2)) < 3) return false;   // tyre on its rim
  if (part.gear && b.part.gear && meshing(placeGear(part, m), placeGear(b.part, b.m))) return false;   // teeth in teeth
  let ball = null;      // a ball snapped in its socket grips a little: ignore the contact right around it
  for (const c of part.cons) if (c.prof.kind === 'S') for (const o of b.cons) if (o.prof.kind === 'S' && o.prof.g !== c.prof.g && tmp.copy(c.p).applyMatrix4(m).distanceTo(o.p) < 1.5) ball = { p: o.p, r: o.prof.secs[0][1] + 5 };
  let hits = 0;
  const test = (A, into, B, mine) => {
    const pb = B.box;
    for (const p of innerPoints(A)) {
      tmp.copy(p).applyMatrix4(into);
      if (!pb.containsPoint(tmp) || ball && tmp2.copy(p).applyMatrix4(mine).distanceTo(ball.p) < ball.r) continue;
      if (insidePlastic(B, tmp) && ++hits > 1) return true;
    }
    return false;
  };
  if (test(part, rel.multiplyMatrices(b.inv, m), b.part, m)) return true;
  return test(b.part, rel.multiplyMatrices(inv, b.m), part, b.m);
}
export function clashes(items, base, skip) {
  const m = new THREE.Matrix4(), box = new THREE.Box3(), out = [];
  for (const it of items) {
    m.multiplyMatrices(base, it.m); const inv = m.clone().invert(); box.copy(it.part.box).applyMatrix4(m);
    if (box.max.y > GROUND + 1.5) return ['ground'];
    for (const b of bricks.values()) if (!skip?.has(b.id) && b.box.intersectsBox(box) && clash(it.part, m, inv, box, b)) { out.push(b); return out; }
  }
  return out;
}

// ---- picking -------------------------------------------------------------
const lray = new THREE.Ray(), hitBox = V();
export function pick(ray, skip) {
  let best = null, bd = Infinity;
  for (const b of bricks.values()) {
    if (skip?.has(b.id)) continue;
    const h = ray.intersectBox(b.box, hitBox); if (!h && !b.box.containsPoint(ray.origin)) continue;
    if (h && h.distanceTo(ray.origin) > bd) continue;
    lray.copy(ray).applyMatrix4(b.inv);
    const t = bvhOf(b.part).raycastFirst(lray, THREE.DoubleSide); if (!t) continue;
    const p = t.point.clone().applyMatrix4(b.m), d = p.distanceTo(ray.origin);
    if (d < bd) { bd = d; const n = t.face.normal.clone().transformDirection(b.m); if (n.dot(ray.direction) > 0) n.negate(); best = { b, p, n }; }
  }
  if (ray.direction.y > 1e-4) {
    const t = (GROUND - ray.origin.y) / ray.direction.y;
    if (t > 0 && t < bd && t < 9000) best = { b: null, p: ray.at(t, V()), n: new THREE.Vector3(0, -1, 0) };
  }
  return best;
}

// ---- snapping ------------------------------------------------------------
const q1 = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
/** Placements for a held group near the point under the cursor, best first.
 *  items: [{part, m}] relative to the group origin; rot: the group's rotation. */
export function placements(items, cons, box, rot, hit) {
  const center = box.getCenter(V()), res = [];
  const rbox = box.clone().applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(rot)), half = rbox.getSize(V()).multiplyScalar(.5);
  const n = hit.n, want = hit.p.clone().add(V().set(n.x * half.x, n.y * half.y, n.z * half.z));
  // off-axis faces (slopes): keep the held part fully outside along the dominant direction
  const reach = new THREE.Box3(want.clone().sub(half).subScalar(14), want.clone().add(half).addScalar(14));
  const targets = new Set(), size = reach.getSize(V());
  if (size.x * size.y * size.z / CELL ** 3 < 60000) {
    for (let x = reach.min.x; x < reach.max.x + CELL; x += CELL) for (let y = reach.min.y; y < reach.max.y + CELL; y += CELL) for (let z = reach.min.z; z < reach.max.z + CELL; z += CELL) {
      const l = hash.get(hk(x, y, z)); if (l) for (const c of l) targets.add(c);
    }
  }
  const rc = cons.map(c => ({ prof: c.prof, p: c.p.clone().applyQuaternion(rot), d: c.d.clone().applyQuaternion(rot), src: c }));
  const cw = center.clone().applyQuaternion(rot), lim = hit.b ? 30 : 16, seen = new Set(), C = V();
  const push = (pos, q, off, bonus) => {
    C.copy(center).applyQuaternion(q).add(pos);
    const dx = C.x - want.x, dy = C.y - want.y, dz = C.z - want.z, dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist > lim + (bonus < 0 && hit.b ? 14 : 0)) return;
    const k = [pos.x * 4, pos.y * 4, pos.z * 4, q.x * 50, q.y * 50, q.z * 50, q.w * 50].map(Math.round).join();
    if (seen.has(k)) return; seen.add(k);
    res.push({ pos: pos.clone(), q: q.clone(), score: dist + bonus, snap: true });
  };
  for (const w of targets) {
    const close = w.p.distanceToSquared(hit.p) < 260 && Math.abs(w.d.dot(n)) > .95;
    for (const g of rc) {
      if (g.prof.g === w.prof.g || g.prof.kind !== w.prof.kind || g.prof.grp !== w.prof.grp) continue;
      const dot = g.d.dot(w.d);
      if (Math.abs(dot) > .9995) {     // aligned already: skip pairs that would land far from the cursor
        const ex = w.p.x - g.p.x + cw.x - want.x, ey = w.p.y - g.p.y + cw.y - want.y, ez = w.p.z - g.p.z + cw.z - want.z, far = lim + 14 + g.prof.len + w.prof.len;
        if (ex * ex + ey * ey + ez * ez > far * far) continue;
      }
      if (g.prof.kind === 'S') { if (Math.abs(g.prof.secs[0][1] - w.prof.secs[0][1]) < 1) push(C.copy(w.p).sub(g.p).clone(), rot, 0, -4); continue; }
      const M = g.prof.g === 'M' ? g : w, F = M === g ? w : g;
      for (const same of [true, false]) {
        const cyl = g.prof.kind === 'C'; let list;
        if (cyl) list = offsets(M.prof, F.prof, same);
        else if (g.prof.kind === 'W') list = fits(M.prof, F.prof) ? [0] : [];
        else list = Math.abs(M.prof.len - F.prof.len) < 1.5 ? [0] : [];
        if (!list.length) continue;
        const s = same ? 1 : -1; let q = rot, gp = g.p, bonus = 0;
        if (dot * s < .9995) {
          if (!close && dot * s > -.5 && Math.abs(dot) > .02 && Math.abs(dot) < .9) continue;
          q1.setFromUnitVectors(g.d, V().copy(w.d).multiplyScalar(s)); q = q1.clone().multiply(rot); gp = g.src.p.clone().applyQuaternion(q);
          bonus = close ? 6 : 40;
        } else if (close) bonus = -6;
        for (const off of list) {
          // where the held connector's start must land
          const d = M === g ? V().copy(w.d).multiplyScalar(s) : w.d, L = F.prof.len, t = V();
          if (!cyl) t.copy(w.p);
          else if (M === g) t.copy(w.p).addScaledVector(d, same ? off : off - L);   // hole is fixed, shaft moves
          else t.copy(w.p).addScaledVector(d, same ? -off : L - off);                // shaft is fixed, hole moves
          push(t.sub(gp), q, off, bonus);
        }
      }
    }
  }
  res.sort((a, b) => a.score - b.score);
  // free placement on the stud grid
  const p = want.clone().sub(cw), g = 10, rb = V().copy(rbox.min);
  const sn = (v, lo) => Math.round((v + lo) / g) * g - lo;
  if (Math.abs(n.x) < .7) p.x = sn(p.x, rb.x); if (Math.abs(n.z) < .7) p.z = sn(p.z, rb.z);
  if (!hit.b) p.y = GROUND - rbox.max.y;
  res.push({ pos: p, q: rot.clone(), score: 1e3, snap: false });
  return res;
}
export const compose = (pos, q) => new THREE.Matrix4().compose(pos, q, one);

// ---- choosing the exact joint ----------------------------------------------
const openShaft = p => p.kind === 'C' && p.g === 'M' && !p.shutA && !p.shutB;
/** The clickable joints of a set of connectors: p = where the dot is drawn, a = the point that has to meet. */
export function sites(cons) {
  const out = []; const add = (c, p, a) => { const o = out.find(o => o.p.distanceToSquared(p) < 2); if (o) o.list.push({ c, a }); else out.push({ p, list: [{ c, a }] }); };
  for (const c of cons) {
    const q = c.prof, L = q.len, at = t => c.p.clone().addScaledVector(c.d, t);
    if (q.kind !== 'C') add(c, c.p.clone(), c.p);
    else if (q.stud) add(c, at(L), c.p);
    else if (q.g === 'F') { if (!q.shutA) add(c, at(0), at(0)); if (!q.shutB) add(c, at(L), at(L)); }
    else if (q.shutA && !q.shutB) add(c, at(L / 2), c.p);
    else if (L <= 30) add(c, at(L / 2), at(L / 2));
    else for (let t = 10; t < L; t += 20) add(c, at(t), at(t));
  }
  // shafts, balls and fingers: the dot sits inside the plastic, so it may be this far behind the surface
  for (const o of out) o.deep = o.list.every(({ c }) => !c.prof.stud && (c.prof.g === 'M' || c.prof.kind !== 'C')) ? 16 : 6;
  return out;
}
const okPair = new Map();
export function fitsWith(a, b) {
  if (a.g === b.g || a.kind !== b.kind || a.grp !== b.grp) return false;
  const M = a.g === 'M' ? a : b, F = M === a ? b : a, k = M.n * 1048576 + F.n;
  if (!okPair.has(k)) okPair.set(k, M.kind === 'C' ? offsets(M, F, true).length + offsets(M, F, false).length > 0 : M.kind === 'S' ? Math.abs(M.secs[0][1] - F.secs[0][1]) < 1 : M.kind === 'W' ? fits(M, F) : Math.abs(M.len - F.len) < 1.5);
  return okPair.get(k);
}
const DOWN = new THREE.Vector3(0, -1, 0), CUBE = [];
for (const [x, z] of [[0, 0], [1, 0], [2, 0], [3, 0], [0, 1], [0, 3]]) for (let y = 0; y < 4; y++) CUBE.push(new THREE.Quaternion().setFromEuler(new THREE.Euler(x * Math.PI / 2, 0, z * Math.PI / 2)).multiply(new THREE.Quaternion().setFromAxisAngle(DOWN, y * Math.PI / 2)));
/** Ways to put joint g (of a held part turned by rot, plus `spin` around the joint) onto joint w. ga, wa: the points that should meet. */
export function attach(g, ga, w, wa, rot, spin) {
  const out = [], M = g.prof.g === 'M' ? g : w, F = M === g ? w : g, cyl = g.prof.kind === 'C', dir = g.d.clone().applyQuaternion(rot);
  if (cyl && openShaft(M.prof) && F.prof.len <= 24) { const c = F.p.clone().addScaledVector(F.d, F.prof.len / 2); if (F === g) ga = c; else wa = c; }
  if (g.prof.kind === 'S') {       // a ball can sit at any angle: offer every quarter turn, nearest to how it is held first
    const base = new THREE.Quaternion().setFromAxisAngle(DOWN, spin).multiply(rot);
    return CUBE.map(c => { const q = c.clone().multiply(base); return { pos: w.p.clone().sub(g.p.clone().applyQuaternion(q)), q, score: 2 * Math.acos(Math.min(1, Math.abs(c.w))) }; }).sort((a, b) => a.score - b.score);
  }
  for (const same of [true, false]) {
    const s = same ? 1 : -1, to = w.d.clone().multiplyScalar(s), q = new THREE.Quaternion().setFromAxisAngle(w.d, spin).multiply(q1.setFromUnitVectors(dir, to)).multiply(rot).normalize(), gp = g.p.clone().applyQuaternion(q);
    for (const off of cyl ? offsets(M.prof, F.prof, same) : [0]) {
      const L = F.prof.len, d = M === g ? to : w.d, t = w.p.clone(); if (cyl) t.addScaledVector(d, M === g ? (same ? off : off - L) : (same ? -off : L - off));
      const pos = t.sub(gp), miss = ga.clone().applyQuaternion(q).add(pos).distanceTo(wa); out.push({ pos, q, score: miss + dir.angleTo(to) * 2 });
    }
  }
  return out.sort((a, b) => a.score - b.score);
}
/** The joint a set of bricks can turn on, and everything that turns with it. */
export function findJoint(S) {
  const inS = new Set(S.map(b => b.id)), lines = [];
  for (const b of S) for (const [id, l] of b.links) if (!inS.has(id)) for (const [c, o] of l) {
    const ball = c.prof.kind === 'S', k = jointKind(c, o), turns = ball || k === 'spin' || (c.prof.stud || o.prof.stud);
    let g = lines.find(g => ball ? g.ball && g.p.distanceTo(c.p) < 1 : !g.ball && Math.abs(g.d.dot(c.d)) > .999 && tmp.copy(c.p).sub(g.p).cross(g.d).length() < .8);
    if (!g) lines.push(g = { p: c.p.clone(), d: c.d.clone(), ball, by: new Map(), ok: true });
    g.ok &&= turns; g.by.set(id, (g.by.get(id) || 0) + 1);
  }
  let best = null;
  for (const g of lines) {
    if (!g.ok) continue; const stop = new Set();
    for (const [id, n] of g.by) { let all = 0; for (const b of S) all += b.links.get(id)?.length ?? 0; if (all === n) stop.add(id); }
    if (!stop.size) continue; const seen = new Set(inS), st = [...S]; let bad = false;
    while (st.length && !bad) { const b = st.pop(); if (b.part.info.cat === 'Baseplate') bad = true; for (const id of b.links.keys()) { if (stop.has(id)) { if (!inS.has(b.id)) bad = true; continue; } if (!seen.has(id)) { seen.add(id); st.push(bricks.get(id)); } } }
    if (!bad && (!best || seen.size < best.set.size)) best = { p: g.p, d: g.d, ball: g.ball, set: seen };
  }
  return best;
}

// ---- every joint that can be posed ------------------------------------------
const isPin = b => /\b(Pin|Axle|Bush)\b/.test(b.part.info.title) && !/^(Brick|Plate|Technic Brick|Constraction|Technic (Beam|Gear))/.test(b.part.info.title);
/** [{ key, p, d, ball, slide, sides: [Set of ids, smallest first; the last one stays put] }] */
export function allJoints() {
  const links = [], out = [];
  for (const a of bricks.values()) for (const [id, l] of a.links) if (id > a.id) for (const [c, o] of l) {
    if (c.prof.stud || o.prof.stud) continue; const ball = c.prof.kind === 'S'; if (!ball && jointKind(c, o) !== 'spin') continue;
    const d = c.d, t = q => q.p.clone().sub(c.p).dot(d), e = q => t(q) + q.prof.len * q.d.dot(d), r = q => q.prof.kind === 'C' ? [Math.min(t(q), e(q)), Math.max(t(q), e(q))] : [t(q), t(q)], [x, y] = [r(c), r(o)];
    links.push({ a: a.id, b: id, c, o, ball, d, p: ball ? c.p : c.p.clone().addScaledVector(d, (Math.max(x[0], y[0]) + Math.min(x[1], y[1])) / 2), slide: !ball && (openShaft(c.prof) || openShaft(o.prof)) });
  }
  const lines = [];
  for (const k of links) {
    let g = !k.ball && lines.find(g => !g.ball && Math.abs(g.d.dot(k.d)) > .9995 && tmp.copy(k.p).sub(g.p).cross(g.d).length() < .8);
    if (k.ball) g = lines.find(g => g.ball && g.p.distanceTo(k.p) < 1); if (!g) lines.push(g = { p: k.p, d: k.d, ball: k.ball, all: [] }); g.all.push(k);
  }
  const split = (cutLinks) => {
    const cut = new Map(), add = (x, y) => { if (!cut.has(x)) cut.set(x, new Set()); cut.get(x).add(y); }; for (const k of cutLinks) { add(k.c, k.o); add(k.o, k.c); }
    const seen = new Set(), comps = [];
    for (const s of new Set(cutLinks.flatMap(k => [k.a, k.b]))) {
      if (seen.has(s)) continue; const set = new Set([s]), st = [s]; seen.add(s);
      while (st.length) for (const [id, l] of bricks.get(st.pop()).links) if (!set.has(id) && l.some(([c, o]) => !cut.get(c)?.has(o))) { set.add(id); seen.add(id); st.push(id); }
      comps.push(set);
    }
    const real = comps.filter(c => ![...c].every(i => isPin(bricks.get(i)))); if (real.length < 2) return null;
    const base = c => [...c].some(i => bricks.get(i).part.info.cat === 'Baseplate'); real.sort((x, y) => base(x) - base(y) || x.size - y.size);
    for (const c of comps) if (!real.includes(c)) for (const i of c) real[real.length - 1].add(i);      // a loose pin stays with the part that stands still
    return real;
  };
  const push = (g, ks) => {
    const sides = split(ks); if (!sides) return false; const p = ks.reduce((v, k) => v.add(k.p), V()).divideScalar(ks.length);
    out.push({ key: ks.map(k => k.a + '-' + k.b).sort().join(), p, d: g.d.clone(), ball: !!g.ball, slide: ks.every(k => k.slide), sides, base: [...sides[sides.length - 1]].some(i => bricks.get(i).part.info.cat === 'Baseplate') }); return true;
  };
  for (const g of lines) {
    if (g.ball) { push(g, g.all); continue; }
    const at = k => k.p.clone().sub(g.p).dot(g.d), L = [...g.all].sort((x, y) => at(x) - at(y)), cl = [[L[0]]]; for (let i = 1; i < L.length; i++) at(L[i]) - at(L[i - 1]) > 24 ? cl.push([L[i]]) : cl[cl.length - 1].push(L[i]);
    let any = false; for (const c of cl) any = push(g, c) || any; if (!any && cl.length > 1) push(g, g.all);
  }
  return out;
}

// ---- LDraw text ----------------------------------------------------------
const f = v => { const s = (+v.toFixed(4)).toString(); return s === '-0' ? '0' : s; };
export function toLDR(name = 'Model', list = bricks.values()) {
  const o = ['0 ' + name, '0 Name: model.ldr', '0 Author: Brick Builder', ''];
  list = [...list]; let at = null; if (list.some(b => b.step)) list.sort((a, b) => (a.step ?? 1e6) - (b.step ?? 1e6)); else at = undefined;
  for (const b of list) { const e = b.m.elements; if (at !== undefined && at !== null && b.step !== at) o.push('0 STEP'); if (at !== undefined) at = b.step ?? 1e6; o.push(['1', b.col, f(e[12]), f(e[13]), f(e[14]), f(e[0]), f(e[4]), f(e[8]), f(e[1]), f(e[5]), f(e[9]), f(e[2]), f(e[6]), f(e[10]), b.part.id + '.dat'].join(' ')); }
  const own = new Set(), need = id => { if (custom.has(id) && !own.has(id)) { own.add(id); custom.get(id).uses.forEach(need); } }; for (const b of list) need(b.part.id);
  if (own.size) { o.unshift('0 FILE model.ldr'); for (const id of own) o.push('', `0 FILE ${id}.dat`, '0 ' + custom.get(id).title, ...custom.get(id).lines); }
  return o.join('\r\n') + '\r\n';
}
export function parseLDR(text) {
  const files = new Map(), title = new Map(); let cur = [], first = cur, name0 = '', fresh = false;
  for (const ln of text.split(/\r?\n/)) {
    const m = ln.match(/^\s*0\s+FILE\s+(.+?)\s*$/i);
    if (m) { const had = files.size, n = m[1].toLowerCase().replace(/\s+/g, ' ').replace(/\\/g, '/'); cur = []; if (!files.has(n)) files.set(n, cur); name0 = n; fresh = true; if (!had) first = cur; continue; }
    if (fresh && /^\s*0\s/.test(ln)) { title.set(name0, ln.trim().slice(1).trim()); fresh = false; }
    if (/^\s*[1-4]\s/.test(ln)) cur.push(ln.trim()); else if (/^\s*0\s+(ROT)?STEP\b/i.test(ln)) cur.push('STEP'); else if (/^\s*0\s+BFC\b/.test(ln)) cur.push(ln.trim());
  }
  const out = [], missing = new Map(), kinds = new Map(), made = new Map(); let step = 1, stepped = false;
  // What a name stands for: 'part' (ours), 'prim' (a drawing primitive), 'shape' (a file with nothing but raw shapes), 'model' (a file with parts in it), or null.
  // Files can carry copies of library parts: those come from our own library instead.
  const kind = n => {
    if (kinds.has(n)) return kinds.get(n); const dat = n.endsWith('.dat'), own = files.get(n); kinds.set(n, null); let k = null;
    if (primOf(n) >= 0) k = 'prim'; else if ((dat || !own) && resolveId(n)) k = 'part';
    else if (own) { const l = own.filter(x => x[0] === '1').map(x => kind(refName(x))); k = l.some(x => x === 'part' || x === 'model') || !dat && (l.some(x => !x) || !own.some(x => /^[134]/.test(x))) ? 'model' : own.some(x => /^[134]/.test(x)) ? 'shape' : null; }
    kinds.set(n, k); return k;
  };
  const shape = n => { if (!made.has(n)) made.set(n, keep(files.get(n), title.get(n)?.replace(/^~/, '') || 'Bentuk khusus')); return made.get(n); };
  // A shape's lines, with files it refers to renamed to the id they get here
  function keep(lines, t) { const uses = []; return addCustom(t, lines.filter(x => x !== 'STEP').map(x => { if (x[0] !== '1') return x; const n = refName(x), k = kind(n); if (k !== 'shape') return x; const id = shape(n); uses.push(id); return x.split(/\s+/).slice(0, 14).join(' ') + ` ${id}.dat`; }), uses); }
  const raw = ln => /^[234]/.test(ln) || ln[0] === '1' && kind(refName(ln)) === 'prim';
  (function walk(lines, M, col, depth, name) {
    if (depth > 12) return;
    if (lines.some(l => l[0] !== '2' && raw(l))) {      // hoses, strings and the like, drawn straight into the model
      const key = '*' + name; if (!made.has(key)) made.set(key, keep(lines.filter(l => raw(l) || l.startsWith('0 BFC')), 'Bentuk khusus')); if (Math.abs(M.determinant()) > 1e-3) out.push({ id: made.get(key), col, m: M.clone(), step });
    }
    for (const ln of lines) {
      if (ln === 'STEP') { if (out.length && out[out.length - 1].step === step) { step++; stepped = true; } continue; }
      if (ln[0] !== '1' || raw(ln)) continue;
      const s = ln.split(/\s+/), v = s.slice(2, 14).map(Number), n = refName(ln); if (v.length < 12 || v.some(x => !Number.isFinite(x))) continue;
      const m = new THREE.Matrix4().set(v[3], v[4], v[5], v[0], v[6], v[7], v[8], v[1], v[9], v[10], v[11], v[2], 0, 0, 0, 1).premultiply(M), c = +s[1] === 16 ? col : +s[1], k = kind(n);
      if (k === 'model') { walk(files.get(n), m, c, depth + 1, n); continue; }
      const id = k === 'part' ? resolveId(n) : k === 'shape' ? shape(n) : null;
      if (!id || Math.abs(m.determinant()) < 1e-3) { missing.set(n, (missing.get(n) || 0) + 1); continue; }
      out.push({ id, col: c, m, step });
    }
  })(first, new THREE.Matrix4(), 4, 0, '');
  if (!stepped) for (const x of out) x.step = undefined;
  return { list: out, missing };
}
export async function realize(list, onProgress) {
  const ids = [...new Set(list.map(x => x.id))]; let n = 0;
  for (const id of ids) { await getPart(id); onProgress?.(++n, ids.length); if (n % 6 === 0) await new Promise(r => setTimeout(r)); }
  return list.map(x => makeBrick(partNow(x.id), lib.colors.has(x.col) ? x.col : 7, x.m, undefined, x.step));
}

// ---- building order --------------------------------------------------------
/** Give every brick a step number: bottom up, always onto something already there, a few at a time. */
export function autoSteps(list, max = 5) {
  const steps = new Map(), placed = new Set(), left = new Set(list); let n = 0, now = [], level = null;
  const own = list.filter(b => b.step); for (const b of own) { steps.set(b.id, b.step); n = Math.max(n, b.step); placed.add(b.id); left.delete(b); }
  const key = b => -b.box.max.y * 1000 + b.box.min.z + b.box.min.x / 100;
  while (left.size) {
    let best = null, bk = Infinity;
    for (const b of left) { let k = key(b); if (placed.size && ![...b.links.keys()].some(i => placed.has(i))) k += 1e7; if (k < bk) { bk = k; best = b; } }
    const y = Math.round(best.box.max.y);
    if (!now.length || now.length >= max || Math.abs(y - level) > 9) { n++; now = []; level = y; }
    now.push(best); steps.set(best.id, n); placed.add(best.id); left.delete(best);
  }
  return steps;
}
