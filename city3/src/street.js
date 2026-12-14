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

// ---- sidewalk clutter --------------------------------------------------
// Local frame for every piece: +x points at the road, z runs along the kerb.
function hydrantGeometry() {
  const R = 0xa8231b, CAP = 0x8f1d17, BOLT = 0x6d6f72;
  return bake([
    [cyl(0.17, 0.17, 0.06, 10, 0, 0, 0), BOLT],
    [cyl(0.12, 0.13, 0.5, 12, 0, 0.06, 0), R],
    [cyl(0.15, 0.15, 0.05, 12, 0, 0.5, 0), CAP],
    [new THREE.SphereGeometry(0.12, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.55, 0), CAP],
    [cyl(0.025, 0.025, 0.05, 6, 0, 0.67, 0), BOLT],
    [new THREE.CylinderGeometry(0.05, 0.05, 0.12, 8).rotateZ(Math.PI / 2).translate(0.14, 0.38, 0), R],
    [new THREE.CylinderGeometry(0.04, 0.04, 0.1, 8).rotateX(Math.PI / 2).translate(0, 0.38, 0.13), R],
    [new THREE.CylinderGeometry(0.04, 0.04, 0.1, 8).rotateX(Math.PI / 2).translate(0, 0.38, -0.13), R]
  ]);
}
function binGeometry() {
  const BODY = 0x1f2a24, RIM = 0x3a3f3c;
  return bake([
    [cyl(0.27, 0.25, 0.86, 14, 0, 0.02, 0), BODY],
    [cyl(0.3, 0.3, 0.06, 14, 0, 0.86, 0), RIM],
    [cyl(0.22, 0.29, 0.1, 14, 0, 0.92, 0), RIM],
    [new THREE.BoxGeometry(0.03, 0.08, 0.2).translate(0.26, 0.75, 0), 0x0d0f0e]   // slot
  ]);
}
function bollardGeometry() {
  return bake([
    [cyl(0.09, 0.1, 0.86, 10, 0, 0, 0), 0x22262a],
    [new THREE.SphereGeometry(0.09, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.86, 0), 0x22262a],
    [cyl(0.095, 0.095, 0.07, 10, 0, 0.66, 0), 0xc9ccc6]
  ]);
}
function benchGeometry() {
  const WOOD = 0x6b4a30, IRON = 0x1b1d1f, parts = [];
  for (let i = 0; i < 4; i++) parts.push([new THREE.BoxGeometry(0.09, 0.035, 1.8).translate(-0.02 - i * 0.1, 0.45, 0), WOOD]);   // seat
  for (let i = 0; i < 3; i++) parts.push([new THREE.BoxGeometry(0.025, 0.09, 1.8).rotateZ(-0.2).translate(-0.4 - i * 0.025, 0.6 + i * 0.12, 0), WOOD]);   // back
  for (const z of [-0.75, 0.75]) {
    parts.push([new THREE.BoxGeometry(0.42, 0.04, 0.05).translate(-0.18, 0.42, z), IRON]);
    parts.push([new THREE.BoxGeometry(0.05, 0.44, 0.05).translate(0.0, 0.22, z), IRON]);
    parts.push([new THREE.BoxGeometry(0.05, 0.86, 0.05).rotateZ(-0.12).translate(-0.4, 0.43, z), IRON]);
    parts.push([new THREE.BoxGeometry(0.4, 0.04, 0.05).translate(-0.2, 0.66, z), IRON]);   // armrest
  }
  return bake(parts);
}
function signGeometry() {
  return bake([
    [cyl(0.03, 0.03, 2.5, 8, 0, 0, 0), 0x8d9296],
    [new THREE.BoxGeometry(0.02, 0.6, 0.46).translate(0.05, 2.15, 0), 0xf2f2ee],
    [new THREE.BoxGeometry(0.024, 0.5, 0.38).translate(0.05, 2.17, 0), 0x1d4fa8],
    [new THREE.BoxGeometry(0.026, 0.28, 0.05).translate(0.05, 2.2, -0.05), 0xf2f2ee],   // "P" stem
    [new THREE.BoxGeometry(0.026, 0.06, 0.12).translate(0.05, 2.31, 0.01), 0xf2f2ee],
    [new THREE.BoxGeometry(0.026, 0.06, 0.12).translate(0.05, 2.19, 0.01), 0xf2f2ee],
    [new THREE.BoxGeometry(0.026, 0.12, 0.04).translate(0.05, 2.25, 0.07), 0xf2f2ee]
  ]);
}
function shelterGeometry() {
  const FRAME = 0x2c3136, ROOF = 0x3b4248, SEAT = 0x9aa0a4, parts = [];
  for (const z of [-1.9, 1.9]) for (const x of [-0.65, 0.55]) parts.push([new THREE.BoxGeometry(0.07, 2.4, 0.07).translate(x, 1.2, z), FRAME]);
  parts.push([new THREE.BoxGeometry(1.6, 0.1, 4.1).rotateZ(0.04).translate(-0.05, 2.45, 0), ROOF]);
  parts.push([new THREE.BoxGeometry(1.65, 0.04, 4.15).translate(-0.05, 2.39, 0), 0x16191c]);
  parts.push([new THREE.BoxGeometry(0.06, 0.06, 3.8).translate(-0.65, 0.1, 0), FRAME]);
  parts.push([new THREE.BoxGeometry(0.06, 0.06, 3.8).translate(-0.65, 2.3, 0), FRAME]);
  parts.push([new THREE.BoxGeometry(0.35, 0.04, 2.2).translate(-0.45, 0.48, -0.6), SEAT]);
  for (const z of [-1.5, 0.3]) parts.push([new THREE.BoxGeometry(0.05, 0.46, 0.05).translate(-0.45, 0.23, z), FRAME]);
  parts.push([new THREE.BoxGeometry(0.16, 1.85, 1.3).translate(-0.62, 1.25, 1.2), FRAME]);   // ad box
  const glass = mergeGeometries([
    new THREE.BoxGeometry(0.02, 2.15, 3.75).translate(-0.67, 1.2, 0),
    new THREE.BoxGeometry(1.1, 2.15, 0.02).translate(-0.05, 1.2, -1.9),
    new THREE.BoxGeometry(1.1, 2.15, 0.02).translate(-0.05, 1.2, 1.9)
  ].map(g => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute("uv"); return n; }));
  const ad = new THREE.BoxGeometry(0.17, 1.6, 1.12).translate(-0.62, 1.25, 1.2);
  return { frame: bake(parts), glass, ad };
}

