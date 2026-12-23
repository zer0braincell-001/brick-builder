// Works out what turns when the motor runs: which bricks move as one body, which shafts
// spin, how gears pass the motion on, and whether anything is jammed.
import * as THREE from 'three';
import { jointKind, isMotor } from './library.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const dot = (a, b) => a.dot(b);
const sameLine = (p, d, q, e) => Math.abs(d.dot(e)) > .999 && V().subVectors(q, p).cross(d).length() < 1.2;

/** A placed gear: centre c, axis d, and the two directions its tooth angle is measured from. */
export function placeGear(part, m) {
  const g = part.gear; if (!g) return null;
  return { ...g, c: g.c.clone().applyMatrix4(m), d: V(0, 0, 1).transformDirection(m), e1: V(1, 0, 0).transformDirection(m), e2: V(0, 1, 0).transformDirection(m) };
}
/** If two placed gears mesh: k = speed of b (about its own axis) per unit speed of a; u,w = contact directions seen from a and b. */
export function meshing(a, b) {
  if (!a || !b) return null;
  const w = V().subVectors(b.c, a.c), par = Math.abs(dot(a.d, b.d));
  if (a.worm || b.worm) {
    if (a.worm && b.worm || par > .02) return null;
    const W = a.worm ? a : b, G = W === a ? b : a, x = V().subVectors(W.c, G.c), n = V().crossVectors(W.d, G.d).normalize(), h = dot(x, n);
    if (Math.abs(Math.abs(h) - G.r - 10) > 2.5 || Math.abs(dot(x, G.d)) > 8 || Math.abs(dot(x, W.d)) > W.half + 2) return null;
    const u = n.multiplyScalar(Math.sign(h)), k = -1.25 * dot(W.d, V().crossVectors(G.d, u)) / G.r;     // gear speed per worm speed
    return a.worm ? { k, worm: 'a' } : { k: 1 / k, worm: 'b' };
  }
  if (par > .999) {
    const ax = dot(w, a.d); if (Math.abs(ax) > 16) return null;
    w.addScaledVector(a.d, -ax); const L = w.length(); if (Math.abs(L - a.r - b.r) > 1.7) return null;
    const u = w.divideScalar(L), v = u.clone().negate();
    return { k: dot(V().crossVectors(a.d, u), V().crossVectors(b.d, v)) * a.r / b.r, u, w: v };
  }
  if (par < .02 && a.bevel && b.bevel) {
    const p = dot(w, a.d), q = dot(w, b.d), o = V().crossVectors(a.d, b.d);
    if (Math.abs(dot(w, o)) > 1.6 || Math.abs(Math.abs(p) - b.r - 5) > 4 || Math.abs(Math.abs(q) - a.r - 5) > 4) return null;
    const s1 = Math.sign(p), s2 = Math.sign(q);
    return { k: s2 / s1 * a.r / b.r, u: b.d.clone().multiplyScalar(s2), w: a.d.clone().multiplyScalar(-s1) };
  }
  return null;
}
const wrap = x => x - 2 * Math.PI * Math.round(x / (2 * Math.PI));
const at = (g, u) => Math.atan2(dot(u, g.e2), dot(u, g.e1));

