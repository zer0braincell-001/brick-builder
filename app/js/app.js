import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { lib, loadCatalog, getPart, partNow, bvhOf } from './library.js';
import * as W from './world.js';
import { plan, pose as poseAt } from './motion.js';
import { searchSets, setFiles, fileKey, OMR_MEDIA } from './omrsearch.js';
import { OMR_RELAY } from './config.js';
import { viewOf, geoAt, onLighter } from './lod.js';

const $ = id => document.getElementById(id), view = $('view'), bricks = W.bricks;
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const nice = p => p.title.replace(/\s+/g, ' ');
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

// ======================= renderer =======================
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
view.append(renderer.domElement);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(32, 1, 10, 20000);
const world = new THREE.Group(); world.rotation.x = Math.PI; scene.add(world); world.updateMatrixWorld();   // LDraw has Y down
const controls = new OrbitControls(camera, renderer.domElement);
Object.assign(controls, { enableDamping: false, maxPolarAngle: Math.PI * .93, minDistance: 60, maxDistance: 9000, screenSpacePanning: false, mouseButtons: { LEFT: THREE.MOUSE.PAN, MIDDLE: null, RIGHT: THREE.MOUSE.ROTATE } });   // left slides along the floor, right turns, middle (below) goes up and down
controls.addEventListener('change', () => { glide(); draw(); });
function lights(s, r, shadow) {
  const pm = new THREE.PMREMGenerator(r); s.environment = pm.fromScene(new RoomEnvironment(), .04).texture; s.environmentIntensity = .56; pm.dispose();
  const d = new THREE.DirectionalLight(0xfff6e8, 2.3); d.position.set(-420, 900, 520); s.add(d, d.target);
  if (shadow) { d.castShadow = true; d.shadow.mapSize.set(2048, 2048); d.shadow.bias = -.0006; d.shadow.normalBias = 1.2; d.shadow.radius = 4; }
  return d;
}
const sun = lights(scene, renderer, true);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000), new THREE.ShadowMaterial({ opacity: .2 }));
floor.rotation.x = -Math.PI / 2; floor.position.y = -.4; floor.receiveShadow = true; scene.add(floor);
const grid = new THREE.GridHelper(1600, 80, 0x888888, 0x888888); grid.material.transparent = true; grid.material.opacity = .16; grid.position.y = -.2; scene.add(grid);
function theme() { scene.background = new THREE.Color(getComputedStyle(document.body).backgroundColor); draw(); }
new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', theme);
let dirty = false;
function draw() { if (!dirty) { dirty = true; requestAnimationFrame(t => { dirty = false; pace(t); render(); }); } }
// While the camera moves, a slow graphics card gets less to draw: 1 = fewer lines and lighter shapes, 2 = no lines and a coarser picture too.
// It is judged by the time between frames, and a full picture follows as soon as the camera rests.
const RATIO = Math.min(devicePixelRatio, 2); let rough = 0, gliding = false, restT, lastT = 0, slow = 0, quick = 0;
function glide() { if (!gliding) { gliding = true; lastT = quick = 0; } clearTimeout(restT); restT = setTimeout(() => { gliding = false; draw(); }, rough ? 300 : 170); }
function pace(t) {
  if (!gliding && !sim) { lastT = 0; return; } const d = t - lastT, first = !lastT; lastT = t; if (first) return;
  if (d > 30) { quick = 0; slow += d > 90 ? 3 : 1; if (slow > 2 && rough < 2) { rough++; slow = 0; } } else { slow = 0; if (d < 20 && ++quick > 240 && rough) { rough--; quick = 0; } }
}
let held = false, shade = true;      // shadows are only worked out again after something moved
function render() {
  const h = !!ghost && hold.visible && !heavy(); if (h || held) shade = true; held = h;      // the held part's own shadow, where that is cheap
  const low = gliding || sim ? rough : 0, ratio = low > 1 ? Math.min(1, RATIO * .67) : RATIO; if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  fill3D(low, ratio); if (shade) { renderer.shadowMap.needsUpdate = true; for (const p of pools.values()) p.cast.visible = p.casts && p.list.length > 0; }
  renderer.render(scene, camera); if (shade) { shade = false; for (const p of pools.values()) p.cast.visible = false; }
}
new ResizeObserver(() => { const w = view.clientWidth, h = view.clientHeight; if (!w || !h) return; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); draw(); }).observe(view);

// ======================= materials =======================
const finishOf = c => c.alpha < 1 ? 'trans' : c.finish || 'solid';
const LOOK = { solid: { roughness: .5 }, trans: { roughness: .12, transparent: true, opacity: .52, depthWrite: false }, metal: { roughness: .34, metalness: .72 }, chrome: { roughness: .1, metalness: 1 }, rubber: { roughness: .85 } };
function material(fin, extra) {
  const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, ...LOOK[fin], ...extra });
  m.onBeforeCompile = s => {   // areas with their own fixed colour ignore the chosen one
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 fix;varying vec4 vFix;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFix=fix;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vFix;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb=mix(diffuseColor.rgb,vFix.rgb,vFix.a);');
  };
  return m;
}
const mats = Object.fromEntries(Object.keys(LOOK).map(k => [k, material(k)])), flat = Object.fromEntries(Object.keys(LOOK).map(k => [k, material(k, { flatShading: true })]));
const lineMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  vertexShader: 'attribute mat4 iMat;attribute vec3 iCol;varying vec3 vC;varying float vA;void main(){vec4 p=modelViewMatrix*iMat*vec4(position,1.);vC=iCol;vA=clamp(1100./-p.z,.12,.75);gl_Position=projectionMatrix*p;}',
  fragmentShader: 'varying vec3 vC;varying float vA;void main(){gl_FragColor=vec4(vC,vA);\n#include <colorspace_fragment>\n}'
});

// ======================= instanced drawing =======================
// One pool per part and finish. Its bricks are dealt out over four levels of detail by their size on screen; the ones out of view are left out.
const pools = new Map(), GROW = n => Math.max(8, 2 ** Math.ceil(Math.log2(n)));
const still = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
class Pool {
  constructor(part, fin) {
    this.part = part; this.fin = fin; this.list = []; this.rev = 0; this.view = viewOf(part); this.at = [null, null, null, null]; this.casts = fin !== 'trans';
    this.c0 = part.box.getCenter(new THREE.Vector3()); this.r = part.box.getSize(new THREE.Vector3()).length() / 2; this.castFor(8);
  }
  castFor(cap) {      // all bricks, for the shadows only
    if (this.cast) { world.remove(this.cast); this.cast.dispose(); } const m = this.cast = new THREE.InstancedMesh(geoAt(this.view, 2), still, cap); this.castRev = -1; m.cap = cap;
    m.frustumCulled = false; m.castShadow = true; m.visible = false; m.onBeforeShadow = () => { m.count = this.list.length; }; m.onBeforeRender = () => { m.count = 0; }; world.add(m);
  }
  level(l, n) {
    const old = this.at[l]; if (old && old.cap >= n) return old; const cap = GROW(n), v = this.view, mesh = new THREE.InstancedMesh(geoAt(v, l), (l > 1 ? flat : mats)[this.fin], cap);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); mesh.frustumCulled = false; mesh.receiveShadow = true; if (this.fin === 'trans') mesh.renderOrder = 2; world.add(mesh);
    const o = this.at[l] = { cap, mesh, lines: null, ecol: null, sig: NaN, rev: -1, n: 0 };
    if (v.cut[l]) {
      const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', v.edge); o.ecol = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      g.setAttribute('iMat', mesh.instanceMatrix); g.setAttribute('iCol', o.ecol); g.setDrawRange(0, v.cut[l]); o.lines = new THREE.LineSegments(g, lineMat); o.lines.frustumCulled = false; o.lines.renderOrder = 1; world.add(o.lines);
    }
    if (old) { world.remove(old.mesh); old.mesh.dispose(); if (old.lines) { world.remove(old.lines); for (const k of ['iMat', 'iCol', 'position']) old.lines.geometry.deleteAttribute(k); old.lines.geometry.dispose(); } } return o;
  }
  add(b) { b.slot = this.list.push(b) - 1; b.pool = this; moveTo(b); }
  remove(b) { const last = this.list.pop(); if (last !== b) { this.list[b.slot] = last; last.slot = b.slot; } this.rev++; shade = true; }
}
/** Draw a brick away from where it belongs: M is applied on top of its own place. Without M it goes back. */
function moveTo(b, M) {
  const v = b.seen ??= { m: new THREE.Matrix4(), x: 0, y: 0, z: 0 }; if (M) v.m.multiplyMatrices(M, b.m); else v.m.copy(b.m);
  tmpC.copy(b.pool.c0).applyMatrix4(v.m); v.x = tmpC.x; v.y = -tmpC.y; v.z = -tmpC.z; b.pool.rev++; shade = true;
}
const tmpC = new THREE.Vector3(), fr = new THREE.Frustum(), vp = new THREE.Matrix4(), lv = [], cnt = [0, 0, 0, 0], sig = [0, 0, 0, 0];
function fill3D(low, ratio) {
  camera.updateMatrixWorld(); fr.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const P = fr.planes, E = camera.matrixWorldInverse.elements, K = view.clientHeight * ratio / Math.tan(camera.fov * Math.PI / 360) / 2;
  for (const p of pools.values()) {
    const L = p.list, r = p.r, e = p.view.err; cnt.fill(0); sig.fill(7);
    for (let i = 0; i < L.length; i++) {
      const { x, y, z } = L[i].seen; let l = 0; lv[i] = -1;
      while (l < 5 && P[l].normal.x * x + P[l].normal.y * y + P[l].normal.z * z + P[l].constant > -r) l++; if (l < 5) continue;
      const s = K / Math.max(1, -(E[2] * x + E[6] * y + E[10] * z + E[14]) - r); if (r * s < .6) continue;      // pixels per unit, at its nearest
      l = 0; while (l < 3 && e[l + 1] * s < 1.1 + low * .9) l++; lv[i] = l; cnt[l]++; sig[l] = Math.imul(sig[l], 31) + i | 0;
    }
    for (let l = 0; l < 4; l++) {
      let o = p.at[l]; const n = cnt[l]; if (!n) { if (o) { o.mesh.visible = false; if (o.lines) o.lines.visible = false; } continue; }
      o = p.level(l, n); if (o.sig !== sig[l] || o.rev !== p.rev || o.n !== n) {
        o.sig = sig[l]; o.rev = p.rev; o.n = n; let j = 0; const A = o.mesh.instanceMatrix, C = o.mesh.instanceColor;
        for (let i = 0; i < L.length; i++) if (lv[i] === l) { const b = L[i], c = lib.colors.get(b.col); A.array.set(b.seen.m.elements, j * 16); C.setXYZ(j, c.rgb.r, c.rgb.g, c.rgb.b); o.ecol?.setXYZ(j, c.edge.r, c.edge.g, c.edge.b); j++; }
        for (const a of [A, C, o.ecol]) if (a) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; } o.mesh.count = n; if (o.lines) o.lines.geometry.instanceCount = n;
      }
      o.mesh.geometry = geoAt(p.view, l); o.mesh.visible = true; if (o.lines) o.lines.visible = low < 2;
    }
    if (shade && p.casts && p.castRev !== p.rev) {
      if (p.cast.cap < L.length) p.castFor(GROW(L.length)); const A = p.cast.instanceMatrix; for (let i = 0; i < L.length; i++) A.array.set(L[i].seen.m.elements, i * 16); A.needsUpdate = true; p.castRev = p.rev;
    }
    if (shade) p.cast.geometry = geoAt(p.view, 2);
  }
}
onLighter(() => draw());
const heavy = () => bricks.size > 500;
function show(b) {
  const fin = finishOf(lib.colors.get(b.col)), k = b.part.id + '|' + fin;
  if (!pools.has(k)) pools.set(k, new Pool(b.part, fin)); pools.get(k).add(b);
}
const hide = b => b.pool.remove(b);
const put = b => { W.addBrick(b); show(b); }, take = b => { W.removeBrick(b); hide(b); };

