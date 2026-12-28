// The three people of the office: Wout (standing by the board), Jess and Enow (seated, typing).
//
// Each person is a small rig of named joints (Groups). Geometry hangs off the joints and is
// baked to one vertex-coloured mesh per joint, so a person is about 17 draw calls.
//
//   root                      feet on the floor at y = 0, front is +z
//   └ hips                    pelvis; moves up/down with the pose
//     ├ spine                 waist pivot, carries the belly part of the top
//     │ └ chest               ribcage pivot, carries the upper top
//     │   ├ head              pivot at the base of the neck (main.js turns this one)
//     │   │ └ skull           inner group for idle head motion; holds face, hair, glasses
//     │   │   └ eyes          scaled in y to blink
//     │   └ shoulderL/R → elbowL/R → handL/R
//     └ legL/R → kneeL/R → footL/R
//
// L is the person's left (+x), R their right (-x). Limbs hang along -y from their joint.
// Sign conventions: rotation.x < 0 swings a limb forward (+z); for the spine and the head,
// rotation.x > 0 leans / looks down and forward.
//
// Poses are functions that only set joint transforms (poseStanding, poseSeatedTyping, poseWalking,
// plus each person's own tweaks in rig.poses). update() adds breathing, typing and blinking on top
// of the values a pose stored in rig.rest.
//
// buildCharacters returns { group, people, update(t, dt), setState(id, state, opts) }:
//   setState('jess', 'typing', { desk: 'jess' })            sit at a desk and type (default: their own)
//   setState('wout', 'standing', { spot: 'middle' })        stand at a named L.spots entry or { x, z, faceY }
//   setState('enow', 'walking', { to: 'board', then: 'standing' })   walk there in a straight line, then switch
// Every change blends from the current pose over opts.blend seconds (default 0.45). Walking does
// not avoid furniture; the caller picks sensible way points.

