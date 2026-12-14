// Wheels and suspension for car models that arrive as one fused mesh.
// splitWheels() finds each tyre from its footprint on the ground, cuts the
// triangles inside that wheel's cylinder into a pivot at the hub, and puts
// the rest of the body under a pivot that can lean. animateCar() then drives
// spin, steer, roll and pitch from how the car actually moved: visual only,
// the simulation's position is never changed.
import * as THREE from "three";

function subset(g, tris, shift) {
  // New geometry holding only `tris` (triangle indices), vertices compacted.
  const idx = g.index ? g.index.array : null, map = new Map(), out = [];
  const keep = Object.keys(g.attributes);
  for (const t of tris) for (let k = 0; k < 3; k++) {
    const v = idx ? idx[t * 3 + k] : t * 3 + k;
    let n = map.get(v); if (n === undefined) { n = map.size; map.set(v, n); }
    out.push(n);
  }
  const ng = new THREE.BufferGeometry();
  for (const k of keep) {
    const a = g.attributes[k], s = a.itemSize, arr = new a.array.constructor(map.size * s);
    for (const [v, n] of map) for (let c = 0; c < s; c++) arr[n * s + c] = a.array[v * s + c];
    ng.setAttribute(k, new THREE.BufferAttribute(arr, s, a.normalized));
  }
  ng.setIndex(map.size > 65535 ? new THREE.Uint32BufferAttribute(out, 1) : new THREE.Uint16BufferAttribute(out, 1));
  if (shift) ng.translate(-shift.x, -shift.y, -shift.z);
  ng.computeBoundingSphere();
  return ng;
}

export function splitWheels(root, { extra = [] } = {}) {
  root.updateMatrixWorld(true);
  const meshes = []; root.traverse(o => { if (o.isMesh) meshes.push(o); });
  // Everything is in root space already (mergeByMaterial bakes transforms).
  let ymin = Infinity, xmax = 0, zmin = Infinity, zmax = -Infinity;
  for (const m of meshes) {
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      ymin = Math.min(ymin, p.getY(i)); xmax = Math.max(xmax, Math.abs(p.getX(i)));
      zmin = Math.min(zmin, p.getZ(i)); zmax = Math.max(zmax, p.getZ(i));
    }
  }
  const zc = (zmin + zmax) / 2, H = 0.12;
  // Contact patches: the lowest vertices, out toward the sides.
  const groups = [0, 1, 2, 3].map(() => ({ z0: Infinity, z1: -Infinity, xo: 0, n: 0 }));
  for (const m of meshes) {
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (y > ymin + H || Math.abs(x) < xmax * 0.55) continue;
      const G = groups[(x > 0 ? 1 : 0) + (z > zc ? 2 : 0)];
      G.z0 = Math.min(G.z0, z); G.z1 = Math.max(G.z1, z); G.xo = Math.max(G.xo, Math.abs(x)); G.n++;
    }
  }
  if (groups.some(G => G.n < 6)) return null;
  const wheels = groups.map((G, i) => {
    const c = G.z1 - G.z0, r = THREE.MathUtils.clamp((c * c / 4 + H * H) / (2 * H), 0.26, 0.5);
    const side = i & 1 ? 1 : -1;
    return { side, front: i >= 2, r, xo: G.xo, hub: new THREE.Vector3(side * (G.xo - 0.12), ymin + r, (G.z0 + G.z1) / 2) };
  });
  // Front of the car is +z; mean radius drives spin.
  const which = (x, y, z) => {
    for (let w = 0; w < 4; w++) {
      const W = wheels[w];
      if (Math.sign(x) !== W.side) continue;
      const ax = Math.abs(x);
      if (ax < W.xo - 0.38 || ax > W.xo + 0.04) continue;
      if (Math.hypot(y - W.hub.y, z - W.hub.z) < W.r * 1.03) return w;
    }
    return -1;
  };
  const body = new THREE.Group(); body.name = "body";
  const inner = new THREE.Group(); body.add(inner);
  const PIV = 0.55; body.position.y = PIV; inner.position.y = -PIV;
  const pivots = wheels.map((W, i) => { const g = new THREE.Group(); g.name = "wheel" + i; g.position.copy(W.hub); g.rotation.order = "YXZ"; g.userData.front = W.front; return g; });
  for (const m of meshes) {
    const g = m.geometry, p = g.attributes.position, idx = g.index ? g.index.array : null;
    const nt = (idx ? idx.length : p.count) / 3, buckets = [[], [], [], [], []];
    for (let t = 0; t < nt; t++) {
      let w = -2;
      for (let k = 0; k < 3; k++) {
        const v = idx ? idx[t * 3 + k] : t * 3 + k, ww = which(p.getX(v), p.getY(v), p.getZ(v));
        if (w === -2) w = ww; else if (w !== ww) { w = -1; break; }
      }
      buckets[w + 1].push(t);
    }
    const make = (tris, shift) => { const mm = new THREE.Mesh(subset(g, tris, shift), m.material); mm.castShadow = m.castShadow; mm.receiveShadow = true; return mm; };
    if (buckets[0].length) inner.add(make(buckets[0]));
    for (let w = 0; w < 4; w++) if (buckets[w + 1].length) pivots[w].add(make(buckets[w + 1], wheels[w].hub));
  }
  for (const e of extra) inner.add(e);
  root.clear(); root.add(body, ...pivots);
  const rMean = wheels.reduce((a, W) => a + W.r, 0) / 4;
  root.userData.wheelR = rMean;
  root.userData.wheelBase = Math.abs(wheels[2].hub.z - wheels[0].hub.z);
  return root;
}

