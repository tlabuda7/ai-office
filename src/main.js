// Entry point: renderer, camera, touch controls, tap-to-select, and scene assembly.
//
// URL parameters for development (tools/shot.mjs uses them):
//   only=office,street,characters   build only these parts
//   az, el, zoom                    start camera azimuth and elevation (radians) and zoom factor
//   tx, ty, tz                      start camera target
//   nomerge=1                       skip the static-mesh merge

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { L } from './layout.js';
import { buildLighting } from './lighting.js';

const params = new URLSearchParams(location.search);
const num = (k, d) => (params.has(k) ? parseFloat(params.get(k)) : d);
const only = params.get('only')?.split(',');
const wants = part => !only || only.includes(part);

const canvas = document.getElementById('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch (e) {
  document.getElementById('fail').style.display = 'flex';
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(24, 1, 1, 400);

// ---------- Camera rig: a god view that turns and zooms but never walks ----------

const HOME = { az: 0.5, el: 0.66, zoom: 1, target: new THREE.Vector3(0, 2.2, -1.0) };
const LIMIT = { azMin: -0.45, azMax: 1.25, elMin: 0.45, elMax: 1.2, zoomMin: 0.22, zoomMax: 1.12 };
// How far the target may be panned once zoomed in.
const BOUNDS = new THREE.Box3(new THREE.Vector3(-4, 0.3, -4.6), new THREE.Vector3(4, 4.6, 2.6));
// Screen margins of the fit, in CSS pixels: the bottom leaves room for the hint and the name card.
const MARGIN = { side: 10, top: 28, bottom: 64 };

// The outline of the whole diorama: the block, the roofline and the two pole tops. At zoom 1 all
// of it is inside the frame at every allowed azimuth.
const b = L.base, bl = L.building, roofY = L.office.floorY + L.office.wallH + 0.1;
const HULL = [];
for (const x of [b.xMin, b.xMax]) for (const z of [b.zMin, b.zMax]) HULL.push([x, 0, z], [x * 0.96, -b.depth, z < -1 ? z * 0.96 : z * 0.94]);
for (const x of [bl.xMin, bl.xMax]) HULL.push([x, roofY, bl.zMin], [x, L.office.floorY + 0.4, bl.zMax]);
HULL.push([bl.xMin, roofY, bl.zMax], [L.pole.x, L.pole.h + 0.1, L.pole.z], [L.streetlamp.x, L.streetlamp.poleH + 0.1, L.streetlamp.z]);

const start = { az: num('az', HOME.az), el: num('el', HOME.el), zoom: num('zoom', HOME.zoom) };
const goal = { ...start, target: HOME.target.clone() };
// The user's pan is kept as an offset from home; the target is derived from it (see clampGoal).
const pan = new THREE.Vector3();
const devTarget = ['tx', 'ty', 'tz'].some(k => params.has(k));   // a start target from the URL is used as given
const cur = { az: goal.az, el: goal.el, zoom: goal.zoom, target: goal.target.clone() };
let fitDistance = 60;

// Distance at which every hull point is inside the margins, looking at `target` from (az, el).
function distanceToFit(target, az, el, tanH, tanV, m) {
  const sa = Math.sin(az), ca = Math.cos(az), se = Math.sin(el), ce = Math.cos(el);
  let d = 0, lo = Infinity, hi = -Infinity;
  for (const p of HULL) {
    const x = p[0] - target.x, y = p[1] - target.y, z = p[2] - target.z;
    const r = x * ca - z * sa;                       // along the camera's right
    const u = -x * sa * se + y * ce - z * ca * se;   // along the camera's up
    const f = -(x * sa * ce + y * se + z * ca * ce); // away from the camera
    d = Math.max(d, Math.abs(r) / (tanH * m.x) - f, u / (tanV * m.top) - f, -u / (tanV * m.bottom) - f);
    lo = Math.min(lo, u); hi = Math.max(hi, u);
  }
  return { d, mid: (lo + hi) / 2 };
}

let lastW = 0, lastH = 0;
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h || (w === lastW && h === lastH)) return;   // not laid out yet, or nothing changed
  lastW = w; lastH = h;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), tanH = tanV * camera.aspect;
  const m = { x: 1 - (2 * MARGIN.side) / w, top: 1 - (2 * MARGIN.top) / h, bottom: 1 - (2 * MARGIN.bottom) / h };
  // Fit every azimuth so turning never crops a corner, for a range of home heights. Then take the
  // height that centres the block between the top margin and the hint (a touch above centre, as
  // its mass is low), unless that costs noticeably more distance, as it does on a wide screen.
  const tries = [];
  const t = HOME.target.clone();
  for (let y = 0.4; y <= 3.6; y += 0.1) {
    t.y = y;
    let d = 0;
    for (let i = 0; i <= 8; i++) d = Math.max(d, distanceToFit(t, LIMIT.azMin + ((LIMIT.azMax - LIMIT.azMin) * i) / 8, HOME.el, tanH, tanV, m).d);
    const mid = distanceToFit(t, HOME.az, HOME.el, tanH, tanV, m).mid;
    tries.push({ y, d, off: Math.abs(mid / (d * tanV) - (MARGIN.bottom - MARGIN.top) / h - 0.06) });
  }
  const dMin = Math.min(...tries.map(c => c.d));
  let best = tries[0];
  for (const c of tries) { c.score = c.off + 4 * (c.d / dMin - 1); if (c.score < best.score) best = c; }
  fitDistance = best.d;
  HOME.target.y = best.y;
  clampGoal();
}
new ResizeObserver(resize).observe(canvas);
window.addEventListener('resize', resize);