import { deskToWorld } from './layout.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function buildCharacters(kit, L) {
  const { mat, box, cyl, ball, mesh, group, THREE } = kit;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const lerp = THREE.MathUtils.lerp;
  const PI = Math.PI;

  // Darken or lighten a hex colour; returns a hex string so kit.mat can cache on it.
  const shade = (hex, f) => '#' + new THREE.Color(hex).multiplyScalar(f).getHexString();

  // ---------- Geometry helpers ----------

  // A faceted tube through a stack of elliptical rings, bottom to top.
  // ring: { y, rx, rz, x, z, arc: [a0, a1] }. Angle 0 is the front (+z), growing toward +x.
  // Rings with an arc make an open shell (jackets, hair caps); otherwise the tube is capped.
  function loftGeo(rings, seg = 8, phase = 0) {
    const open = rings.some(r => r.arc);
    const n = open ? seg + 1 : seg;
    const pos = [];
    for (const r of rings) {
      const a0 = r.arc ? r.arc[0] : phase, a1 = r.arc ? r.arc[1] : phase + PI * 2;
      for (let j = 0; j < n; j++) {
        const a = a0 + ((a1 - a0) * j) / seg;
        pos.push((r.x || 0) + r.rx * Math.sin(a), r.y, (r.z || 0) + r.rz * Math.cos(a));
      }
    }
    const idx = [];
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < seg; j++) {
        const j2 = open ? j + 1 : (j + 1) % seg;
        const A = i * n + j, B = i * n + j2, C = (i + 1) * n + j2, D = (i + 1) * n + j;
        idx.push(A, B, C, A, C, D);
      }
    }
    if (!open) {
      const bot = rings[0], top = rings[rings.length - 1];
      const cb = pos.length / 3; pos.push(bot.x || 0, bot.y, bot.z || 0);
      const ct = cb + 1; pos.push(top.x || 0, top.y, top.z || 0);
      const t0 = (rings.length - 1) * n;
      for (let j = 0; j < seg; j++) {
        idx.push(cb, (j + 1) % seg, j);
        idx.push(ct, t0 + j, t0 + ((j + 1) % seg));
      }
    }
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g = g.toNonIndexed();
    g.computeVertexNormals();
    return g;
  }
  const loft = (rings, material, o = {}) => mesh(loftGeo(rings, o.seg ?? 8, o.phase ?? 0), material, o);
  const R = (y, rx, rz, z = 0, x = 0, arc) => ({ y, rx, rz, z, x, arc });

  // A chunky faceted lump (hair tufts, hood, shoulder pads): a scaled icosphere.
  const blob = (sx, sy, sz, material, o = {}) => ball(1, material, { detail: 1, ...o, scale: [sx, sy, sz] });

  // Everyone shares two materials; the colours live in a vertex attribute. The gloss one is for eyes.
  const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, flatShading: true, side: THREE.DoubleSide });
  const glossMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, flatShading: true });

  // Merge every mesh under a joint (not descending into child joints or kept props) into one mesh,
  // writing each part's material colour into the vertices.
  function bake(joint, { material = bodyMat, cast = true } = {}) {
    joint.updateMatrixWorld(true);
    const inv = joint.matrixWorld.clone().invert();
    const list = [];
    const walk = o => {
      for (const c of o.children) {
        if (c.userData.joint || c.userData.keep) continue;
        if (c.isMesh) {
          const g = c.geometry.index ? c.geometry.toNonIndexed() : c.geometry.clone();
          for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
          g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, c.matrixWorld));
          const n = g.attributes.position.count, col = new Float32Array(n * 3), k = c.material.color;
          for (let i = 0; i < n; i++) { col[i * 3] = k.r; col[i * 3 + 1] = k.g; col[i * 3 + 2] = k.b; }
          g.setAttribute('color', new THREE.BufferAttribute(col, 3));
          list.push(g);
        }
        walk(c);
      }
    };
    walk(joint);
    for (const c of [...joint.children]) if (!c.userData.joint && !c.userData.keep) joint.remove(c);
    if (!list.length) return;
    const m = new THREE.Mesh(mergeGeometries(list, false), material);
    m.castShadow = cast; m.receiveShadow = true;
    joint.add(m);
    for (const g of list) g.dispose();
  }

  // ---------- Rig ----------

  // Build the joint tree and the parts every person shares: pelvis, legs, shoes, arms, hands,
  // neck and skull with a face. Clothing, hair and props are added per person afterwards.
  function makeRig(s) {
    const c = s.colors;
    const root = group({ name: s.id });
    root.userData.dynamic = true;
    const j = {};
    const joint = (name, parent, pos) => {
      const g = group({ parent, pos, name });
      g.userData.joint = true;
      j[name] = g;
      return g;
    };
    const T = s.torso;
    const spineY = 0.06, chestY = 0.45 * T;      // pivot heights above the hip joint
    joint('hips', root, [0, s.hipH, 0]);
    joint('spine', j.hips, [0, spineY, 0]);
    joint('chest', j.spine, [0, chestY - spineY, 0]);
    joint('head', j.chest, [0, T - chestY, 0]);
    j.head.rotation.order = 'YXZ';               // yaw first, then pitch
    joint('skull', j.head, [0, 0, 0]);
    const rig = { id: s.id, s, root, j, T, chestY, spineY, rest: {}, phase: s.phase || 0, props: {}, ik: null, look: 0, blend: 1, walk: null, headRest: new THREE.Quaternion() };
    // How this person stands and types; the blocks below override these with personal touches.
    rig.poses = {
      standing: o => poseStanding(rig, { weight: 'R', ...o }),
      typing: (d, o) => poseSeatedTyping(rig, { seatH: L.seat.h, keyY: d.topH + 0.05, keyZ: L.seat.z - 0.3, lean: 0.15, ...s.seated, ...o }),
    };

    // Torso outline at a height above the hip joint: half width, half depth, forward offset.
    const tp = [
      [-0.2, s.hipW * 0.92, s.hipD * 0.95, 0],
      [0.03, s.hipW, s.hipD, 0],
      [0.2 * T, s.waistW, s.waistD, 0],
      [0.45 * T, lerp(s.waistW, s.shoulder, 0.6), lerp(s.waistD, s.chestD, 0.7), 0.004],
      [0.7 * T, s.shoulder * 0.98, s.chestD, 0.012],
      [0.88 * T, s.shoulder, s.chestD * 0.86, 0.004],
      [0.96 * T, s.shoulder * 0.66, s.chestD * 0.64, 0],
      [T, 0.06, 0.06, 0],
    ];
    rig.prof = y => {
      let i = 0;
      while (i < tp.length - 2 && y > tp[i + 1][0]) i++;
      const a = tp[i], b = tp[i + 1], k = THREE.MathUtils.clamp((y - a[0]) / (b[0] - a[0]), 0, 1);
      return { rx: lerp(a[1], b[1], k), rz: lerp(a[2], b[2], k), z: lerp(a[3], b[3], k) };
    };
    // Which group holds torso things at height y, and that group's own height.
    rig.torsoAt = y => (y >= chestY ? { g: j.chest, y0: chestY } : { g: j.spine, y0: spineY });
    // A point on the torso surface (hip coordinates) at height y and angle a, pushed out by grow.
    rig.surf = (y, a, grow = 0) => {
      const p = rig.prof(y);
      return [(p.rx + grow) * Math.sin(a), y, p.z + (p.rz + grow) * Math.cos(a)];
    };
    // Put an object on the torso surface, parented to the right group, turned to face outward.
    rig.pin = (obj, y, a, grow = 0, rot = [0, 0, 0]) => {
      const { g, y0 } = rig.torsoAt(y), p = rig.surf(y, a, grow);
      const holder = group({ parent: g, pos: [p[0], p[1] - y0, p[2]], rot: [0, a, 0] });
      obj.rotation.set(rot[0], rot[1], rot[2]);
      holder.add(obj);
      return obj;
    };
    // One layer of a top garment, split between spine and chest. gap(y) opens the front (radians).
    rig.garment = (material, { grow = 0, hem = -0.07, gap = null, seg = 10 } = {}) => {
      const ring = (y, extra = 0) => {
        const p = rig.prof(y), g = gap ? gap(y / T) : 0;
        return R(y, p.rx + grow + extra, p.rz + grow + extra, p.z, 0, gap ? [g, PI * 2 - g] : undefined);
      };
      const lower = [hem, 0.03, 0.2 * T, 0.47 * T].map(y => ring(y));
      const upper = [ring(0.41 * T, -0.004), ...[0.7 * T, 0.88 * T, 0.96 * T, T].map(y => ring(y))];
      for (const r of lower) r.y -= spineY;
      for (const r of upper) r.y -= chestY;
      loft(lower, material, { parent: j.spine, seg, phase: PI / seg });
      loft(upper, material, { parent: j.chest, seg, phase: PI / seg });
    };

    // Pelvis in trouser cloth, with a belt line.
    const trousers = mat(c.trousers);
    loft([R(-0.09, s.hipW * 0.8, s.hipD * 0.85), R(-0.02, s.hipW, s.hipD), R(0.1, s.waistW * 0.99, s.waistD * 0.99)],
      trousers, { parent: j.hips, seg: 8, phase: PI / 8 });

    // Legs: thigh, shin with a knee cap, shoe with a separate sole.
    const sole = mat(c.sole, { rough: 0.9 }), shoe = mat(c.shoe, { rough: 0.7 });
    const lr = s.legR, kr = s.legR * 0.8, ar = s.legR * 0.62;
    for (const [side, sx] of [['L', 1], ['R', -1]]) {
      const leg = joint('leg' + side, j.hips, [sx * s.hipW * 0.52, 0, 0]);
      loft([R(-s.upperLeg, kr, kr), R(-s.upperLeg * 0.5, lerp(kr, lr, 0.6), lerp(kr, lr, 0.7)), R(-0.02, lr, lr * 1.08), R(0.04, lr * 0.7, lr * 0.75)],
        trousers, { parent: leg, seg: 7 });
      const knee = joint('knee' + side, leg, [0, -s.upperLeg, 0]);
      loft([R(-s.lowerLeg + 0.01, ar, ar), R(-s.lowerLeg * 0.5, kr * 0.92, kr * 0.95, -0.006), R(0, kr, kr), R(0.03, kr * 0.65, kr * 0.65)],
        trousers, { parent: knee, seg: 7 });
      if (c.cuff) loft([R(-s.lowerLeg + 0.005, ar * 1.12, ar * 1.12), R(-s.lowerLeg + 0.045, ar * 1.16, ar * 1.16)], mat(c.cuff), { parent: knee, seg: 7 });
      const foot = joint('foot' + side, knee, [0, -s.lowerLeg, 0]);
      const f = s.shoeSize, h = s.ankleH;
      loft([R(-h, 0.046 * f, 0.13 * f, 0.05 * f), R(-h + 0.024, 0.048 * f, 0.134 * f, 0.05 * f)], sole, { parent: foot, seg: 8 });
      loft([R(-h + 0.024, 0.045 * f, 0.128 * f, 0.05 * f), R(-h + 0.058, 0.043 * f, 0.1 * f, 0.03 * f), R(-h + 0.085, 0.04 * f, 0.056 * f, 0.002), R(0.025, 0.037 * f, 0.046 * f, -0.002)],
        shoe, { parent: foot, seg: 8 });
      if (c.shoeAccent) box(0.094 * f, 0.022, 0.05 * f, mat(c.shoeAccent), { parent: foot, pos: [0, -h + 0.05, -0.02 * f], bevel: 0.006 });
      if (c.laces) box(0.04 * f, 0.012, 0.07 * f, mat(c.laces), { parent: foot, pos: [0, -h + 0.07, 0.07 * f], rot: [0.45, 0, 0], bevel: 0.004 });
    }

    // Arms: sleeve on the upper arm; the forearm is sleeve, bare, or half rolled (s.sleeve).
    const skin = mat(c.skin, { rough: 0.75 }), sleeve = mat(c.sleeve);
    const r0 = s.armR, er = s.armR * 0.86, wr = s.armR * 0.66;
    const shY = 0.87 * T - chestY;
    for (const [side, sx] of [['L', 1], ['R', -1]]) {
      const sh = joint('shoulder' + side, j.chest, [sx * (s.shoulder + r0 * 0.25), shY, 0]);
      loft([R(-s.upperArm, er, er), R(-s.upperArm * 0.5, r0, r0), R(-0.03, r0 * 1.15, r0 * 1.15), R(0.04, r0 * 0.8, r0 * 0.85, 0, -sx * 0.012)],
        sleeve, { parent: sh, seg: 7 });
      const el = joint('elbow' + side, sh, [0, -s.upperArm, 0]);
      const bare = s.sleeve !== 'full';
      loft([R(-s.foreArm, wr, wr), R(-s.foreArm * 0.4, er * 0.98, er), R(0, er, er), R(0.025, er * 0.65, er * 0.65)],
        bare ? skin : sleeve, { parent: el, seg: 7 });
      if (s.sleeve === 'full') {
        // Shirt cuff peeking out at the wrist.
        loft([R(-s.foreArm - 0.012, wr * 1.05, wr * 1.05), R(-s.foreArm + 0.02, wr * 1.12, wr * 1.12)], mat(c.cuffArm), { parent: el, seg: 7 });
      } else if (s.sleeve === 'pushed') {
        // Sleeve bunched up just below the elbow.
        loft([R(-0.085, er * 1.2, er * 1.2), R(-0.06, er * 1.42, er * 1.42), R(-0.02, er * 1.3, er * 1.3), R(0.03, er * 1.1, er * 1.1)], sleeve, { parent: el, seg: 7 });
      } else if (s.sleeve === 'rolled') {
        // Sleeve to mid forearm, ending in a rolled band.
        loft([R(-s.foreArm * 0.42, er * 1.12, er * 1.12), R(0, er * 1.1, er * 1.1), R(0.03, er * 0.8, er * 0.8)], sleeve, { parent: el, seg: 7 });
        loft([R(-s.foreArm * 0.5, er * 1.26, er * 1.26), R(-s.foreArm * 0.36, er * 1.28, er * 1.28)], mat(shade(c.sleeve, 0.86)), { parent: el, seg: 7 });
      }
      // Mitten hand: thin in x, fingers down, thumb to the front (+z).
      const hand = joint('hand' + side, el, [0, -s.foreArm, 0]);
      const hl = 0.105 * s.handSize, hw = 0.04 * s.handSize, ht = 0.018 * s.handSize;
      loft([R(-hl, ht * 0.6, hw * 0.7), R(-hl * 0.6, ht, hw), R(-hl * 0.2, ht * 1.05, hw * 0.95), R(0.005, ht, hw * 0.62)], skin, { parent: hand, seg: 6 });
      cyl(0.009 * s.handSize, 0.013 * s.handSize, 0.055 * s.handSize, skin, { parent: hand, seg: 5, pos: [0, -hl * 0.42, hw * 0.95], rot: [-0.55, 0, 0] });
    }

    buildHead(rig);
    return rig;
  }

  // Skull outline at a fraction of head height: half width, half depth, forward offset (unit head).
  const skullTable = [
    [0.0, 0.42, 0.42, 0.34], [0.13, 0.76, 0.78, 0.14], [0.34, 0.96, 0.97, 0.03], [0.58, 1.0, 1.0, 0.0],
    [0.8, 0.94, 0.96, -0.02], [0.94, 0.68, 0.72, -0.03], [1.0, 0.26, 0.3, -0.03],
  ];

  // Neck, faceted skull, ears, nose, brows, mouth and blinking eyes. Face looks along +z.
  function buildHead(rig) {
    const { s, j } = rig, c = s.colors;
    const hw = s.headW, hd = s.headD, hh = s.headH, n = s.neck;
    const skin = mat(c.skin, { rough: 0.75 }), skinDark = mat(shade(c.skin, 0.82), { rough: 0.8 });
    const sk = j.skull;
    // Skull outline at height fraction f, in metres.
    const at = f => {
      let i = 0;
      while (i < skullTable.length - 2 && f > skullTable[i + 1][0]) i++;
      const a = skullTable[i], b = skullTable[i + 1], k = (f - a[0]) / (b[0] - a[0]);
      return { y: n + f * hh, rx: lerp(a[1], b[1], k) * hw, rz: lerp(a[2], b[2], k) * hd, z: lerp(a[3], b[3], k) * hd };
    };
    rig.skullAt = at;
    const front = f => { const p = at(f); return p.z + p.rz * 0.965; };
    // A shell that follows the skull: rows of [f, grow, a0, a1]. Used for hair caps and beards.
    rig.skullShell = (rows, material, seg = 10) => loft(rows.map(([f, g, a0, a1]) => {
      const p = at(f);
      return R(p.y, p.rx + g, p.rz + g, p.z, 0, [a0, a1]);
    }), material, { parent: sk, seg });

    cyl(s.neckR * 0.92, s.neckR, n + 0.07, skin, { parent: sk, pos: [0, n / 2 - 0.005, -0.004], seg: 7 });
    loft(skullTable.map(r => { const p = at(r[0]); return R(p.y, p.rx, p.rz, p.z); }), skin, { parent: sk, seg: 10, phase: PI / 10 });
    // Ears, nose, mouth.
    for (const sx of [1, -1]) box(0.022, 0.062, 0.036, skinDark, { parent: sk, pos: [sx * hw * 0.99, n + hh * 0.43, -hd * 0.06], rot: [0.15, sx * 0.35, 0], bevel: 0.009 });
    box(0.03, 0.05, 0.034, skinDark, { parent: sk, pos: [0, n + hh * 0.37, front(0.37) + 0.006], rot: [-0.3, 0, 0], bevel: 0.01 });
    box(0.05, 0.011, 0.012, mat(c.lips), { parent: sk, pos: [0, n + hh * 0.2, front(0.2) - 0.001], bevel: 0.004 });
    // Brows in the hair colour.
    const brow = mat(c.brow);
    for (const sx of [1, -1]) box(0.046, 0.01, 0.014, brow, { parent: sk, pos: [sx * hw * 0.42, n + hh * 0.595, front(0.595) - 0.006], rot: [0, sx * 0.18, sx * 0.1], bevel: 0.004 });
    // Eyes: white with a dark iris, in their own group so they can blink.
    const eyes = group({ parent: sk, pos: [0, n + hh * 0.47, front(0.47) - 0.008], name: 'eyes' });
    eyes.userData.joint = true;
    j.eyes = eyes;
    for (const sx of [1, -1]) {
      // A small rounded white with a round iris, so nobody stares.
      cyl(0.0165, 0.0165, 0.01, mat('#efe9dd', { rough: 0.5 }), { parent: eyes, pos: [sx * hw * 0.42, 0, 0.001], rot: [Math.PI / 2, 0, -sx * 0.3], seg: 8, scale: [1.12, 1, 0.92], shadow: false });
      cyl(0.0105, 0.0105, 0.01, mat(c.eye, { rough: 0.4 }), { parent: eyes, pos: [sx * hw * 0.41, -0.001, 0.005], rot: [Math.PI / 2, 0, -sx * 0.3], seg: 8, shadow: false });
    }
  }

  // ---------- Pose helpers ----------

  const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion();

  // Orientation of a joint's parent relative to the person's root.
  function parentQuat(rig, joint) {
    rig.root.updateMatrixWorld(true);
    rig.root.getWorldQuaternion(q1).invert();
    return q1.multiply(joint.parent.getWorldQuaternion(q2)).clone();
  }
  // Give a joint an orientation expressed in root space (used to keep feet flat and hands level).
  function orientInRoot(rig, joint, q) {
    joint.quaternion.copy(parentQuat(rig, joint).invert().multiply(q));
  }
  const flatFoot = (rig, side, yaw = 0) => orientInRoot(rig, rig.j['foot' + side], new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)));

  // Two-bone reach: put the wrist at a point given in root space. The elbow swings toward
  // `pole` (a root-space direction). Sets the shoulder and elbow joints.
  function reach(rig, side, target, pole) {
    const sh = rig.j['shoulder' + side], el = rig.j['elbow' + side];
    const a = rig.s.upperArm, b = rig.s.foreArm;
    rig.root.updateMatrixWorld(true);
    const p = sh.parent.worldToLocal(rig.root.localToWorld(target.clone())).sub(sh.position);
    const pl = pole.clone().applyQuaternion(parentQuat(rig, sh).invert()).normalize();
    const c = THREE.MathUtils.clamp(p.length(), Math.abs(a - b) + 0.01, a + b - 0.004);
    const dir = p.normalize();
    const alpha = Math.acos((a * a + c * c - b * b) / (2 * a * c));
    const gamma = Math.acos((a * a + b * b - c * c) / (2 * a * b));
    const perp = pl.addScaledVector(dir, -pl.dot(dir)).normalize();
    const upper = dir.clone().multiplyScalar(Math.cos(alpha)).addScaledVector(perp, Math.sin(alpha));
    const y = upper.clone().negate();
    const z = dir.clone().addScaledVector(upper, -dir.dot(upper)).normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    sh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    el.rotation.set(-(PI - gamma), 0, 0);
  }

  // Hand flat, palm down, fingers pointing along root +z (with optional yaw and downward pitch).
  function palmDown(rig, side, yaw = 0, pitch = 0) {
    const sx = side === 'L' ? 1 : -1;
    const m = new THREE.Matrix4().makeBasis(V(0, sx, 0), V(0, 0, -1), V(-sx, 0, 0));
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')).multiply(new THREE.Quaternion().setFromRotationMatrix(m));
    orientInRoot(rig, rig.j['hand' + side], q);
  }

  // Hand upright like holding a cup: thumb up, fingers pointing forward, turned inward by yaw.
  function thumbUp(rig, side, yaw = 0) {
    const sx = side === 'L' ? 1 : -1;
    const m = new THREE.Matrix4().makeBasis(V(1, 0, 0), V(0, 0, -1), V(0, 1, 0));
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -sx * yaw, 0)).multiply(new THREE.Quaternion().setFromRotationMatrix(m));
    orientInRoot(rig, rig.j['hand' + side], q);
  }

  // Zero every joint (a neutral A-pose), ready for a pose function to fill in.
  function resetPose(rig) {
    const { j, s } = rig;
    for (const k in j) if (k !== 'head' && k !== 'eyes') j[k].rotation.set(0, 0, 0);
    j.hips.position.set(0, s.hipH, 0);
    j.skull.rotation.set(0, 0, 0);
  }

  // Remember what the pose set, so update() can add small motions on top of it.
  function storeRest(rig, mode) {
    rig.mode = mode;
    for (const k in rig.j) rig.rest[k] = { q: rig.j[k].quaternion.clone(), p: rig.j[k].position.clone(), rx: rig.j[k].rotation.x, ry: rig.j[k].rotation.y };
    rig.headRest.copy(rig.j.head.quaternion);
    fitHit(rig);
  }

  // The invisible tap box follows the pose: a tall slim box when upright, a deeper one when seated.
  function fitHit(rig) {
    if (!rig.hit) return;
    const s = rig.s, tall = s.hipH + s.torso + s.neck + s.headH + 0.08;
    if (rig.mode.startsWith('typing')) { rig.hit.scale.set(0.82, 1.55, 1.02); rig.hit.position.set(0, 0.76, 0.15); }
    else { rig.hit.scale.set(0.62, tall, 0.52); rig.hit.position.set(0, tall / 2, 0.03); }
  }

  // Standing, relaxed, weight on one leg. o.weight is the side carrying the weight.
  function poseStanding(rig, o = {}) {
    const { j } = rig;
    resetPose(rig);
    rig.ik = null;
    const w = o.weight === 'L' ? 1 : -1, W = w > 0 ? 'L' : 'R', F = w > 0 ? 'R' : 'L';
    j.hips.position.x = w * 0.035;
    j.hips.rotation.set(0, 0, w * 0.045);          // the free side of the pelvis drops
    j.spine.rotation.set(0.02, (o.twist || 0) * 0.5, -w * 0.06);
    j.chest.rotation.set(-0.03, (o.twist || 0) * 0.5, -w * 0.02);
    j['leg' + W].rotation.set(0.02, 0, -w * 0.1);  // weight leg angles in under the body
    j['knee' + W].rotation.set(0.02, 0, 0);
    j['leg' + F].rotation.set(-0.2, -w * 0.25, -w * 0.02);  // free leg forward and out, knee soft
    j['knee' + F].rotation.set(0.3, 0, 0);
    flatFoot(rig, W, w * 0.12);
    flatFoot(rig, F, -w * 0.42);
    // Arms hanging, a touch away from the body.
    for (const [side, sx] of [['L', 1], ['R', -1]]) {
      j['shoulder' + side].rotation.set(0.05, 0, sx * 0.1);
      j['elbow' + side].rotation.set(-0.18, 0, 0);
      j['hand' + side].rotation.set(0, 0, 0);
    }
    j.head.rotation.set(o.headPitch || 0, o.headYaw || 0, 0);
    // Drop the hips until the weight foot is on the floor.
    rig.root.updateMatrixWorld(true);
    const sole = rig.root.worldToLocal(j['foot' + W].getWorldPosition(V(0, 0, 0))).y - rig.s.ankleH;
    j.hips.position.y -= sole;
  }

  // Seated on a chair whose seat is seatH above the floor, wrists resting at the keyboard.
  // o: { seatH, keyY (height of the wrists), keyZ (how far forward), lean, spread, headPitch, headYaw }
  function poseSeatedTyping(rig, o) {
    const { j, s } = rig;
    resetPose(rig);
    const hipY = o.seatH + 0.088;
    j.hips.position.set(0, hipY, o.back ?? -0.02);
    j.hips.rotation.set(-0.06, 0, 0);
    j.spine.rotation.set(o.lean * 0.6 + 0.06, 0, 0);
    j.chest.rotation.set(o.lean * 0.4, 0, 0);
    // Thighs forward (sloping down if the chair is tall for this person), shins to the floor.
    const drop = hipY - s.lowerLeg - s.ankleH;
    const slope = Math.asin(THREE.MathUtils.clamp(drop / s.upperLeg, -0.2, 0.7));
    for (const [side, sx] of [['L', 1], ['R', -1]]) {
      const out = sx * (o.spread ?? 0.1);
      j['leg' + side].rotation.set(-(PI / 2 - slope) + 0.06, out, 0, 'YXZ');
      j['knee' + side].rotation.set(PI / 2 - slope + (side === 'L' ? o.tuckL || 0 : o.tuckR || 0), 0, 0);
      flatFoot(rig, side, out * 1.4);
    }
    // Wrists at the keyboard, elbows down and a little out. Kept as functions so update() can
    // solve the arms again while the body twists and the hands stay on the keys.
    rig.ik = {};
    for (const [side, sx] of [['L', 1], ['R', -1]]) {
      const key = V(sx * (o.handX ?? 0.11), o.keyY, o.keyZ), pole = V(sx * 0.75, -1, -0.35);
      rig.ik[side] = () => { reach(rig, side, key, pole); palmDown(rig, side, -sx * 0.22, 0.18); };
      rig.ik[side]();
    }
    j.head.rotation.set(o.headPitch || 0, o.headYaw || 0, 0);
    rig.seatH = o.seatH;
  }

  // Upright and symmetric, the base that the walk cycle in update() swings the limbs around.
  function poseWalking(rig) {
    const { j, s } = rig;
    resetPose(rig);
    rig.ik = null;
    j.hips.position.set(0, s.upperLeg + s.lowerLeg + s.ankleH - 0.012, 0);
    j.spine.rotation.set(0.05, 0, 0);
    for (const [side, sx] of [['L', 1], ['R', -1]]) {
      j['shoulder' + side].rotation.set(0, 0, sx * 0.08);
      j['elbow' + side].rotation.set(-0.3, 0, 0);
    }
    j.head.rotation.set(0, 0, 0);
  }

  // Put a person somewhere in a state, instantly: root transform, joints, and the stored rest.
  function applyState(rig, state, o = {}) {
    const root = rig.root;
    if (state === 'typing') {
      const d = L.desks[o.desk || rig.id] || L.desks[rig.id], p = deskToWorld(d, L.seat.x, 0, L.seat.z);
      root.position.set(p[0], p[1], p[2]);
      root.rotation.set(0, d.rotY + PI, 0);
      rig.poses.typing(d, o);
      storeRest(rig, rig.typingMode || 'typing');
    } else {
      const spot = typeof o.spot === 'string' ? L.spots[o.spot] : o.spot;
      if (spot) {
        root.position.set(spot.x, L.office.floorY, spot.z);
        root.rotation.set(0, spot.faceY ?? root.rotation.y, 0);
      }
      if (state === 'walking') poseWalking(rig); else rig.poses.standing(o);
      storeRest(rig, state === 'walking' ? 'walking' : 'standing');
    }
  }

  // ---------- The people ----------

  const noHit = new THREE.MeshBasicMaterial({ visible: false });
  const people = [];
  const rigs = [];
  const all = group({ name: 'characters' });

  function finish(rig, name, role) {
    for (const k in rig.j) bake(rig.j[k], k === 'eyes' ? { material: glossMat, cast: false } : { cast: !k.startsWith('hand') });
    for (const k in rig.props) bake(rig.props[k], { cast: false });
    const hit = box(1, 1, 1, noHit, { parent: rig.root, bevel: 0, shadow: false, name: 'hit' });
    rig.hit = hit;
    fitHit(rig);
    all.add(rig.root);
    rigs.push(rig);
    rig.person = { id: rig.id, name, role, root: rig.root, head: rig.j.head, headRest: rig.headRest, hit, lookYaw: 0 };
    people.push(rig.person);
  }

  // ----- Wout: tall and lanky, sandy side parting, round glasses, navy cardigan -----
  {
    const C = {
      skin: '#ecc0a0', lips: '#b9796a', eye: '#3d5a78', brow: '#a8803f', hair: '#d2aa62', hairDark: '#b08a48',
      sleeve: '#2b3d6e', cuffArm: '#e6ebf2', trousers: '#33313d', shoe: '#7a4a2a', sole: '#2a211c', laces: '#4e2f1b',
    };
    const rig = makeRig({
      id: 'wout', colors: C, sleeve: 'full', phase: 0.0,
      hipH: 0.95, upperLeg: 0.46, lowerLeg: 0.4, ankleH: 0.09, legR: 0.068, shoeSize: 1.08,
      torso: 0.55, shoulder: 0.168, chestD: 0.095, waistW: 0.14, waistD: 0.088, hipW: 0.15, hipD: 0.098,
      upperArm: 0.31, foreArm: 0.27, armR: 0.043, handSize: 1.05,
      neck: 0.06, neckR: 0.046, headH: 0.3, headW: 0.106, headD: 0.12,
    });
    const { j, T } = rig;
    const navy = mat(C.sleeve), navyDark = mat(shade(C.sleeve, 0.72)), shirt = mat(C.cuffArm), hair = mat(C.hair, { rough: 0.9 });

    // Light shirt underneath, navy cardigan open in a V over it.
    rig.garment(shirt, { hem: -0.05 });
    const gapV = f => lerp(0.2, 0.95, THREE.MathUtils.smoothstep(f, 0.25, 1.0));
    rig.garment(mat(C.sleeve, { side: THREE.DoubleSide }), { grow: 0.014, hem: -0.11, gap: gapV });
    // Ribbed hem band, button band down both front edges, buttons, two patch pockets.
    loft([R(-0.125 - rig.spineY, rig.prof(-0.11).rx + 0.02, rig.prof(-0.11).rz + 0.02, 0, 0, [0.2, PI * 2 - 0.2]),
      R(-0.085 - rig.spineY, rig.prof(-0.08).rx + 0.02, rig.prof(-0.08).rz + 0.02, 0, 0, [0.2, PI * 2 - 0.2])], mat(shade(C.sleeve, 0.72), { side: THREE.DoubleSide }), { parent: j.spine, seg: 10 });
    for (const sx of [1, -1]) {
      for (const f of [0.02, 0.16, 0.3, 0.44, 0.58, 0.72]) {
        const y = f * T;
        rig.pin(box(0.03, 0.095, 0.012, navyDark, { bevel: 0 }), y, sx * (gapV(f) + 0.05), 0.016, [0.0, 0, -sx * (f > 0.4 ? 0.35 : 0.05)]);
      }
      rig.pin(box(0.085, 0.07, 0.014, navyDark, { bevel: 0 }), 0.0, sx * 0.95, 0.016);
    }
    for (const f of [0.04, 0.15, 0.26]) rig.pin(cyl(0.011, 0.011, 0.01, mat('#c9a76a', { rough: 0.5 }), { seg: 6 }), f * T, gapV(f) + 0.05, 0.026, [PI / 2, 0, 0]);
    // Shirt collar points and a belt with a buckle.
    for (const sx of [1, -1]) box(0.06, 0.018, 0.05, shirt, { parent: j.chest, pos: [sx * 0.04, T - rig.chestY + 0.012, 0.05], rot: [0.5, sx * 0.5, sx * 0.25], bevel: 0.006 });
    loft([R(0.065, rig.prof(0.07).rx + 0.004, rig.prof(0.07).rz + 0.004), R(0.095, rig.prof(0.1).rx + 0.004, rig.prof(0.1).rz + 0.004)], mat('#5a3a22'), { parent: j.hips, seg: 8, phase: PI / 8 });

    // Hair: short back and sides, a long top swept to his left from a parting on the right.
    const P = PI * 2;
    rig.skullShell([[0.3, 0.006, 2.3, P - 2.3], [0.5, 0.01, 1.75, P - 1.75], [0.7, 0.014, 1.25, P - 1.25], [0.82, 0.016, 0.7, P - 0.7], [0.9, 0.016, 0.0, P], [0.97, 0.014, 0, P], [1.03, 0.0, 0, P]],
      mat(C.hairDark, { rough: 0.9, side: THREE.DoubleSide }), 12);
    const top = rig.skullAt(1).y;
    blob(0.085, 0.04, 0.115, hair, { parent: j.skull, pos: [0.022, top - 0.008, -0.005], rot: [0.08, 0, -0.22] });   // main sweep
    blob(0.06, 0.036, 0.06, hair, { parent: j.skull, pos: [0.04, top - 0.022, 0.07], rot: [0.35, 0.3, -0.3] });       // fringe lifting off the forehead
    blob(0.035, 0.03, 0.09, mat(C.hairDark, { rough: 0.9 }), { parent: j.skull, pos: [-0.07, top - 0.035, -0.005], rot: [0, 0, 0.6] }); // short side beyond the parting
    blob(0.07, 0.05, 0.05, hair, { parent: j.skull, pos: [0.01, top - 0.05, -0.085], rot: [-0.5, 0, 0] });          // crown
    // Short beard hugging the jaw, and a moustache.
    const beard = mat('#b48d52', { rough: 0.95, side: THREE.DoubleSide });
    rig.skullShell([[-0.02, 0.004, -2.0, 2.0], [0.12, 0.007, -2.05, 2.05], [0.27, 0.006, -1.75, 1.75], [0.4, 0.004, -1.72, -1.2]], beard, 10);
    rig.skullShell([[0.27, 0.006, 1.2, 1.75], [0.4, 0.004, 1.2, 1.72]], beard, 3);
    loft([R(rig.skullAt(-0.03).y, 0.036, 0.03, rig.skullAt(0).z + 0.012), R(rig.skullAt(0.1).y, 0.06, 0.04, rig.skullAt(0.08).z + 0.03)], mat('#b48d52', { rough: 0.95 }), { parent: j.skull, seg: 6 });
    box(0.062, 0.016, 0.014, mat('#b48d52', { rough: 0.95 }), { parent: j.skull, pos: [0, rig.skullAt(0.255).y, rig.skullAt(0.25).z + rig.skullAt(0.25).rz * 0.965 + 0.004], bevel: 0.005 });
    // Round glasses: two rims, a bridge and arms back to the ears.
    const rim = mat('#2a2622', { rough: 0.4, metal: 0.3 });
    const eyeY = rig.skullAt(0.47).y, eyeZ = rig.skullAt(0.47).z + rig.skullAt(0.47).rz * 0.965 + 0.012;
    const ring = new THREE.TorusGeometry(0.031, 0.0055, 4, 10);
    for (const sx of [1, -1]) {
      mesh(ring, rim, { parent: j.skull, pos: [sx * 0.045, eyeY, eyeZ], rot: [0, sx * 0.22, 0] });
      box(0.007, 0.007, 0.115, rim, { parent: j.skull, pos: [sx * 0.092, eyeY + 0.006, eyeZ - 0.056], rot: [0, -sx * 0.26, 0], bevel: 0 });
    }
    box(0.03, 0.007, 0.007, rim, { parent: j.skull, pos: [0, eyeY + 0.008, eyeZ + 0.004], bevel: 0 });

    // Mug in his right hand (the hand is thumb-up, so the mug's axis is the hand's local z).
    const mug = group({ parent: j.handR, pos: [0.05, -0.06, 0.012], rot: [PI / 2, 0, 0] });
    mug.userData.keep = true;      // stays its own mesh so it can be hidden when he sits down to type
    rig.props.mug = mug;
    const ceramic = mat('#d96a4a', { rough: 0.35 });
    cyl(0.04, 0.034, 0.09, ceramic, { parent: mug, seg: 9 });
    cyl(0.033, 0.033, 0.006, mat('#3a2216', { rough: 0.3 }), { parent: mug, pos: [0, 0.043, 0], seg: 9 });
    cyl(0.041, 0.041, 0.012, mat('#f2e6d8', { rough: 0.35 }), { parent: mug, pos: [0, 0.036, 0], seg: 9, open: true });
    mesh(new THREE.TorusGeometry(0.024, 0.007, 4, 6, PI), ceramic, { parent: mug, pos: [0.036, 0, 0], rot: [0, 0, -PI / 2] });

    // Standing: weight on his right leg, mug raised, left hand in the trouser pocket.
    rig.poses.standing = (o = {}) => {
      poseStanding(rig, { weight: 'R', headPitch: 0.02, ...o });
      if (o.mug !== false) {
        reach(rig, 'R', V(-0.13, 1.25, 0.2), V(-0.6, -1, -0.3));
        thumbUp(rig, 'R', 0.55);
      }
      reach(rig, 'L', V(0.095, 0.975, 0.09), V(0.7, -0.2, -1));
      orientInRoot(rig, j.handL, new THREE.Quaternion().setFromEuler(new THREE.Euler(0.25, 0.5, -0.12)));
    };
    // He starts by the board, chest and head turned toward it on the back wall.
    const spot = L.spots.board;
    const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    const turn = wrap(Math.atan2(L.office.board.x - 0.5 - spot.x, L.building.zMin - spot.z) - spot.faceY);   // how far the board is from straight ahead
    applyState(rig, 'standing', { spot: 'board', twist: turn * 0.3, headYaw: turn * 0.62 });
    finish(rig, 'Wout', 'General manager');
  }

  // ----- Jess: shorter, athletic, auburn high ponytail, eucalyptus hoodie, headphones -----
  {
    const C = {
      skin: '#e6ab88', lips: '#b5604f', eye: '#4a3020', brow: '#6a2c18', hair: '#a8421f', hairDark: '#8a3316',
      sleeve: '#7fae96', trousers: '#8d909b', cuff: '#7b7e89', shoe: '#f4f2ec', sole: '#e3dfd6', shoeAccent: '#e8744a', laces: '#d9d5cc',
    };
    const rig = makeRig({
      id: 'jess', colors: C, sleeve: 'pushed', phase: 1.7, seated: { lean: 0.14, spread: 0.07, headPitch: 0.1 },
      hipH: 0.8, upperLeg: 0.385, lowerLeg: 0.335, ankleH: 0.08, legR: 0.076, shoeSize: 0.95,
      torso: 0.47, shoulder: 0.158, chestD: 0.105, waistW: 0.142, waistD: 0.1, hipW: 0.158, hipD: 0.104,
      upperArm: 0.25, foreArm: 0.225, armR: 0.047, handSize: 0.92,
      neck: 0.05, neckR: 0.042, headH: 0.28, headW: 0.1, headD: 0.114,
    });
    const { j, T } = rig;
    const green = mat(C.sleeve), greenDark = mat(shade(C.sleeve, 0.8)), hair = mat(C.hair, { rough: 0.9 });
    const top = T - rig.chestY;   // neck base in chest coordinates

    // Hoodie body with a ribbed hem, kangaroo pocket, thick neckline, hood down the back, drawstrings.
    rig.garment(green, { hem: -0.085 });
    loft([R(-0.1 - rig.spineY, rig.prof(-0.09).rx + 0.008, rig.prof(-0.09).rz + 0.008), R(-0.06 - rig.spineY, rig.prof(-0.06).rx + 0.012, rig.prof(-0.06).rz + 0.012)], greenDark, { parent: j.spine, seg: 10, phase: PI / 10 });
    rig.pin(loft([R(-0.06, 0.125, 0.018), R(0.0, 0.11, 0.022), R(0.055, 0.075, 0.012)], greenDark, { seg: 6 }), 0.1, 0, -0.004);
    loft([R(top - 0.035, 0.1, 0.095), R(top + 0.005, 0.082, 0.08, -0.004), R(top + 0.04, 0.062, 0.064, -0.006)], green, { parent: j.chest, seg: 8, phase: PI / 8 });
    blob(0.125, 0.07, 0.085, green, { parent: j.chest, pos: [0, top - 0.035, -0.115], rot: [0.75, 0, 0] });
    blob(0.085, 0.05, 0.05, greenDark, { parent: j.chest, pos: [0, top - 0.01, -0.105], rot: [0.9, 0, 0] });   // the hood's dark opening
    for (const sx of [1, -1]) {
      rig.pin(cyl(0.006, 0.006, 0.14, mat('#f0ece2'), { seg: 5 }), 0.74 * T, sx * 0.26, 0.004, [0.12, 0, sx * 0.1]);
      rig.pin(cyl(0.009, 0.009, 0.025, mat('#c8c2b4'), { seg: 5 }), 0.74 * T - 0.075, sx * 0.3, 0.008);
    }
    // Headphones resting around her neck: band behind, cups on the collarbones.
    const hp = mat('#2b2c33', { rough: 0.5 }), pad = mat('#e9e2d2', { rough: 0.8 });
    mesh(new THREE.TorusGeometry(0.088, 0.013, 5, 9, PI), hp, { parent: j.chest, pos: [0, top + 0.035, -0.012], rot: [-PI / 2 - 0.12, 0, 0] });
    for (const sx of [1, -1]) {
      const cup = group({ parent: j.chest, pos: [sx * 0.092, top + 0.02, 0.018], rot: [0.25, sx * 0.5, PI / 2] });
      cyl(0.045, 0.048, 0.03, pad, { parent: cup, seg: 8 });
      cyl(0.04, 0.03, 0.022, hp, { parent: cup, pos: [0, -sx * 0.022, 0], rot: sx > 0 ? [0, 0, 0] : [PI, 0, 0], seg: 8 });
      cyl(0.016, 0.016, 0.004, mat('#e8744a', { rough: 0.5 }), { parent: cup, pos: [0, -sx * 0.035, 0], seg: 6 });
    }
    // Drawcord bow at the waist of the joggers.
    box(0.05, 0.03, 0.012, mat('#f0ece2'), { parent: j.hips, pos: [0, 0.07, rig.prof(0.07).rz + 0.004], bevel: 0.005 });

    // Hair pulled back tight, a high ponytail in three chunks, and two loose strands at the temples.
    const P = PI * 2;
    rig.skullShell([[0.26, 0.006, 2.45, P - 2.45], [0.45, 0.01, 1.95, P - 1.95], [0.66, 0.013, 1.45, P - 1.45], [0.8, 0.015, 0.75, P - 0.75], [0.89, 0.015, 0, P], [0.97, 0.013, 0, P], [1.03, 0.0, 0, P]],
      mat(C.hair, { rough: 0.9, side: THREE.DoubleSide }), 12);
    const hy = rig.skullAt(1).y, hd = rig.s.headD;
    blob(0.075, 0.03, 0.06, hair, { parent: j.skull, pos: [0, hy - 0.022, 0.045], rot: [0.5, 0, 0] });            // volume over the forehead
    cyl(0.03, 0.034, 0.03, mat('#2f6d62'), { parent: j.skull, pos: [0, hy - 0.012, -hd * 0.7], rot: [-0.75, 0, 0], seg: 7 });  // scrunchie
    const dark = mat(C.hairDark, { rough: 0.9 });
    blob(0.05, 0.065, 0.05, hair, { parent: j.skull, pos: [0, hy + 0.035, -hd * 1.0], rot: [-0.7, 0, 0] });       // rises from the tie
    blob(0.056, 0.105, 0.05, dark, { parent: j.skull, pos: [0.006, hy - 0.05, -hd * 1.48], rot: [0.28, 0, 0.06] });  // falls behind the head
    blob(0.04, 0.075, 0.036, hair, { parent: j.skull, pos: [-0.006, hy - 0.165, -hd * 1.5], rot: [-0.2, 0, -0.1] }); // tip
    for (const sx of [1, -1]) box(0.012, 0.075, 0.018, dark, { parent: j.skull, pos: [sx * rig.s.headW * 0.99, rig.skullAt(0.56).y, hd * 0.3], rot: [0.2, 0, -sx * 0.06], bevel: 0.005 });

    // Pose: at her desk facing the window, typing, eyes on the screen.
    applyState(rig, 'typing');
    finish(rig, 'Jess', 'Engineer');
  }

  // ----- Enow: broad shoulders, short black hair with a fade, mustard overshirt over a white tee -----
  {
    const C = {
      skin: '#7a4a2e', lips: '#5a3024', eye: '#1c120c', brow: '#17110d', hair: '#191513', hairDark: '#3a2a20',
      sleeve: '#dba42c', trousers: '#2f3d5c', cuff: '#3f5078', shoe: '#e9e6df', sole: '#26262b', shoeAccent: '#26262b', laces: '#cfcbc2',
    };
    const rig = makeRig({
      id: 'enow', colors: C, sleeve: 'rolled', phase: 3.1, seated: { lean: 0.3, spread: 0.16, handX: 0.1, headPitch: -0.02, headYaw: 0.06 },
      hipH: 0.88, upperLeg: 0.43, lowerLeg: 0.365, ankleH: 0.085, legR: 0.082, shoeSize: 1.08,
      torso: 0.53, shoulder: 0.212, chestD: 0.118, waistW: 0.168, waistD: 0.106, hipW: 0.17, hipD: 0.11,
      upperArm: 0.29, foreArm: 0.26, armR: 0.056, handSize: 1.1,
      neck: 0.05, neckR: 0.052, headH: 0.295, headW: 0.108, headD: 0.122,
    });
    const { j, T } = rig;
    const mustard = mat(C.sleeve), mustardDark = mat(shade(C.sleeve, 0.8)), tee = mat('#f3f0e8');
    const top = T - rig.chestY;

    // White tee, mustard overshirt worn open over it.
    rig.garment(tee, { hem: -0.075 });
    const gapO = f => lerp(0.3, 0.62, THREE.MathUtils.smoothstep(f, 0.5, 1.0));
    rig.garment(mat(C.sleeve, { side: THREE.DoubleSide }), { grow: 0.016, hem: -0.1, gap: gapO });
    // Front plackets with buttons on his left side, chest pockets with flaps, a soft collar.
    for (const sx of [1, -1]) {
      for (const f of [-0.1, 0.06, 0.22, 0.38, 0.54, 0.7]) rig.pin(box(0.034, 0.1, 0.012, mustardDark, { bevel: 0 }), f * T, sx * (gapO(f) + 0.05), 0.018);
      rig.pin(box(0.085, 0.085, 0.012, mustardDark, { bevel: 0 }), 0.66 * T, sx * 0.78, 0.016);
      rig.pin(box(0.092, 0.03, 0.016, mustard, { bevel: 0.006 }), 0.66 * T + 0.04, sx * 0.78, 0.02);
      box(0.085, 0.022, 0.06, mustard, { parent: j.chest, pos: [sx * 0.075, top + 0.0, 0.04], rot: [0.55, sx * 0.75, sx * 0.3], bevel: 0.007 });
    }
    loft([R(top - 0.02, 0.09, 0.085, -0.01, 0, [1.3, PI * 2 - 1.3]), R(top + 0.035, 0.074, 0.07, -0.012, 0, [1.3, PI * 2 - 1.3])], mat(C.sleeve, { side: THREE.DoubleSide }), { parent: j.chest, seg: 7 });
    for (const f of [0.1, 0.3, 0.5]) rig.pin(cyl(0.01, 0.01, 0.01, mat('#5b4318', { rough: 0.5 }), { seg: 6 }), f * T, gapO(f) + 0.05, 0.027, [PI / 2, 0, 0]);
    // Watch on his left wrist.
    cyl(0.041, 0.041, 0.022, mat('#1d1d22', { rough: 0.6 }), { parent: j.elbowL, pos: [0, -rig.s.foreArm + 0.03, 0], seg: 7 });
    box(0.014, 0.036, 0.036, mat('#cfd3d8', { rough: 0.3, metal: 0.6 }), { parent: j.elbowL, pos: [0.04, -rig.s.foreArm + 0.03, 0], bevel: 0.005 });

    // Hair: faded sides, a crisp darker top made of short twists.
    const P = PI * 2, black = mat(C.hair, { rough: 0.95 });
    rig.skullShell([[0.36, 0.002, 2.3, P - 2.3], [0.52, 0.004, 1.8, P - 1.8], [0.7, 0.006, 1.4, P - 1.4]], mat(C.hairDark, { rough: 0.95, side: THREE.DoubleSide }), 10);
    rig.skullShell([[0.66, 0.01, 1.42, P - 1.42], [0.78, 0.014, 1.05, P - 1.05], [0.86, 0.016, 0.0, P], [0.95, 0.018, 0, P], [1.045, 0.0, 0, P]], mat(C.hair, { rough: 0.95, side: THREE.DoubleSide }), 12);
    const hy = rig.skullAt(1).y;
    // Twists: three loose rings of small tufts over the crown.
    let n = 0;
    for (const [count, rad, drop] of [[1, 0, 0], [6, 0.042, 0.006], [10, 0.078, 0.024]]) {
      for (let i = 0; i < count; i++) {
        const a = (i / count) * P + rad * 9, wob = ((n * 37) % 10) / 10 - 0.5;
        ball(0.021 + 0.004 * wob, black, { detail: 0, parent: j.skull, pos: [Math.sin(a) * rad * 0.92, hy + 0.012 - drop + 0.004 * wob, Math.cos(a) * rad * 1.05 - 0.006], rot: [n, n * 2, 0] });
        n++;
      }
    }

    // Pose: at his desk, leaning in, left hand on the keyboard, right hand up at his chin.
    const sit = rig.poses.typing;
    rig.typingMode = 'typing-one-hand';
    rig.poses.typing = (d, o) => {
      sit(d, { keyY: d.topH + 0.055, ...o });
      // Elbow on the desk edge, knuckles under the chin; only the left hand types.
      delete rig.ik.R;
      rig.root.updateMatrixWorld(true);
      const chin = rig.root.worldToLocal(j.skull.localToWorld(V(-0.02, rig.s.neck - 0.005, rig.s.headD * 0.55)));
      reach(rig, 'R', chin.clone().add(V(-0.035, -0.105, 0.02)), V(-0.35, -1, 0.5));
      orientInRoot(rig, j.handR, new THREE.Quaternion().setFromEuler(new THREE.Euler(PI + 0.35, -0.5, 0.25, 'YXZ')));
    };
    applyState(rig, 'typing');
    finish(rig, 'Enow', 'Engineer');
  }

  // ---------- States ----------

  function setState(id, state, o = {}) {
    const rig = rigs.find(r => r.id === id);
    if (!rig || !['typing', 'standing', 'walking'].includes(state)) return false;
    const { j, root } = rig;
    // Remember where everything is, work out the new pose, then put everything back:
    // update() blends from the old to the new.
    const from = {};
    for (const k in j) from[k] = { q: j[k].quaternion.clone(), p: j[k].position.clone() };
    const fromRoot = { p: root.position.clone(), q: root.quaternion.clone() };
    if (rig.props.mug) rig.props.mug.visible = state !== 'typing' && o.mug !== false;
    rig.walk = null;
    if (state === 'walking') {
      const to = typeof o.to === 'string' ? L.spots[o.to] : o.to;
      if (!to) return false;
      rig.walk = { x: to.x, z: to.z, faceY: to.faceY, then: o.then || 'standing', thenOpts: o.thenOpts || {}, phase: 0 };
      applyState(rig, 'walking');
    } else {
      applyState(rig, state, o);
    }
    rig.toRoot = { p: root.position.clone(), q: root.quaternion.clone() };
    for (const k in j) { j[k].quaternion.copy(from[k].q); j[k].position.copy(from[k].p); }
    root.position.copy(fromRoot.p); root.quaternion.copy(fromRoot.q);
    rig.from = from; rig.fromRoot = fromRoot;
    rig.blend = 0;
    rig.blendTime = o.blend ?? (state === 'walking' ? 0.2 : 0.45);
    return true;
  }

  // ---------- Idle life: breathing, typing fingers, weight shift, blinking, walking ----------

  const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));

  function update(t, dt = 0.016) {
    for (const rig of rigs) {
      const { j, rest, root } = rig, ph = rig.phase, tt = t + ph * 3.1;
      // Small idle head drift on the inner group (main.js owns the head pivot itself).
      j.skull.rotation.set(Math.sin(tt * 0.43) * 0.025, Math.sin(tt * 0.31 + 1) * 0.045, Math.sin(tt * 0.27) * 0.012);
      // Blink every few seconds.
      const cycle = (tt * 0.27) % 1;
      j.eyes.scale.y = cycle > 0.965 ? 0.12 : 1;

      // Walking moves the root from the first frame; the limbs join in once the blend is done.
      const w = rig.walk;
      if (w) {
        const dx = w.x - root.position.x, dz = w.z - root.position.z, dist = Math.hypot(dx, dz), step = 0.95 * dt;
        if (dist <= step) {
          root.position.x = w.x; root.position.z = w.z;
          setState(rig.id, w.then, { ...w.thenOpts, spot: { x: w.x, z: w.z, faceY: w.faceY ?? root.rotation.y } });
          continue;
        }
        root.position.x += (dx / dist) * step; root.position.z += (dz / dist) * step;
        root.rotation.y += wrapAngle(Math.atan2(dx, dz) - root.rotation.y) * (1 - Math.exp(-dt * 8));
        w.phase += dt * 6.5;
      }

      // Blending from the previous pose: every joint but the head group goes straight to its rest.
      if (rig.blend < 1) {
        rig.blend = Math.min(1, rig.blend + dt / rig.blendTime);
        const e = rig.blend * rig.blend * (3 - 2 * rig.blend);
        for (const k in j) {
          if (k === 'head' || k === 'skull' || k === 'eyes') continue;
          j[k].quaternion.slerpQuaternions(rig.from[k].q, rest[k].q, e);
          j[k].position.lerpVectors(rig.from[k].p, rest[k].p, e);
        }
        if (!w) {
          root.position.lerpVectors(rig.fromRoot.p, rig.toRoot.p, e);
          root.quaternion.slerpQuaternions(rig.fromRoot.q, rig.toRoot.q, e);
        }
        continue;
      }

      // Breathing: the chest swells a little, the shoulders ride with it.
      const breath = Math.sin(tt * 1.5);
      j.chest.scale.set(1 + breath * 0.008, 1 + breath * 0.006, 1 + breath * 0.02);
      j.spine.rotation.x = rest.spine.rx + breath * 0.006;
      // Turning to the viewer (main.js sets person.lookYaw): the spine and chest share the twist.
      rig.look += ((rig.person.lookYaw || 0) - rig.look) * (1 - Math.exp(-dt * 6));
      const twist = Math.abs(rig.look) > 0.002 ? rig.look : 0;
      j.spine.rotation.y = rest.spine.ry + twist * 0.42;
      j.chest.rotation.y = rest.chest.ry + twist * 0.58;
      if (rig.ik && (twist || rig.ikLoose)) {
        // Keep the typing hands on the keyboard while the shoulders turn.
        for (const side in rig.ik) { rig.ik[side](); rest['elbow' + side].rx = j['elbow' + side].rotation.x; }
      }
      rig.ikLoose = !!twist;

      if (rig.mode === 'walking') {
        const s = Math.sin(w.phase), c = Math.cos(w.phase);
        j.legL.rotation.x = -s * 0.45; j.legR.rotation.x = s * 0.45;
        j.kneeL.rotation.x = 0.06 + Math.max(0, c) * 0.65; j.kneeR.rotation.x = 0.06 + Math.max(0, -c) * 0.65;
        j.footL.rotation.x = -Math.max(0, -s) * 0.25; j.footR.rotation.x = -Math.max(0, s) * 0.25;
        j.shoulderL.rotation.x = s * 0.35;
        if (!rig.props.mug?.visible) j.shoulderR.rotation.x = -s * 0.35;
        j.hips.position.y = rest.hips.p.y - Math.abs(s) * 0.018;
      } else if (rig.mode === 'standing') {
        // Slow sway over the weight leg; the mug hand drifts.
        const sway = Math.sin(tt * 0.5);
        j.hips.position.x = rest.hips.p.x + sway * 0.006;
        j.elbowR.rotation.x = rest.elbowR.rx + Math.sin(tt * 0.7) * 0.03;
        j.elbowL.rotation.x = rest.elbowL.rx + breath * 0.01;
      } else {
        // Typing: bursts of quick forearm taps, hands out of step with each other.
        const burst = Math.sin(tt * 0.9) > -0.35 ? 1 : 0.1;
        const tapL = Math.max(0, Math.sin(tt * 13.0)) * 0.035 * burst;
        const tapR = Math.max(0, Math.sin(tt * 11.3 + 2)) * 0.035 * burst;
        j.elbowL.rotation.x = rest.elbowL.rx - tapL;
        if (rig.mode === 'typing') j.elbowR.rotation.x = rest.elbowR.rx - tapR;
        j.handL.position.x = rest.handL.p.x + Math.sin(tt * 2.3) * 0.004;
      }
    }
  }

  return { group: all, people, update, setState };
}