// Per-car motion state, keyed by simulation id (or "ego").
const states = new Map();
export function animateCar(grp, key, M, dt, now) {
  let refs = grp.userData.refs;
  if (!refs) {
    const body = grp.getObjectByName("body");
    if (!body) { grp.userData.refs = false; return; }
    const tpl = grp.children[0];
    refs = grp.userData.refs = { body, wheels: [0, 1, 2, 3].map(i => grp.getObjectByName("wheel" + i)).filter(Boolean), r: tpl.userData.wheelR || 0.35, L: tpl.userData.wheelBase || 2.8 };
  }
  if (!refs) return;
  const x = M[12], z = M[14], fx = M[8], fz = M[10], fl = Math.hypot(fx, fz) || 1;
  const yaw = Math.atan2(fx / fl, -fz / fl);
  let S = states.get(key);
  if (!S || now - S.t > 0.5 || Math.hypot(x - S.x, z - S.z) > 8) {
    S = { x, z, yaw, t: now, v: 0, spin: 0, steer: 0, roll: 0, rollV: 0, pitch: 0, pitchV: 0, acc: 0, lat: 0 };
    states.set(key, S);
  }
  if (dt > 1e-4) {
    const d = (x - S.x) * fx / fl + (z - S.z) * fz / fl;
    let dy = yaw - S.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    const v = d / dt, yr = dy / dt;
    // Smooth the noisy per-frame derivatives before they drive the body.
    const a = 1 - Math.exp(-dt * 6);
    const acc = (v - S.v) / dt;
    S.acc += (THREE.MathUtils.clamp(acc, -12, 8) - S.acc) * (1 - Math.exp(-dt * 3.5));
    S.v += (v - S.v) * a;
    S.lat += (THREE.MathUtils.clamp(S.v * yr, -9, 9) - S.lat) * (1 - Math.exp(-dt * 8));
    S.spin += d / refs.r;
    const steerT = Math.abs(S.v) > 0.5 ? THREE.MathUtils.clamp(Math.atan(refs.L * yr / S.v), -0.5, 0.5) : S.steer;
    S.steer += (steerT - S.steer) * (1 - Math.exp(-dt * 7));
    // Body on springs: lean out of turns, dive under braking, squat on throttle.
    const k = 70, c = 2 * 0.55 * Math.sqrt(k);
    // Positive pitch = nose down (braking); positive roll lifts the left side.
    const rollT = -0.0065 * S.lat, pitchT = -0.0035 * S.acc;
    S.rollV += (k * (rollT - S.roll) - c * S.rollV) * dt; S.roll += S.rollV * dt;
    S.pitchV += (k * (pitchT - S.pitch) - c * S.pitchV) * dt; S.pitch += S.pitchV * dt;
    S.roll = THREE.MathUtils.clamp(S.roll, -0.045, 0.045); S.pitch = THREE.MathUtils.clamp(S.pitch, -0.035, 0.035);
  }
  S.x = x; S.z = z; S.yaw = yaw; S.t = now;
  refs.body.rotation.set(S.pitch, 0, S.roll);
  for (const w of refs.wheels) w.rotation.set(S.spin, w.userData.front ? -S.steer : 0, 0);
}
export function forgetCars(keep) { for (const k of states.keys()) if (!keep.has(k)) states.delete(k); }
