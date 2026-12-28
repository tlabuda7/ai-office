// Fixed dusk lighting for step 1. Step 5 replaces this with time of day and weather.
// All real lights live here so the count stays phone-friendly; models only use glowing materials.

import * as THREE from '../vendor/three/build/three.module.min.js';
import { L, LIGHTS } from './layout.js';

export function buildLighting(scene) {
  const rig = new THREE.Group();
  rig.name = 'lighting';

  // Sky and ground bounce: cool from above, warm from the street below.
  rig.add(new THREE.HemisphereLight(0x8f9be0, 0x4a3038, 1.15));

  // The last of the daylight, low and from the viewer's left, casting the only shadows.
  const sun = new THREE.DirectionalLight(0xffa987, 1.5);
  sun.position.set(-9, 9, 10);
  sun.target.position.set(0, 1.5, -1.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1536, 1536);
  const c = sun.shadow.camera;
  c.left = -8; c.right = 8; c.top = 8; c.bottom = -8; c.near = 1; c.far = 40;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  rig.add(sun, sun.target);

  // Cool fill from the opposite side so shadowed faces keep their colour.
  const fill = new THREE.DirectionalLight(0x6f7fd8, 0.55);
  fill.position.set(8, 6, 4);
  rig.add(fill);

  // Desk lamps: warm pools on each desk.
  for (const p of LIGHTS.deskLamps) {
    const lamp = new THREE.PointLight(0xffc27a, 5.5, 4.2, 1.6);
    lamp.position.set(p[0], p[1] - 0.08, p[2]);
    rig.add(lamp);
  }

  // A soft warm glow for the whole room, as if from a ceiling light that was cut away.
  const room = new THREE.PointLight(0xffd9a8, 9, 9, 1.5);
  room.position.set(0, L.office.floorY + 2.5, -2.4);
  rig.add(room);

  // Floor lamp by the window: a second, softer warm source low in the room.
  const floorLamp = new THREE.PointLight(0xffb96a, 3.2, 4, 1.7);
  floorLamp.position.set(LIGHTS.floorLamp[0] + 0.15, LIGHTS.floorLamp[1] - 0.25, LIGHTS.floorLamp[2]);
  rig.add(floorLamp);

  // Vending machine: cold white spill onto the lane.
  const vend = new THREE.PointLight(0xbfe6ff, 9, 4.8, 1.7);
  vend.position.set(...LIGHTS.vending);
  rig.add(vend);

  // Streetlamp: a warm cone on the pavement (street.js draws the visible beam to match).
  const street = new THREE.SpotLight(0xffc67a, 95, 9, 0.62, 0.6, 1.4);
  street.position.set(...LIGHTS.streetlamp);
  street.target.position.set(LIGHTS.streetlamp[0] + 0.05, 0, LIGHTS.streetlamp[2] - 0.1);
  rig.add(street, street.target);

  // Bulkhead lamp by the office door: a small warm pool on the landing and the right wall.
  const door = new THREE.PointLight(0xffc27a, 4.5, 3.6, 1.6);
  door.position.set(LIGHTS.doorLamp[0] + 0.35, LIGHTS.doorLamp[1], LIGHTS.doorLamp[2]);
  rig.add(door);

  scene.add(rig);
  return rig;
}