// ======================= edits and history =======================
const spec = b => ({ id: b.id, pid: b.part.id, col: b.col, m: b.m.clone(), step: b.step });
let undo = [], redo = [], sel = new Set(), ghost = null, color = 4, painting = false, solid = true, curPart = null;
function apply(del, add) {
  stopSim();
  for (const s of del) { const b = bricks.get(s.id); if (b) take(b); sel.delete(s.id); }
  for (const s of add) put(W.makeBrick(partNow(s.pid), s.col, s.m, s.id, s.step));
}
function edit(del, add, keepSel) {
  apply(del, add); undo.push([del, add]); if (undo.length > 400) undo.shift(); redo = [];
  if (keepSel) sel = new Set(add.map(s => s.id)); changed();
}
function step(from, to, back) {
  drop(); const e = from.pop(); if (!e) return; to.push(e);
  if (back) apply(e[1], e[0]); else apply(e[0], e[1]); changed();
}
let saveT;
function changed() {
  if (guide) return;
  $('undo').disabled = !undo.length; $('redo').disabled = !redo.length;
  const lo = loose(), n = [...bricks.values()].filter(b => !isBase(b)).length;
  $('stat').textContent = `${n} part` + (lo.length ? `, ${lo.length} belum tersambung` : n > 1 ? ', semua tersambung' : '');
  fitSun(); outline(); actions(); draw(); if (pose) poseSync();
  clearTimeout(saveT); saveT = setTimeout(saveNow, 400);
}
function saveNow() { clearTimeout(saveT); if (saveT && !guide) store.set('bata.model', W.toLDR('Autosave')); saveT = 0; }
addEventListener('pagehide', saveNow);
const loose = () => W.loose().filter(b => b.part.cons.length);   // parts without connection data can't be judged
const isBase = b => b.part.info.cat === 'Baseplate';
const bounds = (list = bricks.values()) => { const x = new THREE.Box3(); for (const b of list) x.union(b.box); return x; };
function fitSun(given) {
  const x = given ?? bounds(), c = new THREE.Vector3(), s = sun.shadow.camera; let r = 200;
  if (!x.isEmpty()) { x.getCenter(c); r = x.getSize(new THREE.Vector3()).length() / 2 + 90; }
  sun.target.position.set(c.x, -c.y, -c.z); sun.position.copy(sun.target.position).add(new THREE.Vector3(-.4, .86, .5).normalize().multiplyScalar(r * 2));
  sun.shadow.normalBias = Math.max(.6, r / 500); s.left = s.bottom = -r; s.right = s.top = r; s.near = r * .5; s.far = r * 4; s.updateProjectionMatrix(); shade = true;
}
function frame(all, given) {
  const list = given ?? [...bricks.values()], x = bounds(all || list.every(isBase) ? list : list.filter(b => !isBase(b)));
  if (x.isEmpty()) x.set(new THREE.Vector3(-160, -40, -160), new THREE.Vector3(160, 0, 160));
  const c = x.getCenter(new THREE.Vector3()), r = x.getSize(new THREE.Vector3()).length() / (list.every(isBase) ? 3 : 2), fov = Math.min(1, camera.aspect) * camera.fov * Math.PI / 360;
  controls.target.set(c.x, -c.y, -c.z); camera.position.copy(controls.target).add(new THREE.Vector3(.62, .56, .86).normalize().multiplyScalar(r / Math.sin(fov) * 1.12)); controls.update(); draw();
}

// ======================= outlines =======================
const marks = new THREE.Group(); world.add(marks);
const topLine = (c, top = true) => { const m = lineMat.clone(); m.depthTest = !top; m.fragmentShader = 'varying vec3 vC;void main(){gl_FragColor=vec4(vC,1.);\n#include <colorspace_fragment>\n}'; m.userData.c = new THREE.Color(c); return m; };
const markMat = c => [topLine(c), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: .28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, side: THREE.DoubleSide })];
const SEL = markMat(0x0a62d0), NEW = [topLine(0x0a62d0, false), null], WARN = markMat(0xd3120f);
const edgeGeo = part => part.eGeo ??= new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(part.edges, 3));
/** Draw a lot of bricks as outlines, with a see-through fill if asked: one draw per kind of part. */
function glow(group, list, [line, fill], order = 5) {
  const kinds = new Map(); for (const b of list) { if (!kinds.has(b.part)) kinds.set(b.part, []); kinds.get(b.part).push(b); }
  for (const [part, l] of kinds) {
    const v = viewOf(part), e = list.length > 400 ? 1 : 0, g = new THREE.InstancedBufferGeometry(), M = new THREE.InstancedBufferAttribute(new Float32Array(l.length * 16), 16), C = new THREE.InstancedBufferAttribute(new Float32Array(l.length * 3), 3), c = line.userData.c;
    l.forEach((b, i) => { M.array.set(b.m.elements, i * 16); C.setXYZ(i, c.r, c.g, c.b); }); g.setAttribute('position', v.edge); g.setAttribute('iMat', M); g.setAttribute('iCol', C); g.instanceCount = l.length; g.setDrawRange(0, v.cut[e]);
    const all = [new THREE.LineSegments(g, line)]; if (fill) { const f = new THREE.InstancedMesh(geoAt(v, e), fill, l.length); f.instanceMatrix = M; all.unshift(f); } for (const o of all) { o.renderOrder = order; o.frustumCulled = o.matrixAutoUpdate = false; group.add(o); }
  }
}
function unglow(group) { for (const o of [...group.children]) { if (o.isInstancedMesh) o.dispose(); else if (o.geometry.isInstancedBufferGeometry) o.geometry.dispose(); } group.clear(); }
function outline(warn, look = SEL) {
  unglow(marks); const l = []; for (const id of sel) if (bricks.has(id)) l.push(bricks.get(id)); else sel.delete(id);
  glow(marks, l, look); if (warn) glow(marks, warn, WARN);
}

// ======================= held parts =======================
const hold = new THREE.Group(); hold.matrixAutoUpdate = false; world.add(hold);
let last = null, alt = 0;
function grab(items, from) {     // items: [{part, col, m}] in world space; from: specs to put back if cancelled
  stopSim(); drop(); const first = items[0].m, o = new THREE.Vector3().setFromMatrixPosition(first), inv = new THREE.Matrix4().makeTranslation(-o.x, -o.y, -o.z);
  const its = items.map(i => ({ part: i.part, col: i.col, m: inv.clone().multiply(i.m) })), box = new THREE.Box3();
  for (const i of its) box.union(i.part.box.clone().applyMatrix4(i.m));
  ghost = { items: its, box, cons: its.flatMap(i => W.worldCons(i.part, i.m)), rot: new THREE.Quaternion(), from, at: null };
  if (from) { for (const s of from) take(bricks.get(s.id)); }
  sel.clear(); skin(); findPorts(); outline(); actions(); hold.visible = false;
  if (last) aim(last); else { const r = view.getBoundingClientRect(); aim({ x: r.left + r.width / 2, y: r.top + r.height * .45 }); }
}
function skin() {
  hold.clear(); ghost.lines = new THREE.LineBasicMaterial({ color: 0x0a62d0 });
  for (const i of ghost.items) {
    const c = lib.colors.get(i.col), a = new THREE.Mesh(viewOf(i.part).geo[0], material(finishOf(c), { color: c.rgb })), e = new THREE.LineSegments(edgeGeo(i.part), ghost.lines);
    for (const x of [a, e]) { x.matrixAutoUpdate = false; x.matrix.copy(i.m); hold.add(x); } a.castShadow = !heavy();
  }
}
function drop() {     // put the held part away
  if (link) closeLink();
  if (!ghost) return; const g = ghost; ghost = null; hold.clear(); dots.clear(); hold.visible = false;
  if (g.from) { for (const s of g.from) put(W.makeBrick(partNow(s.pid), s.col, s.m, s.id, s.step)); }
  curPart = null; markList(); actions(); if (guide?.build) panel(); draw();
}
const caster = new THREE.Raycaster(), nd = new THREE.Vector2();
function rayAt(e) {
  const r = view.getBoundingClientRect(); nd.set((e.x - r.left) / r.width * 2 - 1, 1 - (e.y - r.top) / r.height * 2); caster.setFromCamera(nd, camera);
  const o = caster.ray.origin, d = caster.ray.direction; return new THREE.Ray(new THREE.Vector3(o.x, -o.y, -o.z), new THREE.Vector3(d.x, -d.y, -d.z));
}
function aim(e) {
  last = { x: e.x, y: e.y }; if (!ghost) return;
  if (guide && guideAim(e)) return;
  if (link) { linkAim(e); return; }
  if (!guide && portAim(e)) return;
  const hit = W.pick(rayAt(e)); if (!hit) { hold.visible = false; ghost.at = null; draw(); return; }
  const list = W.placements(ghost.items, ghost.cons, ghost.box, ghost.rot, hit); let good = null, skip = alt, tried = 0, firstOk = null;
  for (const c of list) {
    if (tried++ > 26 && c.snap) continue;
    c.m = W.compose(c.pos, c.q); c.bad = solid && W.clashes(ghost.items, c.m).length > 0;
    if (c.bad) continue; firstOk ??= c; if (skip-- === 0) { good = c; break; }
  }
  if (!good && firstOk) { alt = 0; good = firstOk; }
  const c = good ?? list[0]; ghost.at = c; hold.matrix.copy(c.m); hold.matrixWorldNeedsUpdate = true; hold.visible = true;
  ghost.lines.color.set(c.bad ? 0xff1a12 : c.snap ? 0x0a62d0 : 0x555555);
  for (const x of hold.children) if (x.isMesh) { x.material.emissive.set(c.bad ? 0xc00000 : 0); }
  draw();
}
function place() {
  const c = ghost?.at; if (!c) { if (link) toast(link.g ? 'Klik titik kuning di model' : 'Klik dulu titik di kartu part'); return; }
  if (guide) { if (c.target) fill(c.target); else toast('Belum pas. Klik di dekat yang hijau.'); return; }
  if (c.bad) { toast('Posisi itu menembus part lain'); return; }
  const add = ghost.items.map((i, n) => spec(W.makeBrick(i.part, i.col, c.m.clone().multiply(i.m), ghost.from?.[n].id, ghost.from?.[n].step)));
  const from = ghost.from; alt = 0;
  if (from) { if (link) closeLink(); const g = ghost; ghost = null; hold.clear(); dots.clear(); edit([], add); undo[undo.length - 1][0] = from; sel = new Set(add.map(s => s.id)); outline(); actions(); g.from = null; }
  else if (link || c.port && !/\b(Pin|Axle|Bush)\b/.test(ghost.items[0].part.info.title)) { /* hand it over for turning; pins stay in hand for the next hole */ if (link) closeLink(); ghost = null; dots.clear(); hold.clear(); curPart = null; markList(); edit([], add); sel = new Set(add.map(s => s.id)); outline(); actions(); draw(); }
  else { edit([], add); findPorts(); aim(last); }
}
let angle = 90;
const AX = { R: new THREE.Vector3(0, -1, 0), T: new THREE.Vector3(1, 0, 0), F: new THREE.Vector3(0, 0, 1) };
function turn(k, sign = 1) {
  const q = new THREE.Quaternion().setFromAxisAngle(AX[k], sign * angle * Math.PI / 180);
  if (ghost?.at?.port && !ghost.port.list.some(x => x.c.prof.kind === 'S')) { ghost.spin += sign * angle * Math.PI / 180; aim(last); return; }
  if (ghost && link && !link.ball) { link.spin += sign * angle * Math.PI / 180; aim(last); return; }
  if (ghost) { ghost.rot.premultiply(q); alt = 0; aim(last); return; }
  if (!sel.size) return;
  const S = [...sel].map(i => bricks.get(i)), J = W.findJoint(S); let axis = AX[k], piv;
  if (J && (J.ball || k === 'R')) { if (!J.ball) axis = jointAxis(J); shift(about(J.p, axis, sign * angle * Math.PI / 180), J.set); return; }
  const mid = bounds(S).getCenter(new THREE.Vector3()), cs = S.flatMap(b => b.cons).filter(c => c.prof.g === 'F' && Math.abs(c.d.dot(axis)) > .99);
  piv = cs.length ? cs.reduce((a, c) => c.p.distanceTo(mid) < a.p.distanceTo(mid) ? c : a).p.clone() : S[0].box.getCenter(new THREE.Vector3());
  shift(about(piv, axis, sign * angle * Math.PI / 180));
}
const about = (p, axis, a) => new THREE.Matrix4().makeTranslation(p.x, p.y, p.z).multiply(new THREE.Matrix4().makeRotationAxis(axis, a)).multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
const jointAxis = J => Math.abs(J.d.y) > .5 ? J.d.clone().multiplyScalar(-Math.sign(J.d.y)) : J.d;
const blocked = (list, M) => { if (!solid) return false; const it = list.map(b => ({ part: b.part, m: b.m })), ids = new Set(list.map(b => b.id)); return W.clashes(it, M, ids).length > 0 && !W.clashes(it, new THREE.Matrix4(), ids).length; };
function shift(M, ids = sel) {
  const S = [...ids].map(i => bricks.get(i)), keep = [...sel]; if (!S.length) return false;
  if (blocked(S, M)) { toast('Mentok: kena part lain. Matikan Anti-tembus kalau memang mau.'); return false; }
  edit(S.map(spec), S.map(b => ({ ...spec(b), m: M.clone().multiply(b.m) }))); sel = new Set(keep); outline(); actions(); draw(); return true;
}
function nudge(dx, dy, dz) {
  if (dx || dz) {   // screen directions -> nearest world axis
    const f = new THREE.Vector3().subVectors(controls.target, camera.position), a = Math.round(Math.atan2(f.x, f.z) / (Math.PI / 2)) * Math.PI / 2;
    const fx = Math.round(Math.sin(a)), fz = Math.round(Math.cos(a)), X = -fz * dx + fx * -dz, Z = fx * dx + fz * -dz; dx = X; dz = -Z;
  }
  shift(new THREE.Matrix4().makeTranslation(dx, dy, dz));
}
const lift = () => { const S = [...sel].map(i => bricks.get(i)); if (S.length) { alt = 0; grab(S.map(b => ({ part: b.part, col: b.col, m: b.m })), S.map(spec)); } };
const clone = () => { const S = [...sel].map(i => bricks.get(i)); if (S.length) { alt = 0; grab(S.map(b => ({ part: b.part, col: b.col, m: b.m }))); } };
const erase = () => { if (sel.size) { const S = [...sel].map(i => spec(bricks.get(i))); edit(S, []); } };
function tint(ids, col) { const S = ids.map(i => bricks.get(i)).filter(b => b && b.col !== col); if (S.length) edit(S.map(spec), S.map(b => ({ ...spec(b), col }))); }
async function choose(id, col = color) {
  try { const p = await getPart(id); curPart = id; const m = new THREE.Matrix4(); grab([{ part: p, col, m }]); curPart = id; markList(); document.body.classList.remove('open'); $('drawer').ariaPressed = 'false'; view.focus({ preventScroll: true }); setPaint(false); }
  catch { toast('Part gagal dimuat. Cek koneksi lalu coba lagi.'); }
}

