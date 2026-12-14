// Detailed box truck in the classic model's frame and footprint:
// x across (±1.23 m), y up (3.73 m), z along with the cab at +z (z -4.0 .. 4.16).
// The analytic sightline uses the same footprint, so only the look changes.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export function buildTruck(atmosphere) {
  const srgb = h => new THREE.Color().setHex(h, THREE.SRGBColorSpace);
  const M = {
    paint: new THREE.MeshPhysicalMaterial({ color: srgb(0x2c5b7a), roughness: 0.32, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 }),
    box: new THREE.MeshPhysicalMaterial({ color: srgb(0xdfe4e8), roughness: 0.42, metalness: 0.05, clearcoat: 0.4, clearcoatRoughness: 0.25 }),
    rib: new THREE.MeshStandardMaterial({ color: srgb(0xb9c1c8), roughness: 0.35, metalness: 0.6 }),
    stripe: new THREE.MeshStandardMaterial({ color: srgb(0x2c5b7a), roughness: 0.4 }),
    chrome: new THREE.MeshStandardMaterial({ color: srgb(0xd0d4d8), roughness: 0.12, metalness: 1 }),
    dark: new THREE.MeshStandardMaterial({ color: srgb(0x15181c), roughness: 0.6, metalness: 0.3 }),
    rubber: new THREE.MeshStandardMaterial({ color: srgb(0x111214), roughness: 0.88 }),
    rim: new THREE.MeshStandardMaterial({ color: srgb(0x9aa2a8), roughness: 0.25, metalness: 0.9 }),
    glass: new THREE.MeshPhysicalMaterial({ color: srgb(0x0b1016), roughness: 0.03, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02 }),
    head: new THREE.MeshStandardMaterial({ color: 0x000000, emissive: srgb(0xfff1d8), emissiveIntensity: 6 }),
    tail: new THREE.MeshStandardMaterial({ color: 0x220000, emissive: srgb(0xff1a08), emissiveIntensity: 5 }),
    amber: new THREE.MeshStandardMaterial({ color: 0x221100, emissive: srgb(0xff8a14), emissiveIntensity: 5 })
  };
  for (const [k, m] of Object.entries(M)) atmosphere(m, "truck-" + k);
  const g = new THREE.Group();
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.castShadow = true; m.receiveShadow = true; g.add(m); return m;
  };
  const box = (w, h, d, mat, x, y, z, r = 0) => add(r ? new RoundedBoxGeometry(w, h, d, 3, r) : new THREE.BoxGeometry(w, h, d), mat, x, y, z);

  // Chassis and underride guards.
  box(1.0, 0.22, 7.9, M.dark, 0, 0.56, 0);
  box(2.3, 0.14, 0.12, M.dark, 0, 0.5, -4.05);
  for (const s of [-1, 1]) box(0.05, 0.28, 3.0, M.dark, s * 1.15, 0.62, -0.3);

  // Cargo box with ribs, stripe, rear doors and marker lights.
  box(2.46, 2.95, 6.05, M.box, 0, 2.18, -0.98, 0.06);
  for (const s of [-1, 1]) {
    for (let z = -3.75; z < 1.9; z += 0.62) box(0.03, 2.8, 0.07, M.rib, s * 1.245, 2.18, z);
    box(0.02, 0.32, 5.9, M.stripe, s * 1.252, 1.15, -0.98);
    box(0.02, 0.06, 5.9, M.rib, s * 1.252, 3.6, -0.98);
    // Side markers.
    for (const z of [-3.6, -1.2, 1.4]) box(0.03, 0.08, 0.14, M.amber, s * 1.26, 0.9, z);
    // Fuel tank and step.
    add(new THREE.CylinderGeometry(0.27, 0.27, 0.95, 20), M.chrome, s * 0.95, 0.95, 1.0, Math.PI / 2, 0, 0);
    box(0.32, 0.05, 0.4, M.chrome, s * 1.08, 0.55, 2.7);
    // Mudflaps.
    box(0.4, 0.5, 0.02, M.dark, s * 0.95, 0.45, -3.45);
  }
  box(2.4, 2.85, 0.03, M.rib, 0, 2.18, -4.02);
  box(0.03, 2.8, 0.03, M.dark, 0, 2.18, -4.04);                   // door seam
  for (const s of [-1, 1]) {
    for (const y of [1.0, 1.9, 2.8]) box(0.1, 0.14, 0.04, M.chrome, s * 1.12, y, -4.05);   // hinges
    box(0.04, 2.3, 0.05, M.chrome, s * 0.28, 2.1, -4.06);                                 // lock bars
    box(0.32, 0.14, 0.04, M.tail, s * 0.98, 0.66, -4.08);                                  // tail lamps
    box(0.12, 0.12, 0.04, M.amber, s * 0.72, 0.66, -4.08);
  }
  for (const x of [-0.9, -0.3, 0.3, 0.9]) box(0.14, 0.07, 0.1, M.amber, x, 3.68, 2.0);
  box(0.5, 0.14, 0.02, M.rib, 0, 0.7, -4.12);                    // plate

  // Cab: rounded body, raked windshield, grille, lamps, bumper, mirrors.
  box(2.42, 1.55, 1.9, M.paint, 0, 1.33, 3.05, 0.12);
  box(2.36, 0.95, 1.55, M.paint, 0, 2.5, 2.86, 0.18);
  box(2.2, 0.45, 1.3, M.paint, 0, 3.15, 2.62, 0.16);             // fairing
  add(new THREE.PlaneGeometry(2.1, 0.82), M.glass, 0, 2.55, 3.62, -0.18, 0, 0);
  for (const s of [-1, 1]) {
    add(new THREE.PlaneGeometry(0.9, 0.62), M.glass, s * 1.19, 2.6, 2.95, 0, s * Math.PI / 2, 0);
    // Mirror arm and head.
    box(0.35, 0.04, 0.04, M.dark, s * 1.38, 2.35, 3.55);
    box(0.08, 0.5, 0.22, M.dark, s * 1.57, 2.3, 3.55, 0.03);
    box(0.4, 0.16, 0.06, M.head, s * 0.82, 0.98, 4.03);            // headlamps
    box(0.14, 0.1, 0.05, M.amber, s * 1.08, 0.98, 4.02);
  }
  box(1.5, 0.82, 0.06, M.dark, 0, 1.33, 4.0);                     // grille
  for (let y = 1.0; y < 1.7; y += 0.13) box(1.46, 0.03, 0.04, M.chrome, 0, y, 4.04);
  box(2.44, 0.3, 0.22, M.chrome, 0, 0.5, 4.06, 0.06);             // bumper

  // Wheels: steer axle up front, dual tandem at the rear.
  const tire = new THREE.CylinderGeometry(0.5, 0.5, 0.3, 28), rimG = new THREE.CylinderGeometry(0.29, 0.29, 0.32, 20), hub = new THREE.CylinderGeometry(0.1, 0.1, 0.34, 10);
  for (const z of [-2.9, -1.9, 3.1]) for (const s of [-1, 1]) {
    const duals = z < 0 ? [0.95, 0.62] : [1.0];
    for (const x of duals) {
      add(tire, M.rubber, s * x, 0.5, z, 0, 0, Math.PI / 2);
      if (x === duals[0]) { add(rimG, M.rim, s * x, 0.5, z, 0, 0, Math.PI / 2); add(hub, M.chrome, s * (x + 0.01), 0.5, z, 0, 0, Math.PI / 2); }
    }
  }
  g.traverse(o => { o.matrixAutoUpdate = false; o.updateMatrix(); });
  return g;
}
