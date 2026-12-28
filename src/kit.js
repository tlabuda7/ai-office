// Modelling kit shared by office.js, street.js and characters.js.
// Everything here is cached, so calling mat() or box() many times with the same
// arguments reuses one material or geometry. Never mutate what these return
// (no geometry.translate(), no material.color.set()); ask for a new one instead.

import * as THREE from '../vendor/three/build/three.module.min.js';
import { RoundedBoxGeometry } from '../vendor/three/examples/jsm/geometries/RoundedBoxGeometry.js';

const materials = new Map();
const geometries = new Map();

// mat('#aabbcc', { rough, metal, emissive, glow, opacity, flat, map, side })
//   emissive: colour that glows; glow: its intensity (default 1 when emissive is set)
//   opacity < 1 makes it transparent (glass)
//   flat: flat shading, on by default for the faceted low-poly look
export function mat(color, o = {}) {
  const key = [color, o.rough, o.metal, o.emissive, o.glow, o.opacity, o.flat, o.map && o.map.uuid, o.side].join('|');
  let m = materials.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      roughness: o.rough ?? 0.85,
      metalness: o.metal ?? 0,
      flatShading: o.flat ?? true,
    });
    if (o.emissive) { m.emissive = new THREE.Color(o.emissive); m.emissiveIntensity = o.glow ?? 1; }
    if (o.opacity !== undefined && o.opacity < 1) { m.transparent = true; m.opacity = o.opacity; m.depthWrite = false; }
    if (o.map) m.map = o.map;
    if (o.side) m.side = o.side;
    materials.set(key, m);
  }
  return m;
}

function geo(key, make) {
  let g = geometries.get(key);
  if (!g) { g = make(); geometries.set(key, g); }
  return g;
}

// Apply placement options to any Object3D:
//   { pos: [x,y,z], rot: [x,y,z], scale: n | [x,y,z], parent, shadow: false, name }
export function place(obj, o = {}) {
  if (o.pos) obj.position.set(o.pos[0], o.pos[1], o.pos[2]);
  if (o.rot) obj.rotation.set(o.rot[0], o.rot[1], o.rot[2]);
  if (o.scale !== undefined) Array.isArray(o.scale) ? obj.scale.set(...o.scale) : obj.scale.setScalar(o.scale);
  if (o.name) obj.name = o.name;
  if (obj.isMesh) {
    const s = o.shadow ?? true;
    obj.castShadow = s && !obj.material.transparent;
    obj.receiveShadow = true;
  }
  if (o.parent) o.parent.add(obj);
  return obj;
}

// A box with chamfered edges, centred on its position. bevel is the chamfer radius
// (default: small, scaled to the box); pass bevel: 0 for a plain sharp box.
export function box(w, h, d, material, o = {}) {
  const bevel = o.bevel ?? Math.min(0.03, Math.min(w, h, d) * 0.25);
  const g = bevel > 0
    ? geo(`rb|${w}|${h}|${d}|${bevel}`, () => new RoundedBoxGeometry(w, h, d, 1, bevel))
    : geo(`b|${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d));
  return place(new THREE.Mesh(g, material), o);
}

// Cylinder or tapered cylinder along Y, centred. seg is the number of sides (default 8).
export function cyl(rTop, rBottom, h, material, o = {}) {
  const seg = o.seg ?? 8;
  const g = geo(`c|${rTop}|${rBottom}|${h}|${seg}|${!!o.open}`, () => new THREE.CylinderGeometry(rTop, rBottom, h, seg, 1, !!o.open));
  return place(new THREE.Mesh(g, material), o);
}

// Faceted sphere. detail 0 is an icosahedron, 1 is rounder.
export function ball(r, material, o = {}) {
  const detail = o.detail ?? 1;
  const g = geo(`s|${r}|${detail}`, () => new THREE.IcosahedronGeometry(r, detail));
  return place(new THREE.Mesh(g, material), o);
}

export function cone(r, h, material, o = {}) {
  const seg = o.seg ?? 8;
  const g = geo(`k|${r}|${h}|${seg}`, () => new THREE.ConeGeometry(r, h, seg));
  return place(new THREE.Mesh(g, material), o);
}

// A flat rectangle facing +z (use rot to turn it). Good for screens, posters, labels.
export function plane(w, h, material, o = {}) {
  const g = geo(`p|${w}|${h}`, () => new THREE.PlaneGeometry(w, h));
  return place(new THREE.Mesh(g, material), { shadow: false, ...o });
}

// Any custom geometry (ExtrudeGeometry, LatheGeometry, TubeGeometry, ...). Not cached.
export function mesh(geometry, material, o = {}) {
  return place(new THREE.Mesh(geometry, material), o);
}

export function group(o = {}) {
  return place(new THREE.Group(), o);
}

// Draw a texture with the 2D canvas API: tex(256, 128, (ctx, w, h) => { ... }).
// Use it for the task board, signs, screens and labels. Keep sizes at 512 or below.
export function tex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export { THREE };
