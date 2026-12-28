// The scene: renderer, camera, touch controls, tap-to-select, and scene assembly. Loaded by
// src/boot.js (which refuses to start inside a frame on another site).
//
// URL parameters for development (tools/shot.mjs uses them). None of them reaches the page as text;
// a value that is not a number is ignored:
//   only=office,street,characters   build only these parts
//   az, el, zoom                    start camera azimuth and elevation (radians) and zoom factor
//   tx, ty, tz                      start camera target
//   nomerge=1                       skip the static-mesh merge
//   routine=fast | off              read by director.js: the office routine sooner, or not at all
//   brain=scripted | fake           read by brain/index.js: no local model, or a pretend one.
//                                   brain=fake and brainfail are honoured only on localhost.
//
// Selection: select(person | null) is the ONLY way the selection changes (a tap on the canvas, the
// talk bar's close button and chat.say() all go through it). It tells everyone who asked through
// selectListeners; chat.js listens there and does the rest (director.engage / release, the talk
// bar, stopping speech). main.js itself:
//   - eases the camera in on the selected person and back out afterwards (see select, talkFocus)
//   - turns their head to the camera (turnHeads) and puts a soft ring on the floor under them
//   - slides the picture so they stay clear of the talk bar (liftFor)
// Taps pick people in screen space first (pickOnScreen), so a finger only has to land near them.

import * as THREE from '../vendor/three/build/three.module.min.js';
import { mergeGeometries } from '../vendor/three/examples/jsm/utils/BufferGeometryUtils.js';
import { L } from './layout.js';
import { buildLighting } from './lighting.js';

const params = new URLSearchParams(location.search);
// A number from the address, or the default when it is missing or not a number.
const num = (k, d) => { const v = params.has(k) ? parseFloat(params.get(k)) : d; return Number.isFinite(v) ? v : d; };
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
  // Zooming in homes on the middle of the office: the point the camera looks at slides from the
  // whole-block home to the office centre over the first part of the zoom. While someone is
  // selected the camera looks at them instead.
  const t = devTarget ? 0 : THREE.MathUtils.smoothstep((1 - goal.zoom) / 0.4, 0, 1);
  if (selected) focus.copy(talkFocus);
  else focus.copy(HOME.target).lerp(OFFICE_CENTRE, t);
  // A two-finger pan moves away from that point, within a box that opens up as the zoom goes in,
  // so the whole block stays centred when zoomed out.
  const allow = devTarget || selected ? 1 : THREE.MathUtils.clamp((LIMIT.zoomMax - goal.zoom) / 0.3, 0, 1);
  panBox.min.copy(focus).lerp(BOUNDS.min, allow).min(focus);
  panBox.max.copy(focus).lerp(BOUNDS.max, allow).max(focus);
  goal.target.copy(focus).add(pan);
  panBox.clampPoint(goal.target, goal.target);
  pan.copy(goal.target).sub(focus);
}
const panBox = new THREE.Box3();
const focus = new THREE.Vector3();
// Talking to someone: the camera eases in to TALK_ZOOM (or stays nearer if it already was) and
// looks at their head. `before` is the view to go back to when the conversation ends.
const TALK_ZOOM = 0.3;
const talkFocus = new THREE.Vector3();
const before = { zoom: 1, pan: new THREE.Vector3() };
const headAt = new THREE.Vector3();
// Their head moves a little all the time (breathing, nodding). The camera only follows when they
// have really moved, for example when they finish sitting down.
function followSelected() {
  if (!selected) return;
  selected.head.getWorldPosition(headAt);
  if (headAt.distanceToSquared(talkFocus) > 0.09) { talkFocus.copy(headAt); clampGoal(); }
}
// Middle of the upstairs room, a little above desk height.
const OFFICE_CENTRE = new THREE.Vector3(0, L.office.floorY + 0.9, (L.building.zMin + L.building.zMax) / 2);

