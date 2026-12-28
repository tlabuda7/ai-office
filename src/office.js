// The upstairs office: slab, cut-away walls, big window, task board, three desks, the water cooler
// and room dressing. The office chairs are not here: they swivel, so characters.js builds them.
// Everything is static geometry built with the kit, except the task cards, which the returned
// group can rebuild at any time: root.userData.setBoardCards([{ id, col, colour, who, title }]).
// Real lights live in lighting.js.
// World coordinates throughout, except inside desk groups, which use the desk-local
// convention from layout.js (sitter on +z facing -z, desktop top at 0.74).

import { LIGHTS } from './layout.js';

export function buildOffice(kit, L) {
  const { THREE, mat, box, cyl, ball, cone, plane, mesh, group, tex } = kit;
  const V3 = THREE.Vector3;
  const B = L.building, O = L.office, T = B.wallT, FY = O.floorY;
  const root = group({ name: 'office' });

  // Inner faces of the walls.
  const IN = { xMin: B.xMin + T, xMax: B.xMax - T, zMin: B.zMin + T, zMax: B.zMax - T };

  // ---------- small helpers ----------

  // Sharp box: 12 triangles. Used for small parts where a bevel would never be seen.
  const sbox = (w, h, d, m, o = {}) => box(w, h, d, m, { bevel: 0, ...o });
  const r3 = n => Math.round(n * 1000) / 1000;
  const UPV = new V3(0, 1, 0);

  // A thin cylinder from point a to point b.
  function stick(a, b, r, m, parent, seg = 5) {
    const va = new V3(...a), vb = new V3(...b);
    const c = cyl(r, r, r3(va.distanceTo(vb)), m, { seg, parent });
    c.position.copy(va).add(vb).multiplyScalar(0.5);
    c.quaternion.setFromUnitVectors(UPV, vb.sub(va).normalize());
    return c;
  }

  // Point an object's +y along a direction.
  function aim(obj, dir) {
    obj.quaternion.setFromUnitVectors(UPV, new V3(...dir).normalize());
    return obj;
  }

  // Deterministic random numbers so the clutter is the same on every load.
  let seed = 11;
  const rnd = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = list => list[Math.floor(rnd() * list.length)];

  // ---------- palette (shared materials; keep this list short) ----------

  const DS = THREE.DoubleSide;
  const M = {
    plaster: mat('#e9dfcc'),
    cap: mat('#fbf4e4', { rough: 0.7 }),
    concrete: mat('#8c8887'),
    walnut: mat('#5a3a2a', { rough: 0.7 }),
    oak: mat('#a9743f', { rough: 0.75 }),
    birch: mat('#dcb681', { rough: 0.75 }),
    white: mat('#f1eee6', { rough: 0.6 }),
    black: mat('#24242c', { rough: 0.6 }),
    grey: mat('#565a66', { rough: 0.7 }),
    steel: mat('#aab0b8', { rough: 0.35, metal: 0.7 }),
    brass: mat('#c59a3c', { rough: 0.4, metal: 0.7 }),
    glass: mat('#b5d6f2', { rough: 0.08, opacity: 0.2, side: DS }),
    frost: mat('#cfe3ea', { rough: 0.3 }),
    paper: mat('#f8f4ea'),
    leafA: mat('#3f8552'),
    leafB: mat('#6aa84f'),
    leafC: mat('#2c5f4a'),
    terracotta: mat('#bd6240'),
    soil: mat('#3a2a23'),
    leather: mat('#6e4634', { rough: 0.6 }),
    teal: mat('#2c8088', { rough: 0.8 }),
    mustard: mat('#dba02c', { rough: 0.8 }),
    rustChair: mat('#a8452f', { rough: 0.8 }),      // Enow's chair: clear of his mustard overshirt
    hoodie: mat('#7fae96'),
    red: mat('#cf463a', { rough: 0.6 }),
    navy: mat('#2d416b'),
    yellow: mat('#ffd75e'),
    pink: mat('#ff8fa6'),
    sky: mat('#79c3fb'),
    mint: mat('#97dd97'),
    bulb: mat('#fff3d0', { emissive: '#ffc070', glow: 2.6 }),
    led: mat('#bff', { emissive: '#4fe0d0', glow: 1.6 }),
  };
  const shade = c => mat(c, { rough: 0.5, side: DS });
  const lampShade = mat('#ffe2b0', { rough: 0.8, side: DS, emissive: '#ffae5a', glow: 0.85 });

  // ---------- textures ----------

  // Timber floorboards running along x, with staggered joints.
  const floorTex = tex(512, 512, (c, w, h) => {
    const tones = ['#b98857', '#c2925f', '#ad7c4d', '#c89a68', '#b58352', '#a67648'];
    const rows = 30, rh = h / rows;
    for (let r = 0; r < rows; r++) {
      let x = -rnd() * 120;
      while (x < w) {
        const len = 70 + rnd() * 90;
        c.fillStyle = pick(tones);
        c.fillRect(x, r * rh, len, rh);
        c.fillStyle = 'rgba(60,34,18,0.55)';
        c.fillRect(x + len - 1.5, r * rh, 1.5, rh);
        // a little grain
        c.fillStyle = 'rgba(70,40,20,0.10)';
        for (let i = 0; i < 3; i++) c.fillRect(x + rnd() * len, r * rh + rnd() * rh, 20 + rnd() * 30, 1);
        x += len;
      }
      c.fillStyle = 'rgba(60,34,18,0.6)';
      c.fillRect(0, r * rh, w, 1.5);
    }
  });

  // Horizontal lap siding for the outside of the upper walls. One tile is 2 m square.
  const sidingTex = tex(256, 256, (c, w, h) => {
    const n = 10, bh = h / n;
    for (let i = 0; i < n; i++) {
      const v = 176 + Math.floor(rnd() * 16);
      c.fillStyle = `rgb(${v - 6},${v + 6},${v + 2})`;
      c.fillRect(0, i * bh, w, bh);
      c.fillStyle = 'rgba(30,50,55,0.6)';
      c.fillRect(0, i * bh, w, 3);
      c.fillStyle = 'rgba(255,255,255,0.3)';
      c.fillRect(0, i * bh + 3, w, 2);
      c.fillStyle = 'rgba(20,30,40,0.35)';
      c.fillRect(rnd() * w, i * bh, 2, bh);
    }
  });
  sidingTex.wrapS = sidingTex.wrapT = THREE.RepeatWrapping;
  sidingTex.repeat.set(0.5, 0.5);
  const siding = mat('#ffffff', { map: sidingTex });

  // Rug: indigo field, cream border, rows of small diamonds.
  const rugTex = tex(256, 168, (c, w, h) => {
    c.fillStyle = '#2f4f7a'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#efe2c4'; c.lineWidth = 5; c.strokeRect(10, 10, w - 20, h - 20);
    c.strokeStyle = '#d8743c'; c.lineWidth = 3; c.strokeRect(19, 19, w - 38, h - 38);
    for (let j = 0; j < 4; j++) for (let i = 0; i < 7; i++) {
      const x = 40 + i * 29.5 + (j % 2) * 14, y = 42 + j * 28;
      if (x > w - 34) continue;
      c.fillStyle = (i + j) % 3 ? '#efe2c4' : '#d8743c';
      c.beginPath(); c.moveTo(x, y - 8); c.lineTo(x + 8, y); c.lineTo(x, y + 8); c.lineTo(x - 8, y); c.fill();
    }
  });

  // Task board background: three columns with big headers. Cards are real geometry on top.
  const boardTex = tex(512, 256, (c, w, h) => {
    c.fillStyle = '#f6f2e8'; c.fillRect(0, 0, w, h);
    const cols = [['TO DO', '#e0633f'], ['DOING', '#e6a41c'], ['DONE', '#3f9d6b']];
    const cw = w / 3;
    cols.forEach(([label, colour], i) => {
      c.fillStyle = colour; c.fillRect(i * cw + 6, 6, cw - 12, 46);
      c.fillStyle = '#ffffff';
      c.font = 'bold 38px Helvetica, Arial, sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(label, i * cw + cw / 2, 31);
      c.fillStyle = 'rgba(40,40,60,0.06)';
      c.fillRect(i * cw + 6, 58, cw - 12, h - 64);
    });
    c.fillStyle = '#9a9aa8';
    c.fillRect(cw - 1.5, 4, 3, h - 8); c.fillRect(2 * cw - 1.5, 4, 3, h - 8);
  });

  // Screens. kit.mat has no emissive map, so the two screen materials are made here directly
  // (they are our own, not cached kit materials) so the picture itself glows.
  const screenMat = t => new THREE.MeshStandardMaterial({
    color: '#05060a', roughness: 0.3, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 1.15,
  });
  const codeScreen = screenMat(tex(256, 160, (c, w, h) => {
    c.fillStyle = '#141b2e'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#0d1220'; c.fillRect(0, 0, 44, h);
    c.fillStyle = '#243150'; c.fillRect(0, 0, w, 12);
    const cols = ['#7fd4ff', '#ffcf6b', '#b7f08a', '#ff8fa6', '#d7dcf0'];
    for (let r = 0; r < 13; r++) {
      const ind = [0, 1, 2, 2, 1, 1, 2, 3, 2, 1, 0, 0, 1][r] * 12;
      let x = 52 + ind;
      c.fillStyle = '#4a5a80'; c.fillRect(8, 20 + r * 10.5, 22 + (r % 3) * 5, 4);
      for (let k = 0; k < 1 + (r * 7) % 4; k++) {
        const len = 14 + ((r * 13 + k * 29) % 40);
        c.fillStyle = cols[(r + k * 2) % cols.length];
        c.fillRect(x, 20 + r * 10.5, len, 5);
        x += len + 6;
      }
    }
  }));
  // A hint of the piano learning app: a staff, notes and a keyboard.
  const appScreen = screenMat(tex(160, 256, (c, w, h) => {
    c.fillStyle = '#f3efe6'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#2c8088'; c.fillRect(0, 0, w, 30);
    c.fillStyle = '#ffffff'; c.fillRect(10, 11, 60, 8);
    c.fillStyle = '#55586a';
    for (let i = 0; i < 5; i++) c.fillRect(12, 60 + i * 11, w - 24, 2);
    c.fillStyle = '#24242c';
    [[30, 93], [58, 82], [86, 71], [114, 82], [136, 60]].forEach(([x, y]) => {
      c.beginPath(); c.ellipse(x, y, 8, 6, -0.3, 0, 7); c.fill(); c.fillRect(x + 6, y - 30, 2.5, 30);
    });
    c.fillStyle = '#e6a41c'; c.fillRect(12, 128, 86, 10);
    c.fillStyle = '#c9c4b8'; c.fillRect(100, 128, w - 112, 10);
    c.fillStyle = '#ffffff'; c.fillRect(8, 160, w - 16, 84);
    c.fillStyle = '#24242c';
    for (let i = 1; i < 8; i++) c.fillRect(8 + i * 18 - 1, 160, 2, 84);
    [1, 2, 4, 5, 6].forEach(i => c.fillRect(8 + i * 18 - 6, 160, 12, 50));
    c.fillStyle = '#e0633f'; c.fillRect(8 + 2 * 18 + 3, 222, 12, 14);
  }));

  const clockTex = tex(128, 128, (c, w) => {
    c.fillStyle = '#24242c'; c.fillRect(0, 0, w, w);
    c.fillStyle = '#f8f4ea'; c.beginPath(); c.arc(64, 64, 58, 0, 7); c.fill();
    c.fillStyle = '#24242c';
    for (let i = 0; i < 12; i++) {
      c.save(); c.translate(64, 64); c.rotate(i * Math.PI / 6); c.fillRect(-2.5, -54, 5, i % 3 ? 8 : 15); c.restore();
    }
    c.lineCap = 'round'; c.strokeStyle = '#24242c';
    c.lineWidth = 7; c.beginPath(); c.moveTo(64, 64); c.lineTo(64 - 20, 64 + 22); c.stroke();   // hour hand, about 6:40
    c.lineWidth = 5; c.beginPath(); c.moveTo(64, 64); c.lineTo(64 - 38, 64 + 24); c.stroke();   // minute hand
    c.fillStyle = '#cf463a'; c.beginPath(); c.arc(64, 64, 6, 0, 7); c.fill();
  });

  // Two framed prints: a red sun over a mountain, and a strip of piano keys.
  const printA = tex(128, 160, (c, w, h) => {
    c.fillStyle = '#f1e6d0'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#d9483b'; c.beginPath(); c.arc(78, 58, 30, 0, 7); c.fill();
    c.fillStyle = '#2d416b'; c.beginPath(); c.moveTo(0, 140); c.lineTo(48, 70); c.lineTo(72, 100); c.lineTo(92, 84); c.lineTo(128, 140); c.fill();
    c.fillStyle = '#f1e6d0'; c.beginPath(); c.moveTo(48, 70); c.lineTo(38, 86); c.lineTo(48, 82); c.lineTo(58, 88); c.fill();
    c.fillStyle = '#2c8088'; c.fillRect(0, 136, w, 24);
  });
  const printB = tex(160, 128, (c, w, h) => {
    c.fillStyle = '#e6a41c'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#fbf4e4'; c.fillRect(14, 40, w - 28, 74);
    c.fillStyle = '#24242c';
    for (let i = 1; i < 7; i++) c.fillRect(14 + i * 18.9 - 1, 40, 2, 74);
    [1, 2, 4, 5, 6].forEach(i => c.fillRect(14 + i * 18.9 - 6, 40, 12, 44));
    c.fillRect(14, 16, 70, 8); c.fillRect(14, 28, 40, 5);
  });

  // =====================================================================
  // SHELL: slab, floor, walls, caps
  // =====================================================================

  const bw = B.xMax - B.xMin, bd = B.zMax - B.zMin;
  const cx = (B.xMin + B.xMax) / 2, cz = (B.zMin + B.zMax) / 2;

  // Concrete slab, with a thin darker band so the floor edge reads from the street.
  sbox(bw, FY - O.slabBottom, bd, M.concrete, { parent: root, pos: [cx, (FY + O.slabBottom) / 2, cz] });
  sbox(bw + 0.06, 0.07, bd + 0.06, M.grey, { parent: root, pos: [cx, O.slabBottom + 0.035, cz] });

  // Floorboards.
  plane(IN.xMax - IN.xMin, IN.zMax - IN.zMin, mat('#ffffff', { map: floorTex, rough: 0.7, flat: false }), {
    parent: root, pos: [cx, FY + 0.004, (IN.zMin + IN.zMax) / 2], rot: [-Math.PI / 2, 0, 0],
  });

  // A wall layer: an outline in (along-wall, height) metres with optional holes, extruded.
  // Each wall is two layers, plaster inside and siding outside, so both faces get their own finish.
  function layer(pts, holes, depth, material, o) {
    const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
    for (const h of holes) {
      const p = new THREE.Path();
      p.moveTo(h[0], h[1]); p.lineTo(h[2], h[1]); p.lineTo(h[2], h[3]); p.lineTo(h[0], h[3]); p.closePath();
      s.holes.push(p);
    }
    return mesh(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }), material, { parent: root, ...o });
  }
  const half = T / 2;
  const rect = (a, b, h) => [[a, 0], [b, 0], [b, h], [a, h]];
  const ALONG_Z = [0, -Math.PI / 2, 0]; // outline x becomes world z, extrusion runs toward -x

  // Back wall (full height).
  layer(rect(B.xMin, B.xMax, O.wallH), [], half, siding, { pos: [0, FY, B.zMin] });
  layer(rect(B.xMin, B.xMax, O.wallH), [], half, M.plaster, { pos: [0, FY, B.zMin + half] });

  // Left wall (full height) with the big window opening.
  const W = O.window;
  const winHole = [[W.zMin, W.sill, W.zMax, W.top]];
  layer(rect(B.zMin, B.zMax, O.wallH), winHole, half, siding, { pos: [B.xMin + half, FY, 0], rot: ALONG_Z });
  layer(rect(B.zMin, B.zMax, O.wallH), winHole, half, M.plaster, { pos: [B.xMin + T, FY, 0], rot: ALONG_Z });

  // Front wall, cut down to a low kerb so the viewer sees in.
  layer(rect(B.xMin, B.xMax, O.cutH), [], half, siding, { pos: [0, FY, B.zMax - half] });
  layer(rect(B.xMin, B.xMax, O.cutH), [], half, M.plaster, { pos: [0, FY, B.zMax - T] });

  // Right wall: full height at the back, sloping to the door head, then down to the kerb.
  const D = O.door;
  const doorTop = D.h + 0.2;
  const rightTop = [[B.zMax, O.cutH], [-0.55, O.cutH], [D.zMax + 0.16, doorTop], [D.zMin - 0.16, doorTop], [-3.75, O.wallH], [B.zMin, O.wallH]];
  const rightPts = [[B.zMin, 0], [D.zMin, 0], [D.zMin, D.h], [D.zMax, D.h], [D.zMax, 0], [B.zMax, 0], ...rightTop];
  layer(rightPts, [], half, siding, { pos: [B.xMax, FY, 0], rot: ALONG_Z });
  layer(rightPts, [], half, M.plaster, { pos: [B.xMax - half, FY, 0], rot: ALONG_Z });

  // Pale caps on every cut edge, a touch wider than the wall, so the section reads cleanly.
  const CW = T + 0.035, CT = 0.04;
  box(bw + 0.035, CT, CW, M.cap, { parent: root, pos: [cx, FY + O.wallH + CT / 2, B.zMin + half], bevel: 0.012 });
  box(CW, CT, bd + 0.035, M.cap, { parent: root, pos: [B.xMin + half, FY + O.wallH + CT / 2, cz], bevel: 0.012 });
  box(bw + 0.035, CT, CW, M.cap, { parent: root, pos: [cx, FY + O.cutH + CT / 2, B.zMax - half], bevel: 0.012 });
  // Left wall: the vertical cut face at the front.
  sbox(CW, O.wallH - O.cutH, CT, M.cap, { parent: root, pos: [B.xMin + half, FY + (O.wallH + O.cutH) / 2 + CT / 2, B.zMax - CT / 2 + 0.012] });
  // Right wall: one cap per segment of its stepped top edge.
  for (let i = 0; i < rightTop.length - 1; i++) {
    const [z0, h0] = rightTop[i], [z1, h1] = rightTop[i + 1];
    const len = Math.hypot(z1 - z0, h1 - h0);
    sbox(CW, CT, r3(len + 0.03), M.cap, {
      parent: root, pos: [B.xMax - half, FY + (h0 + h1) / 2 + CT / 2, (z0 + z1) / 2],
      rot: [-Math.atan2(h1 - h0, z1 - z0), 0, 0],
    });
  }

  // Timber corner posts outside the two back corners hide the layer joints.
  for (const x of [B.xMin + 0.03, B.xMax - 0.03]) {
    sbox(0.14, O.wallH, 0.14, M.walnut, { parent: root, pos: [x, FY + O.wallH / 2, B.zMin + 0.03] });
  }

  // Skirting boards inside, along the back, left and the tall part of the right wall.
  sbox(IN.xMax - IN.xMin, 0.1, 0.025, M.walnut, { parent: root, pos: [cx, FY + 0.05, IN.zMin + 0.012] });
  sbox(0.025, 0.1, IN.zMax - IN.zMin, M.walnut, { parent: root, pos: [IN.xMin + 0.012, FY + 0.05, (IN.zMin + IN.zMax) / 2] });
  sbox(0.025, 0.1, D.zMin - 0.08 - IN.zMin, M.walnut, { parent: root, pos: [IN.xMax - 0.012, FY + 0.05, (IN.zMin + D.zMin - 0.08) / 2] });

  // =====================================================================
  // WINDOW (left wall)
  // =====================================================================
  {
    const g = group({ parent: root, name: 'window', pos: [B.xMin + half, FY, 0] });
    const zw = W.zMax - W.zMin, hw = W.top - W.sill, zc = (W.zMin + W.zMax) / 2, yc = (W.sill + W.top) / 2;
    const FD = T + 0.07; // frame is a little deeper than the wall
    // Outer frame.
    sbox(FD, 0.07, zw + 0.1, M.black, { parent: g, pos: [0, W.top + 0.005, zc] });
    sbox(FD, 0.07, zw + 0.1, M.black, { parent: g, pos: [0, W.sill - 0.005, zc] });
    for (const z of [W.zMin, W.zMax]) sbox(FD, hw, 0.07, M.black, { parent: g, pos: [0, yc, z] });
    // Three mullions and a transom, giving four tall panes with a fanlight over each.
    const transom = W.top - 0.42;
    for (let i = 1; i < 4; i++) sbox(0.07, hw, 0.05, M.black, { parent: g, pos: [0, yc, W.zMin + (zw * i) / 4] });
    sbox(0.06, 0.04, zw, M.black, { parent: g, pos: [0, transom, zc] });
    // Glass: eight separate clear panes (rain will run down these later).
    const panes = group({ parent: g, name: 'windowGlass' });
    for (let i = 0; i < 4; i++) {
      const z = W.zMin + (zw * (i + 0.5)) / 4;
      plane(zw / 4 - 0.05, transom - W.sill - 0.05, M.glass, { parent: panes, pos: [0, (W.sill + transom) / 2, z], rot: [0, Math.PI / 2, 0] });
      plane(zw / 4 - 0.05, W.top - transom - 0.05, M.glass, { parent: panes, pos: [0, (W.top + transom) / 2, z], rot: [0, Math.PI / 2, 0] });
    }
    // Inside sill and outside drip ledge.
    box(0.2, 0.04, zw + 0.16, M.birch, { parent: g, pos: [half + 0.07, W.sill - 0.03, zc], bevel: 0.012 });
    sbox(0.12, 0.035, zw + 0.14, M.concrete, { parent: g, pos: [-half - 0.04, W.sill - 0.04, zc], rot: [0, 0, 0.12] });
    // Roller blind, part way down over the front two panes; a second one rolled right up.
    const bx = half + 0.03;
    cyl(0.035, 0.035, 1.56, M.white, { parent: g, pos: [bx, W.top + 0.02, W.zMax - 0.8], rot: [Math.PI / 2, 0, 0], seg: 6 });
    sbox(0.012, 0.72, 1.5, M.paper, { parent: g, pos: [bx, W.top - 0.36, W.zMax - 0.8] });
    sbox(0.025, 0.03, 1.52, M.birch, { parent: g, pos: [bx, W.top - 0.73, W.zMax - 0.8] });
    stick([bx, W.top - 0.73, W.zMax - 0.8], [bx + 0.01, W.top - 0.95, W.zMax - 0.8], 0.006, M.grey, g, 4);
    ball(0.02, M.birch, { parent: g, pos: [bx + 0.01, W.top - 0.96, W.zMax - 0.8], detail: 0 });
    cyl(0.045, 0.045, 1.56, M.paper, { parent: g, pos: [bx, W.top + 0.02, W.zMin + 0.8], rot: [Math.PI / 2, 0, 0], seg: 6 });
    sbox(0.025, 0.03, 1.52, M.birch, { parent: g, pos: [bx, W.top - 0.05, W.zMin + 0.8] });

    // Sill plants: a cactus and a trailing pothos.
    const sy = W.sill - 0.01, sx = half + 0.08;
    cyl(0.06, 0.045, 0.09, M.terracotta, { parent: g, pos: [sx, sy + 0.045, -3.98], seg: 7 });
    cyl(0.035, 0.04, 0.14, M.leafA, { parent: g, pos: [sx, sy + 0.16, -3.98], seg: 6 });
    ball(0.036, M.leafA, { parent: g, pos: [sx, sy + 0.23, -3.98], detail: 0 });
    cyl(0.018, 0.02, 0.07, M.leafB, { parent: g, pos: [sx, sy + 0.2, -3.93], rot: [0.9, 0, 0], seg: 5 });
    ball(0.016, M.pink, { parent: g, pos: [sx, sy + 0.27, -3.985], detail: 0 });
    cyl(0.07, 0.055, 0.1, M.navy, { parent: g, pos: [sx, sy + 0.05, -1.5], seg: 7 });
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4, r = 0.03 + (i % 3) * 0.035, drop = i > 5 ? (i - 5) * 0.07 : 0;
      ball(0.045, i % 2 ? M.leafB : M.leafA, {
        parent: g, detail: 0, scale: [1, 0.45, 0.8],
        pos: drop ? [sx + 0.1, sy + 0.06 - drop, -1.42 + (i % 2) * 0.03] : [sx + Math.cos(a) * r, sy + 0.12 + (i % 2) * 0.03, -1.5 + Math.sin(a) * r],
        rot: [a, a, 0.5],
      });
    }
    stick([sx + 0.05, sy + 0.1, -1.46], [sx + 0.1, sy + 0.04, -1.42], 0.008, M.leafC, g, 4);
    stick([sx + 0.1, sy + 0.04, -1.42], [sx + 0.1, sy - 0.22, -1.41], 0.008, M.leafC, g, 4);
  }

  // =====================================================================
  // DOOR (right wall) with frame, ajar leaf, mat
  // =====================================================================
  {
    const g = group({ parent: root, name: 'door', pos: [B.xMax - half, FY, 0] });
    const dz = (D.zMin + D.zMax) / 2, dw = D.zMax - D.zMin;
    for (const z of [D.zMin + 0.03, D.zMax - 0.03]) sbox(T + 0.08, D.h, 0.06, M.walnut, { parent: g, pos: [0, D.h / 2, z] });
    sbox(T + 0.08, 0.07, dw, M.walnut, { parent: g, pos: [0, D.h - 0.035, dz] });
    sbox(T + 0.1, 0.025, dw - 0.1, M.steel, { parent: g, pos: [0, 0.012, dz] });
    // The leaf is hinged at the back jamb and stands ajar, opening outward onto the stair landing
    // (about 0.5 m of swing), which also keeps it from hiding Wout's desk.
    const leaf = group({ parent: g, name: 'doorLeaf', pos: [half + 0.03, 0, D.zMin + 0.07], rot: [0, 0.62, 0] });
    box(0.045, D.h - 0.1, dw - 0.14, M.teal, { parent: leaf, pos: [0, (D.h - 0.1) / 2 + 0.02, (dw - 0.14) / 2], bevel: 0.012 });
    sbox(0.055, 0.7, dw - 0.4, M.frost, { parent: leaf, pos: [0, 1.42, (dw - 0.14) / 2] });
    sbox(0.052, 0.5, dw - 0.4, M.walnut, { parent: leaf, pos: [0, 0.5, (dw - 0.14) / 2] });
    for (const s of [-1, 1]) {
      sbox(0.03, 0.03, 0.03, M.brass, { parent: leaf, pos: [s * 0.035, 1.0, dw - 0.24] });
      sbox(0.02, 0.025, 0.13, M.brass, { parent: leaf, pos: [s * 0.055, 1.0, dw - 0.29] });
    }
    // Doormat just inside.
    sbox(0.55, 0.02, 0.8, M.grey, { parent: root, pos: [IN.xMax - 0.36, FY + 0.01, dz], rot: [0, 0.04, 0] });
    sbox(0.43, 0.022, 0.68, M.mustard, { parent: root, pos: [IN.xMax - 0.36, FY + 0.011, dz], rot: [0, 0.04, 0] });
    // Light switch by the door.
    sbox(0.015, 0.12, 0.08, M.white, { parent: root, pos: [IN.xMax - 0.008, FY + 1.2, D.zMin - 0.2] });
  }

  // =====================================================================
  // TASK BOARD (back wall)
  // =====================================================================

  // Sample tasks. col: 0 To do, 1 Doing, 2 Done. who: whose card it is. A card has either a title
  // (drawn as text) or lines (stroke lengths 0..1, drawn as bars when there is no title).
  const SAMPLE_CARDS = [
    { id: 't1', col: 0, colour: 'yellow', who: 'jess', title: 'Fix metronome drift' },
    { id: 't2', col: 0, colour: 'sky', who: 'enow', title: 'Chord trainer levels' },
    { id: 't3', col: 0, colour: 'pink', who: 'jess', title: 'Left hand mode' },
    { id: 't4', col: 0, colour: 'yellow', who: 'wout', title: 'Plan beta invites' },
    { id: 't5', col: 1, colour: 'sky', who: 'enow', title: 'Sheet music import' },
    { id: 't6', col: 1, colour: 'pink', who: 'jess', title: 'MIDI latency test' },
    { id: 't7', col: 2, colour: 'mint', who: 'wout', title: 'Pricing page copy' },
    { id: 't8', col: 2, colour: 'mint', who: 'enow', title: 'Scale lessons 1-5' },
    { id: 't9', col: 2, colour: 'mint', who: 'jess', title: 'Login with email' },
  ];
  // The owner square on a card is the colour that person wears.
  const WHO = { wout: '#2b3d6e', jess: '#7fae96', enow: '#dba42c' };
  const CARD_COLOURS = { yellow: '#ffd75e', pink: '#ff8fa6', sky: '#79c3fb', mint: '#97dd97' };
  const MAX_CARDS = 12;     // four rows in each of the three columns

  // The cards are a later step's live data, so they are not merged into the static scene. To stay
  // cheap they are two meshes however many cards there are: every card body in one vertex-coloured
  // mesh, and every label in one mesh that reads from a shared 512 x 512 text atlas.
  // root.userData.setBoardCards(cards) rebuilds both; a card's tilt comes from its id, so a card
  // sits the same way on every rebuild. Board-local space: origin at the board centre, x right,
  // y up, z out of the wall.
  const cardAtlas = document.createElement('canvas');
  cardAtlas.width = 512; cardAtlas.height = 512;
  const cardTex = new THREE.CanvasTexture(cardAtlas);
  cardTex.colorSpace = THREE.SRGBColorSpace; cardTex.anisotropy = 4;
  const cardBodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, flatShading: true });
  const cardTextMat = new THREE.MeshBasicMaterial({ map: cardTex, transparent: true, depthWrite: false, toneMapped: false });
  const boardCards = group({ name: 'boardCards' });
  boardCards.userData.dynamic = true;
  const hash = str => { let h = 2166136261; for (const ch of String(str)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return ((h >>> 0) % 1000) / 1000; };

  function setBoardCards(cards) {
    const b = O.board;
    const colW = b.w / 3, cardW = colW * 0.8, cardH = 0.23, top = b.h / 2 - 0.3 - 0.06, pitch = 0.285;
    const CW = 256, CH = 512 / 6;                      // one atlas cell per card: 2 across, 6 down
    const ctx = cardAtlas.getContext('2d');
    ctx.clearRect(0, 0, 512, 512);
    const pos = [], col = [], tpos = [], tuv = [];
    const colour = new THREE.Color(), m = new THREE.Matrix4(), v = new V3();
    // Push a box (as 5 visible faces) into the body mesh.
    const addBox = (w, h, d, hex, mat4) => {
      const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
      g.applyMatrix4(mat4);
      colour.set(hex);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); col.push(colour.r, colour.g, colour.b); }
      g.dispose();
    };
    const rows = [0, 0, 0];
    let n = 0;
    for (const c of cards) {
      if (n >= MAX_CARDS || !(c.col >= 0 && c.col <= 2) || rows[c.col] >= 4) continue;
      const row = rows[c.col]++, key = c.id ?? `${c.col}-${row}`;
      const tilt = (hash(key) - 0.5) * 0.09, dx = (hash(key + 'x') - 0.5) * 0.05;
      const place = new THREE.Matrix4().makeRotationZ(tilt).setPosition((c.col - 1) * colW + dx, top - cardH / 2 - row * pitch, 0.012);
      addBox(cardW, cardH, 0.016, CARD_COLOURS[c.colour] || c.colour || CARD_COLOURS.yellow, place);
      addBox(0.075, 0.075, 0.006, WHO[c.who] || '#565a66', m.copy(place).multiply(new THREE.Matrix4().makeTranslation(cardW / 2 - 0.075, -0.05, 0.01)));
      // Label: the title wrapped over two lines, or stroke bars, drawn into this card's atlas cell.
      const cx0 = (n % 2) * CW, cy0 = Math.floor(n / 2) * CH;
      ctx.save();
      ctx.translate(cx0, cy0);
      ctx.fillStyle = '#23232b';
      if (c.title) {
        ctx.font = 'bold 27px "Zen Maru Gothic", Helvetica, Arial, sans-serif';
        ctx.textBaseline = 'middle';
        const words = String(c.title).split(/\s+/), lines = [''];
        for (const wd of words) {
          const t = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${wd}` : wd;
          if (ctx.measureText(t).width > CW - 62 && lines[lines.length - 1]) lines.push(wd); else lines[lines.length - 1] = t;
        }
        lines.slice(0, 2).forEach((t, i) => ctx.fillText(i === 1 && lines.length > 2 ? `${t}…` : t, 12, 26 + i * 32, CW - 20));
      } else {
        (c.lines || [0.8, 0.5]).slice(0, 2).forEach((len, i) => ctx.fillRect(14, 18 + i * 30, (CW - 80) * len, 12));
      }
      ctx.restore();
      const z = 0.0095, hw = cardW / 2, hh = cardH / 2;
      const corner = (x, y) => { v.set(x, y, z).applyMatrix4(place); tpos.push(v.x, v.y, v.z); };
      const u0 = cx0 / 512, u1 = (cx0 + CW) / 512, v1 = 1 - cy0 / 512, v0 = 1 - (cy0 + CH) / 512;
      corner(-hw, -hh); corner(hw, -hh); corner(hw, hh); corner(-hw, -hh); corner(hw, hh); corner(-hw, hh);
      tuv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
      n++;
    }
    for (const old of [...boardCards.children]) { old.geometry.dispose(); boardCards.remove(old); }
    if (!n) return;
    const body = new THREE.BufferGeometry();
    body.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    body.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    body.computeVertexNormals();
    const bodyMesh = new THREE.Mesh(body, cardBodyMat);
    bodyMesh.receiveShadow = true;
    const text = new THREE.BufferGeometry();
    text.setAttribute('position', new THREE.Float32BufferAttribute(tpos, 3));
    text.setAttribute('uv', new THREE.Float32BufferAttribute(tuv, 2));
    boardCards.add(bodyMesh, new THREE.Mesh(text, cardTextMat));
    cardTex.needsUpdate = true;
  }
  root.userData.setBoardCards = setBoardCards;

  {
    const b = O.board;
    const g = group({ parent: root, name: 'taskBoard', pos: [b.x, b.y, IN.zMin] });
    sbox(b.w, b.h, 0.03, M.white, { parent: g, pos: [0, 0, 0.015] });
    plane(b.w - 0.02, b.h - 0.02, mat('#ffffff', { map: boardTex, rough: 0.55, flat: false }), { parent: g, pos: [0, 0, 0.032] });
    // Aluminium frame.
    for (const s of [-1, 1]) {
      sbox(b.w + 0.1, 0.05, 0.06, M.steel, { parent: g, pos: [0, s * (b.h / 2 + 0.02), 0.03] });
      sbox(0.05, b.h + 0.09, 0.06, M.steel, { parent: g, pos: [s * (b.w / 2 + 0.025), 0, 0.03] });
    }
    // Pen tray with markers and an eraser.
    sbox(1.3, 0.02, 0.09, M.steel, { parent: g, pos: [0.5, -b.h / 2 - 0.045, 0.075] });
    [M.red, M.navy, M.black].forEach((m, i) =>
      cyl(0.013, 0.013, 0.13, m, { parent: g, pos: [0.15 + i * 0.17, -b.h / 2 - 0.022, 0.08], rot: [0, 0.2 * i, Math.PI / 2], seg: 5 }));
    sbox(0.13, 0.04, 0.05, M.grey, { parent: g, pos: [0.9, -b.h / 2 - 0.015, 0.08] });
    // Picture light over the board: a brass bar on two arms with a glowing strip underneath.
    for (const x of [-0.9, 0.9]) stick([x, b.h / 2 + 0.1, 0.0], [x, b.h / 2 + 0.16, 0.2], 0.012, M.brass, g, 4);
    cyl(0.03, 0.03, 2.3, M.brass, { parent: g, pos: [0, b.h / 2 + 0.16, 0.2], rot: [0, 0, Math.PI / 2], seg: 6 });
    sbox(2.2, 0.012, 0.035, M.bulb, { parent: g, pos: [0, b.h / 2 + 0.133, 0.2], shadow: false });
    boardCards.position.z = 0.034;
    g.add(boardCards);
    setBoardCards(SAMPLE_CARDS);
  }

  // Low bench under the board: cushion with a sleeping cat, a small MIDI keyboard, a crate of records.
  {
    const g = group({ parent: root, name: 'bench', pos: [-1.25, FY, IN.zMin + 0.23] });
    box(2.0, 0.05, 0.42, M.oak, { parent: g, pos: [0, 0.4, 0], bevel: 0.015 });
    for (const x of [-0.9, 0, 0.9]) sbox(0.04, 0.38, 0.36, M.walnut, { parent: g, pos: [x, 0.19, 0] });
    sbox(1.8, 0.03, 0.34, M.walnut, { parent: g, pos: [0, 0.12, 0] });
    // Baskets on the lower shelf.
    box(0.5, 0.2, 0.3, M.birch, { parent: g, pos: [-0.45, 0.24, 0.01], bevel: 0.02 });
    box(0.36, 0.17, 0.28, M.teal, { parent: g, pos: [0.42, 0.225, 0.01], rot: [0, 0.06, 0], bevel: 0.02 });
    // Cushion and cat.
    box(0.6, 0.07, 0.38, M.mustard, { parent: g, pos: [-0.62, 0.46, 0.01], rot: [0, 0.04, 0], bevel: 0.03 });
    const cat = group({ parent: g, name: 'cat', pos: [-0.62, 0.495, 0.02], rot: [0, 0.3, 0] });
    ball(0.12, M.grey, { parent: cat, pos: [0, 0.06, 0], scale: [1.35, 0.62, 1], detail: 1 });
    ball(0.065, M.grey, { parent: cat, pos: [0.13, 0.075, 0.07], detail: 1 });
    for (const s of [-1, 1]) cone(0.025, 0.05, M.grey, { parent: cat, pos: [0.13 + s * 0.035, 0.14, 0.07 - s * 0.012], seg: 4 });
    mesh(new THREE.TorusGeometry(0.11, 0.022, 4, 7, Math.PI * 1.1), M.black, { parent: cat, pos: [-0.02, 0.03, 0.03], rot: [Math.PI / 2, 0, 2.2] });
    sbox(0.03, 0.012, 0.02, M.pink, { parent: cat, pos: [0.185, 0.07, 0.1], rot: [0, 0.6, 0] });
    // MIDI keyboard for trying out the piano app.
    const kb = group({ parent: g, pos: [0.42, 0.425, 0.03], rot: [0, -0.07, 0] });
    box(0.86, 0.05, 0.26, M.black, { parent: kb, pos: [0, 0.025, 0], bevel: 0.012 });
    sbox(0.8, 0.02, 0.14, M.paper, { parent: kb, pos: [0, 0.052, 0.045] });
    for (let i = 0; i < 17; i++) if (![2, 6, 9, 13, 16].includes(i)) sbox(0.026, 0.022, 0.085, M.black, { parent: kb, pos: [-0.376 + i * 0.047, 0.066, 0.02] });
    for (let i = 0; i < 4; i++) cyl(0.014, 0.014, 0.02, M.red, { parent: kb, pos: [-0.3 + i * 0.07, 0.058, -0.085], seg: 6 });
    sbox(0.2, 0.012, 0.04, M.led, { parent: kb, pos: [0.2, 0.052, -0.085], shadow: false });
  }

  // =====================================================================
  // FURNITURE PARTS
  // =====================================================================

  // The office chairs are built in characters.js: they swivel and are part of each person's rig.

  // Monitor standing on the desktop, screen facing local +z (before rotY).
  function monitor(parent, x, z, rotY, w, h, screen, lift = 0.11) {
    const g = group({ parent, pos: [x, 0.74, z], rot: [0, rotY, 0] });
    sbox(0.22, 0.015, 0.15, M.black, { parent: g, pos: [0, 0.008, -0.01] });
    sbox(0.045, lift + h / 2, 0.03, M.black, { parent: g, pos: [0, (lift + h / 2) / 2, -0.03], rot: [-0.1, 0, 0] });
    box(w, h, 0.035, M.black, { parent: g, pos: [0, lift + h / 2, 0], bevel: 0.012 });
    plane(w - 0.035, h - 0.035, screen, { parent: g, pos: [0, lift + h / 2 + 0.003, 0.0185] });
    return g;
  }

  // Desk lamp: weighted base, two-part arm, tilted shade, and the bulb exactly at L.lampHead.
  function deskLamp(parent, shadeMat, armMat) {
    const H = new V3(L.lampHead.x, L.lampHead.h, L.lampHead.z);
    const axis = new V3(-0.5, 1, -0.3).normalize();   // from the bulb up through the shade
    const base = [-0.64, 0.74, -0.3], elbow = [-0.74, 1.07, -0.35];
    const top = H.clone().addScaledVector(axis, 0.12);
    cyl(0.075, 0.09, 0.03, armMat, { parent, pos: [base[0], base[1] + 0.015, base[2]], seg: 8 });
    stick([base[0], base[1] + 0.03, base[2]], elbow, 0.013, armMat, parent);
    ball(0.024, armMat, { parent, pos: elbow, detail: 0 });
    stick(elbow, top.toArray(), 0.013, armMat, parent);
    const sh = cyl(0.04, 0.115, 0.14, shadeMat, { parent, seg: 8, open: true });
    sh.position.copy(H).addScaledVector(axis, 0.045);
    sh.quaternion.setFromUnitVectors(UPV, axis);
    const capTop = cyl(0.02, 0.04, 0.03, shadeMat, { parent, seg: 8 });
    capTop.position.copy(H).addScaledVector(axis, 0.13);
    capTop.quaternion.copy(sh.quaternion);
    ball(0.04, M.bulb, { parent, pos: H.toArray(), detail: 1, shadow: false });
  }

  // Mug with a handle; liquid is optional.
  function mug(parent, x, y, z, m, rotY = 0, full = true) {
    const g = group({ parent, pos: [x, y, z], rot: [0, rotY, 0] });
    cyl(0.04, 0.035, 0.09, m, { parent: g, pos: [0, 0.045, 0], seg: 8 });
    if (full) cyl(0.033, 0.033, 0.004, M.soil, { parent: g, pos: [0, 0.091, 0], seg: 8 });
    sbox(0.035, 0.05, 0.014, m, { parent: g, pos: [0.05, 0.045, 0] });
    return g;
  }

  // A leaf: a flattened low-poly blob whose stem end sits at `at`, pointing outward at angle
  // `yaw` and lifted by `lift` radians.
  function leaf(parent, at, len, yaw, lift, m, width = 0.5) {
    const l = ball(len / 2, m, { parent, detail: 0, scale: [1, 0.14, width] });
    const q = new THREE.Quaternion().setFromAxisAngle(UPV, yaw)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new V3(0, 0, 1), lift));
    l.quaternion.copy(q);
    const dir = new V3(1, 0, 0).applyQuaternion(q);
    l.position.set(at[0], at[1], at[2]).addScaledVector(dir, len * 0.48);
    return l;
  }

  // Plant pot with a rim and soil. Returns the y of the soil surface.
  function pot(parent, x, y, z, r, h, m) {
    cyl(r, r * 0.72, h, m, { parent, pos: [x, y + h / 2, z], seg: 8 });
    cyl(r + 0.015, r + 0.015, 0.035, m, { parent, pos: [x, y + h - 0.01, z], seg: 8 });
    cyl(r - 0.012, r - 0.012, 0.02, M.soil, { parent, pos: [x, y + h, z], seg: 8 });
    return y + h + 0.01;
  }

  // =====================================================================
  // DESKS
  // =====================================================================

  function deskGroup(d) {
    return group({ parent: root, name: `desk-${d.id}`, pos: [d.x, FY, d.z], rot: [0, d.rotY, 0] });
  }

  // ----- Wout: the manager. Walnut desk with a drawer pedestal, tidy, paper tray for notes. -----
  {
    const d = L.desks.wout, g = deskGroup(d);
    box(d.w, 0.05, d.d, M.walnut, { parent: g, pos: [0, d.topH - 0.025, 0], bevel: 0.015 });
    for (const s of [-1, 1]) sbox(0.04, d.topH - 0.05, d.d - 0.08, M.walnut, { parent: g, pos: [s * (d.w / 2 - 0.05), (d.topH - 0.05) / 2, 0] });
    sbox(d.w - 0.14, 0.42, 0.025, M.oak, { parent: g, pos: [0, 0.45, -d.d / 2 + 0.07] });        // modesty panel, faces the room
    // Drawer pedestal on the sitter's right, leaving the knee space clear.
    box(0.38, 0.56, 0.58, M.oak, { parent: g, pos: [0.49, 0.4, 0.02], bevel: 0.012 });
    for (let i = 0; i < 3; i++) {
      sbox(0.34, 0.16, 0.012, M.walnut, { parent: g, pos: [0.49, 0.22 + i * 0.18, 0.316] });
      sbox(0.1, 0.018, 0.02, M.brass, { parent: g, pos: [0.49, 0.25 + i * 0.18, 0.33] });
    }
    monitor(g, 0.02, -0.2, 0, 0.58, 0.35, codeScreen);
    // Slim keyboard and mouse.
    sbox(0.4, 0.016, 0.13, M.white, { parent: g, pos: [0.02, 0.748, 0.13] });
    sbox(0.37, 0.006, 0.1, M.grey, { parent: g, pos: [0.02, 0.758, 0.13] });
    ball(0.034, M.white, { parent: g, pos: [0.33, 0.752, 0.15], detail: 0, scale: [1, 0.5, 1.5] });
    deskLamp(g, shade('#2f6b4a'), M.brass);   // green banker's shade on brass
    // Leather notebook with a ribbon and a pen.
    box(0.2, 0.025, 0.27, M.leather, { parent: g, pos: [-0.36, 0.753, 0.17], rot: [0, 0.18, 0], bevel: 0.008 });
    sbox(0.012, 0.027, 0.27, M.red, { parent: g, pos: [-0.3, 0.753, 0.18], rot: [0, 0.18, 0] });
    cyl(0.007, 0.007, 0.15, M.brass, { parent: g, pos: [-0.2, 0.747, 0.2], rot: [Math.PI / 2, 0, 0.5], seg: 4 });
    mug(g, -0.3, 0.74, -0.1, M.white, 2.4);
    // Pen pot with a tiny Belgian flag.
    cyl(0.04, 0.04, 0.1, M.grey, { parent: g, pos: [-0.36, 0.79, -0.29], seg: 7 });
    stick([-0.36, 0.79, -0.29], [-0.345, 1.0, -0.29], 0.005, M.steel, g, 4);
    [M.black, M.yellow, M.red].forEach((m, i) =>
      sbox(0.036, 0.075, 0.004, m, { parent: g, pos: [-0.325 + i * 0.036, 0.955, -0.29] }));
    stick([-0.375, 0.8, -0.28], [-0.4, 0.93, -0.27], 0.006, M.navy, g, 4);
    // Two-tier paper tray where notes land, a few sheets askew.
    for (let i = 0; i < 2; i++) {
      sbox(0.27, 0.012, 0.35, M.black, { parent: g, pos: [0.56, 0.746 + i * 0.09, -0.14] });
      sbox(0.23, 0.014, 0.31, M.paper, { parent: g, pos: [0.56, 0.759 + i * 0.09, -0.14], rot: [0, 0.06 - i * 0.14, 0] });
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) sbox(0.012, 0.1, 0.012, M.black, { parent: g, pos: [0.56 + sx * 0.129, 0.79, -0.14 + sz * 0.169] });
    sbox(0.08, 0.002, 0.08, M.yellow, { parent: g, pos: [0.57, 0.858, -0.1], rot: [0, 0.3, 0] });
  }

  // ----- Jess: engineer by the window. White sit-stand desk, two screens, headphones, bottle, plant. -----
  {
    const d = L.desks.jess, g = deskGroup(d);
    box(d.w, 0.04, d.d, M.white, { parent: g, pos: [0, d.topH - 0.02, 0], bevel: 0.015 });
    for (const s of [-1, 1]) {
      sbox(0.08, d.topH - 0.07, 0.06, M.black, { parent: g, pos: [s * 0.58, (d.topH - 0.07) / 2 + 0.03, -0.04] });
      sbox(0.07, 0.03, 0.64, M.black, { parent: g, pos: [s * 0.58, 0.015, 0] });
    }
    sbox(1.1, 0.05, 0.05, M.black, { parent: g, pos: [0, d.topH - 0.065, -0.04] });
    sbox(0.9, 0.06, 0.12, M.grey, { parent: g, pos: [0, d.topH - 0.1, -0.25] });                 // cable tray
    sbox(0.1, 0.02, 0.03, M.grey, { parent: g, pos: [0.55, d.topH - 0.05, 0.36] });              // height buttons
    monitor(g, -0.05, -0.2, 0.05, 0.6, 0.36, codeScreen);
    monitor(g, 0.47, -0.14, -0.4, 0.33, 0.54, appScreen, 0.07);                                    // portrait second screen
    sbox(0.36, 0.018, 0.12, M.grey, { parent: g, pos: [-0.05, 0.749, 0.14] });
    sbox(0.33, 0.007, 0.09, M.white, { parent: g, pos: [-0.05, 0.76, 0.14] });
    ball(0.034, M.black, { parent: g, pos: [0.24, 0.752, 0.17], detail: 0, scale: [1, 0.5, 1.5] });
    deskLamp(g, shade('#f1eee6'), M.white);
    // Headphones on a stand.
    cyl(0.055, 0.06, 0.015, M.birch, { parent: g, pos: [-0.44, 0.748, 0.2], seg: 7 });
    stick([-0.44, 0.75, 0.2], [-0.44, 0.97, 0.2], 0.012, M.birch, g);
    mesh(new THREE.TorusGeometry(0.085, 0.014, 4, 8, Math.PI), M.red, { parent: g, pos: [-0.44, 0.93, 0.2], rot: [0, 0.5, 0] });
    for (const s of [-1, 1]) {
      const c = Math.cos(0.5), sn = Math.sin(0.5);
      cyl(0.048, 0.048, 0.04, M.red, { parent: g, pos: [-0.44 + s * 0.085 * c, 0.91, 0.2 - s * 0.085 * sn], rot: [0, 0.5, Math.PI / 2], seg: 7 });
    }
    // Water bottle.
    cyl(0.036, 0.036, 0.19, M.sky, { parent: g, pos: [0.66, 0.835, 0.25], seg: 7 });
    cyl(0.022, 0.03, 0.04, M.steel, { parent: g, pos: [0.66, 0.95, 0.25], seg: 7 });
    // Small succulent.
    const sy = pot(g, -0.66, 0.74, 0.02, 0.05, 0.07, M.white);
    for (let i = 0; i < 6; i++) leaf(g, [-0.66, sy, 0.02], 0.1, i * 1.05, 0.7 + (i % 2) * 0.3, i % 2 ? M.leafB : M.leafA, 0.55);
    // Phone and a notepad.
    sbox(0.07, 0.008, 0.14, M.black, { parent: g, pos: [0.42, 0.744, 0.26], rot: [0, -0.3, 0] });
    sbox(0.13, 0.012, 0.18, M.yellow, { parent: g, pos: [-0.22, 0.746, 0.28], rot: [0, 0.12, 0] });
  }

  // ----- Enow: engineer in the middle. Birch top on splayed legs, mechanical keyboard, books, sticky notes. -----
  {
    const d = L.desks.enow, g = deskGroup(d);
    box(d.w, 0.045, d.d, M.birch, { parent: g, pos: [0, d.topH - 0.0225, 0], bevel: 0.015 });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) stick([sx * 0.6, d.topH - 0.04, sz * 0.24], [sx * 0.7, 0, sz * 0.33], 0.022, M.black, g);
      stick([sx * 0.67, 0.22, -0.3], [sx * 0.67, 0.22, 0.3], 0.012, M.black, g, 4);
    }
    sbox(1.16, 0.06, 0.02, M.black, { parent: g, pos: [0, d.topH - 0.075, -0.24] });
    // PC tower on the floor at the side, out of the knee space, with a glowing strip.
    box(0.2, 0.44, 0.44, M.black, { parent: g, pos: [-0.5, 0.23, -0.06], bevel: 0.012 });
    sbox(0.012, 0.3, 0.02, M.led, { parent: g, pos: [-0.397, 0.25, -0.2], shadow: false });
    sbox(0.21, 0.02, 0.4, M.grey, { parent: g, pos: [-0.5, 0.455, -0.06] });
    const mon = monitor(g, 0, -0.2, 0, 0.7, 0.34, codeScreen);
    // Stickers on the back of the monitor (the side the viewer sees).
    [[-0.2, 0.33, M.yellow, 0.2], [-0.07, 0.25, M.pink, -0.3], [0.16, 0.34, M.mint, 0.1], [0.24, 0.22, M.sky, 0.5]].forEach(([x, y, m, r]) =>
      sbox(0.085, 0.085, 0.004, m, { parent: mon, pos: [x, y, -0.02], rot: [0, 0, r] }));
    // Desk mat, chunky mechanical keyboard with coloured rows, mouse.
    sbox(0.82, 0.006, 0.3, M.grey, { parent: g, pos: [0.06, 0.743, 0.15] });
    const kb = group({ parent: g, pos: [-0.02, 0.746, 0.14], rot: [0.07, 0.04, 0] });
    box(0.38, 0.035, 0.15, M.black, { parent: kb, pos: [0, 0.018, 0], bevel: 0.008 });
    [M.paper, M.paper, M.mustard, M.paper].forEach((m, i) =>
      sbox(i === 3 ? 0.22 : 0.33, 0.014, 0.024, m, { parent: kb, pos: [i === 3 ? -0.02 : -0.01, 0.042, -0.05 + i * 0.032] }));
    sbox(0.024, 0.016, 0.024, M.red, { parent: kb, pos: [-0.165, 0.043, -0.05] });
    sbox(0.05, 0.016, 0.024, M.teal, { parent: kb, pos: [0.15, 0.043, 0.046] });
    ball(0.036, M.mustard, { parent: g, pos: [0.33, 0.758, 0.17], detail: 0, scale: [1, 0.55, 1.5] });
    deskLamp(g, shade('#d9502f'), M.black);
    // Stack of books with a mug on top.
    const bookMats = [M.navy, M.red, M.paper, M.teal];
    let by = 0.74;
    bookMats.forEach((m, i) => {
      const h = 0.035 + (i % 2) * 0.015;
      box(0.2 - i * 0.012, h, 0.27 - i * 0.02, m, { parent: g, pos: [0.56, by + h / 2, -0.13], rot: [0, 0.2 - i * 0.17, 0], bevel: 0.006 });
      by += h;
    });
    mug(g, 0.55, by, -0.13, M.mustard, 0.8);
    // Sticky notes on the desk, and a snack.
    [[0.3, -0.06, M.yellow, 0.3], [0.39, -0.03, M.pink, -0.2], [-0.36, 0.3, M.yellow, 0.1]].forEach(([x, z, m, r]) =>
      sbox(0.08, 0.004, 0.08, m, { parent: g, pos: [x, 0.743, z], rot: [0, r, 0] }));
    cyl(0.033, 0.033, 0.12, M.mint, { parent: g, pos: [-0.33, 0.8, -0.02], seg: 7 });             // drinks can
  }

  // =====================================================================
  // ROOM DRESSING
  // =====================================================================

  // Rug in the middle of the room, slightly off square.
  {
    const g = group({ parent: root, pos: [-0.5, FY, -2.5], rot: [0, 0.05, 0] });
    sbox(2.5, 0.016, 1.64, M.navy, { parent: g, pos: [0, 0.008, 0] });
    plane(2.5, 1.64, mat('#ffffff', { map: rugTex, rough: 0.95, flat: false }), { parent: g, pos: [0, 0.018, 0], rot: [-Math.PI / 2, 0, 0] });
    for (const s of [-1, 1]) sbox(0.06, 0.008, 1.6, M.paper, { parent: g, pos: [s * 1.28, 0.005, 0] }); // fringe
  }

  // Bookshelf against the left wall, in front of the window.
  {
    const w = 0.84, h = 1.62, dp = 0.3;
    const g = group({ parent: root, name: 'bookshelf', pos: [IN.xMin + dp / 2 + 0.01, FY, -0.62], rot: [0, Math.PI / 2, 0] });
    // local: x along the wall, +z out into the room
    for (const s of [-1, 1]) sbox(0.035, h, dp, M.oak, { parent: g, pos: [s * (w / 2 - 0.017), h / 2, 0] });
    sbox(w, h, 0.02, M.walnut, { parent: g, pos: [0, h / 2, -dp / 2 + 0.01] });
    const shelves = [0.05, 0.44, 0.83, 1.22, h - 0.015];
    shelves.forEach(y => sbox(w - 0.03, 0.03, dp, M.oak, { parent: g, pos: [0, y, 0] }));
    const spines = [M.navy, M.red, M.teal, M.mustard, M.paper, M.leather, M.leafC, M.pink];
    for (let s = 0; s < 4; s++) {
      let x = -w / 2 + 0.05;
      const y0 = shelves[s] + 0.015;
      const end = w / 2 - (s === 1 ? 0.3 : 0.06);
      while (x < end) {
        const t = 0.03 + rnd() * 0.035, bh = 0.24 + rnd() * 0.1, lean = rnd() < 0.15 ? 0.16 : 0;
        if (x + t > end) break;
        sbox(r3(t), r3(bh), 0.2, pick(spines), { parent: g, pos: [x + t / 2 + lean * 0.1, y0 + bh / 2, 0.02 + rnd() * 0.03], rot: [0, 0, -lean] });
        x += t + 0.004 + lean * 0.05;
      }
    }
    // A storage box in the gap on shelf two, and things on top.
    box(0.2, 0.2, 0.22, M.birch, { parent: g, pos: [0.27, shelves[1] + 0.115, 0.02], bevel: 0.012 });
    const py = pot(g, -0.2, h, 0, 0.085, 0.13, M.terracotta);
    // Trailing pothos spilling over the side.
    for (let i = 0; i < 12; i++) {
      const a = i * 2.1, out = 0.05 + (i % 4) * 0.045, drop = i > 6 ? (i - 6) * 0.09 : 0;
      leaf(g, [-0.2 + Math.cos(a) * out * 0.6 - (drop ? 0.12 : 0), py + 0.03 - drop, Math.sin(a) * out * 0.6 + (drop ? 0.1 : 0)],
        0.15, a, drop ? -0.9 : 0.35, i % 3 ? M.leafB : M.leafA, 0.6);
    }
    box(0.26, 0.1, 0.2, M.navy, { parent: g, pos: [0.2, h + 0.05, 0], rot: [0, 0.2, 0], bevel: 0.012 });
    // A daruma doll on the box, facing the room.
    ball(0.075, M.red, { parent: g, pos: [0.2, h + 0.165, 0.01], scale: [1, 1.1, 1] });
    cyl(0.04, 0.04, 0.012, M.paper, { parent: g, pos: [0.2, h + 0.185, 0.068], rot: [Math.PI / 2 - 0.25, 0, 0], seg: 7 });
    for (const s of [-1, 1]) sbox(0.014, 0.014, 0.006, M.black, { parent: g, pos: [0.2 + s * 0.017, h + 0.193, 0.076] });
  }

  // Coffee corner: a low cabinet along the front kerb with kettle, dripper, mugs and tins.
  {
    const w = 1.2, h = 0.8, dp = 0.42;
    const g = group({ parent: root, name: 'coffeeCorner', pos: [-2.2, FY, IN.zMax - dp / 2 - 0.02], rot: [0, Math.PI, 0] });
    // local +z faces into the room (world -z); the plain back faces the viewer over the kerb
    box(w, h - 0.08, dp, M.white, { parent: g, pos: [0, (h - 0.08) / 2 + 0.06, 0], bevel: 0.015 });
    sbox(w - 0.08, 0.06, dp - 0.06, M.black, { parent: g, pos: [0, 0.03, 0] });
    box(w + 0.04, 0.04, dp + 0.03, M.oak, { parent: g, pos: [0, h, 0], bevel: 0.012 });
    for (const s of [-1, 1]) {
      sbox(w / 2 - 0.03, h - 0.2, 0.012, M.frost, { parent: g, pos: [s * (w / 4), h / 2, dp / 2 + 0.004] });
      sbox(0.02, 0.12, 0.02, M.brass, { parent: g, pos: [s * 0.05, h / 2 + 0.1, dp / 2 + 0.018] });
    }
    sbox(w - 0.1, 0.3, 0.012, M.frost, { parent: g, pos: [0, 0.45, -dp / 2 - 0.004] });           // back panel inset
    const ty = h + 0.02;
    // Tray with kettle.
    sbox(0.42, 0.015, 0.28, M.black, { parent: g, pos: [-0.3, ty + 0.008, 0] });
    cyl(0.085, 0.095, 0.03, M.black, { parent: g, pos: [-0.36, ty + 0.03, 0], seg: 8 });
    cyl(0.065, 0.09, 0.17, M.steel, { parent: g, pos: [-0.36, ty + 0.13, 0], seg: 8 });
    cyl(0.03, 0.065, 0.025, M.steel, { parent: g, pos: [-0.36, ty + 0.227, 0], seg: 8 });
    ball(0.018, M.black, { parent: g, pos: [-0.36, ty + 0.25, 0], detail: 0 });
    stick([-0.3, ty + 0.1, 0], [-0.2, ty + 0.2, 0], 0.014, M.steel, g, 4);                          // spout
    stick([-0.43, ty + 0.2, 0], [-0.5, ty + 0.17, 0], 0.012, M.black, g, 4);                       // handle
    stick([-0.5, ty + 0.17, 0], [-0.49, ty + 0.07, 0], 0.012, M.black, g, 4);
    stick([-0.49, ty + 0.07, 0], [-0.44, ty + 0.06, 0], 0.012, M.black, g, 4);
    // Pour-over: carafe with a dripper cone on top.
    cyl(0.045, 0.065, 0.12, M.frost, { parent: g, pos: [0.0, ty + 0.06, 0.03], seg: 8 });
    cyl(0.065, 0.02, 0.07, M.white, { parent: g, pos: [0.0, ty + 0.155, 0.03], seg: 8 });
    cyl(0.07, 0.07, 0.008, M.white, { parent: g, pos: [0.0, ty + 0.122, 0.03], seg: 8 });
    // Mugs, tins and a little jar.
    mug(g, 0.2, ty, 0.08, M.red, 1.2, false);
    mug(g, 0.3, ty, -0.02, M.navy, -0.5, false);
    mug(g, 0.19, ty, -0.08, M.paper, 2.7, false);
    cyl(0.055, 0.055, 0.15, M.mustard, { parent: g, pos: [0.48, ty + 0.075, -0.05], seg: 8 });
    cyl(0.058, 0.058, 0.025, M.black, { parent: g, pos: [0.48, ty + 0.16, -0.05], seg: 8 });
    box(0.1, 0.1, 0.1, M.teal, { parent: g, pos: [0.47, ty + 0.05, 0.1], rot: [0, 0.3, 0], bevel: 0.012 });
    // Snake plant on the floor at the open end of the cabinet.
    const px = -w / 2 - 0.28, sy = pot(g, px, 0, -0.02, 0.13, 0.24, M.terracotta);
    for (let i = 0; i < 8; i++) {
      const a = i * 0.8, r = 0.02 + (i % 3) * 0.03, hgt = 0.5 + ((i * 37) % 5) * 0.08;
      const bl = cone(0.045, r3(hgt), i % 2 ? M.leafC : M.leafB, { parent: g, seg: 4, pos: [px + Math.cos(a) * r, sy + hgt / 2 - 0.02, -0.02 + Math.sin(a) * r], scale: [1, 1, 0.35] });
      bl.rotation.set(Math.sin(a) * 0.14, a, -Math.cos(a) * 0.14);
    }
  }

  // Water cooler on the back wall between the board and Wout's desk (L.cooler), with a small bin.
  {
    const c = L.cooler, g = group({ parent: root, name: 'cooler', pos: [c.x, FY, c.z] });
    const water = mat('#8fd0f2', { rough: 0.15 }), waterDeep = mat('#5fb2e6', { rough: 0.2 });
    // Body: plinth, cabinet with a door line, a darker recess for the taps, and the top collar.
    sbox(c.w - 0.04, 0.05, c.d - 0.04, M.grey, { parent: g, pos: [0, 0.025, 0] });
    box(c.w, 0.98, c.d, M.white, { parent: g, pos: [0, 0.54, 0], bevel: 0.03 });
    sbox(c.w - 0.07, 0.36, 0.01, M.frost, { parent: g, pos: [0, 0.3, c.d / 2 + 0.002] });
    sbox(0.02, 0.1, 0.014, M.steel, { parent: g, pos: [c.w / 2 - 0.07, 0.36, c.d / 2 + 0.01] });
    sbox(c.w - 0.07, 0.3, 0.05, M.grey, { parent: g, pos: [0, 0.8, c.d / 2 - 0.02] });
    // Two taps (cold blue, hot red) over a drip tray with a grille.
    [[-0.065, M.sky], [0.065, M.red]].forEach(([x, m]) => {
      sbox(0.036, 0.03, 0.07, M.white, { parent: g, pos: [x, c.tapH, c.d / 2 + 0.02] });
      cyl(0.011, 0.011, 0.04, M.steel, { parent: g, pos: [x, c.tapH - 0.03, c.d / 2 + 0.04], seg: 5 });
      sbox(0.04, 0.012, 0.05, m, { parent: g, pos: [x, c.tapH + 0.022, c.d / 2 + 0.035], rot: [0.35, 0, 0] });
    });
    box(c.w - 0.08, 0.025, 0.12, M.grey, { parent: g, pos: [0, 0.665, c.d / 2 + 0.05], bevel: 0.008 });
    for (let i = 0; i < 4; i++) sbox(c.w - 0.12, 0.004, 0.012, M.steel, { parent: g, pos: [0, 0.68, c.d / 2 + 0.014 + i * 0.026] });
    sbox(0.02, 0.012, 0.006, M.led, { parent: g, pos: [0, 0.99, c.d / 2 + 0.003], shadow: false });
    cyl(0.12, 0.15, 0.05, M.grey, { parent: g, pos: [0, 1.05, 0], seg: 10 });
    // The bottle, upside down: neck, shoulder, ribbed barrel, domed base, with a highlight strip.
    cyl(0.05, 0.04, 0.07, waterDeep, { parent: g, pos: [0, 1.1, 0], seg: 10 });
    cyl(0.135, 0.05, 0.09, water, { parent: g, pos: [0, 1.175, 0], seg: 10 });
    cyl(0.135, 0.135, 0.13, water, { parent: g, pos: [0, 1.285, 0], seg: 10 });
    cyl(0.128, 0.128, 0.02, waterDeep, { parent: g, pos: [0, 1.36, 0], seg: 10 });
    cyl(0.135, 0.135, 0.12, water, { parent: g, pos: [0, 1.43, 0], seg: 10 });
    cyl(0.1, 0.135, 0.04, water, { parent: g, pos: [0, 1.51, 0], seg: 10 });
    sbox(0.028, 0.25, 0.008, M.cap, { parent: g, pos: [0.062, 1.36, 0.119], rot: [0, 0.48, 0], shadow: false });
    sbox(0.012, 0.12, 0.008, M.cap, { parent: g, pos: [0.098, 1.4, 0.09], rot: [0, 0.83, 0], shadow: false });
    // A sleeve of paper cups on the side, and one loose cup on top of the cabinet edge.
    cyl(0.04, 0.04, 0.3, M.frost, { parent: g, pos: [-c.w / 2 - 0.045, 0.82, 0.06], seg: 7 });
    for (let i = 0; i < 4; i++) cyl(0.036, 0.03, 0.012, M.paper, { parent: g, pos: [-c.w / 2 - 0.045, 0.655 - i * 0.014, 0.06], seg: 7 });
    sbox(0.02, 0.04, 0.05, M.steel, { parent: g, pos: [-c.w / 2 - 0.01, 0.9, 0.06] });
    // Small bin for used cups, under the corner of the board.
    const bx = -0.37, bz = 0.02;
    cyl(0.1, 0.08, 0.26, M.teal, { parent: g, pos: [bx, 0.13, bz], seg: 8, open: true });
    cyl(0.08, 0.08, 0.02, M.black, { parent: g, pos: [bx, 0.012, bz], seg: 8 });
    cyl(0.034, 0.028, 0.07, M.paper, { parent: g, pos: [bx + 0.02, 0.2, bz], rot: [0.5, 0, 0.4], seg: 7 });
    cyl(0.034, 0.028, 0.07, M.paper, { parent: g, pos: [bx - 0.03, 0.22, bz + 0.02], rot: [-0.3, 0, -0.7], seg: 7 });
  }

  // Filing cabinet with a printer in the back right corner.
  {
    const g = group({ parent: root, name: 'filing', pos: [IN.xMax - 0.3, FY, IN.zMin + 0.31], rot: [0, -0.04, 0] });
    box(0.5, 0.72, 0.52, M.grey, { parent: g, pos: [0, 0.36, 0], bevel: 0.015 });
    for (let i = 0; i < 2; i++) {
      sbox(0.44, 0.3, 0.012, M.concrete, { parent: g, pos: [0, 0.2 + i * 0.34, 0.262] });
      sbox(0.14, 0.02, 0.02, M.steel, { parent: g, pos: [0, 0.28 + i * 0.34, 0.275] });
    }
    box(0.42, 0.16, 0.36, M.white, { parent: g, pos: [0, 0.8, 0], bevel: 0.02 });
    sbox(0.3, 0.012, 0.16, M.black, { parent: g, pos: [0, 0.81, 0.2] });
    sbox(0.22, 0.006, 0.2, M.paper, { parent: g, pos: [0, 0.822, 0.2], rot: [0, 0.05, 0] });
    sbox(0.24, 0.1, 0.02, M.paper, { parent: g, pos: [0, 0.92, -0.12], rot: [-0.25, 0, 0] });
    sbox(0.03, 0.012, 0.012, M.led, { parent: g, pos: [0.15, 0.885, 0.1], shadow: false });
  }

  // Tall fiddle-leaf fig in the back left corner.
  {
    const x = IN.xMin + 0.42, z = IN.zMin + 0.4;
    const g = group({ parent: root, name: 'fig' });
    const sy = pot(g, x, FY, z, 0.2, 0.34, M.white);
    sbox(0.3, 0.03, 0.3, M.birch, { parent: g, pos: [x, FY + 0.005, z], rot: [0, 0.4, 0] });
    stick([x, sy, z], [x + 0.04, sy + 0.75, z + 0.02], 0.025, M.leather, g);
    stick([x + 0.04, sy + 0.75, z + 0.02], [x - 0.02, sy + 1.35, z + 0.06], 0.02, M.leather, g);
    for (let i = 0; i < 13; i++) {
      const t = i / 12, a = i * 2.4 + 0.6, y = sy + 0.5 + t * 0.95;
      leaf(g, [x + 0.02, y, z + 0.03], 0.36 - t * 0.1, a, 0.25 + t * 0.6, i % 3 === 0 ? M.leafC : M.leafA, 0.62);
    }
  }

  // Big palm in the front right corner.
  {
    const x = IN.xMax - 0.42, z = IN.zMax - 0.38;
    const g = group({ parent: root, name: 'palm' });
    const sy = pot(g, x, FY, z, 0.19, 0.3, M.navy);
    for (let i = 0; i < 9; i++) {
      const a = i * 0.72 + 0.3, len = 0.5 + (i % 3) * 0.16, rise = 0.55 + (i % 4) * 0.14;
      const tip = [x + Math.sin(a) * len * 0.55, sy + rise, z + Math.cos(a) * len * 0.55];
      stick([x, sy, z], tip, 0.012, M.leafC, g, 4);
      leaf(g, tip, 0.42, Math.PI / 2 - a + Math.PI * 2, -0.25 - (i % 3) * 0.12, i % 2 ? M.leafB : M.leafA, 0.42);
    }
  }

  // Coat rack and umbrella stand by the door.
  {
    const x = IN.xMax - 0.3, z = D.zMax + 0.42;
    const g = group({ parent: root, name: 'coatRack', pos: [x, FY, z] });
    cyl(0.2, 0.23, 0.035, M.walnut, { parent: g, pos: [0, 0.018, 0], seg: 8 });
    cyl(0.022, 0.026, 1.72, M.walnut, { parent: g, pos: [0, 0.88, 0], seg: 6 });
    ball(0.04, M.walnut, { parent: g, pos: [0, 1.76, 0], detail: 0 });
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + 0.5;
      stick([0, 1.52, 0], [Math.sin(a) * 0.17, 1.66, Math.cos(a) * 0.17], 0.013, M.walnut, g, 4);
    }
    // A yellow raincoat and a scarf.
    const a0 = Math.PI + 0.5, hx = Math.sin(a0) * 0.15, hz = Math.cos(a0) * 0.15;
    cyl(0.08, 0.2, 0.82, M.yellow, { parent: g, pos: [hx, 1.2, hz], seg: 6, scale: [1, 1, 0.8], rot: [0, a0, 0] });
    stick([hx + 0.1, 1.5, hz - 0.08], [hx + 0.16, 1.05, hz - 0.12], 0.04, M.yellow, g);
    ball(0.085, M.yellow, { parent: g, pos: [hx, 1.62, hz], detail: 0, scale: [1, 0.8, 0.7] });
    stick([hx - 0.12, 1.5, hz + 0.05], [hx - 0.2, 1.02, hz + 0.08], 0.04, M.yellow, g);
    const a1 = a0 + Math.PI / 2;
    box(0.1, 0.62, 0.05, M.red, { parent: g, pos: [Math.sin(a1) * 0.17, 1.36, Math.cos(a1) * 0.17], rot: [0, a1, 0.06], bevel: 0.02 });
    box(0.1, 0.4, 0.05, M.red, { parent: g, pos: [Math.sin(a1) * 0.2, 1.46, Math.cos(a1) * 0.2 + 0.05], rot: [0, a1, -0.1], bevel: 0.02 });
    // Umbrella stand with two umbrellas.
    const ux = -0.4, uz = -0.08;
    cyl(0.1, 0.085, 0.42, M.grey, { parent: g, pos: [ux, 0.21, uz], seg: 8, open: true });
    cyl(0.085, 0.085, 0.02, M.black, { parent: g, pos: [ux, 0.012, uz], seg: 8 });
    cone(0.04, 0.62, M.navy, { parent: g, pos: [ux + 0.02, 0.42, uz], rot: [Math.PI + 0.08, 0, 0.05], seg: 6 });
    stick([ux + 0.03, 0.7, uz - 0.02], [ux + 0.04, 0.9, uz - 0.04], 0.012, M.walnut, g, 4);
    cone(0.035, 0.56, M.red, { parent: g, pos: [ux - 0.03, 0.4, uz + 0.02], rot: [Math.PI - 0.1, 0, -0.08], seg: 6 });
    stick([ux - 0.04, 0.66, uz + 0.05], [ux - 0.055, 0.84, uz + 0.07], 0.012, M.black, g, 4);
  }

  // Bin by Jess's desk, with crumpled paper.
  {
    const x = -2.62, z = -1.66;
    cyl(0.13, 0.1, 0.3, M.grey, { parent: root, pos: [x, FY + 0.15, z], seg: 8, open: true });
    cyl(0.1, 0.1, 0.02, M.black, { parent: root, pos: [x, FY + 0.012, z], seg: 8 });
    ball(0.06, M.paper, { parent: root, pos: [x + 0.02, FY + 0.24, z], detail: 0 });
    ball(0.045, M.paper, { parent: root, pos: [x - 0.04, FY + 0.27, z + 0.03], detail: 0 });
    ball(0.04, M.paper, { parent: root, pos: [x + 0.26, FY + 0.04, z + 0.12], detail: 0 });       // a miss
  }

  // Power strip and cables on the floor from Enow's tower.
  {
    const e = L.desks.enow;
    const at = (lx, h, lz) => {
      const c = Math.cos(e.rotY), s = Math.sin(e.rotY);
      return new V3(e.x + lx * c + lz * s, FY + h, e.z - lx * s + lz * c);
    };
    const strip = at(-0.5, 0.02, -0.5);
    sbox(0.3, 0.04, 0.07, M.white, { parent: root, pos: strip.toArray(), rot: [0, e.rotY + 0.3, 0] });
    sbox(0.03, 0.045, 0.03, M.red, { parent: root, pos: [strip.x - 0.1, strip.y + 0.003, strip.z + 0.03] });
    const cable = (pts, m) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 0.012, 4), m, { parent: root });
    cable([at(-0.5, 0.2, -0.3), at(-0.52, 0.03, -0.4), strip.clone().setY(FY + 0.03)], M.black);
    cable([strip.clone().setY(FY + 0.02), new V3(1.6, FY + 0.012, -0.75), new V3(2.3, FY + 0.012, -0.45), new V3(2.6, FY + 0.012, IN.zMax - 0.03)], M.black);
  }

  // ----- On the walls -----

  // Clock on the back wall, right of the board.
  {
    const g = group({ parent: root, name: 'clock', pos: [1.2, FY + 2.12, IN.zMin] });
    cyl(0.2, 0.2, 0.045, M.black, { parent: g, pos: [0, 0, 0.022], rot: [Math.PI / 2, 0, 0], seg: 12 });
    mesh(new THREE.CircleGeometry(0.175, 12), mat('#ffffff', { map: clockTex, flat: false }), { parent: g, pos: [0, 0, 0.047], shadow: false });
  }

  // Split air-conditioner, indoor unit high on the back wall.
  {
    const g = group({ parent: root, name: 'aircon', pos: [2.45, FY + 2.24, IN.zMin] });
    box(0.86, 0.27, 0.2, M.white, { parent: g, pos: [0, 0, 0.1], bevel: 0.04 });
    sbox(0.74, 0.025, 0.03, M.grey, { parent: g, pos: [0, -0.1, 0.19] });
    sbox(0.78, 0.008, 0.02, M.grey, { parent: g, pos: [0, 0.03, 0.2] });
    sbox(0.03, 0.012, 0.012, M.led, { parent: g, pos: [0.34, -0.04, 0.2], shadow: false });
  }

  // Framed prints.
  function framed(w, h, picture, frame, o) {
    const g = group({ parent: root, ...o });
    sbox(w + 0.07, h + 0.07, 0.03, frame, { parent: g, pos: [0, 0, 0.015] });
    plane(w, h, mat('#ffffff', { map: picture, flat: false }), { parent: g, pos: [0, 0, 0.032] });
    return g;
  }
  framed(0.46, 0.58, printA, M.black, { pos: [2.05, FY + 1.5, IN.zMin], rot: [0, 0, 0.015] });
  framed(0.58, 0.46, printB, M.birch, { pos: [2.78, FY + 1.42, IN.zMin], rot: [0, 0, -0.02] });
  // On the left wall above the bookshelf, and a cork board with notes on the right wall.
  framed(0.46, 0.58, printA, M.birch, { pos: [IN.xMin, FY + 2.1, -0.62], rot: [0, Math.PI / 2, 0] });
  {
    const g = group({ parent: root, name: 'cork', pos: [IN.xMax, FY + 1.55, -3.55], rot: [0, -Math.PI / 2, 0] });
    sbox(0.9, 0.62, 0.025, M.birch, { parent: g, pos: [0, 0, 0.012] });
    sbox(0.82, 0.54, 0.012, M.oak, { parent: g, pos: [0, 0, 0.024] });
    [[-0.25, 0.1, M.paper, 0.2, 0.26], [0.02, 0.08, M.yellow, 0.12, 0.12], [0.22, 0.1, M.paper, 0.16, 0.22],
      [0.0, -0.13, M.pink, 0.12, 0.12], [0.24, -0.14, M.sky, 0.14, 0.1]].forEach(([x, y, m, w, h], i) =>
      sbox(w, h, 0.006, m, { parent: g, pos: [x, y, 0.034], rot: [0, 0, (i % 3 - 1) * 0.07] }));
  }

  // ----- Floor lamp by the window: tripod legs, a warm drum shade lit from inside -----
  {
    const f = L.floorLamp, g = group({ parent: root, name: 'floorLamp', pos: [f.x, FY, f.z] });
    const hub = f.h - 0.32;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      stick([Math.sin(a) * 0.27, 0, Math.cos(a) * 0.27], [Math.sin(a) * 0.03, hub, Math.cos(a) * 0.03], 0.016, M.oak, g, 5);
    }
    cyl(0.05, 0.05, 0.05, M.brass, { parent: g, pos: [0, hub, 0], seg: 8 });
    cyl(0.012, 0.012, 0.2, M.brass, { parent: g, pos: [0, hub + 0.1, 0], seg: 5 });
    cyl(0.2, 0.24, 0.34, lampShade, { parent: g, pos: [0, f.h + 0.02, 0], seg: 10, open: true, shadow: false });
    cyl(0.205, 0.205, 0.015, M.brass, { parent: g, pos: [0, f.h + 0.19, 0], seg: 10, open: true });
    cyl(0.245, 0.245, 0.015, M.brass, { parent: g, pos: [0, f.h - 0.15, 0], seg: 10, open: true });
    ball(0.06, M.bulb, { parent: g, pos: [0, f.h, 0], shadow: false });
    // Its flex runs to the wall.
    stick([0.05, 0.01, 0.0], [-0.26, 0.01, 0.1], 0.008, M.black, g, 4);
  }

  // =====================================================================
  // OUTSIDE OF THE UPPER WALLS
  // =====================================================================

  // Air-conditioner outdoor unit on brackets on the right wall, with its pipe run.
  {
    const g = group({ parent: root, name: 'acOutdoor', pos: [B.xMax, FY, -4.15] });
    box(0.32, 0.56, 0.82, M.white, { parent: g, pos: [0.2, 0.75, 0], bevel: 0.025 });
    cyl(0.2, 0.2, 0.02, M.black, { parent: g, pos: [0.365, 0.75, -0.1], rot: [0, 0, Math.PI / 2], seg: 10 });
    cyl(0.06, 0.06, 0.03, M.grey, { parent: g, pos: [0.37, 0.75, -0.1], rot: [0, 0, Math.PI / 2], seg: 6 });
    for (let i = -2; i <= 2; i++) sbox(0.012, 0.012, 0.4, M.grey, { parent: g, pos: [0.378, 0.75 + i * 0.07, -0.1] });
    sbox(0.012, 0.4, 0.1, M.grey, { parent: g, pos: [0.362, 0.75, 0.3] });
    for (const z of [-0.3, 0.3]) {
      sbox(0.4, 0.03, 0.04, M.steel, { parent: g, pos: [0.2, 0.455, z] });
      stick([0.0, 0.15, z], [0.38, 0.44, z], 0.014, M.steel, g, 4);
    }
    // Pipe up the wall and through it, toward the indoor unit.
    stick([0.06, 0.95, 0.44], [0.06, 2.2, 0.44], 0.03, M.paper, g);
    stick([0.06, 2.2, 0.44], [0.0, 2.24, 0.44], 0.03, M.paper, g);
    for (const y of [1.3, 1.9]) sbox(0.03, 0.03, 0.1, M.steel, { parent: g, pos: [0.045, y, 0.44] });
  }
  // Meter box, conduit and the door lamp on the right wall.
  {
    const g = group({ parent: root, name: 'rightWallExtras', pos: [B.xMax, FY, 0] });
    box(0.12, 0.36, 0.28, M.grey, { parent: g, pos: [0.06, 1.35, -3.0], bevel: 0.015 });
    sbox(0.01, 0.12, 0.16, M.frost, { parent: g, pos: [0.123, 1.4, -3.0] });
    stick([0.04, 1.53, -3.0], [0.04, 2.35, -3.0], 0.018, M.grey, g, 4);
    // Bulkhead lamp beside the door: glows, but the real light is in lighting.js.
    sbox(0.05, 0.14, 0.12, M.black, { parent: g, pos: [0.025, 1.9, D.zMin - 0.22] });
    ball(0.06, M.bulb, { parent: g, pos: [0.08, 1.9, D.zMin - 0.22], detail: 0, shadow: false, scale: [0.7, 1, 1] });
    // Name plate by the door.
    sbox(0.015, 0.16, 0.24, M.paper, { parent: g, pos: [0.008, 1.45, D.zMin - 0.22] });
    sbox(0.018, 0.03, 0.16, M.black, { parent: g, pos: [0.008, 1.47, D.zMin - 0.22] });
    sbox(0.018, 0.02, 0.1, M.teal, { parent: g, pos: [0.008, 1.42, D.zMin - 0.25] });
  }
  // Left wall: window box with greenery and a downpipe at the back corner.
  {
    const g = group({ parent: root, name: 'leftWallExtras', pos: [B.xMin, FY, 0] });
    const zc = (W.zMin + W.zMax) / 2;
    box(0.2, 0.16, 1.5, M.oak, { parent: g, pos: [-0.12, W.sill - 0.17, zc + 0.6], bevel: 0.015 });
    for (let i = 0; i < 6; i++) {
      ball(0.1, i % 2 ? M.leafA : M.leafB, { parent: g, detail: 0, pos: [-0.12, W.sill - 0.06, zc + 0.6 - 0.62 + i * 0.25], scale: [1, 0.8 + (i % 3) * 0.2, 1] });
    }
    ball(0.035, M.pink, { parent: g, detail: 0, pos: [-0.16, W.sill + 0.04, zc + 0.5] });
    ball(0.035, M.red, { parent: g, detail: 0, pos: [-0.1, W.sill + 0.05, zc + 1.0] });
    stick([-0.07, -0.2, B.zMin + 0.3], [-0.07, O.wallH - 0.05, B.zMin + 0.3], 0.04, M.grey, g, 6);
    for (const y of [0.5, 1.6]) sbox(0.1, 0.03, 0.11, M.steel, { parent: g, pos: [-0.05, y, B.zMin + 0.3] });
    // Second outdoor unit, low on the front part of the wall: fan grille, louvres, feet, pipes.
    {
      const u = group({ parent: g, pos: [-0.2, 0.55, -0.5] });
      box(0.3, 0.5, 0.7, M.white, { parent: u, bevel: 0.025 });
      sbox(0.31, 0.03, 0.71, M.frost, { parent: u, pos: [0, 0.2, 0] });                         // lid seam
      cyl(0.19, 0.19, 0.02, M.black, { parent: u, pos: [-0.152, 0, 0.1], rot: [0, 0, Math.PI / 2], seg: 12 });
      mesh(new THREE.TorusGeometry(0.19, 0.014, 4, 12), M.grey, { parent: u, pos: [-0.166, 0, 0.1], rot: [0, Math.PI / 2, 0] });
      mesh(new THREE.TorusGeometry(0.11, 0.008, 3, 10), M.grey, { parent: u, pos: [-0.168, 0, 0.1], rot: [0, Math.PI / 2, 0] });
      for (let i = 0; i < 4; i++) sbox(0.01, 0.012, 0.38, M.grey, { parent: u, pos: [-0.168, 0, 0.1], rot: [(i * Math.PI) / 4, 0, 0] });
      cyl(0.045, 0.045, 0.025, M.steel, { parent: u, pos: [-0.17, 0, 0.1], rot: [0, 0, Math.PI / 2], seg: 6 });
      for (let i = -2; i <= 2; i++) sbox(0.012, 0.03, 0.14, M.grey, { parent: u, pos: [-0.153, i * 0.07, -0.24] });   // side louvres
      sbox(0.06, 0.08, 0.012, M.yellow, { parent: u, pos: [-0.08, 0.12, 0.352] });               // rating label
      for (const z of [-0.25, 0.25]) {
        sbox(0.36, 0.03, 0.04, M.steel, { parent: u, pos: [0.02, -0.265, z] });
        stick([0.2, -0.5, z], [-0.14, -0.27, z], 0.012, M.steel, u, 4);
      }
      // Lagged pipe pair up the wall and in through it, with a drain hose dripping down.
      stick([0.13, 0.1, -0.38], [0.13, 1.25, -0.38], 0.028, M.paper, u);
      stick([0.13, 1.25, -0.38], [0.22, 1.3, -0.38], 0.028, M.paper, u);
      for (const y of [0.45, 0.95]) sbox(0.03, 0.03, 0.09, M.steel, { parent: u, pos: [0.165, y, -0.38] });
      stick([0.1, -0.2, -0.36], [0.12, -0.6, -0.34], 0.012, M.grey, u, 4);
    }
  }

  // The desk-lamp bulbs above are placed from L.lampHead, which is what LIGHTS.deskLamps is built from.
  void LIGHTS;

  return root;
}