/** list: placed bricks (with .links). Returns { error, bad } or a motion plan. */
export function plan(list) {
  const by = new Map(list.map(b => [b.id, b])), up = new Map(list.map(b => [b.id, b.id]));
  const find = i => { while (up.get(i) !== i) { up.set(i, up.get(up.get(i))); i = up.get(i); } return i; };
  const join = (a, b) => { a = find(a); b = find(b); if (a === b) return false; up.set(a, b); return true; };
  const joints = [], drives = [], motors = list.filter(b => isMotor(b.part));
  if (!motors.length) return { error: 'none' };
  for (const a of list) for (const [id, l] of a.links) {
    if (id < a.id || !by.has(id)) continue; const b = by.get(id); let fixed = false; const spins = [];
    for (const [ca, cb] of l) {
      const k = jointKind(ca, cb), motor = isMotor(a.part) ? a : isMotor(b.part) ? b : null;
      if (k === 'lock' && motor) { drives.push({ motor, shaft: motor === a ? b : a, p: ca.p, d: (motor === a ? ca : cb).d }); spins.push(ca); }
      else if (k === 'spin') spins.push(ca); else fixed = true;
    }
    if (fixed) join(a.id, id); else if (spins.length) for (const c of spins) joints.push({ a: a.id, b: id, p: c.p, d: c.d });
  }
  if (!drives.length) return { error: 'idle', bad: motors };
  // Two bodies held on two different lines cannot turn against each other: treat them as one.
  let pairs;
  for (let again = true; again;) {
    again = false; pairs = new Map(); const on = new Map();
    const note = (x, y, p, d) => {
      if (x === y) return; const k = x < y ? x + '|' + y : y + '|' + x, o = pairs.get(k);
      if (!o) pairs.set(k, { x, y, p, d }); else if (!sameLine(o.p, o.d, p, d) && join(x, y)) again = true;
    };
    for (const j of joints) {
      const x = find(j.a), y = find(j.b); if (x === y) continue; note(x, y, j.p, j.d);
      for (const [s, o] of [[x, y], [y, x]]) {
        if (!on.has(s)) on.set(s, []); const L = on.get(s); let g = L.find(g => sameLine(g.p, g.d, j.p, j.d));
        if (!g) L.push(g = { p: j.p, d: j.d, set: new Set() }); g.set.add(o);
      }
      if (again) break;
    }
    if (!again) for (const L of on.values()) for (const g of L) { const m = [...g.set]; for (let i = 0; i < m.length && !again; i++) for (let k = i + 1; k < m.length && !again; k++) note(m[i], m[k], g.p, g.d); if (again) break; }
  }
  const frame = find(drives[0].motor.id), bodies = new Map();
  for (const b of list) { const r = find(b.id); if (!bodies.has(r)) bodies.set(r, { id: r, bricks: [], w: 0, ph: 0, kind: 'free' }); bodies.get(r).bricks.push(b); }
  for (const d of drives) if (find(d.shaft.id) === find(d.motor.id)) return { error: 'locked', bad: [d.shaft] };
  bodies.get(frame).kind = 'frame';
  // spread out from the frame: shafts that spin in it, then things carried by those shafts
  const nb = new Map(); for (const e of pairs.values()) for (const [s, o] of [[e.x, e.y], [e.y, e.x]]) { if (!nb.has(s)) nb.set(s, []); nb.get(s).push({ o, p: e.p, d: e.d }); }
  const queue = [frame];
  while (queue.length) {
    const s = bodies.get(queue.shift());
    for (const e of nb.get(s.id) ?? []) {
      const t = bodies.get(e.o); if (t.kind !== 'free') continue;
      if (s.kind === 'frame' || s.kind === 'rotor' && sameLine(s.p, s.d, e.p, e.d)) { Object.assign(t, { kind: 'rotor', p: e.p.clone(), d: e.d.clone(), host: s.kind === 'rotor' ? s : null }); }
      else Object.assign(t, { kind: t.bricks.every(b => /\b(Pin|Axle|Bush)\b/.test(b.part.info.title)) ? 'rides' : 'hangs', p: e.p.clone(), host: s });
      queue.push(t.id);
    }
  }
  const gears = []; for (const b of list) { const g = placeGear(b.part, b.m); if (g) { g.b = b; g.body = bodies.get(find(b.id)); gears.push(g); } }
  const mesh = []; for (let i = 0; i < gears.length; i++) for (let j = i + 1; j < gears.length; j++) if (gears[i].body !== gears[j].body) { const k = meshing(gears[i], gears[j]); if (k) mesh.push([gears[i], gears[j], k]); }
  const live = [], set = (t, w, from) => {
    if (t.done) return Math.abs(t.w - w) < 1e-3 * Math.max(1, Math.abs(w)); t.w = w; t.done = true; live.push(t); return true;
  };
  for (const d of drives) { const t = bodies.get(find(d.shaft.id)); if (t.kind !== 'rotor') return { error: 'locked', bad: [d.shaft] }; if (!set(t, Math.sign(dot(t.d, d.d)) || 1)) return { error: 'clash', bad: t.bricks }; }
  for (let i = 0; i < live.length; i++) {
    const s = live[i];
    for (const [a, b, k] of mesh) {
      const A = a.body === s ? a : b.body === s ? b : null; if (!A) continue; const B = A === a ? b : a, t = B.body, r = A === a ? k.k : 1 / k.k;
      if (k.worm && (k.worm === 'a' ? a : b) !== A) return { error: 'worm', bad: [A.b, B.b] };
      if (t.kind !== 'rotor') return { error: 'locked', bad: [B.b] };
      const sa = Math.sign(dot(A.d, s.d)), sb = Math.sign(dot(B.d, t.d)), w = s.w * sa * r * sb;
      if (!t.done && !k.worm) {       // turn the driven gear a touch so its teeth fall into the gaps
        const u = A === a ? k.u : k.w, v = A === a ? k.w : k.u, sg = Math.sign(r);
        const P = A.n * (at(A, u) - A.tooth - s.ph * sa) - sg * B.n * (at(B, v) - B.tooth); t.ph = wrap(sg * wrap(Math.PI - P)) / B.n * sb;
      }
      if (!set(t, w)) return { error: 'clash', bad: [A.b, B.b] };
    }
  }
  for (const t of bodies.values()) if (t.kind === 'rotor' && !t.done && t.host?.done) { t.w = t.host.w * Math.sign(dot(t.d, t.host.d)); t.ph = 0; t.done = true; }
  // a part tied to both a moving shaft and the frame, off-axis, is a crank: not modelled
  for (const e of pairs.values()) {
    const x = bodies.get(e.x), y = bodies.get(e.y);
    for (const [s, t] of [[x, y], [y, x]]) if (s.kind === 'rotor' && s.w && !sameLine(s.p, s.d, e.p, e.d) && t.kind === 'rotor') return { error: 'crank', bad: [...s.bricks, ...t.bricks].slice(0, 8) };
  }
  // wheels on the floor: drive the whole model
  const near = new Set([frame]), st = [frame]; while (st.length) for (const e of nb.get(st.pop()) ?? []) if (!near.has(e.o)) { near.add(e.o); st.push(e.o); }
  const mine = list.filter(b => near.has(find(b.id))); let go = null;
  if (!mine.some(b => b.part.info.cat === 'Baseplate')) {
    const low = Math.max(...mine.map(b => b.box.max.y)), wheels = [];
    for (const b of mine) { const t = bodies.get(find(b.id)); if (b.part.rim && t.kind === 'rotor' && Math.abs(t.d.y) < .02 && b.box.max.y > low - 1.5) wheels.push({ b, t, r: b.box.max.y - t.p.y }); }
    const v = V(0, 0, 0); let n = 0; for (const w of wheels) if (w.t.w) { v.addScaledVector(V().crossVectors(w.t.d, V(0, w.r, 0)), -w.t.w); n++; }
    if (n && v.length() > .01) { go = v.divideScalar(n); for (const w of wheels) if (!w.t.done) { w.t.w = -dot(go, V().crossVectors(w.t.d, V(0, 1, 0))) / w.r; w.t.done = true; } }
  }
  const moving = [...bodies.values()].filter(t => t.w || ((t.kind === 'hangs' || t.kind === 'rides') && t.host));
  return { bodies: [...bodies.values()].filter(t => near.has(t.id)), moving, go, meshes: mesh.length, mine, speeds: live.map(t => Math.abs(t.w)) };
}
/** Where each body has moved to once the motor has turned by `a` radians. ease: 0..1, blends in the tooth alignment. */
export function pose(P, a, ease = 1, travel = 0) {
  const base = new THREE.Matrix4(); if (P.go) base.makeTranslation(P.go.x * travel, 0, P.go.z * travel);
  const out = new Map(), T = p => new THREE.Matrix4().makeTranslation(p.x, p.y, p.z);
  const get = t => {
    if (out.has(t)) return out.get(t); let m;
    if (t.kind === 'rotor') m = T(t.p).multiply(new THREE.Matrix4().makeRotationAxis(t.d, t.w * a + t.ph * ease)).multiply(T(t.p.clone().negate()));
    else if (t.kind === 'rides') m = get(t.host).clone();
    else if (t.kind === 'hangs') { const q = t.p.clone().applyMatrix4(get(t.host)).sub(t.p); m = T(q); }
    else m = new THREE.Matrix4();
    out.set(t, m); return m;
  };
  P.bodies.forEach(get); if (P.go) for (const [t, m] of out) out.set(t, base.clone().multiply(m));
  return out;
}