function placeCamera(dt) {
  followSelected();
  const k = 1 - Math.exp(-dt * 12);
  // Zooming in on someone, and back out, is slower than following a finger.
  if (glide > 0) glide = Math.max(0, glide - dt);
  const kz = glide > 0 ? 1 - Math.exp(-dt * 5) : k;
  cur.az += (goal.az - cur.az) * k;
  cur.el += (goal.el - cur.el) * k;
  cur.zoom += (goal.zoom - cur.zoom) * kz;
  cur.target.lerp(goal.target, kz);
  const d = fitDistance * cur.zoom, ce = Math.cos(cur.el);
  camera.position.set(
    cur.target.x + d * Math.sin(cur.az) * ce,
    cur.target.y + d * Math.sin(cur.el),
    cur.target.z + d * Math.cos(cur.az) * ce,
  );
  camera.lookAt(cur.target);
  liftFor(dt);
}

// While the talk bar is open the picture slides so the selected person stands clear of it (and of
// the screen's side edges), with their head about half way up the free part of the screen so the
// speech bubble has room above: the camera moves along its own up and right axes, so nothing turns
// or changes size. The slide is in CSS pixels and is eased, so opening the bar, the keyboard or
// switching person glides.
let lift = 0, slide = 0;          // pixels the picture is moved up, and to the right
let glide = 0;                    // seconds left of the slow camera move after a selection change
const feet = new THREE.Vector3();
function liftFor(dt) {
  let wantUp = 0, wantRight = 0;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (selected && chat && h) {
    camera.updateMatrixWorld();
    // Where their feet would be on screen without any slide (moving the camera sideways moves
    // everything at their depth by the same number of pixels).
    selected.root.getWorldPosition(feet).sub(camera.position);
    const depth = feet.dot(camera.getWorldDirection(camDir));
    const pxPerUnit = h / (2 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const x = w / 2 + feet.dot(camRight.setFromMatrixColumn(camera.matrixWorld, 0)) * pxPerUnit;
    const y = h / 2 - feet.dot(camUp.setFromMatrixColumn(camera.matrixWorld, 1)) * pxPerUnit;
    liftUnit = 1 / pxPerUnit;
    const edge = Math.min(70, w * 0.2);
    headAt.sub(camera.position);                       // followSelected() left their head in headAt
    const headY = h / 2 - headAt.dot(camUp) * pxPerUnit;
    wantUp = THREE.MathUtils.clamp(Math.max(y - (chat.barTop - 18), headY - chat.barTop * 0.5), 0, h * 0.45);
    wantRight = THREE.MathUtils.clamp(x, edge, w - edge) - x;
  }
  const k = 1 - Math.exp(-dt * 6);
  lift += (wantUp - lift) * k;
  slide += (wantRight - slide) * k;
  if (!selected && Math.abs(lift) < 0.05 && Math.abs(slide) < 0.05) lift = slide = 0;
  if (lift) camera.translateY(-lift * liftUnit);
  if (slide) camera.translateX(-slide * liftUnit);
}
let liftUnit = 0;                 // world units per pixel at the selected person's depth
const camDir = new THREE.Vector3();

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

// Zoom by a factor. The zoom always homes on the office centre (see clampGoal), not on the fingers.
function zoomBy(factor) {
  goal.zoom = THREE.MathUtils.clamp(goal.zoom * factor, LIMIT.zoomMin, LIMIT.zoomMax);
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
    if (now.dist > 0 && pinch.dist > 0) zoomBy(pinch.dist / now.dist);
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
  zoomBy(Math.exp(e.deltaY * 0.0012));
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
let director = null;      // the office routine (director.js); created after build()
let chat = null;          // the talk bar, bubbles and settings (chat.js); created after build()
const selectListeners = new Set();   // called with the person (or null) after every selection change
let world = null;
let office = null;
let selected = null;
const raycaster = new THREE.Raycaster();
const card = document.getElementById('card');

// A tap picks a person in two steps. First on the screen: the nearest person whose head-to-waist
// line passes within a thumb's reach of the tap, as long as their head or chest is not behind a
// wall. Only when that finds nobody does the exact ray decide (pickByRay). Tapping the selected
// person again says goodbye; a miss close to them is ignored, so a clumsy tap does not cut them off.
const PICK_PX = 28;       // how far from the body line a tap may land, at least
const KEEP_PX = 40;       // a miss this close to the selected person does not end the conversation
const ndc = new THREE.Vector2();
const pA = new THREE.Vector3(), pB = new THREE.Vector3();
let solid = [];

// Distance in pixels from the point (x, y) to the line between world points a and b on screen
// (both are overwritten). Infinity when the line is behind the camera.
function screenDistance(x, y, a, b, r) {
  a.project(camera); b.project(camera);
  if (a.z > 1 || b.z > 1) return Infinity;
  const ax = r.left + (a.x * 0.5 + 0.5) * r.width, ay = r.top + (0.5 - a.y * 0.5) * r.height;
  const bx = r.left + (b.x * 0.5 + 0.5) * r.width, by = r.top + (0.5 - b.y * 0.5) * r.height;
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? THREE.MathUtils.clamp(((x - ax) * dx + (y - ay) * dy) / len, 0, 1) : 0;
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}
// Pixels per metre at a world point: the reach around a person grows as the camera comes closer.
function pxPerMetre(point, r) {
  const depth = pA.copy(point).sub(camera.position).dot(camera.getWorldDirection(camDir));
  return depth > 0 ? r.height / (2 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) : 0;
}
// True when no wall or furniture is in front of this world point, seen from the camera.
function inView(point) {
  const far = point.distanceTo(camera.position);
  raycaster.set(camera.position, pA.copy(point).sub(camera.position).normalize());
  const hit = raycaster.intersectObjects(solid, false)[0];
  return !hit || hit.distance > far - 0.3;
}

function pickOnScreen(x, y, r) {
  let best = null, bestD = Infinity;
  for (const p of people) {
    p.head.getWorldPosition(headAt);
    const reach = Math.max(PICK_PX, pxPerMetre(headAt, r) * 0.3);
    const d = screenDistance(x, y, pA.copy(headAt).setY(headAt.y + 0.3), pB.copy(headAt).setY(headAt.y - 0.5), r);
    if (d > reach || d >= bestD) continue;
    p.head.getWorldPosition(headAt);
    headAt.y += 0.14;
    let seen = inView(headAt);
    if (!seen) { headAt.y -= 0.45; seen = inView(headAt); }
    if (seen) { best = p; bestD = d; }
  }
  return best;
}

// Is this point close to the selected person on screen, anywhere from hair to feet?
function nearSelected(x, y, r) {
  if (!selected) return false;
  selected.head.getWorldPosition(headAt);
  const reach = Math.max(KEEP_PX, pxPerMetre(headAt, r) * 0.45);
  selected.root.getWorldPosition(pB);
  return screenDistance(x, y, pA.copy(headAt).setY(headAt.y + 0.3), pB, r) < reach;
}

function tap(x, y) {
  const r = canvas.getBoundingClientRect();
  camera.updateMatrixWorld();
  solid = world.children.filter(o => o.isMesh && !o.material.transparent && o.material.blending === THREE.NormalBlending);
  const person = pickOnScreen(x, y, r) || pickByRay(x, y, r);
  solid = [];
  if (!person && nearSelected(x, y, r)) return;
  select(person === selected ? null : person);
}

function pickByRay(x, y, r) {
  ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  // Scenery in front of a person blocks the tap: find the nearest solid static surface on the ray.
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
  return person ? person.p : null;
}

function select(person) {
  person = person || null;
  const was = selected;
  if (person !== was) {
    // The view from before the conversation is kept, and given back when it ends.
    if (person && !was) { before.zoom = goal.zoom; before.pan.copy(pan); }
    selected = person;
    if (person) {
      goal.zoom = Math.min(goal.zoom, TALK_ZOOM);
      pan.set(0, 0, 0);
      person.head.getWorldPosition(talkFocus);
    } else {
      goal.zoom = before.zoom;
      pan.copy(before.pan);
    }
    glide = 1.2;
    clampGoal();
  }
  card.classList.toggle('on', !!person);
  if (person) {
    document.getElementById('card-name').textContent = person.name;
    document.getElementById('card-role').textContent = person.role;
  }
  for (const fn of selectListeners) fn(person);
}

// A soft ring on the floor under the selected person, so it is clear on the canvas who is listening.
// It is made in build() and only moved and scaled here.
let ring = null;
function placeRing(t, dt) {
  if (!ring) return;
  const want = selected ? 1 : 0, s = ring.scale.x + (want - ring.scale.x) * (1 - Math.exp(-dt * 8));
  ring.visible = s > 0.02;
  if (selected) { selected.root.getWorldPosition(ring.position); ring.position.y += 0.03; }
  ring.scale.setScalar(s);
  ring.material.emissiveIntensity = 1.3 + Math.sin(t * 3) * 0.35;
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
  if (cast) {
    // Its own material (not from the kit cache), because its glow is animated.
    const glow = new THREE.MeshStandardMaterial({ color: '#ffc56b', emissive: '#ffc56b', emissiveIntensity: 1.3, transparent: true, opacity: 0.8, depthWrite: false, roughness: 1 });
    ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.58, 48).rotateX(-Math.PI / 2), glow);
    ring.scale.setScalar(0);
    ring.visible = false;
    ring.raycast = () => {};          // never in the way of a tap
    scene.add(ring);
  }
  if (cast) director = (await import('./director.js')).createDirector({ cast, L });
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  placeCamera(dt);
  camera.updateMatrixWorld();
  if (director) director.update(now / 1000, dt);
  if (cast) cast.update(now / 1000, dt);
  turnHeads(dt);
  placeRing(now / 1000, dt);
  renderer.render(scene, camera);
  if (chat) chat.update();
  requestAnimationFrame(frame);
}