export function buildClutter(scene, data, atmosphere) {
  const grid = data.grid || [], HALF = 10, EDGE = 370;
  if (!grid.length) return { adMat: null };
  // Deterministic RNG so the city is the same every visit.
  let seed = 90210;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  // Obstacles already on the sidewalk: trees (radius ~1.1) and lamps (~0.5).
  const taken = [];
  const T = data.trees || [], L = data.lamps || [], S = data.signalPosts || [];
  for (let i = 0; i < T.length; i += 4) taken.push([T[i], T[i + 1], 1.2]);
  for (let i = 0; i < L.length; i += 4) taken.push([L[i], L[i + 1], 0.6]);
  for (let i = 0; i < S.length; i += 4) taken.push([S[i], S[i + 1], 1.0]);
  const free = (x, z, r) => taken.every(([a, b, q]) => (a - x) ** 2 + (b - z) ** 2 > (q + r) ** 2);
  const kinds = { hydrant: [], bin: [], bollard: [], bench: [], sign: [], shelter: [] };
  // Place `kind` at kerb offset `off` (m from the road centre) along a street.
  const put = (kind, c, side, ns, k, off, r) => {
    const x = ns ? c + side * off : k, z = ns ? k : c + side * off;
    if (!free(x, z, r)) return false;
    taken.push([x, z, r]);
    kinds[kind].push([x, z, ns ? -side : 0, ns ? 0 : -side]);
    return true;
  };
  for (const c of grid) for (const side of [-1, 1]) for (const ns of [true, false]) {
    if (Math.abs(c) === 360 && c * side > 0) continue;   // outer edge: quay, no sidewalk life
    for (let g = 0; g + 1 < grid.length; g++) {
      const a = grid[g] + 18, b = grid[g + 1] - 18;
      // Corners: a hydrant near one end, bollards at the crossing.
      put("hydrant", c, side, ns, rnd() < 0.5 ? a + 1.5 : b - 1.5, HALF + 0.55, 0.3);
      if (rnd() < 0.45) for (const k of [a - 2.5, a - 1.3]) put("bollard", c, side, ns, k, HALF + 0.45, 0.15);
      if (rnd() < 0.45) for (const k of [b + 1.3, b + 2.5]) put("bollard", c, side, ns, k, HALF + 0.45, 0.15);
      // Along the block.
      for (let tries = 0, n = 1 + (rnd() < 0.5); tries < 12 && n > 0; tries++) if (put("bin", c, side, ns, a + rnd() * (b - a), HALF + 0.75, 0.35)) n--;
      for (let tries = 0, n = rnd() < 0.7 ? 1 + (rnd() < 0.4) : 0; tries < 12 && n > 0; tries++) if (put("bench", c, side, ns, a + rnd() * (b - a), HALF + 1.75, 1.0)) n--;
      if (rnd() < 0.55) for (let tries = 0; tries < 8; tries++) if (put("sign", c, side, ns, a + rnd() * (b - a), HALF + 0.4, 0.25)) break;
      if (rnd() < 0.2) for (let tries = 0; tries < 10; tries++) if (put("shelter", c, side, ns, a + 6 + rnd() * (b - a - 12), HALF + 3.1, 2.1)) break;
    }
  }
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.35 });
  atmosphere(mat, "clutter");
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const place = (geo, material, list, shadow) => {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, material, list.length);
    list.forEach(([x, z, dx, dz], i) => { q.setFromAxisAngle(up, Math.atan2(-dz, dx)); p.set(x, 0.15, z); m4.compose(p, q, one); im.setMatrixAt(i, m4); });
    im.castShadow = shadow; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); return im;
  };
  for (const m of [mat]) m.userData.clutter = true;
  place(hydrantGeometry(), mat, kinds.hydrant, true);
  place(binGeometry(), mat, kinds.bin, true);
  place(bollardGeometry(), mat, kinds.bollard, false);
  place(benchGeometry(), mat, kinds.bench, true);
  place(signGeometry(), mat, kinds.sign, true);
  const sh = shelterGeometry();
  place(sh.frame, mat, kinds.shelter, true);
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xcfe3ea, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false });
  atmosphere(glassMat, "shelter-glass"); glassMat.userData.clutter = true;
  place(sh.glass, glassMat, kinds.shelter, false);
  const adMat = new THREE.MeshStandardMaterial({ color: srgb(0xe8eef2), emissive: srgb(0xdfe9ff), emissiveIntensity: 0.6, roughness: 0.4 });
  atmosphere(adMat, "shelter-ad"); adMat.userData.clutter = true;
  place(sh.ad, adMat, kinds.shelter, false);
  return { adMat, kinds, counts: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, v.length])) };
}
