// Shared layout: the single source of truth for where things are.
// Units are metres. +x is right, +y is up, +z points at the viewer (the street side).
// The lane surface is y = 0. The office floor surface is y = L.office.floorY.

const floorY = 3.0;

// A desk is described by its centre on the office floor and a rotation about Y.
// In desk-local space (rotY = 0) the desktop is 1.5 wide (x) by 0.75 deep (z), its top is
// 0.74 above the floor, and the person sits on the +z side facing -z.
function desk(id, x, z, rotY) {
  return { id, x, z, rotY, w: 1.5, d: 0.75, topH: 0.74 };
}

export const L = {
  // The floating block everything sits on. Its top is y = 0, it goes down to y = -depth.
  base: { xMin: -4.6, xMax: 4.6, zMin: -5.4, zMax: 3.4, depth: 1.4 },

  // The building. street.js owns everything below y = slabBottom (the ground storey shell).
  // office.js owns the slab and everything above it.
  building: { xMin: -3.5, xMax: 3.5, zMin: -5.0, zMax: 0.0, wallT: 0.18 },
  office: {
    floorY,                // top of the office floor
    slabBottom: floorY - 0.22,
    wallH: 2.6,            // full wall height above the floor (back wall and left wall)
    cutH: 0.32,            // height of the cut-away front wall and the front of the right wall
    // Big window in the left wall (x = building.xMin), heights measured from the floor.
    window: { zMin: -4.3, zMax: -1.1, sill: 0.75, top: 2.3 },
    // Task board on the inside of the back wall (z = building.zMin), centre and size.
    board: { x: -0.9, y: floorY + 1.55, w: 3.0, h: 1.5 },
    // Doorway in the right wall where the outside stair arrives.
    door: { zMin: -2.2, zMax: -1.3, h: 2.05 },
  },

  desks: {
    wout: desk('wout', 2.2, -3.55, Math.PI),          // manager, faces the viewer, back to the back wall
    jess: desk('jess', -2.75, -2.7, Math.PI / 2),     // against the big window, she faces the window
    enow: desk('enow', 0.35, -1.35, Math.PI - 0.4),   // middle of the room, faces the viewer at an angle
  },
  // Desk-local offsets (x, height above floor, z) shared by office.js, characters.js and lighting.js.
  seat: { x: 0, h: 0.46, z: 0.62 },        // centre of the chair seat surface
  lampHead: { x: -0.55, h: 1.22, z: -0.18 }, // the glowing bulb of the desk lamp

  // Water cooler against the back wall, between the task board and Wout's desk. Its front faces +z.
  cooler: { x: 0.87, z: -4.62, w: 0.34, d: 0.34, tapH: 0.93 },

  // Where people stand when they are not at a desk: floor position and rotation about Y.
  // A person's front is their local +z, so faceY = 0 faces the viewer (+z).
  // Every spot is also a node of L.nav with the same name.
  spots: {
    cooler: { x: 0.77, z: -4.08, faceY: Math.PI },      // at the taps (a little to the left: the right hand fills the cup)
    coolerLeft: { x: -0.05, z: -3.62, faceY: 1.1 },       // two places to stand around it for a chat
    coolerRight: { x: 0.75, z: -3.1, faceY: 3.0 },
    board: { x: -1.0, z: -3.65, faceY: 3.05 },         // looking at the task board
    window: { x: -2.5, z: -3.95, faceY: -1.35 },        // looking out of the big window
    // On the rug; middle and middle2 face each other, 0.9 apart. Both are kept about a metre
    // clear of where Enow and Jess stand to get in and out of their chairs ('side:<desk>'), so
    // nobody gets up into a conversation, and 0.8 from the way along the back (coolerLeft to board).
    middle: { x: -1.45, z: -2.72, faceY: 1.72 },
    middle2: { x: -0.6, z: -2.85, faceY: -1.42 },
  },
  // How far to the sitter's right of the seat centre a person stands to sit down or get up.
  seatSide: 0.56,
  // Free-floor way points. nodes: name -> { x, z }; edges: pairs that can be walked in a straight
  // line without touching furniture. Filled in below: every spot, every seat ('seat:<desk>') and
  // the standing place beside each chair ('side:<desk>') are nodes. A seat connects only to its side.
  nav: {
    // w0: between the bench and Jess's desk. w1, w2: the way round the corner of Wout's desk.
    nodes: { w0: { x: -1.9, z: -3.8 }, w1: { x: 1.2, z: -3.5 }, w2: { x: 1.3, z: -4.05 } },
    edges: [
      ['side:wout', 'w2'], ['w2', 'cooler'], ['w2', 'w1'],
      ['w1', 'cooler'], ['w1', 'coolerLeft'], ['w1', 'coolerRight'], ['w1', 'middle2'], ['w1', 'side:enow'],
      ['cooler', 'coolerLeft'], ['cooler', 'coolerRight'], ['coolerLeft', 'coolerRight'],
      ['coolerLeft', 'board'], ['coolerLeft', 'middle2'], ['coolerLeft', 'side:enow'],
      ['coolerRight', 'middle2'], ['coolerRight', 'side:enow'],
      ['board', 'middle'], ['board', 'middle2'], ['board', 'w0'], ['board', 'side:jess'],
      ['w0', 'window'], ['w0', 'side:jess'], ['w0', 'middle'],
      ['middle', 'middle2'], ['middle', 'side:jess'], ['middle2', 'side:enow'],
    ],
  },

  // Street.
  lane: { zMin: 0.0, zMax: 3.4 },
  streetDoor: { x: 1.55, w: 1.0, h: 2.1 },       // ground-floor door in the facade (z = 0)
  vending: { x: 2.75, z: 0.45, w: 0.95, d: 0.7, h: 1.85 },
  bike: { x: -1.7, z: 0.4 },
  // The lamp head hangs at (x + armX, h - 0.15, z); the pole carries on up to poleH to hold the wires.
  streetlamp: { x: -4.0, z: 2.75, h: 3.7, armX: 0.85, poleH: 5.0 },
  pole: { x: 4.15, z: 2.95, h: 5.7 },                     // utility pole carrying the power lines
  floorLamp: { x: -3.02, z: -1.25, h: 1.5 },              // office floor lamp: floor position, height of the bulb
  // Outside stair on the right of the building, from the lane up to office.door.
  stair: { xMin: 3.5, xMax: 4.45, zBottom: 1.2, zTop: -1.3 },
};