// ======================= pointer and keys =======================
let down = null, midY = null; const touches = new Set();
view.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });      // no browser auto-scroll
addEventListener('pointermove', e => {
  if (midY === null) return; if (!(e.buttons & 4)) { midY = null; return; }
  const d = (e.clientY - midY) * 2 * camera.position.distanceTo(controls.target) * Math.tan(camera.fov * Math.PI / 360) / view.clientHeight; midY = e.clientY;
  camera.position.y += d; controls.target.y += d; controls.update(); glide(); draw();
});
view.addEventListener('pointerdown', e => {
  if (e.button === 1) midY = e.clientY;
  touches.add(e.pointerId); controls.enabled = true; if (e.button || touches.size > 1) { down = null; return; }
  if (pose && giz.axis && !e.button) { controls.enabled = false; down = null; return; }
  const h = ghost || sim || guide ? null : W.pick(rayAt(e)); down = { x: e.clientX, y: e.clientY, b: h?.b ?? null, touch: e.pointerType === 'touch' };
  if (!ghost && !painting && !pose && h?.b && !isBase(h.b) && (!down.touch || sel.has(h.b.id))) { controls.enabled = false; down.drag = true; }
}, true);
let moveE = null;
addEventListener('pointermove', e => {
  if (down && !down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) {
    down.moved = true;
    if (down.drag) { if (!sel.has(down.b.id)) sel = new Set([down.b.id]); last = { x: e.clientX, y: e.clientY }; lift(); }
  }
  if (e.buttons & 6) { last = { x: e.clientX, y: e.clientY }; return; }      // right or middle button: the camera is moving
  if (ghost && (e.pointerType !== 'touch' || down?.drag) && (view.contains(e.target) || down?.drag)) {
    if (!moveE) requestAnimationFrame(() => { const m = moveE; moveE = null; if (!down?.moved || down.drag) { if (last && Math.hypot(last.x - m.x, last.y - m.y) > 12) alt = 0; aim(m); } });
    moveE = { x: e.clientX, y: e.clientY };
  }
});
addEventListener('pointerup', e => {
  if (e.button === 1) midY = null;
  touches.delete(e.pointerId); const d = down; if (!d || e.button) return; down = null; controls.enabled = true;
  if (d.drag && d.moved) { if (ghost) { aim({ x: e.clientX, y: e.clientY }); if (ghost.at?.bad || !ghost.at) { const ids = ghost.from.map(s => s.id); drop(); sel = new Set(ids); changed(); toast('Tidak muat di situ, part dikembalikan'); } else place(); } return; }
  if (d.moved || sim) return;
  const p = { x: e.clientX, y: e.clientY };
  if (ghost) { aim(p); if (!d.touch) place(); return; }
  if (guide) { guideTap(p); return; }
  if (pose) { poseTap(p, d.b); return; }
  if (d.b && e.altKey) { color = d.b.col; swatches(); last = p; choose(d.b.part.id, d.b.col); return; }
  if (painting) { if (d.b) tint([d.b.id], color); return; }
  if (!d.b || isBase(d.b)) sel.clear();
  else if (e.shiftKey || e.ctrlKey || e.metaKey) sel.has(d.b.id) ? sel.delete(d.b.id) : sel.add(d.b.id);
  else sel = sel.size === 1 && sel.has(d.b.id) ? new Set() : new Set([d.b.id]);
  outline(); actions(); draw();
});
addEventListener('pointercancel', e => { touches.delete(e.pointerId); down = null; controls.enabled = true; });
view.addEventListener('dblclick', () => { if (!sim && !ghost && !sel.size) frame(); });
addEventListener('keydown', e => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (guide) { const a = { ArrowRight: () => guideGo(1), ArrowLeft: () => guideGo(-1), Escape: () => ghost ? drop() : null, Enter: () => ghost && place() }[e.key]; if (a) { a(); e.preventDefault(); } return; }
  if (pose && poseKey(e)) { e.preventDefault(); return; }
  const k = e.key.length === 1 ? e.key.toUpperCase() : e.key, c = e.ctrlKey || e.metaKey, s = e.shiftKey ? -1 : 1; let ok = true;
  if (c && k === 'Z') e.shiftKey ? step(redo, undo) : step(undo, redo, true);
  else if (c && k === 'Y') step(redo, undo);
  else if (c && k === 'A') { drop(); sel = new Set([...bricks.values()].filter(b => !isBase(b)).map(b => b.id)); outline(); actions(); draw(); }
  else if (c || e.altKey) ok = false;
  else if ('RTF'.includes(k)) turn(k, s);
  else if (k === 'Tab' && ghost) { alt++; aim(last); }
  else if (k === 'Escape') { if (ghost) drop(); else { sel.clear(); setPaint(false); outline(); actions(); draw(); } }
  else if (k === 'Enter' && ghost) place();
  else if (k === 'P') openPose(); else if (k === 'J') openLink(); else if (k === 'M') lift(); else if (k === 'C') clone();
  else if (k === 'Delete' || k === 'Backspace') erase();
  else if (k === 'B') setPaint(!painting); else if (k === 'H') frame(true);
  else if (sel.size && k === 'ArrowLeft') nudge(-20, 0, 0); else if (sel.size && k === 'ArrowRight') nudge(20, 0, 0);
  else if (sel.size && k === 'ArrowUp') nudge(0, 0, -20); else if (sel.size && k === 'ArrowDown') nudge(0, 0, 20);
  else if (sel.size && k === 'PageUp') nudge(0, -8, 0); else if (sel.size && k === 'PageDown') nudge(0, 8, 0);
  else ok = false;
  if (ok) e.preventDefault();
});

// ======================= action bar =======================
const ang = () => `<select id="ang" aria-label="Sudut putar">${[90, 45, 22.5, 15].map(a => `<option value="${a}"${a === angle ? ' selected' : ''}>${String(a).replace('.', ',')}°</option>`).join('')}</select>`;
const btn = (a, t, k, c = '') => `<button data-a="${a}" class="${c}">${t}${k ? `<kbd>${k}</kbd>` : ''}</button>`;
function actions() {
  const a = $('act'), spin = btn('R', 'Putar', 'R') + btn('T', 'Tegakkan', 'T') + btn('F', 'Gulingkan', 'F') + ang();
  a.hidden = !!guide || !!pose || !ghost && !sel.size; const J = !ghost && sel.size && !sim ? W.findJoint([...sel].map(i => bricks.get(i)).filter(Boolean)) : null;
  a.innerHTML = ghost ? (matchMedia('(pointer:coarse)').matches ? btn('place', 'Pasang', '', 'go') : '') + spin + (link ? '' : btn('link', 'Pilih sambungan', 'J')) + btn('alt', link ? 'Balik arah' : 'Posisi lain', 'Tab') + btn('drop', 'Selesai', 'Esc')
    : sel.size ? (J ? `<label class="spin" for="spin">${J.ball ? 'Putar sendi bola' : 'Putar di sambungan'}<input id="spin" type="range" min="-180" max="180" step="5" value="0"><output id="spinV">0°</output></label>` : '') + spin + (sel.size === 1 ? btn('link', 'Pilih sambungan', 'J') : '') + btn('lift', 'Pindah', 'M') + btn('clone', 'Gandakan', 'C') + btn('erase', 'Hapus', 'Del') : '';
}
$('act').addEventListener('click', e => {
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
  if ('RTF'.includes(a)) turn(a); else ({ place, drop, lift, clone, erase, link: openLink, alt: () => { alt++; aim(last); } })[a]();
});
let turnP = null;       // live preview while the joint slider moves
$('act').addEventListener('input', e => {
  if (e.target.id !== 'spin') return; const J = turnP?.J ?? W.findJoint([...sel].map(i => bricks.get(i))); if (!J) return;
  const list = turnP?.list ?? [...J.set].map(i => bricks.get(i)), M = about(J.p, J.ball ? AX.R : jointAxis(J), +e.target.value * Math.PI / 180), bad = blocked(list, M); turnP = { J, list, M, bad };
  for (const b of list) moveTo(b, M);
  unglow(marks); glow(marks, list.map(b => ({ part: b.part, m: M.clone().multiply(b.m) })), [(bad ? WARN : SEL)[0], null]);
  $('spinV').textContent = e.target.value + '°'; draw();
});
$('act').addEventListener('change', e => {
  if (e.target.id === 'spin') { const t = turnP; turnP = null; if (!t) return; for (const b of t.list) moveTo(b); if (!shift(t.M, t.J.set)) { outline(); actions(); draw(); } return; }
  angle = +e.target.value; view.focus({ preventScroll: true }); });
let toastT; function toast(t, ms = 2600) { const x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toastT); if (ms) toastT = setTimeout(() => x.hidden = true, ms); }
function setPaint(v) { painting = v; $('paint').ariaPressed = v; view.style.cursor = v ? 'crosshair' : ''; if (v) { drop(); sel.clear(); outline(); actions(); draw(); toast('Klik part untuk mengecatnya'); } }

// ======================= picking the joint =======================
let link = null; const dots = new THREE.Group(); world.add(dots);
const dotMat = (c, size) => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { c: { value: new THREE.Color(c) }, s: { value: size * renderer.getPixelRatio() } },
  vertexShader: 'uniform float s;attribute float deep;void main(){vec4 p=modelViewMatrix*vec4(position,1.);p.xyz*=1.-(deep+1.)/length(p.xyz);gl_Position=projectionMatrix*p;gl_PointSize=s;}',
  fragmentShader: 'uniform vec3 c;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;gl_FragColor=vec4(d>.82?vec3(1.):d>.56?vec3(.01):c,1.);\n#include <colorspace_fragment>\n}' });
