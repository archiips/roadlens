// Modelled street lamps and traffic signals that replace the classic box
// versions (tagged w = -7 in city-world.js). Each kind is one instanced,
// vertex-coloured mesh, so the whole city's furniture costs a few draws.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const srgb = h => new THREE.Color(h).convertSRGBToLinear();

// Merge [geometry, colour] parts into one geometry with a per-vertex colour.
function bake(parts) {
  return mergeGeometries(parts.map(([geo, hex]) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal") g.deleteAttribute(k);
    const c = srgb(hex), n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return g;
  }));
}
const cyl = (r0, r1, h, seg, x, y, z) => new THREE.CylinderGeometry(r0, r1, h, seg).translate(x, y + h / 2, z);

// Lamp in local space: pole at the origin, arm reaching +x by 1.8 m.
function lampGeometry() {
  const POLE = 0x2b3036, DARK = 0x1a1d21;
  const arm = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0, 6.75, 0), new THREE.Vector3(0.15, 7.35, 0), new THREE.Vector3(1.75, 7.25, 0)), 12, 0.05, 6);
  const body = bake([
    [cyl(0.2, 0.22, 0.55, 12, 0, 0.15, 0), DARK],                       // cast base
    [cyl(0.075, 0.105, 6.65, 12, 0, 0.7, 0), POLE],                     // tapered pole
    [cyl(0.12, 0.12, 0.08, 12, 0, 0.7, 0), DARK],                       // collar
    [arm, POLE],
    [new RoundedBoxGeometry(0.78, 0.14, 0.34, 2, 0.05).translate(1.95, 7.2, 0), DARK]   // luminaire housing
  ]);
  const lens = new THREE.BoxGeometry(0.62, 0.02, 0.24).translate(1.97, 7.12, 0);
  return { body, lens };
}

// Signal for the (sx, sz) = (1, 1) corner: post at the origin, mast arms to
// -x and -z, heads facing +z (arm along x) and +x (arm along z).
function signalGeometry() {
  const POLE = 0x2a2f35, HOUSING = 0x16181b, LENS = 0x07090b, PLATE = 0x111316;
  const parts = [
    [cyl(0.2, 0.24, 0.5, 12, 0, 0.15, 0), HOUSING],
    [cyl(0.1, 0.13, 6.05, 12, 0, 0.15, 0), POLE],
    [cyl(0.13, 0.13, 0.12, 12, 0, 6.1, 0), HOUSING],
    [new THREE.CylinderGeometry(0.065, 0.085, 6.1, 8).rotateZ(Math.PI / 2).translate(-3.05, 6.0, 0), POLE],
    [new THREE.CylinderGeometry(0.065, 0.085, 6.1, 8).rotateX(Math.PI / 2).translate(0, 6.0, -3.05), POLE],
    // pedestrian head on the post
    [new RoundedBoxGeometry(0.34, 0.5, 0.3, 2, 0.04).translate(0.2, 2.72, 0), HOUSING]
  ];
  // A head: housing, backplate, three lenses with visors. `face` is the unit
  // direction the lenses look along (x or z), `at` the head centre.
  const head = (at, face) => {
    const alongX = face[0] !== 0, s = alongX ? face[0] : face[2];
    const g = [];
    g.push([new RoundedBoxGeometry(alongX ? 0.32 : 0.4, 1.12, alongX ? 0.4 : 0.32, 2, 0.05).translate(at[0], 5.45, at[2]), HOUSING]);
    g.push([new THREE.BoxGeometry(alongX ? 0.04 : 0.62, 1.4, alongX ? 0.62 : 0.04).translate(at[0] - face[0] * 0.18, 5.45, at[2] - face[2] * 0.18), PLATE]);
    for (const y of [5.75, 5.48, 5.2]) {
      const lens = new THREE.CylinderGeometry(0.11, 0.11, 0.03, 14);
      if (alongX) lens.rotateZ(Math.PI / 2); else lens.rotateX(Math.PI / 2);
      g.push([lens.translate(at[0] + face[0] * 0.17, y, at[2] + face[2] * 0.17), LENS]);
      const visor = new THREE.CylinderGeometry(0.135, 0.135, 0.2, 12, 1, true, 0, Math.PI);
      if (alongX) visor.rotateZ(Math.PI / 2).rotateX(s > 0 ? 0 : Math.PI); else visor.rotateX(Math.PI / 2).rotateZ(Math.PI / 2 * (s > 0 ? 1 : -1)).rotateZ(-Math.PI / 2);
      g.push([visor.translate(at[0] + face[0] * 0.27, y + 0.02, at[2] + face[2] * 0.27), HOUSING]);
    }
    return g;
  };
  parts.push(...head([-6, 0, 0], [0, 0, 1]), ...head([0, 0, -6], [1, 0, 0]));
  return bake(parts);
}

export function buildStreetFurniture(scene, data, atmosphere) {
  const out = { lensMat: null, meshes: [] };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.55 });
  atmosphere(mat, "street");
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const lamps = data.lamps || [], posts = data.signalPosts || [];
  if (lamps.length) {
    const { body, lens } = lampGeometry(), n = lamps.length / 4;
    const lensMat = new THREE.MeshStandardMaterial({ color: srgb(0xfff1d6), emissive: srgb(0xffc27a), emissiveIntensity: 0, roughness: 0.3 });
    atmosphere(lensMat, "lamp-lens");
    const a = new THREE.InstancedMesh(body, mat, n), b = new THREE.InstancedMesh(lens, lensMat, n);
    for (let i = 0; i < n; i++) {
      const [x, z, dx, dz] = lamps.slice(i * 4, i * 4 + 4);
      q.setFromAxisAngle(up, Math.atan2(-dz, dx)); p.set(x, 0, z); m4.compose(p, q, one);
      a.setMatrixAt(i, m4); b.setMatrixAt(i, m4);
    }
    a.castShadow = true; a.receiveShadow = true; b.castShadow = false;
    for (const m of [a, b]) { m.computeBoundingSphere(); scene.add(m); out.meshes.push(m); }
    out.lensMat = lensMat;
  }
  if (posts.length) {
    const geo = signalGeometry(), n = posts.length / 4;
    const s = new THREE.InstancedMesh(geo, mat, n);
    for (let i = 0; i < n; i++) {
      const [x, z, sx] = posts.slice(i * 4, i * 4 + 4);
      q.setFromAxisAngle(up, sx > 0 ? 0 : Math.PI); p.set(x, 0, z); m4.compose(p, q, one);
      s.setMatrixAt(i, m4);
    }
    s.castShadow = true; s.receiveShadow = true; s.computeBoundingSphere(); scene.add(s); out.meshes.push(s);
  }
  return out;
}