// Convert a desk-local offset (lx, height above office floor, lz) to a world position [x, y, z].
export function deskToWorld(d, lx, h, lz) {
  const c = Math.cos(d.rotY), s = Math.sin(d.rotY);
  return [d.x + lx * c + lz * s, floorY + h, d.z - lx * s + lz * c];
}

// Complete the way point graph from the spots and the desks.
for (const [name, s] of Object.entries(L.spots)) L.nav.nodes[name] = { x: s.x, z: s.z };
for (const d of Object.values(L.desks)) {
  const seat = deskToWorld(d, L.seat.x, 0, L.seat.z), side = deskToWorld(d, L.seat.x + L.seatSide, 0, L.seat.z);
  L.nav.nodes[`seat:${d.id}`] = { x: seat[0], z: seat[2] };
  L.nav.nodes[`side:${d.id}`] = { x: side[0], z: side[2] };
  L.nav.edges.push([`seat:${d.id}`, `side:${d.id}`]);
}

// World positions of the practical light sources. lighting.js puts real lights here;
// office.js and street.js put the matching glowing bulbs here.
export const LIGHTS = {
  deskLamps: Object.values(L.desks).map(d => deskToWorld(d, L.lampHead.x, L.lampHead.h, L.lampHead.z)),
  vending: [L.vending.x, 1.15, L.vending.z + L.vending.d / 2 + 0.35],
  streetlamp: [L.streetlamp.x + L.streetlamp.armX, L.streetlamp.h - 0.15, L.streetlamp.z],
  floorLamp: [L.floorLamp.x, floorY + L.floorLamp.h, L.floorLamp.z],
  // Bulkhead lamp outside, beside the office door at the top of the stair.
  doorLamp: [L.building.xMax + 0.1, floorY + 1.9, L.office.door.zMin - 0.22],
};