const DOT = dotMat(0xffcf00, 18), HOT = dotMat(0xd3120f, 26);
const points = (list, m) => { const g = new THREE.BufferGeometry().setFromPoints(list.map(t => t.p)); g.setAttribute('deep', new THREE.Float32BufferAttribute(list.map(t => t.deep), 1)); const o = new THREE.Points(g, m); o.frustumCulled = false; o.renderOrder = 6; return o; };
function openLink() {
  if (guide || sim || link) return;
  if (!ghost) { if (sel.size !== 1) { toast('Pilih satu part dulu'); return; } lift(); } if (!ghost) return;
  if (ghost.items.length > 1) { toast('Pilih sambungan hanya untuk satu part'); return; }
  const list = W.sites(ghost.cons); if (!list.length) { toast('Part ini tidak punya data sambungan'); return; }
  link = { list, i: -1, g: null, spin: 0, az: .62, el: .5, targets: [] }; hold.visible = false; ghost.at = null; alt = 0; $('jc').hidden = false;
  // start on the most joint-like one: hinge or ball first, then pins and holes, then studs
  const rank = s => Math.min(...s.list.map(({ c }) => c.prof.kind !== 'C' ? 0 : c.prof.stud ? 3 : c.prof.g === 'F' && c.prof.secs[0][0] !== 'A' && Math.abs(c.d.y) > .9 ? 2 : 1)); const r = list.map(rank);
  chooseSite(r.indexOf(Math.min(...r))); actions();
}
function closeLink() { link = null; $('jc').hidden = true; dots.clear(); draw(); }
function chooseSite(i) {
  link.i = i; link.g = link.list[i]; link.ball = link.g.list.some(x => x.c.prof.kind === 'S'); link.spin = 0; alt = 0; link.targets = []; const have = link.g.list;
  for (const b of bricks.values()) if (!isBase(b)) targetsOf(b, have, link.targets);
  dots.clear(); if (link.targets.length) dots.add(points(link.targets, DOT)); hold.visible = false; ghost.at = null;
  $('jcT').textContent = link.targets.length ? 'Sekarang klik titik kuning di model' : bricks.size ? 'Belum ada pasangan yang cocok di model. Coba titik lain.' : 'Model masih kosong'; card(); draw();
}
function targetsOf(b, have, out) {
  const used = new Set(); for (const l of b.links.values()) for (const [c] of l) if (c.prof.stud || c.prof.caps !== 'none' || c.prof.kind !== 'C') used.add(c);
  for (const s of W.sites(b.cons)) { if (s.list.some(x => used.has(x.c))) continue; const l = s.list.filter(x => have.some(h => W.fitsWith(h.c.prof, x.c.prof))); if (l.length) out.push({ p: s.p, deep: s.deep, list: l }); }
}
function linkAim(e) {
  const hit = W.pick(rayAt(e)); let list = link.targets;
  if (hit?.b && isBase(hit.b)) { const near = []; targetsOf(hit.b, link.g.list, near); list = list.concat(near.filter(t => t.p.distanceTo(hit.p) < 46)); }
  const best = nearestDot(e, list, () => 46);
  while (dots.children.length > (link.targets.length ? 1 : 0)) dots.remove(dots.children[dots.children.length - 1]);
  if (hit?.b && isBase(hit.b) && list.length > link.targets.length) dots.add(points(list.slice(link.targets.length), DOT));
  if (!best) { hold.visible = false; ghost.at = null; draw(); return; }
  if (link.last !== best.p.toArray().join()) { link.last = best.p.toArray().join(); alt = 0; } dots.add(points([best], HOT));
  hover(solveJoint(best, link.g.list, link.spin));
}
function hover(w, port) {
  ghost.at = { ...w, snap: true, port }; hold.matrix.copy(w.m); hold.matrixWorldNeedsUpdate = true; hold.visible = true; ghost.lines.color.set(w.bad ? 0xff1a12 : 0x0a62d0); for (const x of hold.children) if (x.isMesh) x.material.emissive.set(w.bad ? 0xc00000 : 0); draw();
}
/** Best way to join any of the held part's joints `gl` to target t. If every way hits something, swing the part around the joint until one is free. */
function solveJoint(t, gl, spin) {
  let first = null;
  for (const extra of solid ? [0, 90, 180, 270, 45, 135, 225, 315] : [0]) {
    const ways = [], ok = [], seen = new Set(); let tries = 0;
    for (const g of gl) for (const w of t.list) if (W.fitsWith(g.c.prof, w.c.prof)) ways.push(...W.attach(g.c, g.a, w.c, w.a, ghost.rot, spin + extra * Math.PI / 180));
    ways.sort((a, b) => a.score - b.score);
    for (const w of ways) {
      if (w.score > ways[0].score + 26 || tries > 30) break; w.m = W.compose(w.pos, w.q); const k = w.m.elements.map(x => Math.round(x * 20)).join(); if (seen.has(k)) continue; seen.add(k); tries++;
      w.bad = solid && W.clashes(ghost.items, w.m).length > 0; first ??= w; if (!w.bad) ok.push(w); if (ok.length > alt) return ok[alt];
    }
    if (ok.length) return ok[alt % ok.length];
  }
  return first;
}
// Joints already on the model that the held part can go onto: shown as dots, clickable straight away.
const plainTube = p => p.kind === 'C' && p.g === 'F' && p.shutB && p.secs.length === 1 && p.secs[0][1] === 6 && p.secs[0][0] !== 'A';
const stub = p => p.kind === 'C' && p.len <= 5 && (p.shutA || p.shutB) && p.secs.every(x => x[0] !== 'A');      // hollow studs and the little pegs under plates
const isPort = c => !c.prof.stud && !plainTube(c.prof) && !(c.prof.g === 'M' && stub(c.prof));
function findPorts() {
  dots.clear(); if (!ghost || guide || link) return; ghost.ports = []; ghost.spin ??= 0;
  ghost.joints = W.sites(ghost.cons).flatMap(s => s.list).filter(x => isPort(x.c) && !stub(x.c.prof));
  if (ghost.joints.length) for (const b of bricks.values()) if (!isBase(b)) { const l = []; targetsOf(b, ghost.joints, l); for (const t of l) { t.list = t.list.filter(x => isPort(x.c)); if (t.list.length) ghost.ports.push(t); } }
  if (ghost.ports.length) dots.add(points(ghost.ports, DOT));
}
function portAim(e) {
  while (dots.children.length > 1) dots.remove(dots.children[1]); if (!ghost.ports?.length) return false;
  const t = nearestDot(e, ghost.ports, d => Math.max(14, Math.min(42, 15 * view.clientHeight / (2 * d * Math.tan(camera.fov * Math.PI / 360))))); if (!t) { ghost.port = null; return false; }
  if (ghost.port !== t) { ghost.port = t; alt = 0; } const w = solveJoint(t, ghost.joints, ghost.spin); if (!w) return false;
  dots.add(points([t], HOT)); hover(w, true); return true;
}
/** The closest dot to the cursor that is not hidden behind something. */
function nearestDot(e, list, reach) {
  const r = view.getBoundingClientRect(), v = new THREE.Vector3(), o = rayAt(e).origin, c = [];
  for (const t of list) { v.set(t.p.x, -t.p.y, -t.p.z).project(camera); if (v.z > 1) continue; const d = Math.hypot(r.left + (v.x + 1) / 2 * r.width - e.x, r.top + (1 - v.y) / 2 * r.height - e.y); if (d < reach(t.p.distanceTo(o))) c.push([d, t]); }
  for (const [, t] of c.sort((a, b) => a[0] - b[0]).slice(0, 10)) { const h = W.pick(new THREE.Ray(o, t.p.clone().sub(o).normalize())); if (!h || h.p.distanceTo(o) > t.p.distanceTo(o) - t.deep) return t; }
  return null;
}
function card() {          // the held part up close, with its joints as dots
  const cv = $('jcC'), n = cv.width, part = ghost.items[0].part, c = lib.colors.get(ghost.items[0].col), s = part.geo.boundingSphere, t = new THREE.Vector3(s.center.x, -s.center.y, -s.center.z);
  tr.setSize(n, n, false); thumbView(part, c, new THREE.Vector3(Math.sin(link.az) * Math.cos(link.el), Math.sin(link.el), Math.cos(link.az) * Math.cos(link.el)), 1.16);
  const x = cv.getContext('2d'); x.clearRect(0, 0, n, n); x.drawImage(tr.domElement, 0, 0, n, n); tr.setSize(TW, TW, false);
  const eye = new THREE.Vector3(tc.position.x, -tc.position.y, -tc.position.z), v = new THREE.Vector3();
  link.shown = link.list.map((o, i) => { v.set(o.p.x, -o.p.y, -o.p.z).project(tc); const d = o.p.distanceTo(eye), h = bvhOf(part).raycastFirst(new THREE.Ray(eye, o.p.clone().sub(eye).normalize()), THREE.DoubleSide); return { i, x: (v.x + 1) / 2 * n, y: (1 - v.y) / 2 * n, hid: !!h && h.distance < d - o.deep }; });
  for (const o of [...link.shown].sort((a, b) => (a.i === link.i) - (b.i === link.i) || b.hid - a.hid)) { const on = o.i === link.i; x.globalAlpha = o.hid && !on ? .3 : 1; x.beginPath(); x.arc(o.x, o.y, on ? 15 : 10, 0, 7); x.fillStyle = on ? '#d3120f' : '#ffcf00'; x.fill(); x.lineWidth = 4; x.strokeStyle = '#141414'; x.stroke(); x.beginPath(); x.arc(o.x, o.y, on ? 19 : 14, 0, 7); x.strokeStyle = '#fff'; x.stroke(); }
  x.globalAlpha = 1;
}
let cd = null;
$('jcC').addEventListener('pointerdown', e => { cd = { x: e.clientX, y: e.clientY, az: link.az, el: link.el }; e.target.setPointerCapture(e.pointerId); });
$('jcC').addEventListener('pointermove', e => { if (!cd || !link) return; const dx = e.clientX - cd.x, dy = e.clientY - cd.y; if (!cd.m && Math.hypot(dx, dy) < 5) return; cd.m = true; link.az = cd.az - dx * .012; link.el = Math.max(-1.5, Math.min(1.5, cd.el + dy * .012)); card(); });
$('jcC').addEventListener('pointerup', e => {
  const d = cd; cd = null; if (!d || d.m || !link) return; const r = e.target.getBoundingClientRect(), k = e.target.width / r.width, x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k; let best = null, bd = 44;
  for (const o of link.shown) { const q = Math.hypot(o.x - x, o.y - y) + (o.hid ? 12 : 0); if (q < bd) { bd = q; best = o; } } if (best) chooseSite(best.i);
});
$('jcX').onclick = () => { const g = ghost; closeLink(); if (g) { alt = 0; findPorts(); aim(last); actions(); } };

// ======================= colours =======================
const MAIN = [4, 25, 14, 226, 2, 10, 27, 288, 1, 73, 272, 191, 5, 13, 22, 6, 70, 19, 28, 78, 15, 151, 71, 72, 0, 47, 43, 41, 36, 46, 34, 383, 297];
const dot = c => `<button style="--c:${c.hex}${c.alpha < 1 ? 'a0' : ''}" data-c="${c.code}" title="${esc(c.name)}" aria-label="${esc(c.name)}" aria-pressed="${c.code === color}"></button>`;
function swatches() {
  const list = MAIN.filter(c => lib.colors.has(c)); if (!list.includes(color)) list.unshift(color);
  $('cols').innerHTML = '<button class="all" data-c="all">Warna</button>' + list.map(c => dot(lib.colors.get(c))).join('');
  $('pal').innerHTML = [...lib.colors.values()].filter(c => c.code !== 16 && c.code !== 24).map(dot).join(''); $('colName').textContent = 'Aktif: ' + lib.colors.get(color).name;
}
function setColor(c) {
  color = c; swatches(); if (ghost) { for (const i of ghost.items) i.col = c; skin(); if (link) card(); aim(last); } else if (sel.size) { const ids = [...sel]; tint(ids, c); sel = new Set(ids); outline(); actions(); draw(); }
  repaintThumbs();
}
for (const id of ['cols', 'pal']) $(id).addEventListener('click', e => { const c = e.target.dataset.c; if (c === 'all') $('dCol').showModal(); else if (c) setColor(+c); });

