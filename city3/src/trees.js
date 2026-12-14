// Street trees for the realistic renderer: branching bark skeletons with
// clustered leaf cards (alpha-tested, generated leaf texture, crown-spherical
// normals for soft volumetric shading) and a gentle wind sway. Instanced at
// the positions city-world.js recorded for its own trees.
import * as THREE from "three";

function rng(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// A cluster of leaves on transparent ground, white so instance colour tints it.
function leafTexture() {
  const N = 512, c = document.createElement("canvas"); c.width = c.height = N;
  const g = c.getContext("2d"), r = rng(911);
  g.clearRect(0, 0, N, N);
  // Twigs first.
  g.strokeStyle = "rgba(70,58,46,1)"; g.lineCap = "round";
  for (let i = 0; i < 9; i++) {
    const a = r() * Math.PI * 2, l = N * (0.25 + r() * 0.2);
    g.lineWidth = 2 + r() * 2; g.beginPath(); g.moveTo(N / 2, N / 2);
    g.quadraticCurveTo(N / 2 + Math.cos(a + 0.4) * l * 0.5, N / 2 + Math.sin(a + 0.4) * l * 0.5, N / 2 + Math.cos(a) * l, N / 2 + Math.sin(a) * l); g.stroke();
  }
  for (let i = 0; i < 420; i++) {
    const rad = Math.sqrt(r()) * N * 0.44, a = r() * Math.PI * 2;
    const x = N / 2 + Math.cos(a) * rad, y = N / 2 + Math.sin(a) * rad * 0.92;
    const len = 16 + r() * 16, wid = len * (0.42 + r() * 0.15), rot = r() * Math.PI * 2;
    const v = 150 + r() * 105, edge = rad / (N * 0.44);
    g.save(); g.translate(x, y); g.rotate(rot);
    const grad = g.createLinearGradient(-len / 2, 0, len / 2, 0);
    const lo = Math.round(v * (0.72 - edge * 0.15)), hi = Math.round(Math.min(255, v * 1.05));
    grad.addColorStop(0, `rgb(${lo},${lo},${lo})`); grad.addColorStop(1, `rgb(${hi},${hi},${hi})`);
    g.fillStyle = grad; g.beginPath();
    g.moveTo(-len / 2, 0); g.quadraticCurveTo(0, -wid, len / 2, 0); g.quadraticCurveTo(0, wid, -len / 2, 0); g.fill();
    g.strokeStyle = `rgba(0,0,0,0.18)`; g.lineWidth = 1; g.beginPath(); g.moveTo(-len / 2, 0); g.lineTo(len / 2, 0); g.stroke();
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// One tree variant: { trunk: BufferGeometry, leaves: BufferGeometry }.
function makeTree(seed) {
  const r = rng(seed);
  const tp = [], tn = [], ti = [];
  const lp = [], ln = [], lu = [], li = [];
  const crown = new THREE.Vector3(0, 4.6, 0);
  function limb(a, b, ra, rb, seg = 7) {
    const axis = new THREE.Vector3().subVectors(b, a), len = axis.length(); axis.normalize();
    const side = Math.abs(axis.y) < 0.95 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(axis, side).normalize(), w = new THREE.Vector3().crossVectors(axis, u);
    const base = tp.length / 3;
    for (let k = 0; k <= 1; k++) for (let i = 0; i < seg; i++) {
      const ang = i / seg * Math.PI * 2, rr = k ? rb : ra, c = k ? b : a;
      const n = u.clone().multiplyScalar(Math.cos(ang)).addScaledVector(w, Math.sin(ang));
      tp.push(c.x + n.x * rr, c.y + n.y * rr, c.z + n.z * rr); tn.push(n.x, n.y, n.z);
    }
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      ti.push(base + i, base + seg + i, base + j, base + j, base + seg + i, base + seg + j);
    }
    return len;
  }
  function cluster(p, size) {
    // Three crossed cards with normals pointing out of the crown.
    for (let k = 0; k < 3; k++) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * Math.PI, r() * Math.PI, r() * Math.PI));
      const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(q).multiplyScalar(size / 2);
      const ay = new THREE.Vector3(0, 1, 0).applyQuaternion(q).multiplyScalar(size / 2);
      const base = lp.length / 3;
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (const [cx, cy] of corners) {
        const v = p.clone().addScaledVector(ax, cx).addScaledVector(ay, cy);
        const n = v.clone().sub(crown); n.y *= 0.7; n.normalize();
        lp.push(v.x, v.y, v.z); ln.push(n.x, n.y, n.z); lu.push((cx + 1) / 2, (cy + 1) / 2);
      }
      li.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  // Trunk with a slight lean and a root flare.
  const lean = new THREE.Vector3((r() - 0.5) * 0.4, 0, (r() - 0.5) * 0.4);
  const top = new THREE.Vector3(lean.x, 3.0, lean.z);
  limb(new THREE.Vector3(0, -0.1, 0), new THREE.Vector3(lean.x * 0.15, 0.5, lean.z * 0.15), 0.3, 0.2, 9);
  limb(new THREE.Vector3(lean.x * 0.15, 0.5, lean.z * 0.15), top, 0.2, 0.13, 9);
  crown.set(lean.x, 4.7 + r() * 0.4, lean.z);
  const nb = 5 + Math.floor(r() * 3), a0 = r() * 6.28;
  for (let i = 0; i < nb; i++) {
    const a = a0 + i * 6.283 / nb + (r() - 0.5) * 0.6, y0 = 2.2 + r() * 0.9, k = y0 / 3.0;
    const start = new THREE.Vector3(lean.x * k, y0, lean.z * k);
    const up = 0.55 + r() * 0.5, L = 1.6 + r() * 0.9;
    const dir = new THREE.Vector3(Math.cos(a), up, Math.sin(a)).normalize();
    const end = start.clone().addScaledVector(dir, L);
    limb(start, end, 0.1, 0.05, 6);
    const ns = 3 + Math.floor(r() * 2);
    for (let j = 0; j < ns; j++) {
      const f = 0.45 + r() * 0.55, s0 = start.clone().lerp(end, f);
      const b2 = a + (r() - 0.5) * 1.8, d2 = new THREE.Vector3(Math.cos(b2), 0.35 + r() * 0.8, Math.sin(b2)).normalize();
      const e2 = s0.clone().addScaledVector(d2, 0.7 + r() * 0.8);
      limb(s0, e2, 0.045, 0.02, 5);
      for (let c = 0; c < 3; c++) cluster(s0.clone().lerp(e2, 0.5 + c * 0.25).add(new THREE.Vector3((r() - .5) * .5, (r() - .3) * .5, (r() - .5) * .5)), 1.25 + r() * 0.6);
    }
    cluster(end.clone().add(new THREE.Vector3(0, 0.2, 0)), 1.6 + r() * 0.5);
  }
  // Fill the crown core and top so it reads as one canopy.
  for (let c = 0; c < 14; c++) {
    const v = new THREE.Vector3((r() - 0.5) * 2, (r() - 0.35) * 1.5, (r() - 0.5) * 2).normalize().multiplyScalar(0.6 + r() * 1.3);
    cluster(crown.clone().add(v), 1.5 + r() * 0.7);
  }
  const trunk = new THREE.BufferGeometry();
  trunk.setAttribute("position", new THREE.Float32BufferAttribute(tp, 3)); trunk.setAttribute("normal", new THREE.Float32BufferAttribute(tn, 3)); trunk.setIndex(ti);
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute("position", new THREE.Float32BufferAttribute(lp, 3)); leaves.setAttribute("normal", new THREE.Float32BufferAttribute(ln, 3));
  leaves.setAttribute("uv", new THREE.Float32BufferAttribute(lu, 2)); leaves.setIndex(li);
  trunk.computeBoundingSphere(); leaves.computeBoundingSphere();
  return { trunk, leaves };
}

const GREENS = [0x48703a, 0x557d3e, 0x3e6436, 0x5f7f3a, 0x4a6e42, 0x6a8a44].map(h => new THREE.Color().setHex(h, THREE.SRGBColorSpace));
const AUTUMN = [0xc07a2e, 0xd09a34, 0xa8522c].map(h => new THREE.Color().setHex(h, THREE.SRGBColorSpace));

// trees: flat [x, z, s, kind, ...]; atmosphere(material, kind) injects fog,
// lamps and wind. Returns an object with update(time) for wind.
export function buildTrees(scene, trees, atmosphere) {
  const V = 4, variants = [];
  for (let k = 0; k < V; k++) variants.push(makeTree(1009 + k * 7919));
  const tex = leafTexture();
  const bark = new THREE.MeshStandardMaterial({ color: new THREE.Color().setHex(0x3d3128, THREE.SRGBColorSpace), roughness: 0.92 });
  const leafMat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.72, metalness: 0 });
  atmosphere(bark, "bark"); atmosphere(leafMat, "leaf");
  const n = trees.length / 4, per = Array.from({ length: V }, () => []);
  for (let i = 0; i < n; i++) per[(Math.abs(Math.round(trees[i * 4] * 7 + trees[i * 4 + 1] * 13))) % V].push(i);
  const meshes = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const r = rng(4242);
  per.forEach((list, k) => {
    if (!list.length) return;
    const t = new THREE.InstancedMesh(variants[k].trunk, bark, list.length);
    const l = new THREE.InstancedMesh(variants[k].leaves, leafMat, list.length);
    list.forEach((i, j) => {
      const x = trees[i * 4], z = trees[i * 4 + 1], s = trees[i * 4 + 2], kind = trees[i * 4 + 3];
      const ss = s * (0.95 + r() * 0.2);
      q.setFromAxisAngle(up, r() * Math.PI * 2); sc.set(ss, ss * (0.95 + r() * 0.15), ss); pos.set(x, 0, z);
      m4.compose(pos, q, sc); t.setMatrixAt(j, m4); l.setMatrixAt(j, m4);
      const pal = kind === 1 ? AUTUMN : GREENS;
      const c = pal[Math.floor(r() * pal.length)].clone().multiplyScalar(0.85 + r() * 0.3);
      l.setColorAt(j, c);
    });
    for (const m of [t, l]) { m.castShadow = true; m.receiveShadow = true; m.computeBoundingSphere(); scene.add(m); meshes.push(m); }
  });
  return { meshes };
}
