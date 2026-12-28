// The street half of the diorama: the floating base block, the lane, the ground-storey shell of
// the building (everything below L.office.slabBottom), street furniture and the overhead wires.
//
// Everything is static and gets merged by main.js, so: only single-material Meshes, materials
// through kit.mat (the M table below; the one exception is the streetlamp's additive beam and
// pool), and no real lights (glow is emissive only; the real lights are in lighting.js at the
// LIGHTS positions).

import { ConvexGeometry } from '../vendor/three/examples/jsm/geometries/ConvexGeometry.js';
import { LIGHTS } from './layout.js';

export function buildStreet(kit, L) {
  const { mat, box, cyl, ball, cone, plane, mesh, group, tex, THREE } = kit;
  const root = group({ name: 'street' });
  const B = L.building, SLAB = L.office.slabBottom;
  const UP = new THREE.Vector3(0, 1, 0), ZAXIS = new THREE.Vector3(0, 0, 1);
  const FONT = "'Hiragino Kaku Gothic ProN','Noto Sans JP','Yu Gothic','IPAGothic',sans-serif";

  // Small deterministic random so the scene is the same on every load.
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const rr = (a, b) => a + (b - a) * rnd();

  // ---------- Materials (one table so the count stays visible) ----------
  const M = {
    lane: mat('#3b3c44', { rough: 0.93 }),            // the lane surface: keep as its own material (wet look comes later)
    patch: mat('#2c2d33', { rough: 0.9 }),
    concrete: mat('#8d8a84', { rough: 0.9 }),
    concreteLt: mat('#aeaaa0', { rough: 0.88 }),
    soil: mat('#644836', { rough: 1 }),
    rock: mat('#4d4b55', { rough: 0.95 }),
    paint: mat('#e4e1d6', { rough: 0.8 }),
    greenStrip: mat('#4d7059', { rough: 0.9 }),
    yellow: mat('#e2b21e', { rough: 0.75 }),
    plaster: mat('#d2c4a9', { rough: 0.95 }),
    timberDark: mat('#4a3125', { rough: 0.8 }),
    timber: mat('#93683f', { rough: 0.75 }),
    shutter: mat('#9aa39c', { rough: 0.55, metal: 0.35 }),
    steel: mat('#8e9398', { rough: 0.5, metal: 0.5 }),
    steelDark: mat('#2c2f35', { rough: 0.6, metal: 0.4 }),
    black: mat('#19191d', { rough: 0.8 }),
    rust: mat('#8f4a37', { rough: 0.75, metal: 0.2 }),
    roofTile: mat('#3a4452', { rough: 0.6, metal: 0.15 }),
    paperGlow: mat('#ffe6bd', { emissive: '#ffb45a', glow: 0.75 }),
    lampGlow: mat('#fff3d6', { emissive: '#ffcf8a', glow: 4 }),
    vendWhite: mat('#e8edf0', { rough: 0.45 }),
    vendGlow: mat('#f2fbff', { emissive: '#cfeaff', glow: 1.9 }),
    led: mat('#9fe0ff', { emissive: '#6fd0ff', glow: 2 }),
    red: mat('#c8402f', { rough: 0.6 }),
    orange: mat('#ea6a2a', { rough: 0.65 }),
    blue: mat('#2f6fb5', { rough: 0.6 }),
    leaf: mat('#3f7d46', { rough: 0.9 }),
    leafLt: mat('#6ea552', { rough: 0.9 }),
    leafDark: mat('#2c5a3c', { rough: 0.9 }),
    terracotta: mat('#b5613f', { rough: 0.85 }),
    mint: mat('#63bba8', { rough: 0.45, metal: 0.2 }),
    mirror: mat('#b4cbdb', { rough: 0.25, emissive: '#6076b0', glow: 0.55 }),   // no environment map, so the sky is faked
    poleGreen: mat('#42564d', { rough: 0.6, metal: 0.3 }),
    lampPost: mat('#3f8f86', { rough: 0.55, metal: 0.2 }),          // the streetlamp's painted column
    lampTrim: mat('#d9c9a0', { rough: 0.5, metal: 0.3 }),
    cat: mat('#d48a42', { rough: 0.9 }),
  };

  // The streetlamp's visible light: a cone and a pool, drawn additively. These are plain unlit
  // materials of our own (not cached kit materials); the real light is the SpotLight in lighting.js.
  const fade = (stops, radial) => tex(64, 64, (c, w, h) => {
    const g = radial ? c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2) : c.createLinearGradient(0, 0, 0, h);
    for (const [at, v] of stops) g.addColorStop(at, `rgb(${Math.round(255 * v)},${Math.round(205 * v)},${Math.round(130 * v)})`);
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  });
  // Custom additive blend that leaves the canvas alpha alone (the sky is the page behind the canvas).
  const glowMat = map => new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const beamMat = glowMat(fade([[0, 0.26], [0.25, 0.11], [0.7, 0.04], [1, 0]]));
  const poolMat = glowMat(fade([[0, 0.26], [0.45, 0.17], [0.72, 0.08], [0.9, 0.02], [1, 0]], true));

  // ---------- Geometry helpers ----------

  // Cheap chamfered box (44 triangles; kit.box with a bevel costs 108). Has no UVs, so
  // use kit.box or a plane for anything textured.
  const chamfers = new Map();
  function cb(w, h, d, material, o = {}) {
    const b = o.bevel ?? Math.min(0.025, Math.min(w, h, d) * 0.25);
    const key = [w, h, d, b].join('|');
    let g = chamfers.get(key);
    if (!g) {
      const pts = [];
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
        pts.push(new THREE.Vector3(sx * (w / 2 - b), sy * h / 2, sz * (d / 2 - b)));
        pts.push(new THREE.Vector3(sx * w / 2, sy * (h / 2 - b), sz * (d / 2 - b)));
        pts.push(new THREE.Vector3(sx * (w / 2 - b), sy * (h / 2 - b), sz * d / 2));
      }
      g = new ConvexGeometry(pts);
      chamfers.set(key, g);
    }
    return mesh(g, material, o);
  }
  // Plain sharp box (12 triangles) for tiny or half-hidden parts.
  const sb = (w, h, d, material, o = {}) => box(w, h, d, material, { bevel: 0, ...o });

  // A round bar from point a to point b. o.r2 gives a different radius at b.
  function rod(a, b, r, material, o = {}) {
    const A = new THREE.Vector3(...a), Bv = new THREE.Vector3(...b);
    const len = Math.max(0.01, +A.distanceTo(Bv).toFixed(2));
    const c = cyl(o.r2 ?? r, r, len, material, { seg: o.seg ?? 6, parent: o.parent, shadow: o.shadow });
    c.position.copy(A).lerp(Bv, 0.5);
    c.quaternion.setFromUnitVectors(UP, Bv.sub(A).normalize());
    return c;
  }
  // A rectangular bar (w wide, h deep) from a to b, for stringers and rails.
  function beam(a, b, w, h, material, o = {}) {
    const A = new THREE.Vector3(...a), Bv = new THREE.Vector3(...b);
    const len = +A.distanceTo(Bv).toFixed(2);
    const c = sb(w, h, len, material, { parent: o.parent });
    c.position.copy(A).lerp(Bv, 0.5);
    c.quaternion.setFromUnitVectors(ZAXIS, Bv.sub(A).normalize());
    return c;
  }
  // A tube through a list of [x,y,z] points.
  function tube(points, r, material, o = {}) {
    const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
    return mesh(new THREE.TubeGeometry(curve, o.seg ?? 10, r, o.radial ?? 4, false), material, { parent: o.parent, shadow: o.shadow ?? true });
  }
  // A plane whose texture repeats every `size` metres (the texture must use RepeatWrapping).
  function tiledPlane(w, h, material, size, o = {}) {
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / size, uv.getY(i) * h / size);
    return mesh(g, material, { shadow: false, ...o });
  }
  const repeating = t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };

  // ---------- Textures ----------

  // Glazed wall tiles, 8 x 8 per 0.8 m, each a slightly different green.
  const tileMat = mat('#ffffff', { rough: 0.35, map: repeating(tex(128, 128, (c, w) => {
    c.fillStyle = '#c9c4b4'; c.fillRect(0, 0, w, w);
    const tones = ['#3f6f6c', '#487a74', '#386460', '#4f8178', '#3f6f6c', '#34605f'];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      c.fillStyle = tones[(x * 3 + y * 5 + (x * y) % 4) % tones.length];
      c.fillRect(x * 16 + 1, y * 16 + 1, 14, 14);
    }
  })) });

  // Concrete block wall, 6 blocks by 5 courses per texture.
  const blockMat = mat('#ffffff', { rough: 0.95, map: tex(256, 128, (c, w, h) => {
    c.fillStyle = '#77736c'; c.fillRect(0, 0, w, h);
    const bw = w / 6, bh = h / 5;
    for (let y = 0; y < 5; y++) for (let x = -1; x < 6; x++) {
      const v = 150 + ((x * 7 + y * 13) % 5) * 7;
      c.fillStyle = `rgb(${v},${v - 3},${v - 10})`;
      c.fillRect(x * bw + (y % 2 ? bw / 2 : 0) + 1.5, y * bh + 1.5, bw - 3, bh - 3);
    }
    c.fillStyle = 'rgba(40,50,40,0.25)'; c.fillRect(0, h * 0.82, w, h * 0.18); // damp, mossy foot
  }) });

  // The painted stop marking, worn. Drawn upright, laid flat on the lane.
  const stopMat = mat('#ffffff', { rough: 0.8, opacity: 0.93, map: tex(160, 448, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.fillStyle = '#e9e6da'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `bold 150px ${FONT}`;
    ['止', 'ま', 'れ'].forEach((ch, i) => {
      c.save(); c.translate(w / 2, 78 + i * 146); c.scale(0.95, 1); c.fillText(ch, 0, 0); c.restore();
    });
    // Wear: scratch thin gaps where tyres run.
    c.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 70; i++) {
      c.fillStyle = `rgba(0,0,0,${0.25 + rnd() * 0.5})`;
      c.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 5, 6 + rnd() * 34);
    }
  }) });

  // Cast-iron manhole cover.
  const manholeMat = mat('#ffffff', { rough: 0.6, metal: 0.5, map: tex(128, 128, (c, w) => {
    c.fillStyle = '#4b4a4d'; c.fillRect(0, 0, w, w);
    c.strokeStyle = '#7b797a'; c.lineWidth = 5;
    for (const r of [56, 40, 24]) { c.beginPath(); c.arc(64, 64, r, 0, 7); c.stroke(); }
    c.lineWidth = 4;
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      c.beginPath(); c.moveTo(64 + Math.cos(a) * 26, 64 + Math.sin(a) * 26); c.lineTo(64 + Math.cos(a) * 54, 64 + Math.sin(a) * 54); c.stroke();
    }
    c.fillStyle = '#7b797a'; c.beginPath(); c.arc(64, 64, 9, 0, 7); c.fill();
  }) });

  // Yellow tactile paving tile with raised-dot pattern.
  const tactileMat = mat('#ffffff', { rough: 0.7, map: tex(64, 64, (c, w) => {
    c.fillStyle = '#e0ad18'; c.fillRect(0, 0, w, w);
    c.strokeStyle = '#b98a10'; c.lineWidth = 2; c.strokeRect(1, 1, w - 2, w - 2);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) {
      c.fillStyle = '#a97c0c'; c.beginPath(); c.arc(9 + x * 11.5, 10 + y * 11.5, 4, 0, 7); c.fill();
      c.fillStyle = '#f6cf4a'; c.beginPath(); c.arc(8 + x * 11.5, 9 + y * 11.5, 3.2, 0, 7); c.fill();
    }
  }) });

  // Indigo noren panel with a white crest (a ring and a wave, invented).
  const norenMat = mat('#ffffff', { rough: 0.95, side: THREE.DoubleSide, map: tex(64, 96, (c, w, h) => {
    c.fillStyle = '#263f7d'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#1e3368'; c.fillRect(0, 0, w, 10);
    c.strokeStyle = '#ece6d6'; c.lineWidth = 5;
    c.beginPath(); c.arc(32, 52, 17, 0, 7); c.stroke();
    c.lineWidth = 4; c.beginPath(); c.moveTo(21, 54); c.quadraticCurveTo(27, 44, 32, 53); c.quadraticCurveTo(37, 62, 43, 51); c.stroke();
  }) });

  // Lit projecting sign: a coffee cup and the generic word for a coffee shop.
  const signMat = mat('#ffffff', { rough: 0.6, emissive: '#ffbf78', glow: 0.55, map: tex(96, 224, (c, w, h) => {
    c.fillStyle = '#f6e7c6'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#6a2f22'; c.lineWidth = 4; c.strokeRect(5, 5, w - 10, h - 10);
    c.fillStyle = '#6a2f22';
    c.fillRect(28, 34, 34, 26); c.fillRect(22, 62, 46, 5);                   // cup and saucer
    c.lineWidth = 4; c.beginPath(); c.arc(64, 45, 8, -1.4, 1.4); c.stroke(); // handle
    c.lineWidth = 3; c.beginPath(); c.moveTo(38, 28); c.quadraticCurveTo(32, 21, 39, 15); c.moveTo(51, 28); c.quadraticCurveTo(45, 21, 52, 15); c.stroke(); // steam
    c.font = `bold 62px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('喫', w / 2, 112); c.fillText('茶', w / 2, 176);
  }) });

  // Vending machine brand band (invented: a wave and the word for drinks).
  const vendBandMat = mat('#ffffff', { rough: 0.5, map: tex(192, 64, (c, w, h) => {
    c.fillStyle = '#2f6fb5'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#f2f5f7'; c.beginPath(); c.arc(30, 32, 18, 0, 7); c.fill();
    c.strokeStyle = '#2f6fb5'; c.lineWidth = 5; c.beginPath(); c.moveTo(16, 34); c.quadraticCurveTo(24, 22, 30, 33); c.quadraticCurveTo(36, 44, 44, 31); c.stroke();
    c.fillStyle = '#f2f5f7'; c.font = `bold 30px ${FONT}`; c.textBaseline = 'middle'; c.fillText('ドリンク', 58, 34);
  }) });

  // Neighbourhood notice board with pinned sheets.
  const noticeMat = mat('#ffffff', { rough: 0.9, map: tex(96, 128, (c, w, h) => {
    c.fillStyle = '#2f5d49'; c.fillRect(0, 0, w, h);
    const sheet = (x, y, sw, sh, col, a) => {
      c.save(); c.translate(x, y); c.rotate(a); c.fillStyle = col; c.fillRect(0, 0, sw, sh);
      c.fillStyle = 'rgba(60,60,70,0.55)'; for (let i = 0; i < sh / 8 - 1; i++) c.fillRect(4, 6 + i * 8, sw - 8 - (i % 3) * 6, 2.5);
      c.fillStyle = '#c8402f'; c.beginPath(); c.arc(sw / 2, 3, 2.5, 0, 7); c.fill(); c.restore();
    };
    sheet(8, 10, 38, 52, '#f1ecdc', 0.03); sheet(52, 8, 36, 44, '#f3d9a2', -0.05);
    sheet(10, 70, 34, 46, '#cfe3ea', -0.04); sheet(50, 60, 38, 56, '#f1ecdc', 0.04);
  }) });

  // Green address plate on the utility pole (an invented block number).
  const addressMat = mat('#ffffff', { rough: 0.5, map: tex(48, 160, (c, w, h) => {
    c.fillStyle = '#1f5a45'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#e9efe9'; c.lineWidth = 2; c.strokeRect(3, 3, w - 6, h - 6);
    c.fillStyle = '#e9efe9'; c.font = `bold 30px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    ['三', '丁', '目'].forEach((ch, i) => c.fillText(ch, w / 2, 26 + i * 36));
    c.font = 'bold 30px sans-serif'; c.fillText('4', w / 2, 136);
  }) });

  // Yellow and black hazard band that wraps the pole.
  const hazardMat = mat('#ffffff', { rough: 0.7, map: tex(128, 64, (c, w, h) => {
    c.fillStyle = '#e8b81c'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#1b1b1e';
    for (let i = -2; i < 6; i++) { c.beginPath(); c.moveTo(i * 32, h); c.lineTo(i * 32 + 16, h); c.lineTo(i * 32 + 48, 0); c.lineTo(i * 32 + 32, 0); c.fill(); }
  }) });

  // Faded striped awning canvas.
  const awningMat = mat('#ffffff', { rough: 0.95, side: THREE.DoubleSide, map: tex(128, 32, (c, w, h) => {
    for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#e7dcc2' : '#b8493a'; c.fillRect(i * 16, 0, 16, h); }
    c.fillStyle = 'rgba(70,60,60,0.18)'; c.fillRect(0, 0, w, 6);
  }) });

  // =====================================================================================
  // 1. The floating base block: strata on the cut sides, a rough underside
  // =====================================================================================
  {
    const g = group({ parent: root, name: 'base' });
    const b = L.base, W = b.xMax - b.xMin, D = b.zMax - b.zMin, cx = (b.xMin + b.xMax) / 2, cz = (b.zMin + b.zMax) / 2;
    const laneD = L.lane.zMax - L.lane.zMin;
    // Top layer: asphalt under the lane, concrete under the building plot.
    cb(W, 0.14, laneD, M.lane, { parent: g, pos: [cx, -0.07, (L.lane.zMin + L.lane.zMax) / 2], bevel: 0.02 }).userData.keepMaterial = true;   // not folded into the shared finishes by main.js
    cb(W, 0.14, D - laneD, M.concrete, { parent: g, pos: [cx, -0.07, (b.zMin + L.lane.zMin) / 2], bevel: 0.02 });
    // Strata, each a little in or out so the cut reads as layers.
    cb(W + 0.03, 0.17, D + 0.03, M.concreteLt, { parent: g, pos: [cx, -0.225, cz], bevel: 0.03 });   // crushed-stone road base
    cb(W - 0.04, 0.42, D - 0.04, M.soil, { parent: g, pos: [cx, -0.52, cz], bevel: 0.05 });
    cb(W + 0.05, 0.26, D + 0.05, M.timberDark, { parent: g, pos: [cx, -0.86, cz], bevel: 0.07 });
    cb(W - 0.2, 0.22, D - 0.2, M.rock, { parent: g, pos: [cx, -1.09, cz], bevel: 0.08 });
    // Rock underside: tapers in to a smaller, off-centre foot.
    const taper = group({ parent: g, pos: [cx + 0.2, -1.3, cz - 0.1], scale: [W - 0.9, 1, D - 0.9] });
    cyl(0.7071, 0.5, 0.2, M.rock, { seg: 4, parent: taper, rot: [0, Math.PI / 4, 0] });
    // Boulders bulging out of the rock layer.
    for (const [x, z, r] of [[-3.9, 3.2, 0.5], [0.6, 3.25, 0.42], [3.9, 3.0, 0.55], [4.3, -0.6, 0.5], [4.25, -3.6, 0.45], [-4.3, -1.5, 0.5]]) {
      ball(r, M.rock, { detail: 0, parent: g, pos: [x, -1.08, z], rot: [rr(0, 3), rr(0, 3), 0], scale: [1.3, 0.55, 1] });
    }
    // Stones caught in the soil on the cut faces the camera can see (front, right, left).
    const stone = (x, y, z) => ball(rr(0.07, 0.15), rnd() > 0.4 ? M.rock : M.concrete, { detail: 0, parent: g, pos: [x, y, z], rot: [rr(0, 3), rr(0, 3), 0], scale: [rr(0.9, 1.5), rr(0.6, 1), 1] });
    for (let i = 0; i < 9; i++) stone(rr(b.xMin + 0.3, b.xMax - 0.3), rr(-0.9, -0.42), b.zMax + 0.02);
    for (let i = 0; i < 8; i++) stone(b.xMax + 0.02, rr(-0.9, -0.42), rr(b.zMin + 0.3, b.zMax - 0.3));
    for (let i = 0; i < 6; i++) stone(b.xMin - 0.02, rr(-0.9, -0.42), rr(b.zMin + 0.3, b.zMax - 0.3));
    // A cut clay drain pipe poking out of the front face, and twin service ducts on the right.
    cyl(0.17, 0.17, 0.4, M.terracotta, { seg: 8, parent: g, pos: [-2.2, -0.6, b.zMax - 0.06], rot: [Math.PI / 2, 0, 0] });
    cyl(0.2, 0.2, 0.07, M.terracotta, { seg: 8, parent: g, pos: [-2.2, -0.6, b.zMax + 0.11], rot: [Math.PI / 2, 0, 0] });
    cyl(0.125, 0.125, 0.02, M.black, { seg: 8, parent: g, pos: [-2.2, -0.6, b.zMax + 0.142], rot: [Math.PI / 2, 0, 0] });
    for (const z of [1.05, 1.32]) {
      cyl(0.075, 0.075, 0.3, M.steel, { seg: 6, parent: g, pos: [b.xMax, -0.47, z], rot: [0, 0, Math.PI / 2] });
      cyl(0.05, 0.05, 0.02, M.black, { seg: 6, parent: g, pos: [b.xMax + 0.151, -0.47, z], rot: [0, 0, Math.PI / 2] });
    }
    // Roots trailing out of the soil.
    tube([[2.6, -0.5, b.zMax], [2.66, -0.62, b.zMax + 0.1], [2.58, -0.85, b.zMax + 0.07], [2.68, -1.05, b.zMax + 0.02]], 0.022, M.timberDark, { parent: g, seg: 6, radial: 3 });
    tube([[2.85, -0.45, b.zMax], [2.95, -0.6, b.zMax + 0.08], [2.92, -0.78, b.zMax + 0.04]], 0.016, M.timberDark, { parent: g, seg: 5, radial: 3 });
    tube([[b.xMax, -0.5, -2.2], [b.xMax + 0.1, -0.66, -2.28], [b.xMax + 0.06, -0.9, -2.2], [b.xMax + 0.02, -1.1, -2.3]], 0.022, M.timberDark, { parent: g, seg: 6, radial: 3 });
  }

  // =====================================================================================
  // 2. Lane surface: gutter, green roadside strip, markings, manhole, patches
  // =====================================================================================
  {
    const g = group({ parent: root, name: 'lane' });
    const b = L.base;
    // Concrete gutter blocks along the foot of the facade, with joints between them.
    for (let i = 0; i < 6; i++) {
      const x0 = B.xMin - 0.1 + i * 1.2;
      cb(1.18, 0.05, 0.24, M.concreteLt, { parent: g, pos: [x0 + 0.6, 0.025, 0.12], bevel: 0.012 });
    }
    // Drain grate set in the gutter.
    sb(0.42, 0.012, 0.2, M.steelDark, { parent: g, pos: [0.82, 0.054, 0.13] });
    for (let i = 0; i < 6; i++) sb(0.035, 0.01, 0.17, M.steel, { parent: g, pos: [0.65 + i * 0.068, 0.062, 0.13] });
    // Green painted walking strip and the white edge line beside it.
    sb(b.xMax - b.xMin - 0.1, 0.006, 0.56, M.greenStrip, { parent: g, pos: [0, 0.003, 0.54] });
    sb(b.xMax - b.xMin - 0.1, 0.008, 0.1, M.paint, { parent: g, pos: [0, 0.004, 0.88] });
    // Stop line and the worn stop marking, read by traffic heading toward -x. (Laid the other way
    // round it would be further from upright at every allowed camera angle.)
    sb(0.3, 0.008, 2.3, M.paint, { parent: g, pos: [-3.62, 0.004, 2.14] });
    plane(1.0, 2.7, stopMat, { parent: g, pos: [-1.95, 0.009, 2.1], rot: [-Math.PI / 2, 0, Math.PI / 2] });
    // Utility trench repair: a darker strip cut across the lane, and a square patch.
    sb(0.5, 0.005, 2.5, M.patch, { parent: g, pos: [1.25, 0.0025, 2.14], rot: [0, 0.12, 0] });
    sb(0.9, 0.005, 0.7, M.patch, { parent: g, pos: [2.6, 0.0025, 2.75], rot: [0, -0.06, 0] });
    // Manhole cover in a concrete collar.
    cyl(0.4, 0.4, 0.008, M.concrete, { seg: 10, parent: g, pos: [0.15, 0.004, 2.45] });
    cyl(0.33, 0.33, 0.014, manholeMat, { seg: 10, parent: g, pos: [0.15, 0.007, 2.45], rot: [0, 0.4, 0] });
    // Small square water-valve lid.
    sb(0.2, 0.01, 0.2, M.steel, { parent: g, pos: [-0.9, 0.005, 1.2], rot: [0, 0.2, 0] });
    // Tactile paving in front of the door step.
    for (let i = 0; i < 3; i++) box(0.3, 0.014, 0.3, tactileMat, { bevel: 0, parent: g, pos: [L.streetDoor.x - 0.3 + i * 0.3, 0.007, 0.64] });
    // Gravel strips around the building on the plot, kept a touch below the walls.
    cb(0.98, 0.03, 5.2, M.concrete, { parent: g, pos: [-4.07, 0.015, -2.72], bevel: 0.012 });
    cb(1.0, 0.03, 3.0, M.concrete, { parent: g, pos: [4.06, 0.015, -3.8], bevel: 0.012 });
    cb(7.0, 0.03, 0.3, M.concrete, { parent: g, pos: [0, 0.015, -5.16], bevel: 0.012 });
    // Scattered pebbles on the gravel so it is not a flat slab.
    for (let i = 0; i < 16; i++) {
      const left = i % 2 === 0;
      ball(rr(0.035, 0.07), i % 3 ? M.concreteLt : M.rock, { detail: 0, parent: g, scale: [1, 0.55, 1], pos: [left ? rr(-4.45, -3.65) : rr(3.65, 4.45), 0.035, left ? rr(-5.1, -0.4) : rr(-5.1, -2.5)] });
    }
  }

  // Weeds: a tuft of blades growing from a crack.
  function weed(x, z, s = 1, parent = root) {
    for (let i = 0; i < 4; i++) {
      cone(0.018 * s, rr(0.1, 0.2) * s, i % 2 ? M.leafLt : M.leaf, { seg: 4, parent, pos: [x + rr(-0.04, 0.04) * s, 0.07 * s, z + rr(-0.03, 0.03) * s], rot: [rr(-0.4, 0.4), 0, rr(-0.4, 0.4)] });
    }
  }

  // Potted plant. kind: 'bush' | 'spike' | 'flower' | 'tree'. y0 is what it stands on.
  function pot(x, y0, z, r, h, potMat, kind, s = 1) {
    const g = group({ parent: root, pos: [x, y0, z], rot: [0, rr(0, 6), 0] });
    cyl(r, r * 0.72, h, potMat, { seg: 7, parent: g, pos: [0, h / 2, 0] });
    cyl(r * 1.1, r * 1.1, h * 0.16, potMat, { seg: 7, parent: g, pos: [0, h * 0.94, 0] });
    cyl(r * 0.86, r * 0.86, 0.02, M.timberDark, { seg: 7, parent: g, pos: [0, h + 0.012, 0] });
    const top = h + 0.01;
    if (kind === 'bush') {
      ball(r * 1.25 * s, M.leaf, { parent: g, detail: 0, pos: [0, top + r * 0.9 * s, 0] });
      ball(r * 0.9 * s, M.leafLt, { parent: g, detail: 0, pos: [r * 0.7, top + r * 1.5 * s, r * 0.3] });
      ball(r * 0.8 * s, M.leafDark, { parent: g, detail: 0, pos: [-r * 0.7, top + r * 0.8 * s, -r * 0.4] });
    } else if (kind === 'spike') {
      for (let i = 0; i < 6; i++) {
        const a = i * 1.05, t = i === 0 ? 0 : 0.45;
        cone(r * 0.3, r * 3.4 * s, i % 2 ? M.leafDark : M.leaf, { seg: 4, parent: g, pos: [Math.sin(a) * r * 0.5 * (t ? 1 : 0), top + r * 1.5 * s, Math.cos(a) * r * 0.5 * (t ? 1 : 0)], rot: [Math.cos(a) * t, 0, -Math.sin(a) * t] });
      }
    } else if (kind === 'flower') {
      ball(r * 1.1 * s, M.leafDark, { parent: g, detail: 0, pos: [0, top + r * 0.7 * s, 0], scale: [1, 0.8, 1] });
      for (let i = 0; i < 5; i++) {
        const a = i * 1.3;
        ball(r * 0.3, i % 2 ? M.red : M.yellow, { parent: g, detail: 0, pos: [Math.sin(a) * r * 0.75, top + r * (1.25 + (i % 3) * 0.12) * s, Math.cos(a) * r * 0.75] });
      }
    } else if (kind === 'tree') {
      rod([0, top, 0], [0.03, top + r * 4 * s, 0.02], 0.02, M.timberDark, { parent: g, seg: 5 });
      ball(r * 1.5 * s, M.leafDark, { parent: g, detail: 0, pos: [0.03, top + r * 4.6 * s, 0] });
      ball(r * 1.1 * s, M.leaf, { parent: g, detail: 0, pos: [-r * 0.9, top + r * 3.7 * s, r * 0.5] });
      ball(r * 0.9 * s, M.leafLt, { parent: g, detail: 0, pos: [r, top + r * 5.4 * s, -r * 0.3] });
    }
    return g;
  }

  // =====================================================================================
  // 3. Ground-storey shell: plaster core with the facade built on its front face
  // =====================================================================================
  {
    const g = group({ parent: root, name: 'ground-storey' });
    const bw = B.xMax - B.xMin, bd = B.zMax - B.zMin, bz = (B.zMin + B.zMax) / 2;
    // Core block. Its top is hidden by the office slab.
    sb(bw, SLAB, bd, M.plaster, { parent: g, pos: [0, SLAB / 2, bz] });
    // Concrete foot course around the three open-view sides.
    cb(bw + 0.08, 0.2, 0.06, M.concrete, { parent: g, pos: [0, 0.1, B.zMin - 0.02] });
    cb(0.06, 0.2, bd + 0.04, M.concrete, { parent: g, pos: [B.xMin - 0.02, 0.1, bz] });
    cb(0.06, 0.2, bd + 0.04, M.concrete, { parent: g, pos: [B.xMax + 0.02, 0.1, bz] });
    // Timber band where the storey meets the office slab (front and both sides).
    cb(bw + 0.1, 0.1, 0.06, M.timberDark, { parent: g, pos: [0, SLAB - 0.05, 0.03] });
    sb(0.05, 0.1, bd, M.timberDark, { parent: g, pos: [B.xMin - 0.02, SLAB - 0.05, bz] });
    sb(0.05, 0.1, bd, M.timberDark, { parent: g, pos: [B.xMax + 0.02, SLAB - 0.05, bz] });

    // --- Tile wainscot: glazed green tiles on the lower wall, with a timber cap rail ---
    const wainscot = (x0, x1, h) => {
      const w = x1 - x0;
      sb(w, h, 0.04, M.concrete, { parent: g, pos: [(x0 + x1) / 2, h / 2, 0.02] });
      tiledPlane(w - 0.01, h - 0.01, tileMat, 0.8, { parent: g, pos: [(x0 + x1) / 2, h / 2, 0.0415] });
      cb(w + 0.02, 0.05, 0.07, M.timberDark, { parent: g, pos: [(x0 + x1) / 2, h + 0.02, 0.035], bevel: 0.01 });
    };
    wainscot(-1.22, 0.96, 0.92);
    wainscot(2.14, 3.5, 0.92);
    // Left corner pier, tiled to head height.
    cb(0.34, 2.46, 0.1, M.concrete, { parent: g, pos: [-3.33, 1.23, 0.05] });
    tiledPlane(0.3, 2.4, tileMat, 0.8, { parent: g, pos: [-3.33, 1.23, 0.1015] });

    // --- Roller shutter of the closed shop (x -3.16 .. -1.3) ---
    {
      const x0 = -3.16, x1 = -1.3, w = x1 - x0, mid = (x0 + x1) / 2;
      sb(w, 2.3, 0.02, M.steelDark, { parent: g, pos: [mid, 1.15, 0.01] });   // dark gap behind the slats
      for (let i = 0; i < 14; i++) sb(w - 0.1, 0.15, 0.022, M.shutter, { parent: g, pos: [mid, 0.2 + i * 0.152, 0.045], rot: [0.3, 0, 0] });
      cb(w - 0.06, 0.1, 0.06, M.steel, { parent: g, pos: [mid, 0.07, 0.05] });                  // bottom bar
      sb(0.22, 0.03, 0.03, M.steelDark, { parent: g, pos: [mid - 0.3, 0.11, 0.09] });           // lift handle
      sb(0.22, 0.03, 0.03, M.steelDark, { parent: g, pos: [mid + 0.3, 0.11, 0.09] });
      sb(0.07, 0.09, 0.03, M.yellow, { parent: g, pos: [mid, 0.08, 0.09] });                    // padlock plate
      for (const x of [x0, x1]) cb(0.08, 2.3, 0.1, M.steel, { parent: g, pos: [x, 1.15, 0.05], bevel: 0.015 }); // guide rails
      cb(w + 0.16, 0.26, 0.2, M.shutter, { parent: g, pos: [mid, 2.4, 0.1], bevel: 0.04 });     // shutter housing
      // Mail slot cut into one slat, and an old sticker.
      sb(0.26, 0.05, 0.02, M.steelDark, { parent: g, pos: [mid + 0.45, 1.115, 0.065] });
      sb(0.16, 0.2, 0.012, M.paint, { parent: g, pos: [x0 + 0.3, 1.5, 0.066], rot: [0.3, 0, 0.06] });
    }
    // --- Striped awning over the shutter, on two steel arms ---
    {
      const mid = -2.23;
      box(2.3, 0.025, 0.7, awningMat, { bevel: 0, parent: g, pos: [mid, 2.58, 0.34], rot: [0.44, 0, 0] });
      plane(2.3, 0.14, awningMat, { parent: g, pos: [mid, 2.375, 0.665], shadow: true });                      // hanging valance
      for (const dx of [-1.1, 1.1]) {
        rod([mid + dx, 2.72, 0.03], [mid + dx, 2.43, 0.65], 0.016, M.steel, { parent: g, seg: 5 });
        rod([mid + dx, 2.3, 0.1], [mid + dx, 2.43, 0.65], 0.014, M.steel, { parent: g, seg: 5 });
      }
      rod([mid - 1.15, 2.43, 0.655], [mid + 1.15, 2.43, 0.655], 0.016, M.steel, { parent: g, seg: 5 });
    }

    // --- Neighbourhood notice board on the pier between shutter and window ---
    cb(0.42, 0.58, 0.05, M.timberDark, { parent: g, pos: [-1.0, 1.62, 0.025], rot: [0, 0, 0.015] });
    plane(0.34, 0.5, noticeMat, { parent: g, pos: [-1.0, 1.62, 0.052], rot: [0, 0, 0.015] });
    cb(0.5, 0.04, 0.1, M.timberDark, { parent: g, pos: [-1.0, 1.93, 0.05], bevel: 0.01 });       // little rain hood

    // --- Lattice window (koshi) lit from inside ---
    {
      const x0 = -0.72, x1 = 0.48, y0 = 1.04, y1 = 2.06, mid = (x0 + x1) / 2, w = x1 - x0, h = y1 - y0;
      sb(w, h, 0.02, M.paperGlow, { parent: g, pos: [mid, (y0 + y1) / 2, 0.012], shadow: false });
      for (let i = 0; i < 13; i++) sb(0.032, h, 0.035, M.timberDark, { parent: g, pos: [x0 + 0.06 + i * (w - 0.12) / 12, (y0 + y1) / 2, 0.045] });
      for (const y of [y0 + 0.3, y1 - 0.24]) sb(w, 0.035, 0.03, M.timberDark, { parent: g, pos: [mid, y, 0.058] });
      cb(w + 0.16, 0.08, 0.1, M.timberDark, { parent: g, pos: [mid, y1 + 0.03, 0.05], bevel: 0.015 });
      cb(w + 0.24, 0.06, 0.16, M.timber, { parent: g, pos: [mid, y0 - 0.03, 0.08], bevel: 0.015 });   // sill
      for (const x of [x0 - 0.04, x1 + 0.04]) cb(0.08, h + 0.04, 0.1, M.timberDark, { parent: g, pos: [x, (y0 + y1) / 2, 0.05], bevel: 0.015 });
    }

    // --- Street door with a lit glass panel, noren, and a step ---
    {
      const d = L.streetDoor, x0 = d.x - d.w / 2, x1 = d.x + d.w / 2;
      for (const x of [x0 - 0.04, x1 + 0.04]) cb(0.1, d.h + 0.1, 0.12, M.timberDark, { parent: g, pos: [x, (d.h + 0.1) / 2, 0.06], bevel: 0.015 });
      cb(d.w + 0.28, 0.12, 0.14, M.timberDark, { parent: g, pos: [d.x, d.h + 0.06, 0.07], bevel: 0.015 });
      cb(d.w - 0.02, d.h - 0.16, 0.05, M.timber, { parent: g, pos: [d.x, 0.16 + (d.h - 0.16) / 2, 0.03], bevel: 0.012 });   // leaf
      sb(0.66, 0.95, 0.02, M.paperGlow, { parent: g, pos: [d.x - 0.04, 1.42, 0.052], shadow: false });                      // glass
      sb(0.025, 0.95, 0.02, M.timberDark, { parent: g, pos: [d.x - 0.04, 1.42, 0.064] });
      sb(0.66, 0.025, 0.02, M.timberDark, { parent: g, pos: [d.x - 0.04, 1.3, 0.064] });
      sb(0.66, 0.5, 0.015, M.timberDark, { parent: g, pos: [d.x - 0.04, 0.55, 0.056] });                                    // lower panel
      sb(0.7, 0.1, 0.02, M.steel, { parent: g, pos: [d.x, 0.24, 0.06] });                                                   // kick plate
      rod([x1 - 0.1, 0.95, 0.09], [x1 - 0.1, 1.3, 0.09], 0.016, M.steel, { parent: g, seg: 5 });                            // pull handle
      sb(0.08, 0.08, 0.012, M.paint, { parent: g, pos: [x1 - 0.1, 1.42, 0.058] });                                        // push plate
      // Noren: three cloth panels on a bamboo pole, each hanging a little differently.
      rod([x0 - 0.1, d.h - 0.06, 0.17], [x1 + 0.1, d.h - 0.06, 0.17], 0.016, M.timber, { parent: g, seg: 5 });
      for (let i = 0; i < 3; i++) {
        plane(0.3, 0.46, norenMat, { parent: g, pos: [x0 + 0.18 + i * 0.32, d.h - 0.3, 0.17 + (i === 1 ? 0.012 : 0)], rot: [[0.05, -0.07, 0.1][i], [0.14, -0.1, 0.18][i], [0.02, -0.02, 0.03][i]], shadow: true });
      }
      // Step: concrete with a dark tile tread and a doormat.
      cb(d.w + 0.3, 0.16, 0.46, M.concreteLt, { parent: g, pos: [d.x, 0.08, 0.23], bevel: 0.02 });
      sb(d.w + 0.14, 0.012, 0.34, M.roofTile, { parent: g, pos: [d.x, 0.166, 0.24] });
      sb(0.56, 0.014, 0.26, M.rust, { parent: g, pos: [d.x - 0.02, 0.178, 0.25], rot: [0, 0.05, 0] });
    }

    // --- Mailbox and the lit projecting sign, on the wall left of the door ---
    cb(0.3, 0.24, 0.13, M.red, { parent: g, pos: [0.76, 1.2, 0.085], bevel: 0.02 });
    sb(0.22, 0.025, 0.02, M.black, { parent: g, pos: [0.76, 1.26, 0.152] });
    sb(0.1, 0.06, 0.012, M.paint, { parent: g, pos: [0.76, 1.15, 0.152] });
    cb(0.34, 0.03, 0.16, M.red, { parent: g, pos: [0.76, 1.33, 0.09], bevel: 0.01 });
    {
      const sx = 0.76, sy = 1.98, sz = 0.3;
      cb(0.1, 0.74, 0.38, M.timberDark, { parent: g, pos: [sx, sy, sz], bevel: 0.02 });
      plane(0.32, 0.68, signMat, { parent: g, pos: [sx + 0.052, sy, sz], rot: [0, Math.PI / 2, 0] });
      plane(0.32, 0.68, signMat, { parent: g, pos: [sx - 0.052, sy, sz], rot: [0, -Math.PI / 2, 0] });
      for (const y of [sy + 0.28, sy - 0.28]) rod([sx, y, 0.02], [sx, y, 0.14], 0.014, M.steelDark, { parent: g, seg: 4 });
    }

    // --- Tiled eave over the window, door and vending machine ---
    {
      const x0 = -1.16, x1 = 3.16, mid = (x0 + x1) / 2, a = 0.42;
      const top = [SLAB - 0.07, 0.02], low = [SLAB - 0.07 - Math.sin(a) * 0.6, 0.02 + Math.cos(a) * 0.6]; // [y, z] at wall and at the lip
      box(x1 - x0, 0.045, 0.6, M.roofTile, { bevel: 0, parent: g, pos: [mid, (top[0] + low[0]) / 2, (top[1] + low[1]) / 2], rot: [a, 0, 0] });
      // Round cover tiles running down the slope, with end caps at the lip.
      for (let i = 0; i <= 18; i++) {
        const x = x0 + 0.06 + i * (x1 - x0 - 0.12) / 18;
        rod([x, low[0] + 0.035, low[1]], [x, top[0] + 0.03, top[1] + 0.03], 0.034, M.roofTile, { parent: g, seg: 6 });
        cyl(0.042, 0.042, 0.02, M.steel, { seg: 6, parent: g, pos: [x, low[0] + 0.03, low[1] + 0.012], rot: [Math.PI / 2 + a, 0, 0] });
      }
      // Timber fascia under the lip and brackets back to the wall.
      cb(x1 - x0, 0.06, 0.05, M.timberDark, { parent: g, pos: [mid, low[0] - 0.04, low[1] - 0.04], bevel: 0.01 });
      for (const x of [x0 + 0.08, 0.98, 2.14, x1 - 0.08]) {
        beam([x, low[0] - 0.05, low[1] - 0.06], [x, low[0] - 0.05, 0.03], 0.05, 0.05, M.timberDark, { parent: g });
        beam([x, low[0] - 0.07, low[1] - 0.12], [x, low[0] - 0.36, 0.04], 0.04, 0.04, M.timberDark, { parent: g });
      }
    }

    // --- Electric meter box at the right end, conduit up to the service bracket ---
    {
      const x = 3.36;
      cb(0.24, 0.36, 0.13, M.steel, { parent: g, pos: [x, 2.12, 0.065], bevel: 0.02 });
      cyl(0.075, 0.075, 0.04, M.vendWhite, { seg: 8, parent: g, pos: [x, 2.16, 0.145], rot: [Math.PI / 2, 0, 0] });
      cyl(0.05, 0.05, 0.045, M.steelDark, { seg: 8, parent: g, pos: [x, 2.16, 0.148], rot: [Math.PI / 2, 0, 0] });
      sb(0.16, 0.05, 0.02, M.steelDark, { parent: g, pos: [x, 2.0, 0.135] });
      rod([x - 0.05, 2.3, 0.05], [x - 0.05, 2.7, 0.05], 0.02, M.steel, { parent: g, seg: 5 });
      rod([x + 0.07, 1.94, 0.04], [x + 0.07, 0.05, 0.04], 0.018, M.steel, { parent: g, seg: 5 });
      // Service bracket: where the overhead drop lands (see wires).
      cb(0.2, 0.06, 0.16, M.steelDark, { parent: g, pos: [x, 2.7, 0.1], bevel: 0.01 });
      for (const dx of [-0.06, 0.06]) cyl(0.03, 0.03, 0.08, M.vendWhite, { seg: 6, parent: g, pos: [x + dx, 2.7, 0.2], rot: [Math.PI / 2, 0, 0] });
    }
    // Second bracket at the left end for the telephone drop.
    cb(0.14, 0.06, 0.14, M.steelDark, { parent: g, pos: [-3.33, 2.62, 0.14], bevel: 0.01 });
    cyl(0.03, 0.03, 0.08, M.vendWhite, { seg: 6, parent: g, pos: [-3.33, 2.62, 0.23], rot: [Math.PI / 2, 0, 0] });

    // --- Downpipe on the front-left corner (left wall), with an elbow into the gutter ---
    {
      const x = B.xMin - 0.07, z = -0.14;
      rod([x, 0.24, z], [x, SLAB, z], 0.045, M.shutter, { parent: g, seg: 6 });
      rod([x, 0.26, z], [x, 0.08, z + 0.22], 0.045, M.shutter, { parent: g, seg: 6 });
      for (const y of [0.7, 1.6, 2.5]) sb(0.14, 0.04, 0.12, M.steelDark, { parent: g, pos: [x + 0.01, y, z] });
    }

    // --- Left wall: barred bathroom window, water heater and its pipes ---
    {
      const x = B.xMin;
      sb(0.02, 0.5, 0.8, M.paperGlow, { parent: g, pos: [x - 0.012, 1.85, -1.6], shadow: false });
      cb(0.07, 0.6, 0.9, M.steel, { parent: g, pos: [x - 0.02, 1.85, -1.6], bevel: 0.015 });
      sb(0.03, 0.5, 0.8, M.paperGlow, { parent: g, pos: [x - 0.05, 1.85, -1.6], shadow: false });
      for (let i = 0; i < 5; i++) sb(0.03, 0.56, 0.03, M.steelDark, { parent: g, pos: [x - 0.08, 1.85, -1.92 + i * 0.16] });
      cb(0.24, 0.62, 0.42, M.vendWhite, { parent: g, pos: [x - 0.14, 1.35, -3.2], bevel: 0.03 });   // water heater
      sb(0.02, 0.12, 0.26, M.steelDark, { parent: g, pos: [x - 0.262, 1.5, -3.2] });
      cyl(0.05, 0.05, 0.14, M.steel, { seg: 6, parent: g, pos: [x - 0.14, 1.72, -3.2] });
      for (const dz of [-0.12, 0, 0.12]) rod([x - 0.1, 1.04, -3.2 + dz], [x - 0.1, 0.05, -3.2 + dz], 0.018, dz ? M.steel : M.yellow, { parent: g, seg: 4 });
      wainscotSide(x - 0.02, -1);
    }

    // --- Right wall: air-conditioner on a bracket, gas meter, small window, broom and bucket ---
    {
      const x = B.xMax;
      wainscotSide(x + 0.02, 1);
      // Air-conditioner outdoor unit on two steel angle brackets.
      const ac = group({ parent: g, pos: [x + 0.24, 1.2, -3.7] });
      box(0.34, 0.56, 0.82, M.vendWhite, { parent: ac, pos: [0, 0.3, 0], bevel: 0.03 });
      cyl(0.21, 0.21, 0.02, M.steelDark, { seg: 10, parent: ac, pos: [0.172, 0.3, -0.1], rot: [0, 0, Math.PI / 2] });
      cyl(0.06, 0.06, 0.03, M.steel, { seg: 6, parent: ac, pos: [0.18, 0.3, -0.1], rot: [0, 0, Math.PI / 2] });
      for (const a of [0, 1.05, 2.1]) sb(0.012, 0.4, 0.025, M.steel, { parent: ac, pos: [0.186, 0.3, -0.1], rot: [a, 0, 0] });
      for (let i = 0; i < 4; i++) sb(0.012, 0.36, 0.025, M.steelDark, { parent: ac, pos: [0.172, 0.3, 0.2 + i * 0.05] });
      for (const dz of [-0.3, 0.3]) {
        sb(0.5, 0.04, 0.05, M.steelDark, { parent: ac, pos: [0, 0, dz] });
        beam([-0.22, -0.02, dz], [0.2, -0.3 + 0.28, dz], 0.03, 0.03, M.steelDark, { parent: ac });
        beam([-0.22, -0.36, dz], [0.22, -0.02, dz], 0.03, 0.03, M.steelDark, { parent: ac });
      }
      // Lagged refrigerant pipes up the wall, and a drain hose down.
      tube([[x + 0.1, 1.55, -3.22], [x + 0.05, 1.7, -3.14], [x + 0.045, 2.2, -3.12], [x + 0.045, SLAB, -3.12]], 0.035, M.vendWhite, { parent: g, seg: 6, radial: 5 });
      tube([[x + 0.1, 1.25, -3.25], [x + 0.06, 0.9, -3.2], [x + 0.08, 0.3, -3.16], [x + 0.2, 0.04, -3.1]], 0.014, M.steel, { parent: g, seg: 6, radial: 3 });
      // Gas meter with its riser and feed pipe.
      cb(0.16, 0.26, 0.3, M.concreteLt, { parent: g, pos: [x + 0.13, 0.62, -2.62], bevel: 0.03 });
      sb(0.02, 0.08, 0.16, M.steelDark, { parent: g, pos: [x + 0.215, 0.66, -2.62] });
      for (const dz of [-0.09, 0.09]) rod([x + 0.13, 0.75, -2.62 + dz], [x + 0.13, 0.9, -2.62 + dz], 0.018, M.steel, { parent: g, seg: 5 });
      rod([x + 0.13, 0.9, -2.53], [x + 0.06, 0.9, -2.53], 0.018, M.steel, { parent: g, seg: 5 });
      rod([x + 0.13, 0.9, -2.71], [x + 0.13, 0.9, -2.95], 0.018, M.yellow, { parent: g, seg: 5 });
      rod([x + 0.13, 0.9, -2.95], [x + 0.13, 0.04, -2.95], 0.018, M.yellow, { parent: g, seg: 5 });
      // Small lit window with a hood, high on the wall.
      sb(0.03, 0.46, 0.7, M.paperGlow, { parent: g, pos: [x + 0.04, 1.95, -4.5], shadow: false });
      cb(0.06, 0.56, 0.8, M.steel, { parent: g, pos: [x + 0.015, 1.95, -4.5], bevel: 0.012 });
      sb(0.05, 0.46, 0.03, M.steel, { parent: g, pos: [x + 0.045, 1.95, -4.5] });
      // Broom leaning in the corner under the landing, and a blue bucket.
      rod([x + 0.42, 0.06, -2.2], [x + 0.08, 1.25, -2.28], 0.014, M.timber, { parent: g, seg: 5 });
      cb(0.26, 0.12, 0.07, M.yellow, { parent: g, pos: [x + 0.43, 0.07, -2.2], rot: [0, 0.2, 0.28] });
      cyl(0.13, 0.1, 0.22, M.blue, { seg: 8, parent: g, pos: [x + 0.62, 0.14, -2.75] });
      cyl(0.11, 0.11, 0.01, M.black, { seg: 8, parent: g, pos: [x + 0.62, 0.252, -2.75] });
    }

    // Tiled band along the foot of a side wall (dir -1 = left wall, +1 = right wall).
    function wainscotSide(x, dir) {
      tiledPlane(bd - 0.02, 0.6, tileMat, 0.8, { parent: g, pos: [x + dir * 0.012, 0.5, bz], rot: [0, dir * Math.PI / 2, 0] });
      sb(0.05, 0.05, bd, M.timberDark, { parent: g, pos: [x + dir * 0.01, 0.82, bz] });
    }

    // Back wall: just a vent and a pipe; the camera never goes behind.
    cb(0.5, 0.3, 0.06, M.steel, { parent: g, pos: [1.5, 2.0, B.zMin - 0.02] });
    rod([-2.4, 0.05, B.zMin - 0.06], [-2.4, SLAB, B.zMin - 0.06], 0.04, M.shutter, { parent: g, seg: 5 });
  }

  // =====================================================================================
  // 4. Vending machine (the brightest thing on the street) with the cat on top
  // =====================================================================================
  {
    const v = L.vending;
    const g = group({ parent: root, name: 'vending', pos: [v.x, 0, v.z], rot: [0, -0.03, 0] });
    const fz = v.d / 2 - 0.01;   // front face of the body
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) cyl(0.035, 0.045, 0.07, M.steelDark, { seg: 6, parent: g, pos: [sx * (v.w / 2 - 0.08), 0.035, sz * (v.d / 2 - 0.08)] });
    box(v.w, v.h - 0.14, v.d - 0.02, M.vendWhite, { parent: g, pos: [0, 0.07 + (v.h - 0.14) / 2, 0], bevel: 0.03 });
    cb(v.w + 0.03, 0.08, v.d + 0.02, M.blue, { parent: g, pos: [0, v.h - 0.04, 0], bevel: 0.02 });     // top cap
    cb(v.w + 0.01, 0.1, v.d, M.blue, { parent: g, pos: [0, 0.12, 0], bevel: 0.02 });                   // base band
    // Lit display window: dark frame, glowing back, three shelves of cans.
    cb(0.85, 0.8, 0.03, M.steelDark, { parent: g, pos: [0, 1.32, fz + 0.01], bevel: 0.012 });
    sb(0.79, 0.74, 0.02, M.vendGlow, { parent: g, pos: [0, 1.32, fz + 0.022], shadow: false });
    const canMats = [M.red, M.yellow, M.blue, M.leaf, M.orange, M.steelDark, M.vendWhite, M.red];
    [1.56, 1.33, 1.1].forEach((y, row) => {
      sb(0.79, 0.028, 0.04, M.steelDark, { parent: g, pos: [0, y - 0.095, fz + 0.045] });                  // price rail
      for (let i = 0; i < 8; i++) {
        const x = -0.33 + i * 0.094;
        const tall = (i + row) % 3 === 0;                                                                  // bottles among the cans
        cyl(tall ? 0.022 : 0.032, 0.032, tall ? 0.15 : 0.12, canMats[(i * 3 + row * 2) % 8], { seg: 6, parent: g, pos: [x, y - 0.08 + (tall ? 0.075 : 0.06) + 0.01, fz + 0.05] });
        sb(0.03, 0.014, 0.012, M.led, { parent: g, pos: [x, y - 0.095, fz + 0.068], shadow: false });      // select button
      }
    });
    // Brand band, coin unit, pick-up flap.
    plane(0.56, 0.19, vendBandMat, { parent: g, pos: [-0.13, 0.76, fz + 0.012] });
    cb(0.2, 0.34, 0.03, M.steelDark, { parent: g, pos: [0.3, 0.72, fz + 0.01], bevel: 0.01 });
    sb(0.03, 0.07, 0.012, M.steel, { parent: g, pos: [0.33, 0.82, fz + 0.03] });                           // coin slot
    sb(0.1, 0.02, 0.012, M.led, { parent: g, pos: [0.28, 0.72, fz + 0.03], shadow: false });               // note slot
    cyl(0.022, 0.022, 0.03, M.steel, { seg: 6, parent: g, pos: [0.25, 0.82, fz + 0.03], rot: [Math.PI / 2, 0, 0] });  // return lever
    sb(0.08, 0.06, 0.02, M.black, { parent: g, pos: [0.3, 0.6, fz + 0.03] });                              // change cup
    cb(0.72, 0.26, 0.03, M.steelDark, { parent: g, pos: [0, 0.38, fz + 0.01], bevel: 0.012 });
    sb(0.64, 0.17, 0.02, M.black, { parent: g, pos: [0, 0.39, fz + 0.024], rot: [0.12, 0, 0] });           // flap
    sb(0.5, 0.02, 0.02, M.steel, { parent: g, pos: [0, 0.31, fz + 0.04] });
    // Side sticker and a coin-return notice.
    sb(0.012, 0.2, 0.26, M.yellow, { parent: g, pos: [-v.w / 2 - 0.005, 1.25, 0.05] });
    sb(0.012, 0.1, 0.26, M.red, { parent: g, pos: [-v.w / 2 - 0.006, 1.02, 0.05] });

    // The cat, loafing on the warm top of the machine.
    const cat = group({ parent: g, pos: [0.12, v.h, -0.04], rot: [0, 0.5, 0] });
    ball(0.13, M.cat, { parent: cat, pos: [0, 0.095, 0], scale: [1.55, 0.85, 1.05] });                     // body
    ball(0.075, M.paint, { parent: cat, detail: 0, pos: [0.15, 0.07, 0], scale: [1, 0.9, 1.2] });           // white chest
    ball(0.085, M.cat, { parent: cat, pos: [0.2, 0.2, 0] });                                               // head
    ball(0.04, M.paint, { parent: cat, detail: 0, pos: [0.265, 0.175, 0] });                               // muzzle
    for (const s of [-1, 1]) cone(0.035, 0.075, M.cat, { seg: 4, parent: cat, pos: [0.19, 0.29, s * 0.055], rot: [s * 0.25, 0, 0] });
    for (const s of [-1, 1]) sb(0.012, 0.022, 0.022, M.black, { parent: cat, pos: [0.275, 0.215, s * 0.035] });   // eyes
    tube([[-0.18, 0.05, 0.02], [-0.25, 0.04, 0.1], [-0.16, 0.035, 0.19], [0.0, 0.035, 0.17]], 0.026, M.cat, { parent: cat, seg: 6, radial: 4 });  // tail curled round
  }

  // =====================================================================================
  // 5. The bike: a mint mamachari leaning against the shutter
  // =====================================================================================
  {
    // Built upright in its own space (x forward, wheels on y = 0), then leaned onto the wall.
    const bike = group({ parent: root, name: 'bike', pos: [L.bike.x, 0, L.bike.z + 0.11], rot: [-0.17, 0.04, 0] });
    const R = 0.3, AX = 0.33;   // wheel radius, axle height
    const wheel = parent => {
      mesh(new THREE.TorusGeometry(R, 0.03, 5, 14), M.black, { parent, pos: [0, 0, 0] });
      mesh(new THREE.TorusGeometry(R - 0.035, 0.012, 3, 14), M.steel, { parent });
      for (const a of [0.3, 1.35, 2.4]) sb(2 * R - 0.08, 0.01, 0.01, M.steel, { parent, rot: [0, 0, a] });
      cyl(0.03, 0.03, 0.1, M.steel, { seg: 6, parent, rot: [Math.PI / 2, 0, 0] });
    };
    const guard = (parent, from, arc) => mesh(new THREE.TorusGeometry(R + 0.045, 0.014, 3, 7, arc), M.steel, { parent, rot: [0, 0, from], scale: [1, 1, 3.2] });

    // Rear wheel, mudguard, rack and stand.
    const rear = group({ parent: bike, pos: [-0.55, AX, 0] });
    wheel(rear); guard(rear, 0.25, 2.9);
    sb(0.04, 0.05, 0.03, M.red, { parent: rear, pos: [-(R + 0.06), 0.02, 0] });                             // rear reflector
    cb(0.4, 0.02, 0.15, M.steel, { parent: bike, pos: [-0.62, 0.74, 0], bevel: 0.008 });                   // rack deck
    for (const s of [-1, 1]) {
      rod([-0.55, AX, s * 0.07], [-0.76, 0.73, s * 0.06], 0.009, M.steel, { parent: bike, seg: 4 });
      rod([-0.55, AX, s * 0.07], [-0.5, 0.73, s * 0.06], 0.009, M.steel, { parent: bike, seg: 4 });
      rod([-0.55, AX, s * 0.085], [-0.86, 0.27, s * 0.11], 0.011, M.steel, { parent: bike, seg: 4 });       // folded stand legs
    }
    rod([-0.86, 0.27, -0.11], [-0.86, 0.27, 0.11], 0.011, M.steel, { parent: bike, seg: 4 });

    // Frame: low step-through twin tubes, seat tube, stays.
    const BBk = [-0.1, 0.3, 0], SEAT = [-0.3, 0.8, 0], HEADLO = [0.4, 0.66, 0], HEADHI = [0.345, 0.9, 0];
    rod(BBk, SEAT, 0.022, M.mint, { parent: bike });
    rod(HEADLO, HEADHI, 0.026, M.mint, { parent: bike });
    rod([0.39, 0.7, 0], BBk, 0.022, M.mint, { parent: bike });
    rod([0.37, 0.8, 0], [-0.2, 0.52, 0], 0.018, M.mint, { parent: bike });
    for (const s of [-1, 1]) {
      rod(BBk, [-0.55, AX, s * 0.06], 0.013, M.mint, { parent: bike, seg: 4 });
      rod([-0.28, 0.74, 0], [-0.55, AX, s * 0.06], 0.013, M.mint, { parent: bike, seg: 4 });
    }
    // Saddle on its post.
    rod(SEAT, [-0.33, 0.93, 0], 0.014, M.steel, { parent: bike, seg: 5 });
    cb(0.2, 0.07, 0.2, M.timberDark, { parent: bike, pos: [-0.38, 0.96, 0], bevel: 0.03 });
    cb(0.16, 0.05, 0.1, M.timberDark, { parent: bike, pos: [-0.25, 0.955, 0], bevel: 0.02 });
    for (const s of [-1, 1]) cyl(0.022, 0.022, 0.06, M.steel, { seg: 5, parent: bike, pos: [-0.4, 0.91, s * 0.05], rot: [0, 0, Math.PI / 2] }); // springs
    // Chain guard, chainring, cranks and pedals.
    cb(0.5, 0.11, 0.02, M.mint, { parent: bike, pos: [-0.31, 0.325, 0.075], bevel: 0.008 });
    cyl(0.085, 0.085, 0.022, M.steel, { seg: 8, parent: bike, pos: [-0.1, 0.3, 0.08], rot: [Math.PI / 2, 0, 0] });
    rod([-0.1, 0.3, 0.09], [0.02, 0.2, 0.1], 0.012, M.steel, { parent: bike, seg: 4 });
    rod([-0.1, 0.3, -0.07], [-0.22, 0.4, -0.08], 0.012, M.steel, { parent: bike, seg: 4 });
    cb(0.09, 0.025, 0.09, M.black, { parent: bike, pos: [0.02, 0.2, 0.15], bevel: 0.006 });
    cb(0.09, 0.025, 0.09, M.black, { parent: bike, pos: [-0.22, 0.4, -0.13], bevel: 0.006 });

    // Steering assembly, turned a little toward the wall: fork, front wheel, bars, basket.
    const steer = group({ parent: bike, pos: [0.37, 0.78, 0], rot: [0, 0.38, 0] });
    const front = group({ parent: steer, pos: [0.18, AX - 0.78, 0] });
    wheel(front); guard(front, 0.5, 2.3);
    for (const s of [-1, 1]) rod([0.03, -0.12, s * 0.05], [0.18, AX - 0.78, s * 0.05], 0.013, M.steel, { parent: steer, seg: 4 });
    rod([-0.025, 0.12, 0], [-0.05, 0.27, 0], 0.014, M.steel, { parent: steer, seg: 5 });                   // stem
    rod([-0.05, 0.27, -0.13], [-0.05, 0.27, 0.13], 0.013, M.steel, { parent: steer, seg: 5 });             // bar
    for (const s of [-1, 1]) {
      rod([-0.05, 0.27, s * 0.13], [-0.2, 0.3, s * 0.26], 0.013, M.steel, { parent: steer, seg: 5 });      // swept-back ends
      rod([-0.2, 0.3, s * 0.26], [-0.31, 0.3, s * 0.27], 0.02, M.black, { parent: steer, seg: 5 });        // grips
    }
    cyl(0.03, 0.03, 0.03, M.steel, { seg: 6, parent: steer, pos: [-0.1, 0.3, 0.17] });                      // bell
    // Wire basket (open top) with a folded newspaper in it.
    const bk = group({ parent: steer, pos: [0.21, 0.14, 0] });
    sb(0.26, 0.012, 0.34, M.steelDark, { parent: bk, pos: [0, -0.1, 0] });
    for (const s of [-1, 1]) {
      sb(0.3, 0.22, 0.012, M.steel, { parent: bk, pos: [0.01, 0.01, s * 0.18], rot: [s * 0.1, 0, 0] });
      sb(0.012, 0.22, 0.36, M.steel, { parent: bk, pos: [0.01 + s * 0.15, 0.01, 0], rot: [0, 0, -s * 0.1] });
    }
    for (const s of [-1, 1]) for (const y of [-0.04, 0.05]) { /* darker bands so the sides read as wire mesh */
      sb(0.31, 0.02, 0.004, M.steelDark, { parent: bk, pos: [0.01, y, s * 0.189] });
    }
    cb(0.2, 0.05, 0.26, M.paint, { parent: bk, pos: [0, -0.06, 0.01], rot: [0, 0.2, 0.08], bevel: 0.01 });
    cyl(0.035, 0.03, 0.05, M.steel, { seg: 6, parent: steer, pos: [0.12, -0.05, 0.08], rot: [0, 0, Math.PI / 2] }); // dynamo lamp
  }

  // =====================================================================================
  // 6. Outside stair up to the office door, with landing, posts and handrail
  // =====================================================================================
  {
    const g = group({ parent: root, name: 'stair' });
    const s = L.stair, door = L.office.door, top = L.office.floorY;
    const xi = s.xMin + 0.06, xo = s.xMax - 0.05, xm = (xi + xo) / 2, tw = xo - xi;
    const N = 15, rise = top / N, going = (s.zBottom - s.zTop) / (N - 1);
    // Treads (14 of them; the landing is the 15th step).
    for (let i = 1; i < N; i++) {
      const z = s.zBottom - (i - 0.5) * going;
      sb(tw, 0.035, going + 0.025, M.steel, { parent: g, pos: [xm, i * rise - 0.0175, z] });
      sb(tw, 0.05, 0.02, M.yellow, { parent: g, pos: [xm, i * rise - 0.025, z + going / 2 + 0.012] });   // painted nosing
    }
    // Two stringers under the tread ends.
    const slope = rise / going;
    const sy = z => rise + (s.zBottom - z) * slope - 0.14;   // stringer centre height at z
    for (const x of [xi, xo]) beam([x, sy(s.zBottom + 0.1), s.zBottom + 0.1], [x, sy(s.zTop), s.zTop], 0.05, 0.22, M.rust, { parent: g });
    cb(tw + 0.2, 0.05, 0.34, M.concreteLt, { parent: g, pos: [xm, 0.025, s.zBottom + 0.02], bevel: 0.012 });   // footing pad
    // Landing in front of the office door: deck, edge frame, posts to the ground, cross brace.
    const lz0 = door.zMin, lz1 = door.zMax, lzm = (lz0 + lz1) / 2;
    sb(s.xMax - s.xMin, 0.04, lz1 - lz0, M.steel, { parent: g, pos: [(s.xMin + s.xMax) / 2, top - 0.02, lzm] });
    for (const x of [xi, xo]) sb(0.05, 0.2, lz1 - lz0 + 0.04, M.rust, { parent: g, pos: [x, top - 0.13, lzm] });
    sb(tw, 0.2, 0.05, M.rust, { parent: g, pos: [xm, top - 0.13, lz0] });
    for (const z of [lz0 + 0.03, lz1 - 0.03]) {
      cb(0.07, top - 0.2, 0.07, M.rust, { parent: g, pos: [xo, (top - 0.2) / 2, z], bevel: 0.012 });
      cb(0.16, 0.04, 0.16, M.concreteLt, { parent: g, pos: [xo, 0.02, z], bevel: 0.01 });
    }
    cb(0.07, top - 0.2, 0.07, M.rust, { parent: g, pos: [xi, (top - 0.2) / 2, lz0 + 0.03], bevel: 0.012 });
    rod([xo, 0.25, lz0 + 0.03], [xo, top - 0.3, lz1 - 0.03], 0.016, M.rust, { parent: g, seg: 4 });
    rod([xo, 0.25, lz1 - 0.03], [xo, top - 0.3, lz0 + 0.03], 0.016, M.rust, { parent: g, seg: 4 });
    // Mid-flight posts under both stringers.
    const mz = 0.0;
    for (const x of [xi, xo]) {
      const h = sy(mz) - 0.08;
      cb(0.06, h, 0.06, M.rust, { parent: g, pos: [x, h / 2, mz], bevel: 0.01 });
    }
    // Handrail on the outer side: balusters, top rail and mid rail, carried round the landing.
    const railH = 0.95, rx = xo + 0.01;
    const noseY = z => rise + (s.zBottom - z) * slope;        // line through the tread noses
    const zA = s.zBottom - 0.05, zB = s.zTop;
    for (let k = 0; k <= 5; k++) {
      const z = zA + (zB - zA) * k / 5;
      rod([rx, noseY(z) - 0.2, z], [rx, noseY(z) + railH, z], 0.018, M.rust, { parent: g, seg: 5 });
    }
    for (const h of [railH, railH * 0.5]) {
      rod([rx, noseY(zA) + h, zA], [rx, noseY(zB) + h - 0.2, zB], h === railH ? 0.024 : 0.014, M.rust, { parent: g, seg: 5 });
      rod([rx, top + h, zB], [rx, top + h, lz0], h === railH ? 0.024 : 0.014, M.rust, { parent: g, seg: 5 });
      rod([rx, top + h, lz0], [s.xMin + 0.05, top + h, lz0], h === railH ? 0.024 : 0.014, M.rust, { parent: g, seg: 5 });
    }
    for (const [x, z] of [[rx, lz0], [rx, lzm], [s.xMin + 0.05, lz0]]) rod([x, top - 0.05, z], [x, top + railH, z], 0.018, M.rust, { parent: g, seg: 5 });
  }

  // =====================================================================================
  // 7. Streetlamp: a painted steel column with a swan-neck arm and a big glowing lantern.
  //    The column carries on above the lamp as a slimmer mast for the far end of the wires.
  // =====================================================================================
  const lamp = L.streetlamp, LP = { x: lamp.x, z: lamp.z, h: lamp.poleH };
  {
    const g = group({ parent: root, name: 'streetlamp' });
    const hx = LIGHTS.streetlamp[0], hy = LIGHTS.streetlamp[1];
    const neck = hy + 0.5;                                   // where the column ends and the mast begins
    cb(0.34, 0.1, 0.34, M.concrete, { parent: g, pos: [LP.x, 0.05, LP.z], bevel: 0.02 });
    // Fluted base, collar rings and the column.
    cyl(0.1, 0.13, 0.55, M.lampPost, { seg: 8, parent: g, pos: [LP.x, 0.375, LP.z] });
    cyl(0.125, 0.125, 0.05, M.lampTrim, { seg: 8, parent: g, pos: [LP.x, 0.66, LP.z] });
    cyl(0.062, 0.085, neck - 0.65, M.lampPost, { seg: 8, parent: g, pos: [LP.x, 0.65 + (neck - 0.65) / 2, LP.z] });
    cyl(0.085, 0.085, 0.06, M.lampTrim, { seg: 8, parent: g, pos: [LP.x, neck, LP.z] });
    ball(0.075, M.lampTrim, { detail: 0, parent: g, pos: [LP.x, neck + 0.06, LP.z] });
    // Mast for the wires, slimmer and darker so the lamp reads as the lamp.
    cyl(0.035, 0.045, LP.h - neck, M.steel, { seg: 6, parent: g, pos: [LP.x, neck + (LP.h - neck) / 2, LP.z] });
    cone(0.04, 0.06, M.steel, { seg: 6, parent: g, pos: [LP.x, LP.h + 0.03, LP.z] });
    // Swan-neck arm out to the lantern, with a scroll brace underneath.
    tube([[LP.x, hy + 0.12, LP.z], [LP.x + 0.1, hy + 0.5, LP.z], [LP.x + 0.42, hy + 0.62, LP.z], [hx - 0.06, hy + 0.56, LP.z], [hx, hy + 0.38, LP.z]], 0.032, M.lampPost, { parent: g, seg: 10, radial: 5 });
    rod([LP.x, hy - 0.12, LP.z], [LP.x + 0.36, hy + 0.5, LP.z], 0.014, M.lampTrim, { parent: g, seg: 4 });
    mesh(new THREE.TorusGeometry(0.1, 0.014, 4, 8), M.lampTrim, { parent: g, pos: [LP.x + 0.14, hy + 0.2, LP.z] });
    // Lantern: a cap over a glowing bell of glass, so it shines from above as well as below
    // (its underside is at LIGHTS.streetlamp).
    cyl(0.05, 0.2, 0.09, M.lampPost, { seg: 10, parent: g, pos: [hx, hy + 0.345, LP.z] });
    cyl(0.17, 0.31, 0.27, M.lampGlow, { seg: 10, parent: g, pos: [hx, hy + 0.165, LP.z], shadow: false });
    cyl(0.325, 0.325, 0.03, M.lampTrim, { seg: 10, parent: g, pos: [hx, hy + 0.025, LP.z] });
    ball(0.22, M.lampGlow, { detail: 1, parent: g, pos: [hx, hy + 0.01, LP.z], scale: [1, 0.4, 1], shadow: false });
    // The cone of light under it and its pool on the lane: additive, unlit, no shadows.
    // The pool is a rectangle cut to the lane so no light hangs in the air past the block's edge.
    const beamH = hy - 0.02, cxp = hx + 0.05, czp = LP.z - 0.1, R = 2.3;
    mesh(new THREE.CylinderGeometry(0.24, 1.3, beamH, 20, 1, true), beamMat, { parent: g, pos: [cxp, beamH / 2 + 0.02, czp], shadow: false }).receiveShadow = false;
    const x0 = Math.max(L.base.xMin + 0.03, cxp - R), x1 = cxp + R, z0 = Math.max(0.02, czp - R), z1 = Math.min(L.base.zMax - 0.03, czp + R);
    const pool = new THREE.BufferGeometry();
    const quad = [[x0, z0], [x0, z1], [x1, z1], [x0, z0], [x1, z1], [x1, z0]];
    pool.setAttribute('position', new THREE.Float32BufferAttribute(quad.flatMap(([x, z]) => [x, 0.03, z]), 3));
    pool.setAttribute('normal', new THREE.Float32BufferAttribute(quad.flatMap(() => [0, 1, 0]), 3));
    pool.setAttribute('uv', new THREE.Float32BufferAttribute(quad.flatMap(([x, z]) => [(x - cxp) / (2 * R) + 0.5, (z - czp) / (2 * R) + 0.5]), 2));
    mesh(pool, poolMat, { parent: g, shadow: false }).receiveShadow = false;
    // Small crossarm and insulators for the high lines, a rack for the low ones, a comms bracket.
    sb(0.06, 0.06, 0.9, M.steel, { parent: g, pos: [LP.x, LP.h - 0.2, LP.z] });
    for (const dz of [-0.35, 0, 0.35]) insulator(g, LP.x, LP.h - 0.17, LP.z + dz);
    sb(0.03, 0.44, 0.05, M.steel, { parent: g, pos: [LP.x + 0.06, 4.45, LP.z] });
    for (const y of [4.6, 4.5, 4.4, 4.3]) cyl(0.03, 0.03, 0.05, M.vendWhite, { seg: 6, parent: g, pos: [LP.x + 0.09, y, LP.z] });
    sb(0.05, 0.3, 0.2, M.steel, { parent: g, pos: [LP.x - 0.02, 4.02, LP.z - 0.12] });
    // Control box and a taped-on notice at eye height.
    cb(0.16, 0.26, 0.12, M.shutter, { parent: g, pos: [LP.x + 0.02, 1.7, LP.z + 0.12], bevel: 0.015 });
    cyl(0.088, 0.09, 0.22, M.paint, { seg: 8, parent: g, pos: [LP.x, 1.2, LP.z] });
  }

  // Pin insulator: a stem with two sheds, sitting on top of a crossarm.
  function insulator(parent, x, y, z) {
    cyl(0.022, 0.03, 0.14, M.vendWhite, { seg: 6, parent, pos: [x, y + 0.07, z] });
    cyl(0.055, 0.06, 0.03, M.vendWhite, { seg: 6, parent, pos: [x, y + 0.06, z] });
    cyl(0.045, 0.05, 0.03, M.vendWhite, { seg: 6, parent, pos: [x, y + 0.11, z] });
  }

  // =====================================================================================
  // 8. Utility pole: crossarms, insulators, transformer, hazard band, address plate
  // =====================================================================================
  const P = L.pole;
  const poleR = y => 0.15 - 0.055 * (y / P.h);   // the pole tapers
  // The pole furniture and the wires were modelled for a taller pole; DROP lowers them all so the
  // bundle crosses the facade and the eave, not the office interior, from the allowed camera angles.
  const DROP = 0.7;
  {
    const g0 = group({ parent: root, name: 'pole' });
    const g = group({ parent: g0, pos: [0, -DROP, 0] });
    cyl(poleR(P.h), poleR(0), P.h, M.concreteLt, { seg: 8, parent: g0, pos: [P.x, P.h / 2, P.z] });
    cyl(0.07, poleR(P.h) + 0.01, 0.05, M.concrete, { seg: 8, parent: g0, pos: [P.x, P.h + 0.025, P.z] });
    cyl(0.21, 0.23, 0.05, M.concrete, { seg: 8, parent: g0, pos: [P.x, 0.025, P.z] });
    // Hazard band and address plate facing the lane.
    cyl(poleR(1.5) + 0.008, poleR(0.7) + 0.008, 0.8, hazardMat, { seg: 8, parent: g0, pos: [P.x, 1.1, P.z] });
    plane(0.15, 0.5, addressMat, { parent: g0, pos: [P.x - 0.09, 2.05, P.z + poleR(2) - 0.045], rot: [0, -0.75, 0] });
    sb(0.17, 0.52, 0.015, M.steel, { parent: g0, pos: [P.x - 0.086, 2.05, P.z + poleR(2) - 0.05], rot: [0, -0.75, 0] });
    // Step bolts up the pole.
    for (let i = 0; i < 4; i++) {
      const y = 2.5 + i * 0.36, s = i % 2 ? 1 : -1;
      rod([P.x + s * 0.05, y, P.z], [P.x + s * (poleR(y) + 0.11), y, P.z], 0.012, M.steelDark, { parent: g0, seg: 4 });
    }
    // Top crossarm (offset toward the building) with three pin insulators and braces.
    const cz = P.z - 0.3;
    sb(0.08, 0.08, 1.4, M.steel, { parent: g, pos: [P.x - 0.11, 5.92, cz] });
    for (const dz of [-0.6, 0, 0.6]) insulator(g, P.x - 0.11, 5.96, cz + dz);
    rod([P.x - 0.11, 5.9, cz - 0.5], [P.x - 0.1, 5.5, P.z], 0.012, M.steel, { parent: g, seg: 4 });
    rod([P.x - 0.11, 5.9, cz + 0.62], [P.x - 0.1, 5.5, P.z], 0.012, M.steel, { parent: g, seg: 4 });
    // Low-voltage rack: four spool insulators on the street side.
    sb(0.03, 0.56, 0.06, M.steel, { parent: g, pos: [P.x - 0.13, 5.02, P.z] });
    for (const y of [5.22, 5.09, 4.96, 4.83]) cyl(0.035, 0.035, 0.055, M.vendWhite, { seg: 6, parent: g, pos: [P.x - 0.17, y, P.z] });
    // Communications bracket lower down, with a coil of spare cable.
    sb(0.06, 0.34, 0.26, M.steel, { parent: g, pos: [P.x - 0.11, 4.5, P.z + 0.1] });
    mesh(new THREE.TorusGeometry(0.17, 0.022, 4, 10), M.black, { parent: g, pos: [P.x - 0.02, 4.22, P.z + 0.17], rot: [0.1, 0.5, 0] });
    mesh(new THREE.TorusGeometry(0.15, 0.02, 4, 10), M.black, { parent: g, pos: [P.x - 0.03, 4.2, P.z + 0.2], rot: [-0.08, 0.35, 0.3] });
    // Transformer can on a hanger on the building side.
    const tz = P.z - 0.4, ty = 5.26;
    cyl(0.22, 0.22, 0.6, M.shutter, { seg: 10, parent: g, pos: [P.x, ty, tz] });
    cyl(0.235, 0.235, 0.05, M.steel, { seg: 10, parent: g, pos: [P.x, ty + 0.31, tz] });
    cyl(0.2, 0.16, 0.05, M.steel, { seg: 10, parent: g, pos: [P.x, ty - 0.32, tz] });
    for (const a of [-0.9, -0.3, 0.3, 0.9]) sb(0.025, 0.42, 0.09, M.steel, { parent: g, pos: [P.x - Math.cos(a) * 0.25, ty, tz - Math.sin(a) * 0.25], rot: [0, -a + Math.PI / 2, 0] });   // cooling fins
    sb(0.012, 0.14, 0.12, M.yellow, { parent: g, pos: [P.x + 0.222, ty + 0.05, tz] });                      // warning plate
    for (const dx of [-0.09, 0.09]) {
      cyl(0.02, 0.035, 0.16, M.vendWhite, { seg: 6, parent: g, pos: [P.x + dx, ty + 0.41, tz] });           // bushings
      cyl(0.05, 0.05, 0.025, M.vendWhite, { seg: 6, parent: g, pos: [P.x + dx, ty + 0.4, tz] });
    }
    sb(0.1, 0.08, 0.24, M.steel, { parent: g, pos: [P.x, ty + 0.15, P.z - 0.14] });
    sb(0.1, 0.08, 0.24, M.steel, { parent: g, pos: [P.x, ty - 0.15, P.z - 0.14] });
    // Stay wire down to an anchor by the kerb, with the usual yellow guard.
    const stayTop = [P.x, 5.6 - DROP, P.z - 0.1], stayFoot = [P.x + 0.33, 0.02, 1.75];
    rod(stayFoot, stayTop, 0.011, M.steelDark, { parent: g0, seg: 4 });
    const k = 1.5 / stayTop[1];
    rod([stayFoot[0] + (stayTop[0] - stayFoot[0]) * 0.03, 0.15, stayFoot[2] + (stayTop[2] - stayFoot[2]) * 0.03],
      [stayFoot[0] + (stayTop[0] - stayFoot[0]) * k, stayTop[1] * k, stayFoot[2] + (stayTop[2] - stayFoot[2]) * k], 0.035, M.yellow, { parent: g0, seg: 6 });
    cb(0.16, 0.05, 0.16, M.concrete, { parent: g0, pos: [stayFoot[0], 0.025, stayFoot[2]], bevel: 0.012 });
  }

  // =====================================================================================
  // 9. Overhead wires: the tangle between the pole, the lamp pole and the building
  // =====================================================================================
  {
    const g = group({ parent: root, name: 'wires', pos: [0, -DROP, 0] });
    const U = DROP;   // add to a height that is given in true world metres (the lamp mast, the building)
    const wireMat = M.black, lineMat = M.steelDark;
    // A sagging span from a to b. Returns a function giving the point at t (0..1) along it.
    function span(a, b, sag, r, material, o = {}) {
      const at = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t + (o.sway || 0) * Math.sin(Math.PI * t)];
      const pts = []; const n = o.n ?? 8;
      for (let i = 0; i <= n; i++) pts.push(at(i / n));
      tube(pts, r, material, { parent: g, seg: o.seg ?? 14, radial: 3, shadow: false });
      return at;
    }
    const cz = P.z - 0.3;
    // Three high-voltage lines, crossarm to crossarm.
    [[-0.6, -0.35, 0.4], [0, 0, 0.47], [0.6, 0.35, 0.38]].forEach(([dzR, dzL, sag]) =>
      span([P.x - 0.11, 6.11, cz + dzR], [LP.x, LP.h - 0.02 + U, LP.z + dzL], sag, 0.013, lineMat));
    // Four low-voltage lines, rack to rack; the lowest hangs slack.
    [[5.22, 4.6 + U, 0.3], [5.09, 4.5 + U, 0.34], [4.96, 4.4 + U, 0.3], [4.83, 4.3 + U, 0.43]].forEach(([yR, yL, sag], i) =>
      span([P.x - 0.2, yR, P.z], [LP.x + 0.12, yL, LP.z], sag, 0.014, wireMat, { sway: i === 3 ? 0.12 : 0.02 * i }));
    // Three fat communications cables, lowest of all, with a splice case and a slack loop.
    const comm = [[4.62, 4.12 + U, 0.24, 0.02], [4.52, 4.02 + U, 0.2, 0.024], [4.42, 3.92 + U, 0.27, 0.018]].map(([yR, yL, sag, r], i) =>
      span([P.x - 0.14, yR, P.z + 0.16 + i * 0.03], [LP.x, yL, LP.z - 0.14 - i * 0.03], sag, r, wireMat, { sway: -0.05 * i }));
    const sp = comm[1](0.13);
    cb(0.44, 0.12, 0.13, M.black, { parent: g, pos: [sp[0], sp[1] - 0.08, sp[2]], rot: [0, 0.03, 0.05], bevel: 0.03 });   // splice case
    const lp = comm[2](0.36);
    mesh(new THREE.TorusGeometry(0.15, 0.016, 3, 10), M.black, { parent: g, pos: [lp[0], lp[1] - 0.15, lp[2]], rot: [0, 0.06, 0] });        // slack loop
    const lp2 = comm[0](0.7);
    cb(0.2, 0.09, 0.09, M.steel, { parent: g, pos: [lp2[0], lp2[1] - 0.06, lp2[2]], bevel: 0.02 });                        // small tap box
    // A thin stray line strung between the poles a bit lower and looser than the rest.
    span([P.x - 0.12, 4.74, P.z - 0.1], [LP.x + 0.04, 4.2 + U, LP.z + 0.06], 0.2, 0.011, lineMat, { sway: 0.16 });
    // Service drop (a twisted pair) from the pole down to the bracket by the meter box.
    span([P.x - 0.2, 4.83, P.z], [3.3, 2.71 + U, 0.24], 0.22, 0.013, wireMat);
    span([P.x - 0.2, 4.96, P.z], [3.42, 2.71 + U, 0.24], 0.3, 0.013, wireMat, { sway: 0.05 });
    // Telephone drop from the pole to the same bracket, and one from the lamp pole to the left bracket.
    span([P.x - 0.14, 4.45, P.z + 0.1], [3.36, 2.74 + U, 0.18], 0.32, 0.011, lineMat, { sway: -0.08 });
    span([LP.x, 3.95 + U, LP.z - 0.16], [-3.33, 2.63 + U, 0.27], 0.3, 0.012, wireMat, { sway: 0.05 });
    // Jumpers on the pole: high lines to the transformer bushings, transformer down to the rack.
    tube([[P.x - 0.11, 6.1, cz - 0.6], [P.x - 0.22, 5.95, P.z - 0.75], [P.x - 0.09, 5.76, P.z - 0.4]], 0.01, lineMat, { parent: g, seg: 6, radial: 3, shadow: false });
    tube([[P.x - 0.11, 6.1, cz], [P.x + 0.16, 6.0, P.z - 0.36], [P.x + 0.09, 5.76, P.z - 0.4]], 0.01, lineMat, { parent: g, seg: 6, radial: 3, shadow: false });
    tube([[P.x - 0.2, 5.45, P.z - 0.3], [P.x - 0.34, 5.36, P.z - 0.16], [P.x - 0.2, 5.22, P.z]], 0.012, wireMat, { parent: g, seg: 6, radial: 3, shadow: false });
    // Feed from the lamp pole's rack down into the lamp arm.
    tube([[LP.x + 0.12, 4.3 + U, LP.z], [LP.x + 0.2, 4.2 + U, LP.z + 0.03], [LP.x + 0.07, 4.08 + U, LP.z + 0.02]], 0.01, wireMat, { parent: g, seg: 6, radial: 3, shadow: false });
  }

  // =====================================================================================
  // 10. Street dressing: plants, crates, cone, mirror, weeds, walls and shrubs
  // =====================================================================================
  {
    const g = group({ parent: root, name: 'dressing' });
    const d = L.streetDoor;
    // Pots on the door step, either side of the door.
    pot(d.x - d.w / 2 - 0.02, 0.16, 0.33, 0.085, 0.15, M.terracotta, 'bush', 1.0);
    pot(d.x + d.w / 2 + 0.02, 0.16, 0.34, 0.075, 0.18, M.blue, 'spike', 0.95);
    // Row of mismatched pots under the lattice window, sitting on the gutter.
    pot(0.62, 0.05, 0.27, 0.15, 0.28, M.roofTile, 'tree', 0.95);
    pot(0.24, 0.05, 0.2, 0.09, 0.14, M.terracotta, 'flower', 1.1);
    pot(-0.02, 0.05, 0.27, 0.11, 0.2, M.vendWhite, 'spike', 0.9);
    pot(-1.02, 0.05, 0.21, 0.1, 0.17, M.terracotta, 'bush', 1.1);
    pot(-1.0, 0.0, 0.5, 0.07, 0.11, M.blue, 'flower', 1.0);
    // Styrofoam fish box reused as a planter, with seedlings.
    const sf = group({ parent: g, pos: [-0.45, 0.05, 0.25], rot: [0, 0.07, 0] });
    cb(0.52, 0.2, 0.3, M.vendWhite, { parent: sf, pos: [0, 0.1, 0], bevel: 0.03 });
    sb(0.44, 0.02, 0.22, M.timberDark, { parent: sf, pos: [0, 0.2, 0] });
    sb(0.53, 0.035, 0.31, M.blue, { parent: sf, pos: [0, 0.07, 0] });       // packing tape band
    for (let i = 0; i < 5; i++) {
      ball(0.055, i % 2 ? M.leafLt : M.leaf, { detail: 0, parent: sf, pos: [-0.17 + i * 0.085, 0.25 + (i % 2) * 0.02, (i % 2 ? 0.04 : -0.04)], scale: [1, 0.8, 1] });
    }
    cone(0.03, 0.22, M.leaf, { seg: 4, parent: sf, pos: [0.19, 0.31, 0] });
    // Watering can beside the planter row.
    const wc = group({ parent: g, pos: [-0.72, 0.0, 0.48], rot: [0, 0.8, 0] });
    cyl(0.07, 0.075, 0.15, M.steel, { seg: 7, parent: wc, pos: [0, 0.075, 0] });
    rod([0.06, 0.06, 0], [0.2, 0.17, 0], 0.014, M.steel, { parent: wc, seg: 4 });
    mesh(new THREE.TorusGeometry(0.055, 0.01, 3, 6, Math.PI), M.steel, { parent: wc, pos: [0, 0.15, 0] });

    // Chalk A-board for the coffee shop, standing on the green strip by the step.
    const ab = group({ parent: g, pos: [0.7, 0, 0.64], rot: [0, 0.3, 0] });
    for (const s of [-1, 1]) {
      const leaf = group({ parent: ab, pos: [0, 0, s * 0.13], rot: [s * -0.24, 0, 0] });
      cb(0.42, 0.72, 0.03, M.timber, { parent: leaf, pos: [0, 0.36, 0], bevel: 0.01 });
      sb(0.34, 0.5, 0.012, M.black, { parent: leaf, pos: [0, 0.4, s * 0.012] });
      sb(0.2, 0.025, 0.006, M.paint, { parent: leaf, pos: [-0.03, 0.56, s * 0.02] });       // chalk lines
      sb(0.26, 0.02, 0.006, M.paint, { parent: leaf, pos: [0, 0.46, s * 0.02] });
      sb(0.16, 0.02, 0.006, M.yellow, { parent: leaf, pos: [-0.05, 0.38, s * 0.02] });
      sb(0.22, 0.02, 0.006, M.paint, { parent: leaf, pos: [0.02, 0.3, s * 0.02] });
    }

    // Plastic crates stacked askew at the left end of the shutter.
    const crate = (x, y, z, ry, m) => {
      const c = group({ parent: g, pos: [x, y, z], rot: [0, ry, 0] });
      cb(0.44, 0.26, 0.33, m, { parent: c, pos: [0, 0.13, 0], bevel: 0.02 });
      sb(0.38, 0.02, 0.27, M.black, { parent: c, pos: [0, 0.255, 0] });                      // open top
      for (const s of [-1, 1]) {
        sb(0.14, 0.045, 0.012, M.black, { parent: c, pos: [0, 0.2, s * 0.162] });            // hand holes
        sb(0.36, 0.03, 0.01, M.black, { parent: c, pos: [0, 0.09, s * 0.164] });             // slots
      }
      return c;
    };
    crate(-3.05, 0.0, 0.42, 0.05, M.blue);
    crate(-3.02, 0.262, 0.43, -0.3, M.yellow);
    crate(-3.55, 0.0, 0.5, 0.5, M.blue);

    // Traffic cone by the foot of the pole.
    const tc = group({ parent: g, pos: [3.5, 0, 2.62], rot: [0, 0.3, 0] });
    cb(0.34, 0.035, 0.34, M.orange, { parent: tc, pos: [0, 0.0175, 0], bevel: 0.012 });
    cyl(0.03, 0.125, 0.56, M.orange, { seg: 8, parent: tc, pos: [0, 0.31, 0] });
    cyl(0.062, 0.084, 0.13, M.paint, { seg: 8, parent: tc, pos: [0, 0.35, 0] });
    // A second cone knocked over under the stair.
    const tc2 = group({ parent: g, pos: [4.02, 0.12, 0.62], rot: [0.2, 0.7, Math.PI / 2 - 0.2] });
    cb(0.34, 0.035, 0.34, M.orange, { parent: tc2, pos: [0, 0.0175, 0], bevel: 0.012 });
    cyl(0.03, 0.125, 0.56, M.orange, { seg: 8, parent: tc2, pos: [0, 0.31, 0] });

    // Convex traffic mirror on its orange post at the left corner of the lane.
    {
      const mx = -4.28, mz = 0.42;
      cyl(0.035, 0.04, 2.55, M.orange, { seg: 7, parent: g, pos: [mx, 1.275, mz] });
      cb(0.2, 0.06, 0.2, M.concrete, { parent: g, pos: [mx, 0.03, mz], bevel: 0.012 });
      const head = group({ parent: g, pos: [mx + 0.03, 2.38, mz + 0.06], rot: [0.22, 0.7, 0] });
      cyl(0.3, 0.3, 0.05, M.orange, { seg: 10, parent: head, pos: [0, 0, 0], rot: [Math.PI / 2, 0, 0] });
      cyl(0.255, 0.255, 0.02, M.mirror, { seg: 10, parent: head, pos: [0, 0, 0.03], rot: [Math.PI / 2, 0, 0] });
      ball(0.2, M.mirror, { parent: head, detail: 1, pos: [0, 0, 0.0], scale: [1.2, 1.2, 0.28] });   // the bulge
      sb(0.5, 0.03, 0.16, M.orange, { parent: head, pos: [0, 0.29, 0.05], rot: [0.15, 0, 0] });      // visor
      sb(0.3, 0.1, 0.012, M.paint, { parent: g, pos: [mx, 1.75, mz + 0.045], rot: [0, 0.7, 0] });    // caution plate
    }

    // Weeds in the cracks: along the gutter, at pole feet, in the gravel.
    for (const [x, z, s] of [[-2.4, 0.26, 1], [1.0, 0.44, 0.9], [3.38, 0.9, 1.1], [P.x - 0.24, P.z + 0.12, 1.2], [LP.x + 0.2, LP.z - 0.14, 1], [2.4, 2.4, 0.8], [-0.35, 2.75, 0.8],
      [-4.2, -1.2, 1.3], [-3.75, -3.9, 1.2], [4.2, -4.4, 1.3], [3.7, -3.0, 1], [4.3, 0.3, 1.2], [-3.75, 0.3, 1]]) weed(x, z, s, g);

    // Block wall along the back, returning along the left edge and a short way up the right.
    const b = L.base;
    box(b.xMax - b.xMin - 0.1, 1.1, 0.13, blockMat, { bevel: 0, parent: g, pos: [0, 0.55, b.zMin + 0.1] });
    cb(b.xMax - b.xMin - 0.04, 0.05, 0.2, M.concrete, { parent: g, pos: [0, 1.125, b.zMin + 0.1], bevel: 0.012 });
    // Left wall steps down toward the street in three runs.
    [[-5.3, -3.6, 1.1], [-3.6, -2.2, 0.88], [-2.2, -0.9, 0.66]].forEach(([z0, z1, h]) => {
      box(0.13, h, z1 - z0, blockMat, { bevel: 0, parent: g, pos: [b.xMin + 0.1, h / 2, (z0 + z1) / 2] });
      cb(0.2, 0.05, z1 - z0 + 0.04, M.concrete, { parent: g, pos: [b.xMin + 0.1, h + 0.025, (z0 + z1) / 2], bevel: 0.012 });
    });
    cb(0.18, 0.8, 0.18, M.concreteLt, { parent: g, pos: [b.xMin + 0.1, 0.4, -0.82], bevel: 0.02 });       // end pier
    box(0.13, 1.1, 1.3, blockMat, { bevel: 0, parent: g, pos: [b.xMax - 0.1, 0.55, b.zMin + 0.7] });
    cb(0.2, 0.05, 1.34, M.concrete, { parent: g, pos: [b.xMax - 0.1, 1.125, b.zMin + 0.7], bevel: 0.012 });

    // Shrubs in the side strips, low enough to stay clear of the office window.
    const shrub = (x, z, s) => {
      ball(0.36 * s, M.leafDark, { parent: g, pos: [x, 0.3 * s, z], scale: [1.1, 0.85, 1] });
      ball(0.27 * s, M.leaf, { parent: g, pos: [x + 0.2 * s, 0.5 * s, z + 0.15 * s] });
      ball(0.22 * s, M.leafLt, { parent: g, detail: 0, pos: [x - 0.18 * s, 0.52 * s, z - 0.1 * s] });
    };
    shrub(-4.05, -4.4, 1.15); shrub(-4.1, -2.3, 0.9); shrub(4.05, -4.55, 1.0);
    // Stepping stones through the left gravel strip.
    for (let i = 0; i < 4; i++) cb(0.4, 0.04, 0.34, M.concreteLt, { parent: g, pos: [-3.95 + (i % 2) * 0.08, 0.04, -0.6 - i * 0.62], rot: [0, rr(-0.2, 0.2), 0], bevel: 0.015 });
    // A forgotten umbrella hooked on the stair-side wall rail and a milk-crate seat under the stair.
    crate(3.92, 0.0, -0.75, 0.25, M.yellow);
  }

  return root;
}