// ======================= part list =======================
const TW = 150, tr = new THREE.WebGLRenderer({ antialias: true, alpha: true }); tr.setSize(TW, TW, false); tr.toneMapping = THREE.NeutralToneMapping;
const ts = new THREE.Scene(), tw = new THREE.Group(); tw.rotation.x = Math.PI; ts.add(tw); lights(ts, tr, false);
const tc = new THREE.PerspectiveCamera(22, 1, 1, 9000), tm = Object.fromEntries(Object.keys(LOOK).map(k => [k, material(k)])), tl = new THREE.LineBasicMaterial({ transparent: true, opacity: .5 });
const thumbCol = cv => +(cv.dataset.col ?? color);
function thumb(cv, part) {
  thumbView(part, lib.colors.get(thumbCol(cv)), new THREE.Vector3(.62, .6, .86).normalize(), .96);
  const x = cv.getContext('2d'); x.clearRect(0, 0, TW, TW); x.drawImage(tr.domElement, 0, 0, TW, TW); cv.dataset.done = thumbCol(cv);
}
function thumbView(part, c, from, zoom) {
  const g = new THREE.BufferGeometry(), eg = new THREE.BufferGeometry(), m = tm[finishOf(c)];
  for (const k in part.geo.attributes) g.setAttribute(k, part.geo.attributes[k]); eg.setAttribute('position', new THREE.BufferAttribute(part.edges, 3));
  g.boundingSphere = part.geo.boundingSphere; m.color.copy(c.rgb); tl.color.copy(c.edge);
  tw.clear(); tw.add(new THREE.Mesh(g, m), new THREE.LineSegments(eg, tl));
  const s = part.geo.boundingSphere, t = new THREE.Vector3(s.center.x, -s.center.y, -s.center.z);
  tc.position.copy(t).add(from.clone().multiplyScalar(s.radius / Math.sin(11 * Math.PI / 180) * zoom)); tc.lookAt(t); tc.updateMatrixWorld(); tr.render(ts, tc);
  g.dispose(); eg.dispose();
}
const queue = new Set(); let busy = false;
async function pump() {
  if (busy) return; busy = true;
  while (queue.size) {
    const cv = queue.values().next().value; queue.delete(cv); if (!cv.isConnected || +cv.dataset.done === thumbCol(cv)) continue;
    try { thumb(cv, await getPart(cv.dataset.id)); } catch { cv.dataset.done = ''; }
    await new Promise(r => setTimeout(r));
  }
  busy = false;
}
const seen = new Set(), io = new IntersectionObserver(es => { for (const e of es) { const c = e.target; if (c.id === 'more') { if (e.isIntersecting) grow(); continue; } if (e.isIntersecting) { seen.add(c); queue.add(c); } else { seen.delete(c); queue.delete(c); } } pump(); }, { root: $('list'), rootMargin: '200px' });
const repaintThumbs = () => { for (const c of seen) queue.add(c); pump(); };
const WORDS = { bata: 'brick', dinamo: 'motor', baterai: 'battery', lampu: 'light', gandar: 'axle', cacing: 'worm', baling: 'propeller', pelat: 'plate', roda: 'wheel', ban: 'tyre', pintu: 'door', jendela: 'window', miring: 'slope', ubin: 'tile', orang: 'minifig', pohon: 'tree', bunga: 'flower', gir: 'gear', engsel: 'hinge', pagar: 'fence', kepala: 'head', rambut: 'hair', topi: 'hat', tangga: 'ladder', kursi: 'chair', bendera: 'flag', kerucut: 'cone', bulat: 'round', kaca: 'glass', tiang: 'bar', lengkung: 'arch', rantai: 'chain', hewan: 'animal', sayap: 'wing' };
let shown = [], upto = 0;
function filter() {
  const q = $('q').value.toLowerCase().trim().replace(/(\d)\s*x\s*(?=\d)/g, '$1 x ').split(/\s+/).filter(Boolean).map(w => WORDS[w] || w), g = $('grp').value;
  let l = g === '*' && !q.length ? lib.popular.map(i => lib.parts.get(i)) : lib.order.filter(p => g === '*' || p.group === g);
  if (q.length) {
    const text = q.join(' '); l = l.filter(p => q.every(w => /^\d{1,2}$/.test(w) || w === 'x' ? (' ' + p.title.toLowerCase() + ' ').includes(' ' + w + ' ') : p.find.includes(w)));
    const pop = new Set(lib.popular), sc = p => (p.id === text ? -9 : 0) + (p.title.toLowerCase() === text ? -5 : 0) + (p.title.toLowerCase().startsWith(text) ? -2 : 0) + (pop.has(p.id) ? -1.5 : 0) + p.title.length / 100;
    l = l.map(p => [sc(p), p]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  }
  shown = l; upto = 0; seen.clear(); queue.clear(); io.disconnect(); $('list').innerHTML = '<div id="more"></div>'; $('list').scrollTop = 0;
  $('count').textContent = g === '*' && !q.length ? `${l.length} part favorit. Cari untuk ${lib.order.length.toLocaleString('id')} part.` : l.length ? `${l.length.toLocaleString('id')} part` : 'Tidak ada yang cocok. Nama part berbahasa Inggris, coba "slope" atau "2 x 4".';
  io.observe($('more')); grow();
}
function grow() {
  const end = Math.min(shown.length, upto + 48), m = $('more');
  for (; upto < end; upto++) {
    const p = shown[upto], b = document.createElement('button'), c = document.createElement('canvas'), s = document.createElement('span');
    c.width = c.height = TW; c.dataset.id = b.dataset.id = p.id; s.textContent = nice(p); b.title = `${nice(p)} (${p.id})`; b.ariaPressed = p.id === curPart; b.append(c, s); m.before(b); io.observe(c);
  }
  if (upto < shown.length) { io.unobserve(m); io.observe(m); }
}
const markList = () => { for (const b of $('list').querySelectorAll('button')) b.ariaPressed = b.dataset.id === curPart; };
$('list').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { last = null; choose(b.dataset.id); } });
let qT; $('q').addEventListener('input', () => { clearTimeout(qT); qT = setTimeout(filter, 160); }); $('grp').addEventListener('change', filter);

// ======================= file, shopping list =======================
async function load(text, note) {
  mine = null;
  const { list, missing } = W.parseLDR(text);
  if (!list.length) { toast('Tidak ada part yang bisa dibaca di berkas itu'); return false; }
  toast('Memuat model…', 0);
  let made; try { made = await W.realize(list, (a, b) => toast(`Memuat bentuk part ${a} dari ${b}`, 0)); } catch { toast('Sebagian data part gagal dimuat. Coba lagi.'); return false; }
  if (pose) closePose(); if (guide) closeGuide(); drop(); sel.clear();
  if (note === 'file') { const low = Math.max(...made.map(b => b.box.max.y)); if (Math.abs(low) > .5) made = made.map(b => W.makeBrick(b.part, b.col, new THREE.Matrix4().makeTranslation(0, -low, 0).multiply(b.m), b.id, b.step)); }
  edit([...bricks.values()].map(spec), made.map(spec)); frame();
  for (const k of missing.keys()) if (/^(\d+-\d+|stu[dg]|box|rect|s\/|48\/|8\/)/.test(k)) missing.delete(k);   // raw geometry, not parts
  const n = [...missing.values()].reduce((a, b) => a + b, 0); $('toast').hidden = true;
  if (n) toast(`${n} part tidak ada di pustaka: ${[...missing.keys()].slice(0, 4).join(', ')}`, 6000);
  return true;
}
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);      // run from the repo, with its own small server
let dl = null; (async () => { dl = await window.claude?.use?.('downloads') ?? null; })().catch(() => {});
async function save(filename, data) {
  if (!dl && !window.claude) { const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); return; }
  if (!dl) { toast('Unduhan tidak tersedia di tampilan ini. Pakai Salin teks .ldr.', 4000); return; }
  try { await dl.save({ filename, data }); } catch { toast('Berkas tidak jadi disimpan'); }
}
const copy = t => navigator.clipboard.writeText(t).then(() => toast('Tersalin'), () => toast('Browser menolak akses clipboard'));
$('file').addEventListener('change', async e => {
  const v = e.target.value; e.target.value = '';
  if (v === 'new') load('1 2 0 -4 0 1 0 0 0 1 0 0 0 1 3811.dat');
  else if (v === 'open') $('open').click();
  else if (v === 'save') save('model.ldr', new Blob([W.toLDR('Brick Builder')], { type: 'text/plain' }));
  else if (v === 'copy') copy(W.toLDR('Brick Builder'));
  else if (v === 'shot') { const s = [...sel]; sel.clear(); outline(); hold.visible = false; render(); renderer.domElement.toBlob(b => save('model.png', b)); sel = new Set(s); outline(); draw(); }
});
// Files the person opens are kept in their own browser, as a personal shelf of sets.
let shelfDb = null; const memory = new Map();
const shelf = (mode, fn) => (shelfDb ??= new Promise((ok, no) => { const q = indexedDB.open('bata', 1); q.onupgradeneeded = () => q.result.createObjectStore('sets', { keyPath: 'name' }); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); })).then(db => new Promise((ok, no) => { const q = fn(db.transaction('sets', mode).objectStore('sets')); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }));
const shelfAll = () => shelf('readonly', s => s.getAll()).catch(() => [...memory.values()]);
const shelfGet = n => shelf('readonly', s => s.get(n)).catch(() => memory.get(n));
const shelfPut = async x => { memory.set(x.name, x); try { await shelf('readwrite', s => s.put(x)); return true; } catch { return false; } };
const shelfDel = n => { memory.delete(n); return shelf('readwrite', s => s.delete(n)).catch(() => {}); };
let omrSets = null;      // the stored OMR list, when there is no local server
async function addText(name, text, img = null, omr = null) {
  const { list } = W.parseLDR(text); if (!list.length) throw new Error('kosong'); const old = await shelfGet(name);
  const x = { name, text, n: list.length, steps: new Set(list.map(b => b.step)).size, img: img ?? (old?.text === text ? old.img : null), omr }; return { x, kept: await shelfPut(x) };
}
async function addFiles(files) {
  const good = []; let bad = 0, kept = true;
  for (const f of files) { try { const o = omrKnow(f.name), a = await addText(o?.name ?? f.name.replace(/\.(ldr|mpd|dat|l3b|txt)$/i, ''), await f.text(), o?.img, o?.id); kept &&= a.kept; good.push(a.x); } catch { bad++; } }
  return { good, bad, kept };
}
async function readFiles(files) {
  files = [...files]; if (!files.length) return; toast(files.length > 1 ? `Membaca ${files.length} berkas…` : 'Membaca berkas…', 0); const { good, bad, kept } = await addFiles(files);
  if (!good.length) { if (omrNow) { $('toast').hidden = true; $('omrSay').textContent = 'Berkas itu tidak bisa dibaca.'; } else toast('Tidak ada part yang bisa dibaca di berkas itu'); return; }
  if (omrNow) { $('toast').hidden = true; await omrDraw(); $('omrSay').textContent = `${good.length > 1 ? good.length + ' model masuk' : 'Masuk'} ke Koleksi saya.` + (bad ? ` ${bad} berkas tidak terbaca.` : ''); omrShow(); if (!good.some(x => x.omr === omrNow?.s.id)) { $('omrSay').textContent = `${good[0].name} masuk ke Koleksi saya, tapi itu bukan berkas set ini.`; } return; }
  if (files.length === 1) { $('dSet').close(); await openMine(good[0].name); } else { await showSets('saya'); toast(`${good.length} set masuk ke Koleksi saya` + (bad ? `, ${bad} berkas tidak terbaca` : ''), 4500); }
  if (!kept) toast('Browser ini tidak mengizinkan penyimpanan, jadi koleksinya hilang saat halaman ditutup', 5000);
}
let mine = null;
async function openMine(name, guided) {
  const x = await shelfGet(name); if (!x || !await load(x.text, 'file')) return; mine = name;
  if (!x.img) requestAnimationFrame(() => { render(); const c = document.createElement('canvas'), s = renderer.domElement, h = Math.min(s.height, s.width * .75), w = h / .75; c.width = 480; c.height = 360; c.getContext('2d').drawImage(s, (s.width - w) / 2, (s.height - h) / 2, w, h, 0, 0, 480, 360); shelfPut({ ...x, img: c.toDataURL('image/jpeg', .8) }); });
  if (guided) $('guideBtn').onclick();
}
$('open').addEventListener('change', e => { const f = [...e.target.files]; e.target.value = ''; readFiles(f); });
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); readFiles(e.dataTransfer.files); });
function bom() { const m = new Map(); for (const b of bricks.values()) { const k = b.part.id + '|' + b.col; m.set(k, (m.get(k) || 0) + 1); } return [...m].map(([k, n]) => { const [i, c] = k.split('|'); return { n, p: lib.parts.get(i), c: lib.colors.get(+c) }; }).sort((a, b) => b.n - a.n || a.p.title.localeCompare(b.p.title)); }
const csv = () => 'part,name,color,qty\n' + bom().map(r => [r.p.id, `"${nice(r.p).replace(/"/g, '""')}"`, r.c.name, r.n].join()).join('\n');
$('bom').onclick = () => {
  const l = bom(); $('bomSum').textContent = `${l.reduce((a, r) => a + r.n, 0)} part, ${l.length} jenis. Nomor part mengarah ke Rebrickable untuk cek warna dan harga.`;
  $('bomRows').innerHTML = l.map(r => `<tr><td>${r.n}</td><td>${esc(nice(r.p))}<br><a href="https://rebrickable.com/search/?q=${encodeURIComponent(r.p.id)}" target="_blank" rel="noopener">${esc(r.p.id)}</a></td><td><span class="dot" style="background:${r.c.hex}"></span>${esc(r.c.name)}</td></tr>`).join(''); $('dBom').showModal();
};
$('csv').onclick = () => copy(csv()); $('csvDl').onclick = () => save('daftar-part.csv', new Blob([csv()], { type: 'text/csv' }));
for (const b of document.querySelectorAll('[data-x]')) b.onclick = () => b.closest('dialog').close();
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', e => { if (e.target === d) d.close(); });
$('help').onclick = () => $('dHelp').showModal();
$('undo').onclick = () => step(undo, redo, true); $('redo').onclick = () => step(redo, undo); $('paint').onclick = () => setPaint(!painting);
$('solid').onclick = () => { solid = !solid; $('solid').ariaPressed = solid; toast(solid ? 'Part tidak bisa saling menembus' : 'Part boleh saling menembus'); };
$('drawer').onclick = () => { $('drawer').ariaPressed = document.body.classList.toggle('open'); };
$('stat').onclick = () => { if (guide || sim || pose) return; const l = loose(); if (!l.length) { frame(true); return; } outline(l); draw(); setTimeout(() => { outline(); draw(); }, 2200); };