function clampGoal() {
  goal.az = THREE.MathUtils.clamp(goal.az, LIMIT.azMin, LIMIT.azMax);
  goal.el = THREE.MathUtils.clamp(goal.el, LIMIT.elMin, LIMIT.elMax);
  goal.zoom = THREE.MathUtils.clamp(goal.zoom, LIMIT.zoomMin, LIMIT.zoomMax);
  // Keep the looked-at point inside the diorama. The allowed box grows from nothing at full zoom-out
  // (so the whole block stays centred) to the full bounds once zoomed in, and the pan is trimmed to
  // it, so the view never lurches as the zoom changes.
  const allow = devTarget ? 1 : THREE.MathUtils.clamp((LIMIT.zoomMax - goal.zoom) / 0.3, 0, 1);
  panBox.min.copy(HOME.target).lerp(BOUNDS.min, allow).min(HOME.target);
  panBox.max.copy(HOME.target).lerp(BOUNDS.max, allow).max(HOME.target);
  goal.target.copy(HOME.target).add(pan);
  panBox.clampPoint(goal.target, goal.target);
  pan.copy(goal.target).sub(HOME.target);
}
const panBox = new THREE.Box3();

function placeCamera(dt) {
  const k = 1 - Math.exp(-dt * 12);
  cur.az += (goal.az - cur.az) * k;
  cur.el += (goal.el - cur.el) * k;
  cur.zoom += (goal.zoom - cur.zoom) * k;
  cur.target.lerp(goal.target, k);
  const d = fitDistance * cur.zoom, ce = Math.cos(cur.el);
  camera.position.set(
    cur.target.x + d * Math.sin(cur.az) * ce,
    cur.target.y + d * Math.sin(cur.el),
    cur.target.z + d * Math.cos(cur.az) * ce,
  );
  camera.lookAt(cur.target);
}

// ---------- Touch and mouse ----------

const pointers = new Map();
let tapStart = null;
let pinch = null;

function pinchState() {
  const [a, b] = [...pointers.values()];
  return { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
}

const worldPerPx = zoom => (2 * fitDistance * zoom * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / canvas.clientHeight;
const camRight = new THREE.Vector3(), camUp = new THREE.Vector3();

// Slide the target in the screen plane by a pixel delta.
function panBy(dx, dy) {
  const k = worldPerPx(goal.zoom);
  camRight.setFromMatrixColumn(camera.matrixWorld, 0);
  camUp.setFromMatrixColumn(camera.matrixWorld, 1);
  pan.addScaledVector(camRight, -dx * k).addScaledVector(camUp, dy * k);
}

// Zoom by a factor while keeping what is under the screen point (x, y) under it, so a pinch
// zooms into the spot between the fingers rather than the middle of the block.
function zoomAbout(factor, x, y) {
  const before = goal.zoom;
  goal.zoom = THREE.MathUtils.clamp(before * factor, LIMIT.zoomMin, LIMIT.zoomMax);
  const r = canvas.getBoundingClientRect();
  const shift = (1 - goal.zoom / before) * worldPerPx(before);
  camRight.setFromMatrixColumn(camera.matrixWorld, 0);
  camUp.setFromMatrixColumn(camera.matrixWorld, 1);
  pan.addScaledVector(camRight, (x - r.left - r.width / 2) * shift).addScaledVector(camUp, -(y - r.top - r.height / 2) * shift);
}

canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) tapStart = { x: e.clientX, y: e.clientY, t: performance.now() };
  else { tapStart = null; pinch = pinchState(); }
});