resize();
if (devTarget) pan.set(num('tx', HOME.target.x), num('ty', HOME.target.y), num('tz', HOME.target.z)).sub(HOME.target);
clampGoal();
cur.target.copy(goal.target);
build().then(async () => {
  // Handles for the next steps: live task cards and character states.
  //   __office.setBoardCards([{ id, col, colour, who, title }])
  //   __office.setState('jess', 'standing' | 'typing' | 'walking', opts)
  //   __office.director (director.js: the office routine) and __office.cast (characters.js)
  window.__office = {
    THREE, renderer, scene, camera, people, goal, select, ready: true,
    setBoardCards: office?.userData.setBoardCards, setState: cast?.setState,
    director, cast,
  };
  // The talking part: needs the people. A failure here must not take the scene down with it.
  if (people.length) {
    try {
      const [{ initChat }, { createBrain }, { createVoice }] = await Promise.all([import('./chat.js'), import('./brain/index.js'), import('./voice.js')]);
      let brain = createBrain(), voice = createVoice();
      // As a page inside Claude: Claude answers and speaks, with these as the fallback.
      if (window.claude && typeof window.claude.use === 'function') {
        const [{ createClaudeBrain }, { createClaudeVoice }] = await Promise.all([import('./claude/brain.js'), import('./claude/voice.js')]);
        brain = createClaudeBrain(brain);
        voice = createClaudeVoice(voice);
      }
      import('./mictest.js?v=g').then(m => m.initMicTest(document.getElementById('mictest'), { voice })).catch(err => console.warn('mictest: not loaded', err));
      chat = initChat({
        people, camera, canvas, select, director, brain, voice,
        onSelect: fn => { selectListeners.add(fn); return () => selectListeners.delete(fn); },
      });
      //   __office.chat.say('jess', 'hello')   as if the owner typed it; also open(id), close(), active
      Object.assign(window.__office, { chat, brain, voice });
    } catch (err) {
      console.error(err);
    }
  }
  // Nobody to talk to (only=office, only=street, or the talking part failed): no hint, no settings.
  if (!chat) {
    document.getElementById('hint')?.classList.add('gone');
    const gear = document.getElementById('settings-btn');
    if (gear) gear.hidden = true;
  }
  requestAnimationFrame(frame);
}).catch(err => {
  console.error(err);
  document.getElementById('fail').style.display = 'flex';
  window.__office = { ready: false, error: String(err) };
});