// ======================= motor =======================
let sim = null, rpm = 60, dir = 1; const JAM = {
  none: 'Belum ada motor. Cari "medium motor" di daftar part.', idle: 'Motornya belum tersambung. Tancapkan gandar ke lubang silangnya.',
  locked: 'Macet: part merah ini terkunci ke rangka, jadi tidak bisa berputar.', clash: 'Macet: gir merah dipaksa berputar ke dua arah atau dua kecepatan sekaligus.',
  worm: 'Macet: gir cacing hanya bisa memutar gir lain, bukan diputar.', crank: 'Batang engkol belum didukung, jadi mekanisme ini belum bisa jalan.' };
function startSim() {
  if (pose) closePose(); drop(); sel.clear(); setPaint(false); outline(); const P = plan([...bricks.values()]);
  if (P.error) { toast(JAM[P.error], 4500); if (P.bad) { outline(P.bad); draw(); setTimeout(() => { if (!sim) { outline(); draw(); } }, 3500); } return; }
  sim = { P, n: 0, a: 0, travel: 0, ease: 0, t: performance.now(), off: new THREE.Vector3() }; $('go').textContent = 'Matikan'; $('runCtl').hidden = false; actions(); simText(); requestAnimationFrame(tick);
}
function simText() {
  const n = sim.P.speeds.length, lo = Math.round(Math.min(...sim.P.speeds) * rpm), hi = Math.round(Math.max(...sim.P.speeds) * rpm);
  $('stat').textContent = `${n} poros berputar, ` + (lo === hi ? `${hi} rpm` : `${lo} sampai ${hi} rpm`);
}
const mw = new THREE.Matrix4();
function tick(now) {
  if (!sim) return; const dt = Math.min(.05, (now - sim.t) / 1000), da = dir * rpm * Math.PI / 30 * dt, P = sim.P; sim.t = now; sim.a += da; sim.travel += da; sim.ease = Math.min(1, sim.ease + dt * 4);
  const at = poseAt(P, sim.a, sim.ease, sim.travel);
  for (const t of P.go ? P.bodies : P.moving) { const m = at.get(t); for (const b of t.bricks) moveTo(b, m); }
  if (P.go) { const d = new THREE.Vector3(P.go.x * da, 0, -P.go.z * da); carry(d); sim.off.add(d); }
  pace(now); shade = shade && (!heavy() || ++sim.n % 6 === 0); render(); requestAnimationFrame(tick);
}
function carry(d) {      // keep camera, light and floor with a driving model
  camera.position.add(d); controls.target.add(d); sun.position.add(d); sun.target.position.add(d);
  floor.position.x = controls.target.x; floor.position.z = controls.target.z; grid.position.x = Math.round(controls.target.x / 20) * 20; grid.position.z = Math.round(controls.target.z / 20) * 20;
}
function stopSim() {
  if (!sim) return; const s = sim; sim = null; for (const t of s.P.bodies) for (const b of t.bricks) moveTo(b);
  carry(s.off.negate()); floor.position.x = floor.position.z = grid.position.x = grid.position.z = 0;
  $('go').textContent = 'Nyalakan'; $('runCtl').hidden = true; if (guide) guideStat(); else changed(); draw();
}
$('go').onclick = () => sim ? stopSim() : startSim();
$('flip').onclick = () => { dir = -dir; }; $('rpm').oninput = e => { rpm = +e.target.value; if (sim) simText(); };

// ======================= pose mode =======================
// Click a joint, drag its rings. Everything beyond the joint follows, like a bone in Blender.
let pose = null; const proxy = new THREE.Object3D(); scene.add(proxy);
const giz = new TransformControls(camera, renderer.domElement); giz.setSize(1.35); scene.add(giz.getHelper());
const PDOT = dotMat(0x35c2ff, 18), PHOT = dotMat(0xd3120f, 24); for (const m of [PDOT, PHOT]) m.depthTest = false;
giz.addEventListener('change', draw);
giz.addEventListener('dragging-changed', e => { controls.enabled = !e.value; });
giz.addEventListener('objectChange', () => pose?.live && poseMove(delta()));
giz.addEventListener('mouseDown', () => { if (!pose) return; proxy.updateMatrixWorld(); pose.live = { inv: proxy.matrixWorld.clone().invert(), list: [...moving()].map(i => bricks.get(i)) }; });
giz.addEventListener('mouseUp', () => { const l = pose?.live; if (!l) return; const M = delta(); pose.live = null; poseCommit(M, l.list); });
const FLIP = new THREE.Matrix4().makeRotationX(Math.PI);        // scene <-> LDraw axes
const delta = () => { proxy.updateMatrixWorld(); return FLIP.clone().multiply(proxy.matrixWorld).multiply(pose.live.inv).multiply(FLIP); };
const moving = () => pose.j ? pose.mode === 'move' && !pose.j.slide ? new Set(pose.j.sides.flatMap(s => [...s])) : pose.j.sides[pose.side] : new Set();
function openPose() {
  if (pose) { closePose(); return; } if (guide) closeGuide(); stopSim(); drop(); setPaint(false); sel.clear(); outline();
  const js = W.allJoints(); if (!js.length) { toast('Belum ada engsel atau sendi di model ini. Coba set Rangka robot.', 4500); return; }
  pose = { js, j: null, side: 0, mode: 'turn', start: new Map([...bricks.values()].map(b => [b.id, spec(b)])) }; document.body.classList.add('guiding'); $('poseBtn').ariaPressed = 'true'; poseShow();
}
function closePose() { pose = null; giz.detach(); dots.clear(); document.body.classList.remove('guiding'); $('pose').hidden = true; $('poseBtn').ariaPressed = 'false'; outline(); actions(); changed(); }
function pickJoint(j, side = 0) { pose.j = j; pose.side = side; if (j && pose.mode === 'move' && !j.slide && j.base) pose.mode = 'turn'; poseShow(); }
function poseSync() {      // the model changed: find the joints again and keep the chosen one
  const old = pose.j, ids = old && pose.sides0; pose.js = W.allJoints(); pose.j = old ? pose.js.find(j => j.key === old.key) ?? null : null;
  if (pose.j && ids) { const n = pose.j.sides.findIndex(s => s.has(ids)); pose.side = n < 0 ? 0 : n; } poseShow();
}
function poseShow() {
  const { js, j, mode } = pose; dots.clear(); const pts = l => l.map(j => ({ p: j.p, deep: 0 }));
  const rest = js.filter(x => x !== j); if (rest.length) dots.add(points(pts(rest), PDOT)); if (j) dots.add(points(pts([j]), PHOT));
  unglow(marks); if (j) { pose.sides0 = j.sides[pose.side].values().next().value; sel = new Set(moving()); outline(null, NEW); sel.clear(); }
  if (!j) giz.detach();
  else {
    proxy.position.set(j.p.x, -j.p.y, -j.p.z); proxy.scale.set(1, 1, 1); const one = mode === 'turn' ? !j.ball : j.slide;
    if (one) proxy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(j.d.x, -j.d.y, -j.d.z)); else proxy.quaternion.identity();
    proxy.updateMatrixWorld(); giz.attach(proxy); giz.setMode(mode === 'turn' ? 'rotate' : 'translate'); giz.setSpace(one ? 'local' : 'world'); giz.showX = giz.showY = !one; giz.showZ = true;
  }
  posePanel(); draw();
}
function poseMove(M) {
  for (const b of pose.live.list) moveTo(b, M);
  for (const o of marks.children) { o.userData.m ??= o.matrix.clone(); o.matrix.multiplyMatrices(M, o.userData.m); }
  if (pose.mode === 'turn') { const q = new THREE.Quaternion().setFromRotationMatrix(M); $('poseV').textContent = (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180 / Math.PI).toFixed(1).replace('.', ',') + '°'; }
  else $('poseV').textContent = (new THREE.Vector3().setFromMatrixPosition(M).length() / 20).toFixed(1).replace('.', ',') + ' kancing';
}
function poseCommit(M, list) {
  for (const b of list) moveTo(b); const I = new THREE.Matrix4(); if (M.elements.every((v, i) => Math.abs(v - I.elements[i]) < 1e-6)) { poseShow(); return; }
  edit(list.map(spec), list.map(b => ({ ...spec(b), m: M.clone().multiply(b.m) })));
}
function poseTap(p, b) {
  const r = view.getBoundingClientRect(), v = new THREE.Vector3(); let best = null, bd = 1e9;
  for (const j of pose.js) { v.set(j.p.x, -j.p.y, -j.p.z).project(camera); const d = Math.hypot(r.left + (v.x + 1) / 2 * r.width - p.x, r.top + (1 - v.y) / 2 * r.height - p.y); if (v.z < 1 && d < 20 && d + v.z < bd) { bd = d + v.z; best = j; } }
  if (best) { if (best === pose.j) poseSide(); else pickJoint(best); return; }
  let hit = null; if (b) for (const j of pose.js) j.sides.forEach((s, n) => { if (s.has(b.id) && !(j.base && n === j.sides.length - 1) && (!hit || s.size < hit.size)) hit = { j, n, size: s.size }; });
  pickJoint(hit?.j ?? null, hit?.n ?? 0); if (b && !hit && !isBase(b)) toast('Part ini tidak punya sendi yang bisa digerakkan');
}
function poseSide() { const j = pose.j; if (!j) return; const n = j.sides.length - (j.base ? 1 : 0); if (n < 2) { toast('Sisi satunya menempel di alas, jadi tidak bisa digerakkan'); return; } pose.side = (pose.side + 1) % n; poseShow(); }
function poseMode(m) {
  if (m === 'move' && pose.j && !pose.j.slide && pose.j.base) { toast('Model ini menempel di alas, jadi tidak bisa digeser utuh'); return; } pose.mode = m; poseShow();
}
function poseTurnBy(deg, axis) {
  const j = pose.j; if (!j || !Number.isFinite(deg) || !deg) return; const d = j.ball ? { X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, -1, 0), Z: new THREE.Vector3(0, 0, -1) }[axis] : j.d;
  poseCommit(about(j.p, d, deg * Math.PI / 180), [...j.sides[pose.side]].map(i => bricks.get(i)));
}
function poseReset() {
  const ch = [...bricks.values()].filter(b => { const s = pose.start.get(b.id); return s && s.m.elements.some((v, i) => Math.abs(v - b.m.elements[i]) > 1e-6); });
  if (ch.length) edit(ch.map(spec), ch.map(b => ({ ...spec(b), m: pose.start.get(b.id).m }))); else toast('Pose masih sama seperti awal');
}
function posePanel() {
  const { j, mode, js } = pose, el = $('pose'); el.hidden = false; $('stat').textContent = `${js.length} sendi bisa digerakkan`;
  const kind = j ? j.ball ? 'Sendi bola' : 'Engsel satu arah' : '', n = j ? moving().size : 0;
  el.innerHTML = `<div class="r"><h2>${j ? `${kind}, ${n} part ikut bergerak` : 'Klik titik biru atau part yang mau digerakkan'}</h2><button data-p="reset">Kembalikan pose awal</button><button class="go" data-p="close">Selesai</button></div>` + (j ? `<div class="r">
<div class="seg"><button data-p="turn" aria-pressed="${mode === 'turn'}">Putar <kbd>R</kbd></button><button data-p="move" aria-pressed="${mode === 'move'}">Geser <kbd>G</kbd></button></div><button data-p="side">Balik sisi <kbd>Tab</kbd></button>
${mode === 'turn' ? `<label for="deg">Putar tepat</label>${j.ball ? '<select id="degA" aria-label="Sumbu"><option>X</option><option>Y</option><option>Z</option></select>' : ''}<input id="deg" type="number" step="any" placeholder="derajat" inputmode="decimal"><button data-p="apply">Terapkan</button>` : ''}<output id="poseV"></output></div>` : '');
}
$('pose').addEventListener('click', e => {
  const a = e.target.closest('button')?.dataset.p; if (!a) return;
  ({ close: closePose, reset: poseReset, side: poseSide, turn: () => poseMode('turn'), move: () => poseMode('move'), apply: () => { const v = parseFloat($('deg').value), ax = $('degA')?.value; poseTurnBy(v, ax); if ($('deg')) { $('deg').value = Number.isFinite(v) ? v : ''; if (ax) $('degA').value = ax; } } })[a]();
});
$('pose').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'deg') $('pose').querySelector('[data-p=apply]').click(); });
function poseKey(e) {
  const c = e.ctrlKey || e.metaKey, k = e.key.length === 1 ? e.key.toUpperCase() : e.key; if (e.key === 'Control' || e.key === 'Shift') { giz.setRotationSnap(Math.PI / 12); giz.setTranslationSnap(10); return true; }
  if (c) return !(k === 'Z' || k === 'Y'); if (k === 'R') poseMode('turn'); else if (k === 'G') poseMode('move'); else if (k === 'Tab') poseSide(); else if (k === 'H') frame(true); else if (k === 'P') closePose(); else if (k === 'Escape') { if (pose.j) pickJoint(null); else closePose(); } return true;
}
addEventListener('keyup', e => { if (e.key === 'Control' || e.key === 'Shift') { giz.setRotationSnap(null); giz.setTranslationSnap(null); } });
$('poseBtn').onclick = openPose;