canvas.addEventListener('pointermove', e => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (pointers.size === 1) {
    goal.az -= dx * 0.006;
    goal.el += dy * 0.005;
  } else if (pointers.size === 2 && pinch) {
    const now = pinchState();
    if (now.dist > 0 && pinch.dist > 0) zoomAbout(pinch.dist / now.dist, now.mx, now.my);
    panBy(now.mx - pinch.mx, now.my - pinch.my);
    pinch = now;
  }
  clampGoal();
});

function release(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  pinch = pointers.size === 2 ? pinchState() : null;
  if (tapStart && e.type === 'pointerup') {
    const moved = Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y);
    if (moved < 10 && performance.now() - tapStart.t < 400) tap(e.clientX, e.clientY);
  }
  tapStart = null;
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);

canvas.addEventListener('wheel', e => {
  e.preventDefault();
  zoomAbout(Math.exp(e.deltaY * 0.0012), e.clientX, e.clientY);
  clampGoal();
}, { passive: false });

// ---------- People: tap one and they look up at you ----------

// Each person is { id, name, role, root, head, headRest, hit, lookYaw }:
//   head is a pivot at the neck whose local +z is the way the face points
//   headRest is the head's orientation in the current pose (characters.js keeps it up to date)
//   hit is an invisible mesh around the body used for tap detection
//   lookYaw is set here: how far the body should twist toward the viewer (characters.js applies it)
let people = [];
let cast = null;
let world = null;
let office = null;
let selected = null;
const raycaster = new THREE.Raycaster();
const card = document.getElementById('card');

function tap(x, y) {
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  // Scenery in front of a person blocks the tap: find the nearest solid static surface on the ray.
  const solid = world.children.filter(o => o.isMesh && !o.material.transparent && o.material.blending === THREE.NormalBlending);
  const wall = raycaster.intersectObjects(solid, false)[0]?.distance ?? Infinity;
  let person = null;
  for (const p of people) {
    // A hit on the body itself counts at its own distance; a near miss inside the generous box
    // counts at the middle of the box, so a finger does not have to be exact.
    const boxHits = raycaster.intersectObject(p.hit, false);
    if (!boxHits.length) continue;
    const body = raycaster.intersectObject(p.root, true).find(h => h.object !== p.hit);
    const at = body ? body.distance : (boxHits[0].distance + boxHits[boxHits.length - 1].distance) / 2;
    if (at - 0.05 < wall && (!person || at < person.at)) person = { p, at };
  }
  select(person && person.p === selected ? null : person?.p ?? null);
}

function select(person) {
  selected = person;
  card.classList.toggle('on', !!person);
  if (person) {
    document.getElementById('card-name').textContent = person.name;
    document.getElementById('card-role').textContent = person.role;
  }
}

const lookMatrix = new THREE.Matrix4();
const lookQuat = new THREE.Quaternion();
const wantQuat = new THREE.Quaternion();
const eye = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const NECK = 1.15;      // how far a head turns away from straight ahead on the shoulders (radians)
const BODY = 0.9;       // how far the spine and chest twist to help

function turnHeads(dt) {
  for (const p of people) {
    wantQuat.copy(p.headRest);
    p.lookYaw = 0;
    if (p === selected) {
      // The body takes about half of the turn toward the viewer...
      eye.copy(camera.position);
      p.root.worldToLocal(eye);
      p.lookYaw = THREE.MathUtils.clamp(Math.atan2(eye.x, eye.z) * 0.5, -BODY, BODY);
      // ...and the head aims its +z at the camera, as far as a neck can turn on the shoulders.
      eye.copy(camera.position);
      p.head.parent.worldToLocal(eye);
      lookMatrix.lookAt(eye, p.head.position, UP);
      lookQuat.setFromRotationMatrix(lookMatrix);
      wantQuat.identity().rotateTowards(lookQuat, NECK);
    }
    p.head.quaternion.slerp(wantQuat, 1 - Math.exp(-dt * 7));
  }
}

// ---------- Static merge: a handful of draw calls for everything that never moves ----------

// Plain coloured materials (no texture, no glow, not glass) differ only in colour and finish, so
// their meshes are merged across materials: the colour goes into the vertices and the finish is
// rounded to a few steps. Everything else is merged per material. A mesh can opt out of the
// cross-material merge with userData.keepMaterial (the lane does, for the wet look later).
const finishes = new Map();
function finishFor(m) {
  const rough = Math.min(1, Math.round(m.roughness / 0.15) * 0.15), metal = Math.round(m.metalness / 0.35) * 0.35;
  const key = `${rough.toFixed(2)}|${metal.toFixed(2)}|${m.side}|${m.flatShading}`;
  if (!finishes.has(key)) finishes.set(key, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, metalness: metal, side: m.side, flatShading: m.flatShading }));
  return finishes.get(key);
}

function mergeStatic(root) {
  const buckets = new Map();
  const done = [];
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material)) return;
    for (let a = o; a; a = a.parent) if (a.userData.dynamic || a.visible === false) return;
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    g.applyMatrix4(o.matrixWorld);
    const m = o.material;
    const plain = m.isMeshStandardMaterial && !m.map && !m.transparent && !m.vertexColors && m.emissive.getHex() === 0 && !o.userData.keepMaterial;
    let material = m;
    if (plain) {
      material = finishFor(m);
      const n = g.attributes.position.count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { col[i * 3] = m.color.r; col[i * 3 + 1] = m.color.g; col[i * 3 + 2] = m.color.b; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.deleteAttribute('uv');
    }
    const key = `${material.uuid}|${o.castShadow}|${o.receiveShadow}`;
    if (!buckets.has(key)) buckets.set(key, { material, cast: o.castShadow, receive: o.receiveShadow, list: [] });
    buckets.get(key).list.push(g);
    done.push(o);
  });
  for (const o of done) o.parent.remove(o);
  for (const b of buckets.values()) {
    const m = new THREE.Mesh(mergeGeometries(b.list, false), b.material);
    m.castShadow = b.cast; m.receiveShadow = b.receive;
    m.matrixAutoUpdate = false;
    root.add(m);
    for (const g of b.list) g.dispose();
  }
  // Drop the groups the merge left empty, and freeze what never moves.
  const prune = o => {
    for (const c of [...o.children]) {
      if (c.userData.dynamic) continue;
      prune(c);
      if (!c.isMesh && !c.children.length) o.remove(c);
      else { c.updateMatrix(); c.matrixAutoUpdate = false; }
    }
  };
  prune(root);
}

// ---------- Assemble ----------

async function build() {
  const kit = await import('./kit.js');
  world = new THREE.Group();
  world.name = 'world';
  scene.add(world);
  buildLighting(scene);

  if (wants('street')) world.add((await import('./street.js')).buildStreet(kit, L));
  if (wants('office')) {
    office = (await import('./office.js')).buildOffice(kit, L);
    world.add(office);
  }
  if (wants('characters')) {
    cast = (await import('./characters.js')).buildCharacters(kit, L);
    world.add(cast.group);
    people = cast.people;
  }
  if (!params.has('nomerge')) mergeStatic(world);
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  placeCamera(dt);
  camera.updateMatrixWorld();
  if (cast) cast.update(now / 1000, dt);
  turnHeads(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

resize();
if (devTarget) pan.set(num('tx', HOME.target.x), num('ty', HOME.target.y), num('tz', HOME.target.z)).sub(HOME.target);
clampGoal();
cur.target.copy(goal.target);
build().then(() => {
  // Handles for the next steps: live task cards and character states.
  //   __office.setBoardCards([{ id, col, colour, who, title }])
  //   __office.setState('jess', 'standing' | 'typing' | 'walking', opts)
  window.__office = {
    THREE, renderer, scene, camera, people, goal, select, ready: true,
    setBoardCards: office?.userData.setBoardCards, setState: cast?.setState,
  };
  requestAnimationFrame(frame);
}).catch(err => {
  console.error(err);
  document.getElementById('fail').style.display = 'flex';
  window.__office = { ready: false, error: String(err) };
});