// ======================= sets and step-by-step guide =======================
let setsP; const getSets = () => setsP ??= fetch('data/sets.json').then(r => r.json()).catch(e => { setsP = null; throw e; });
let guide = null; const holes = new THREE.Group(); world.add(holes);
const holeMat = (c, o) => [topLine(c), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, side: THREE.DoubleSide })];
const HOLE = holeMat(0x0a62d0, .2), HERE = holeMat(0x12e65c, .72);      // still to do; and where the part in hand goes
$('sets').onclick = () => { if (pose) closePose(); showSets('semua'); };
async function showSets(tab, quiet) {
  try {
    const [l, m] = await Promise.all([getSets(), shelfAll()]);
    $('cards').innerHTML = l.map(s => `<article data-tag="${esc(s.tag)}"><img src="data/${esc(s.id)}.jpg" alt="${esc(s.name)}" loading="lazy"><h3>${esc(s.name)}</h3><small>${s.n} part, ${s.steps} langkah, ${esc(s.level.toLowerCase())}</small><p>${esc(s.desc)}</p><div class="r"><button class="go" data-g="${esc(s.id)}">Rakit</button><button class="f" data-o="${esc(s.id)}">Buka jadi</button></div></article>`).join('')
      + m.map(s => `<article data-tag="saya">${s.img ? `<img src="${esc(s.img)}" alt="">` : '<div class="noimg">Gambar muncul setelah dibuka</div>'}<h3>${esc(s.name)}</h3><small>${s.n.toLocaleString('id')} part${s.steps > 1 ? `, ${s.steps} langkah` : ''}</small><div class="r"><button class="go" data-mg="${esc(s.name)}">Rakit</button><button class="f" data-mo="${esc(s.name)}">Buka jadi</button><button class="f" data-md="${esc(s.name)}">Hapus</button></div></article>`).join('');
    $('mineNone').dataset.n = m.length; if (quiet) { for (const a of $('cards').children) a.hidden = true; return; } setFilter(tab); if (!$('dSet').open) $('dSet').showModal();
  } catch { toast('Daftar set gagal dimuat. Coba lagi.'); }
}
const setFilter = t => { for (const b of $('tags').children) b.ariaPressed = b.dataset.t === t; for (const a of $('cards').children) a.hidden = t !== 'semua' && a.dataset.tag !== t; $('omr').hidden = t !== 'omr'; $('omrNote').hidden = t === 'omr'; $('cards').hidden = t === 'omr'; if (t === 'omr') omrShow(); $('mineNone').hidden = t !== 'saya' || $('mineNone').dataset.n !== '0'; };
$('addMine').onclick = () => $('open').click();
$('tags').addEventListener('click', e => { if (e.target.dataset.t) setFilter(e.target.dataset.t); });
// ---- official sets from the LDraw OMR: through the local server, or on static hosting from a stored list plus the OMR's own download page ----
let omrT, omrFrom = 0, omrRun = 0; const api = async p => { if (omrSets) return p === 'status' ? { count: omrSets.length, updated: 1 } : (q => searchSets(omrSets, q.get('q'), q.get('theme'), +q.get('from')))(new URLSearchParams(p.slice(p.indexOf('?')))); const r = await fetch('api/omr/' + p), d = await r.json(); if (!r.ok) throw new Error(d.error); return d; };
(async () => {
  try { if (!LOCAL) throw 0; await api('status'); } catch { const r = await fetch('data/omr.json'); if (!r.ok) return; omrSets = (await r.json()).sets; }
  $('tags').querySelector('[data-t=omr]').hidden = false;
})().catch(() => {});
for (const box of ['omrList', 'omrPics']) $(box).addEventListener('error', e => { if (e.target.tagName === 'IMG') { const d = document.createElement('div'); d.className = 'noimg'; d.textContent = 'Tanpa gambar'; e.target.replaceWith(d); } }, true);
async function omrShow(more) {
  const run = ++omrRun; clearTimeout(omrT); if (!more) omrFrom = 0;
  try {
    const [st, have] = await Promise.all([api('status'), shelfAll()]), got = { has: s => have.some(x => x.omr === s.id || x.name === s.number || x.name.startsWith(s.number + ' ')) }, r = await api('search?' + new URLSearchParams({ q: $('omrQ').value, theme: $('omrTheme').value, from: omrFrom })); if (run !== omrRun) return;
    $('omrStat').textContent = st.error ? `Daftar gagal diperbarui: ${st.error}` : st.loading && !st.updated ? `Menyusun daftar set, ${st.count.toLocaleString('id')} dari ${(st.total || 0).toLocaleString('id')}. Yang sudah masuk bisa dicari.` : `${r.found.toLocaleString('id')} set ditemukan dari ${st.count.toLocaleString('id')}`;
    const keep = $('omrTheme').value; $('omrTheme').innerHTML = '<option value="">Semua tema</option>' + r.themes.map(t => `<option${t === keep ? ' selected' : ''}>${esc(t)}</option>`).join('');
    for (const s of r.sets) omrSeen.set(s.id, s);
    const html = r.sets.map(s => `<article><button class="pic" data-omr="${+s.id}" tabindex="-1" aria-hidden="true">${s.img?.startsWith('https://library.ldraw.org/') ? `<img src="${esc(s.img)}" alt="" loading="lazy">` : '<div class="noimg">Tanpa gambar</div>'}</button><div><h3>${esc(s.name)}</h3><small>${esc(s.number)}${s.year ? ', ' + s.year : ''}, ${esc(s.theme)}${s.models > 1 ? `, ${s.models} model` : ''}</small></div><button class="${got.has(s) ? 'f' : 'go'}" data-omr="${+s.id}" aria-label="Lihat ${esc(s.name)}">${got.has(s) ? 'Di koleksi' : 'Lihat'}</button></article>`).join('');
    if (more) $('omrList').insertAdjacentHTML('beforeend', html); else $('omrList').innerHTML = html; omrFrom += r.sets.length; $('omrMore').hidden = omrFrom >= r.found;
    if (st.loading && !more) omrT = setTimeout(() => { if (!$('omr').hidden && $('dSet').open && $('dSet').scrollTop < 300) omrShow(); }, 3000);
  } catch (e) { $('omrStat').textContent = 'Konektor OMR tidak menjawab: ' + e.message; }
}
let omrQT; $('omrQ').addEventListener('input', () => { clearTimeout(omrQT); omrQT = setTimeout(omrShow, 200); }); $('omrTheme').addEventListener('change', () => omrShow()); $('omrMore').onclick = () => omrShow(true);
$('omrList').addEventListener('click', e => { const b = e.target.closest('[data-omr]'); if (b) omrOpen(omrSeen.get(+b.dataset.omr)); });
// Preview of one official set. Importing needs the local server or the relay; without either, the file is downloaded and handed back.
const omrSeen = new Map(), omrDirect = () => !omrSets || !!OMR_RELAY; let omrNow = null;
const omrName = (s, files, m) => `${s.number} - ${s.name}` + (files.length > 1 ? ` - ${m.name}` : ''), omrPic = m => m.key && OMR_MEDIA + m.key + '.png';
async function omrOpen(s, say = '') {
  omrNow = { s, files: [] }; const now = omrNow; $('tOmr').textContent = s.name; $('omrMeta').textContent = [s.number, s.year, s.theme].filter(Boolean).join(', '); $('omrSay').textContent = say; $('omrDo').innerHTML = $('omrPics').innerHTML = '';
  $('omrSrc').innerHTML = `Model dari <a href="https://library.ldraw.org/omr/sets/${+s.id}" target="_blank" rel="noopener">LDraw OMR</a>. Nama pembuat dan lisensinya tertulis di berkasnya.`; if (!$('dOmr').open) $('dOmr').showModal();
  try { now.files = omrSets ? setFiles(s) : (await api('set/' + s.id)).models.map(m => ({ ...m, key: fileKey(m.img) })); } catch (e) { $('omrSay').textContent = 'Daftar model gagal dimuat: ' + e.message; return; }
  if (now === omrNow) await omrDraw();
}
async function omrDraw(failed) {
  const { s, files } = omrNow, have = new Map((await shelfAll()).map(x => [x.name, x])), own = m => [omrName(s, files, m), m.key?.split('/')[1]].find(n => have.has(n)), left = files.filter(m => !own(m)), hand = !omrDirect() || failed;
  $('omrDo').innerHTML = !left.length ? '' : hand ? `${left.length === 1 ? `<a class="go" href="${esc(OMR_MEDIA + left[0].key + '.mpd')}">1. Unduh berkas</a>` : ''}<button class="${left.length === 1 ? 'f' : 'go'}" data-pick>${left.length === 1 ? '2. Masukkan berkasnya' : 'Masukkan berkasnya'}</button>` : `<button class="go" data-get>${left.length > 1 ? `Impor ${left.length} model` : 'Impor'}</button>`;
  if (hand && left.length && !failed) $('omrSay').textContent = left.length > 1 ? 'Unduh model yang kamu mau, lalu masukkan berkasnya. Bisa juga ditarik ke sini.' : 'Setelah terunduh, pilih berkasnya atau tarik ke sini.';
  $('omrPics').innerHTML = files.map(m => { const n = own(m), pic = omrPic(m); return `<div>${pic ? `<img src="${esc(pic)}" alt="Gambar ${esc(m.name)}">` : '<div class="noimg">Tanpa gambar</div>'}${files.length > 1 ? `<h3>${esc(m.name)}</h3>` : '<h3></h3>'}<div class="r">${n ? `<button class="go" data-g="${esc(n)}">Rakit</button><button class="f" data-o="${esc(n)}">Buka jadi</button>` : hand && left.length > 1 ? `<a class="f" href="${esc(OMR_MEDIA + m.key + '.mpd')}">Unduh</a>` : ''}</div></div>`; }).join('');
}
$('dOmr').addEventListener('click', async e => {
  const t = e.target, { g, o } = t.dataset; if (g || o) { $('dOmr').close(); $('dSet').close(); openMine(g || o, !!g); return; } if ('pick' in t.dataset) { $('open').click(); return; } if (!('get' in t.dataset)) return;
  const now = omrNow, { s, files } = now, have = new Set((await shelfAll()).map(x => x.name)); t.disabled = true; let bad = null, kept = true, n = 0;
  for (const m of files) { const name = omrName(s, files, m); if (have.has(name)) continue; if (now === omrNow) $('omrSay').textContent = `Mengambil ${files.length > 1 ? m.name : 'model'}…`;
    try { const text = await fetch(`${omrSets ? OMR_RELAY : 'api/omr/file'}/${m.key}.mpd`, { signal: AbortSignal.timeout(30000) }).then(r => { if (!r.ok) throw new Error('server menjawab ' + r.status); return r.text(); }); kept &&= (await addText(name, text, omrPic(m), s.id)).kept; n++; } catch (x) { bad = x; } }
  if (n) omrShow(); if (now !== omrNow) return; await omrDraw(!!bad);
  $('omrSay').textContent = bad ? `Gagal diambil otomatis (${bad.message}). Unduh berkasnya, lalu masukkan sendiri.` : kept ? 'Masuk ke Koleksi saya.' : 'Masuk, tapi browser ini tidak mengizinkan penyimpanan, jadi hilang saat halaman ditutup.';
});
$('dOmr').addEventListener('close', () => { omrNow = null; });
/** A file straight from the OMR keeps its own name, like 148-1.mpd or "148-1 (1).mpd": give it the set's name and picture. */
function omrKnow(file) {
  const base = file.replace(/\.mpd$/i, '').replace(/ \(\d+\)$/, ''), sets = omrNow ? [omrNow.s] : omrSets ?? [];
  for (const s of sets) { const files = omrNow?.files.length ? omrNow.files : setFiles(s), m = files.find(m => m.key?.split('/')[1] === base); if (m) return { name: omrName(s, files, m), img: omrPic(m), id: s.id }; } return null;
}
$('cards').addEventListener('click', async e => {
  const { g, o, mg, mo, md } = e.target.dataset; if (md) { await shelfDel(md); showSets('saya'); return; } if (mg || mo) { $('dSet').close(); openMine(mg || mo, !!mg); return; } if (!g && !o) return; const s = (await getSets()).find(x => x.id === (g || o)); $('dSet').close();
  if (o) { load(s.ldr); return; }
  try { toast('Menyiapkan set…', 0); const made = await W.realize(W.parseLDR(s.ldr).list); $('toast').hidden = true; openGuide(made.map(spec), s); } catch { toast('Set gagal dimuat. Cek koneksi lalu coba lagi.'); }
});
$('guideBtn').onclick = () => {
  if (guide) { closeGuide(); return; } const l = [...bricks.values()]; if (l.every(isBase)) { toast('Model masih kosong. Pilih set dulu, atau pasang beberapa part.'); return; }
  stopSim(); drop(); const st = W.autoSteps(l); openGuide(l.map(b => ({ ...spec(b), step: st.get(b.id) })), { name: mine ?? 'Model kamu', own: true, id: mine && 'saya.' + mine });
};
function openGuide(all, meta) {
  if (pose) closePose();
  stopSim(); drop(); if (guide) closeGuide(); saveNow(); sel.clear(); setPaint(false); outline();
  const nums = [...new Set(all.map(s => s.step))].sort((a, b) => a - b), prev = [...bricks.values()].map(spec);
  all = all.map(s => ({ ...s, was: s.step, step: nums.indexOf(s.step) + 1 })); for (const s of prev) take(bricks.get(s.id));
  for (const s of all) s.b = W.makeBrick(partNow(s.pid), s.col, s.m, s.id, s.was);
  guide = { all, prev, meta, max: nums.length, cur: 0, build: false, got: new Set() }; document.body.classList.add('guiding'); $('guideBtn').ariaPressed = 'true';
  const x = bounds(all.map(s => s.b)); fitSun(x); setTimeout(() => guide && frame(true, all.map(s => s.b)), 90);
  const at = !meta.id ? 1 : Math.min(+store.get('bata.guide.' + meta.id) || 1, nums.length); showStep(at);
}
function closeGuide() {
  const g = guide; if (!g) return; stopSim(); drop(); guide = null; unglow(holes); document.body.classList.remove('guiding'); $('guide').hidden = true; $('guideBtn').ariaPressed = 'false';
  const now = [...bricks.values()].map(spec);
  if (g.meta.own) { for (const s of now) take(bricks.get(s.id)); for (const s of g.prev) put(W.makeBrick(partNow(s.pid), s.col, s.m, s.id, s.step)); }
  else { undo.push([g.prev, now]); redo = []; }
  changed();
}
const todo = () => guide.all.filter(s => s.step === guide.cur && !guide.got.has(s.id));
function showStep(n) {
  stopSim(); drop(); const g = guide, fwd = n > g.cur; g.cur = Math.max(1, Math.min(g.max, n)); g.got.clear(); if (g.meta.id) store.set('bata.guide.' + g.meta.id, g.cur);
  const fresh = [];
  for (const s of g.all) { const want = s.step < g.cur || !g.build && s.step === g.cur, has = bricks.has(s.id); if (want && !has) { put(s.b); if (s.step === g.cur) fresh.push(s.b); } else if (!want && has) take(s.b); }
  if (!g.build) { sel = new Set(g.all.filter(s => s.step === g.cur).map(s => s.id)); outline(null, NEW); sel.clear(); if (fwd) dropIn(fresh); } else outline();
  panel(); draw();
}
function dropIn(list) {
  if (matchMedia('(prefers-reduced-motion:reduce)').matches || !list.length) return; const t0 = performance.now(), g = guide, cur = g.cur; marks.visible = false;
  (function go(t) {
    const live = guide === g && g.cur === cur && !sim, f = live ? Math.min(1, (t - t0) / 380) : 1, y = -70 * (1 - f) ** 2;
    for (const b of list) if (bricks.has(b.id)) moveTo(b, mw.makeTranslation(0, y, 0));
    if (f < 1) requestAnimationFrame(go); else marks.visible = true; draw();
  })(t0);
}
const kindOf = s => s.pid + '|' + s.col, heldKind = () => ghost ? ghost.items[0].part.id + '|' + ghost.items[0].col : '';
function showHoles() {
  unglow(holes); if (!guide?.build) return; const k = heldKind(), here = [], rest = []; for (const s of todo()) (kindOf(s) === k ? here : rest).push(s.b);
  glow(holes, rest, HOLE, 4); glow(holes, here, HERE, 6);
}
const guideStat = () => { $('stat').textContent = `${guide.meta.name}: ${bricks.size} dari ${guide.all.length} part`; };
const canRun = () => guide.cur === guide.max && !todo().length || guide.cur === guide.max && !guide.build;
let panelOf = null;
function panel() {
  const g = guide, el = $('guide'), kinds = new Map(); el.hidden = false; showHoles(); guideStat();
  for (const s of g.all) if (s.step === g.cur) { const k = s.pid + '|' + s.col, o = kinds.get(k) ?? kinds.set(k, { s, n: 0, left: 0 }).get(k); o.n++; if (!g.got.has(s.id)) o.left++; }
  const foc = el.contains(document.activeElement) ? document.activeElement.dataset.g : null;
  const last = g.cur === g.max, fin = last && (!g.build || !todo().length), held = heldKind(), foot = `<button data-g="prev" ${g.cur === 1 ? 'disabled' : ''}>Mundur</button><input id="stepR" type="range" min="1" max="${g.max}" value="${g.cur}" aria-label="Pilih langkah">${fin ? '<button class="go" data-g="close">Selesai</button>' : `<button class="go" data-g="next">${g.build && todo().length ? 'Pasangkan sisanya' : 'Lanjut'}</button>`}`;
  if (panelOf === g && el.dataset.k === g.cur + '|' + g.build) {      // same step: only the numbers changed, so the pictures stay
    for (const b of el.querySelectorAll('[data-k]')) { const o = kinds.get(b.dataset.k); b.ariaPressed = String(b.dataset.k === held); b.disabled = g.build && !o.left; b.querySelector('b').textContent = `${g.build ? o.left : o.n}×`; }
    el.lastElementChild.innerHTML = foot; if (foc) el.querySelector(`[data-g="${foc}"]`)?.focus(); return;
  }
  panelOf = g; el.dataset.k = g.cur + '|' + g.build;
  el.innerHTML = `<div class="r"><h2>Langkah ${g.cur} dari ${g.max}</h2><div class="seg"><button data-g="view" aria-pressed="${!g.build}">Lihat</button><button data-g="build" aria-pressed="${g.build}">Rakit sendiri</button></div><button data-g="close">Tutup panduan</button></div>
<div id="tray">${[...kinds].map(([k, o]) => `<button data-k="${esc(k)}" aria-pressed="${k === held}" ${g.build && !o.left ? 'disabled' : ''} title="${esc(nice(lib.parts.get(o.s.pid)))}"><canvas width="${TW}" height="${TW}" data-id="${esc(o.s.pid)}" data-col="${o.s.col}"></canvas><b>${g.build ? o.left : o.n}×</b><span>${esc(nice(lib.parts.get(o.s.pid)))}</span></button>`).join('')}</div>
<div class="r">${foot}</div>`;
  if (foc) el.querySelector(`[data-g="${foc}"]`)?.focus();
  for (const c of el.querySelectorAll('canvas')) queue.add(c); pump();
}
function guideGo(d) {
  const g = guide; if (d > 0 && g.build && todo().length) { for (const s of todo()) { g.got.add(s.id); put(s.b); } drop(); panel(); draw(); return; }
  if (d > 0 && g.cur === g.max) return; showStep(g.cur + d);
}
$('guide').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const a = b.dataset.g;
  if (a === 'close') closeGuide(); else if (a === 'next') guideGo(1); else if (a === 'prev') guideGo(-1);
  else if (a === 'view' || a === 'build') { guide.build = a === 'build'; const c = guide.cur; guide.cur = 0; showStep(c); if (guide.build) toast('Klik part di bawah. Tempatnya jadi hijau, sisanya biru.'); }
  else if (b.dataset.k) { if (!guide.build) { toast('Pilih Rakit sendiri kalau mau memasangnya satu per satu'); return; } const [pid, col] = b.dataset.k.split('|'); last = null; hold1(pid, +col); }
});
const dock = new ResizeObserver(() => { const el = $('pose').hidden ? $('guide') : $('pose'); view.style.setProperty('--gb', el.hidden ? '0px' : el.offsetHeight + 24 + 'px'); }); dock.observe($('guide')); dock.observe($('pose'));
$('guide').addEventListener('change', e => { if (e.target.id === 'stepR') showStep(+e.target.value); });
function hold1(pid, col) { grab([{ part: partNow(pid), col, m: new THREE.Matrix4() }]); panel(); }
const scr = b => { const c = b.box.getCenter(new THREE.Vector3()), r = view.getBoundingClientRect(), v = new THREE.Vector3(c.x, -c.y, -c.z).project(camera); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; };
function guideAim(e) {
  const i = ghost.items[0]; let best = null, bd = 110;
  for (const s of todo()) if (s.pid === i.part.id && s.col === i.col) { const [x, y] = scr(s.b), d = Math.hypot(x - e.x, y - e.y); if (d < bd) { bd = d; best = s; } }
  if (!best) return false; ghost.at = { m: best.m, target: best }; hold.matrix.copy(best.m); hold.matrixWorldNeedsUpdate = true; hold.visible = true; ghost.lines.color.set(0x12e65c); for (const x of hold.children) if (x.isMesh) x.material.emissive.set(0); draw(); return true;
}
function fill(s) {
  const g = guide, k = s.pid + '|' + s.col; g.got.add(s.id); put(s.b); const more = todo().some(t => t.pid + '|' + t.col === k);
  if (!more) drop(); else if (ghost) aim(last); panel(); draw();
  if (!todo().length) { if (g.cur < g.max) setTimeout(() => { if (guide === g && g.build && !todo().length) showStep(g.cur + 1); }, 450); else toast(g.all.some(t => /Motor/.test(lib.parts.get(t.pid).title)) ? 'Jadi! Klik Nyalakan untuk menjalankannya.' : 'Jadi! Semua part sudah terpasang.', 5000); }
}
function guideTap(p) {
  if (ghost) { const w = ghost; aim(p); if (ghost === w && ghost.at?.target) place(); else toast('Belum pas. Klik di dekat yang hijau.'); return; } if (!guide.build) return;
  const ray = rayAt(p), v = new THREE.Vector3(); let best = null, bd = 1e9;
  for (const s of todo()) if (ray.intersectBox(s.b.box, v)) { const d = v.distanceTo(ray.origin); if (d < bd) { bd = d; best = s; } }
  if (best) fill(best);
}

// ======================= start =======================
theme();
(async () => {
  try { await loadCatalog(); } catch { $('stat').textContent = 'Katalog gagal dimuat. Muat ulang halaman.'; return; }
  $('grp').innerHTML = '<option value="*">Semua kategori</option>' + lib.groups.map(g => `<option>${esc(g)}</option>`).join('');
  swatches(); filter();
  const saved = store.get('bata.model');
  if (!saved || !await load(saved)) await load((await getSets()).find(s => s.id === 'kincir').ldr);
  undo = []; changed();
  Object.assign(window, { __bata: { W, lib, THREE, camera, renderer, pools, render, controls, choose, aim, frame, get ghost() { return ghost; }, get sel() { return sel; }, get sim() { return sim; }, get link() { return link; }, get alt() { return alt; }, get pose() { return pose; }, giz, proxy, poseTurnBy, get guide() { return guide; }, draw } });
})();
