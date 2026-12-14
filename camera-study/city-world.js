/* RoadLens open-world city: Port Meridian, a fictional waterfront district.
 *
 * window.createCityWorld(canvas) -> {
 *   render({x, z, yaw, speed, time, camera:'chase'|'driver', route:[{x,z}], destination:{x,z,name,id}|null}),
 *   drive({x, z, yaw, speed}, {throttle, steer, brake}, dt) -> {x, z, yaw, speed},
 *   drivable(x, z) -> boolean, info() -> {width, height, scale, frameMs, vertices, draws}
 * }
 * World: metres, x east, z south, yaw 0 = north, positive clockwise, forward (sin yaw, -cos yaw).
 * Procedural WebGL2 renderer (classic script, file:// safe, no dependencies). Throws if WebGL2 is missing.
 */
(function () {
  "use strict";
  const GRID = [-360, -240, -120, 0, 120, 240, 360];
  const HALF = 10, WALK = 5, EDGE = 370, QUAY = 377, CH = 120, LOT = HALF + WALK;
  const LANDMARKS = {
    terminal: [-180, 180, 60], park: [60, -60, 20], spire: [300, -300, 330], wharf: [440, 60, 60],
    stadium: [-180, -300, 30], observatory: [60, -420, 40], market: [180, 180, 20]
  };
  const SUN = norm([-0.93, 0.27, 0.17]);

  // ---------- small math ----------
  function norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const scl = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  }
  function perspective(fovy, aspect, n, f) {
    const t = 1 / Math.tan(fovy / 2), o = new Float32Array(16);
    o[0] = t / aspect; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f);
    return o;
  }
  function ortho(l, r, b, t, n, f) {
    const o = new Float32Array(16);
    o[0] = 2 / (r - l); o[5] = 2 / (t - b); o[10] = -2 / (f - n);
    o[12] = -(r + l) / (r - l); o[13] = -(t + b) / (t - b); o[14] = -(f + n) / (f - n); o[15] = 1;
    return o;
  }
  function lookAt(e, c, up) {
    const z = norm(sub(e, c)), x = norm(cross(up, z)), y = cross(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
      -dot(x, e), -dot(y, e), -dot(z, e), 1]);
  }
  function xform(m, p) {
    return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
      m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
  }
  function rng(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const C = hex => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255].map(v => Math.pow(v, 2.2));
  const tint = (c, k) => c.map(v => v * k);

  // ---------- drivable network ----------
  function drivable(x, z, m = 0) {
    const lim = EDGE - m, r = HALF - m;
    if (x < -lim || x > lim || z < -lim || z > lim) return false;
    for (const c of GRID) if (Math.abs(x - c) <= r || Math.abs(z - c) <= r) return true;
    return false;
  }
  function carFits(x, z, yaw) {
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);
    return drivable(x, z, 1.0) && drivable(x + fx * 1.7, z + fz * 1.7, 0.95) && drivable(x - fx * 1.7, z - fz * 1.7, 0.95);
  }
  function step(p, inp, dt) {
    let { x, z, yaw, speed } = p;
    const throttle = clamp(+inp.throttle || 0, -1, 1), steer = clamp(+inp.steer || 0, -1, 1);
    let a = 0;
    if (throttle > 0) a = speed < -0.2 ? 12 * throttle : 7.2 * throttle * Math.max(0, 1 - (speed / 27.3) ** 2);
    else if (throttle < 0) a = speed > 0.2 ? 12 * throttle : 4.2 * throttle * Math.max(0, 1 - (speed / 7.5) ** 2);
    a -= Math.sign(speed) * (0.35 + 0.0022 * speed * speed + (throttle === 0 ? 0.9 : 0));
    if (inp.brake) a = -Math.sign(speed) * 16;
    let next = speed + a * dt;
    if ((inp.brake || throttle === 0) && Math.sign(next) !== Math.sign(speed)) next = 0;
    if (throttle > 0 && speed < 0 && next > 0) next = 0;
    if (throttle < 0 && speed > 0 && next < 0) next = 0;
    speed = clamp(next, -7.5, 24.2);
    const angle = steer * 0.6 / (1 + Math.abs(speed) * 0.17);
    const nyaw = wrap(yaw + speed * Math.tan(angle) / 2.7 * dt);
    const nx = x + Math.sin(nyaw) * speed * dt, nz = z - Math.cos(nyaw) * speed * dt;
    if (carFits(nx, nz, nyaw) || !carFits(x, z, yaw)) return { x: nx, z: nz, yaw: nyaw, speed };
    // Scrape along the kerb: keep the component that stays on the road, lose the
    // speed pointing into the kerb, and ease the heading parallel to it.
    const fx = carFits(nx, z, nyaw), fz = carFits(x, nz, nyaw);
    if (fx || fz) {
      const useX = fx && (!fz || Math.abs(nx - x) >= Math.abs(nz - z));
      const along = useX ? Math.abs(Math.sin(nyaw)) : Math.abs(Math.cos(nyaw));
      const dir = Math.sign(speed) || 1;
      const target = useX ? (Math.sin(nyaw) * dir > 0 ? Math.PI / 2 : -Math.PI / 2) : (Math.cos(nyaw) * dir > 0 ? 0 : Math.PI);
      const glancing = along > 0.35;
      let ayaw = glancing && dir > 0 ? wrap(nyaw + wrap(target - nyaw) * Math.min(1, 5 * dt)) : nyaw;
      if (!carFits(useX ? nx : x, useX ? z : nz, ayaw)) ayaw = nyaw;
      if (!glancing) return carFits(x, z, nyaw) ? { x, z, yaw: nyaw, speed: 0 } : { x, z, yaw, speed: 0 };
      const keep = Math.pow(along, 6 * dt);
      return { x: useX ? nx : x, z: useX ? z : nz, yaw: ayaw, speed: speed * keep };
    }
    if (carFits(x, z, nyaw)) return { x, z, yaw: nyaw, speed: 0 };
    return { x, z, yaw, speed: 0 };
  }
  function drive(pose, input, dt) {
    let p = { x: +pose.x || 0, z: +pose.z || 0, yaw: +pose.yaw || 0, speed: +pose.speed || 0 };
    dt = Math.max(0, +dt || 0);
    const n = Math.max(1, Math.ceil(dt / (1 / 30)));
    for (let i = 0; i < n; i++) p = step(p, input || {}, dt / n);
    return p;
  }

  // ---------- geometry builder ----------
  // vertex: pos3 normal3 color3 material4 (type, a, b, c) uv2 = 15 floats
  function Builder(chunked) {
    const meshes = new Map();
    let key = "all", col = [1, 1, 1], mat = [0, 0, 0, 0], fine = false;
    function at(x, z) {
      key = chunked ? Math.floor(x / CH) + "," + Math.floor(z / CH) + (fine ? "d" : "") : "all";
      return B;
    }
    // Small street furniture goes to separate chunks that are only drawn nearby.
    function detail(fn) {
      return function () { const pk = key, pf = fine; fine = true; try { return fn.apply(null, arguments); } finally { fine = pf; key = pk; } };
    }
    function vert(p, n, u, v, m) {
      const cls = CLASS[m[0]], k = key + "|" + cls;
      let cur = meshes.get(k);
      if (!cur) { cur = { v: [], i: [], min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9], detail: fine, cls }; meshes.set(k, cur); }
      cur.v.push(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2], m[0], m[1], m[2], m[3], u, v);
      for (let i = 0; i < 3; i++) { if (p[i] < cur.min[i]) cur.min[i] = p[i]; if (p[i] > cur.max[i]) cur.max[i] = p[i]; }
      return cur;
    }
    const index = (me, ...k) => { const base = me.v.length / 15 - 4; for (const i of k) me.i.push(base + i); };
    function tri(a, b, c, na, nb, nc, ua, ub, uc, m = mat) {
      const me = vert(a, na, ua[0], ua[1], m); vert(b, nb, ub[0], ub[1], m); vert(c, nc, uc[0], uc[1], m);
      const base = me.v.length / 15 - 3; me.i.push(base, base + 1, base + 2);
    }
    // Shared-vertex quad (indexed): a b c d in order, normal n.
    function quad4(a, b, c, d, n, ua, ub, uc, ud, m) {
      const me = vert(a, n, ua[0], ua[1], m); vert(b, n, ub[0], ub[1], m); vert(c, n, uc[0], uc[1], m); vert(d, n, ud[0], ud[1], m);
      index(me, 0, 1, 2, 0, 2, 3);
    }
    function wallMat(w) {
      if (mat[0] !== 1 && mat[0] !== 2) return mat;
      const shops = mat[2] > 50, base = shops ? mat[2] - 100 : mat[2];
      const n = Math.max(1, Math.round(w / base));
      return [mat[0], mat[1], w / n + (shops ? 100 : 0), mat[3]];
    }
    // a,b bottom; c,d top (c above b, d above a)
    function quad(a, b, c, d, n, u0 = 0, u1 = 1, m = mat) {
      const uva = [u0, a[1]], uvb = [u1, b[1]], uvc = [u1, c[1]], uvd = [u0, d[1]];
      if (dot(cross(sub(b, a), sub(c, a)), n) >= 0) quad4(a, b, c, d, n, uva, uvb, uvc, uvd, m);
      else quad4(a, d, c, b, n, uva, uvd, uvc, uvb, m);
    }
    function face(a, b, c, d, out) { // any planar quad, normal from geometry pointing towards `out`
      let n = norm(cross(sub(b, a), sub(d, a)));
      if (dot(n, out) < 0) n = scl(n, -1);
      quad(a, b, c, d, n, 0, Math.hypot(b[0] - a[0], b[2] - a[2]), mat);
    }
    function flat(x0, z0, x1, z1, y, down) {
      const n = down ? [0, -1, 0] : [0, 1, 0];
      const a = [x0, y, z0], b = [x1, y, z0], c = [x1, y, z1], d = [x0, y, z1];
      const U = p => [p[0], p[2]];
      if (dot(cross(sub(b, a), sub(c, a)), n) >= 0) quad4(a, b, c, d, n, U(a), U(b), U(c), U(d), mat);
      else quad4(a, d, c, b, n, U(a), U(d), U(c), U(b), mat);
    }
    function box(x0, y0, z0, x1, y1, z1, flags = 1) {
      const wx = x1 - x0, wz = z1 - z0;
      quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1], 0, wx, wallMat(wx));
      quad([x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [0, 0, 1], 0, wx, wallMat(wx));
      quad([x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [-1, 0, 0], 0, wz, wallMat(wz));
      quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0], 0, wz, wallMat(wz));
      if (flags & 1) flat(x0, z0, x1, z1, y1, false);
      if (flags & 2) flat(x0, z0, x1, z1, y0, true);
      return B;
    }
    function frustum(p0, y0, p1, y1, top = true) { // two rings of [x,z] (same count), walls + optional top
      const n = p0.length;
      let cx = 0, cz = 0; for (const p of p0) { cx += p[0] / n; cz += p[1] / n; }
      let u = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a = [p0[i][0], y0, p0[i][1]], b = [p0[j][0], y0, p0[j][1]], c = [p1[j][0], y1, p1[j][1]], d = [p1[i][0], y1, p1[i][1]];
        const w = Math.hypot(b[0] - a[0], b[2] - a[2]);
        let nn = norm(cross(sub(b, a), sub(d, a)));
        const mid = [(a[0] + b[0]) / 2 - cx, 0, (a[2] + b[2]) / 2 - cz];
        if (dot(nn, mid) < 0) nn = scl(nn, -1);
        quad(a, b, c, d, nn, u, u + w, wallMat(w)); u += w;
      }
      if (top) {
        let tx = 0, tz = 0; for (const p of p1) { tx += p[0] / n; tz += p[1] / n; }
        const up = [0, 1, 0], ctr = [tx, y1, tz];
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n, a = [p1[i][0], y1, p1[i][1]], b = [p1[j][0], y1, p1[j][1]];
          if (cross(sub(a, ctr), sub(b, ctr))[1] >= 0) tri(ctr, a, b, up, up, up, [tx, tz], [a[0], a[2]], [b[0], b[2]]);
          else tri(ctr, b, a, up, up, up, [tx, tz], [b[0], b[2]], [a[0], a[2]]);
        }
      }
      return B;
    }
    const prism = (pts, y0, y1, top = true) => frustum(pts, y0, pts, y1, top);
    const circle = (cx, cz, r, n, rz = r, rot = 0) =>
      Array.from({ length: n }, (_, i) => [cx + r * Math.cos(rot + i / n * 2 * Math.PI), cz + rz * Math.sin(rot + i / n * 2 * Math.PI)]);
    function dome(cx, cy, cz, r, ry, seg, rings, colorAt) {
      const P = (i, j) => {
        const th = i / seg * 2 * Math.PI, ph = j / rings * Math.PI / 2;
        const n = norm([Math.cos(th) * Math.cos(ph) / r, Math.sin(ph) / ry, Math.sin(th) * Math.cos(ph) / r]);
        return [[cx + r * Math.cos(th) * Math.cos(ph), cy + ry * Math.sin(ph), cz + r * Math.sin(th) * Math.cos(ph)], n];
      };
      const keep = col;
      for (let i = 0; i < seg; i++) for (let j = 0; j < rings; j++) {
        if (colorAt) col = colorAt(i, j);
        const [a, na] = P(i, j), [b, nb] = P(i + 1, j), [c, nc] = P(i + 1, j + 1), [d, nd] = P(i, j + 1);
        const out = sub(a, [cx, cy, cz]);
        const U = p => [p[0], p[1]];
        if (dot(cross(sub(b, a), sub(c, a)), out) >= 0) { tri(a, b, c, na, nb, nc, U(a), U(b), U(c)); if (j < rings - 1) tri(a, c, d, na, nc, nd, U(a), U(c), U(d)); }
        else { tri(a, c, b, na, nc, nb, U(a), U(c), U(b)); if (j < rings - 1) tri(a, d, c, na, nd, nc, U(a), U(d), U(c)); }
      }
      col = keep;
      return B;
    }
    function beam(p, q, w, h = w) {
      const d = norm(sub(q, p)), up = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const s = scl(norm(cross(d, up)), w / 2), t = scl(norm(cross(s, d)), h / 2);
      const c = [add(s, t), sub(s, t), scl(add(s, t), -1), sub(t, s)];
      const len = Math.hypot(...sub(q, p));
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4, n = norm(add(c[i], c[j]));
        quad(add(p, c[i]), add(p, c[j]), add(q, c[j]), add(q, c[i]), n, 0, len);
      }
      return B;
    }
    const ICO = (() => {
      const t = (1 + Math.sqrt(5)) / 2;
      const v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
      const f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
      return { v, f };
    })();
    function blob(cx, cy, cz, rx, ry, rz, rand, smooth = false) {
      const base = col, jit = ICO.v.map(p => 0.82 + rand() * 0.3);
      const P = ICO.v.map((p, i) => [cx + p[0] * rx * jit[i], cy + p[1] * ry * jit[i], cz + p[2] * rz * jit[i]]);
      for (const f of ICO.f) {
        const a = P[f[0]], b = P[f[1]], c = P[f[2]];
        let n = norm(cross(sub(b, a), sub(c, a)));
        if (dot(n, sub(a, [cx, cy, cz])) < 0) n = scl(n, -1);
        col = tint(base, smooth ? 0.84 + rand() * 0.3 + n[1] * 0.14 : 0.8 + rand() * 0.4 + n[1] * 0.12);
        if (smooth) {
          const sn = q => norm([(q[0] - cx) / (rx * rx), (q[1] - cy) / (ry * ry), (q[2] - cz) / (rz * rz)]);
          const na = sn(a), nb = sn(b), nc = sn(c);
          if (dot(cross(sub(b, a), sub(c, a)), add(add(na, nb), nc)) >= 0) tri(a, b, c, na, nb, nc, [a[0], a[2]], [b[0], b[2]], [c[0], c[2]]);
          else tri(a, c, b, na, nc, nb, [a[0], a[2]], [c[0], c[2]], [b[0], b[2]]);
        } else tri(a, b, c, n, n, n, [a[0], a[2]], [b[0], b[2]], [c[0], c[2]]);
      }
      col = base;
      return B;
    }
    const B = {
      at, detail, tri, quad, face, flat, box, frustum, prism, circle, dome, beam, blob, meshes,
      color(c) { col = c; return B; }, mat(t, a = 0, b = 0, c = 0) { mat = [t, a, b, c]; return B; },
      get col() { return col; }
    };
    at(0, 0);
    return B;
  }

  // Material classes: each gets its own specialised shader program.
  const CLASS = { 0: "S", 5: "S", 7: "S", 1: "W", 2: "C", 3: "P", 10: "P", 4: "G", 6: "A", 8: "R", 9: "R" };
  const ORDER = ["W", "C", "S", "R", "P", "A", "G"];

  // ---------- palette ----------
  const PAL = {
    stone: [0xd2b48f, 0xdccdb0, 0xc9a27e, 0xe0d4bc, 0xb9a58c, 0xd8b6a0].map(C),
    brick: [0x9a523c, 0x86453a, 0xa8664a, 0x7c4a3c, 0xb07a58].map(C),
    paint: [0xd9c7a2, 0xc58f6a, 0xa9b6a8, 0xe2cfb0, 0xc7a3a0, 0x9fb1c0].map(C),
    glass: [0x2c4a5e, 0x3a5868, 0x5a4a3e, 0x2e3a48, 0x40606a].map(C),
    awning: [0x8e2b25, 0x2f5a46, 0x24395c, 0xc28a2c, 0x7b3f5e, 0xb5542b].map(C),
    leaf: [0x2f5a2c, 0x3a6632, 0x2a4f34, 0x46682c, 0x3d5f3a].map(C),
    autumn: [0xb8742e, 0xc9962f, 0x9e4f2a].map(C),
    concrete: C(0x9a968e), dark: C(0x2a2b2e), metal: C(0x3a3d42), curb: C(0xa8a49a), walk: C(0x8f8a80),
    grass: C(0x52713a), trunk: C(0x4a3628), white: C(0xe8e4da), wood: C(0x8a6a4a)
  };

  // ---------- city ----------
  function downtown(x, z) { return Math.exp(-((Math.hypot(x - 210, z + 200) / 230) ** 2)); }
  function buildCity() {
    const B = Builder(true), G = Builder(false), P = [], TREES = [], PARKED = [], LAMPS = [], SIGNALS = [], r = rng(20261213);
    const pick = a => a[Math.floor(r() * a.length)];
    const pt = (x, y, z, c, s, blink = 0) => P.push(x, y, z, c[0], c[1], c[2], s, blink);
    const LAMP = [1.0, 0.62, 0.3];

    // Ground plane (procedural roads) and the sea.
    // Tiled so fog and sky sheen can be evaluated per vertex.
    const tiles = (x0, x1, z0, z1, step, y) => {
      for (let x = x0; x < x1; x += step) for (let z = z0; z < z1; z += step) G.flat(x, z, Math.min(x + step, x1), Math.min(z + step, z1), y);
    };
    G.color(PAL.concrete).mat(4);
    tiles(-1020, QUAY, -1020, 1020, 60, 0);
    G.flat(-6000, -6000, QUAY, -1020, 0); G.flat(-6000, 1020, QUAY, 6000, 0); G.flat(-6000, -1020, -1020, 1020, 0);
    G.color(C(0x0b2230)).mat(6);
    tiles(QUAY, 2000, -1600, 1600, 90, -1.2);
    G.flat(2000, -6000, 9000, 6000, -1.2); G.flat(QUAY, -6000, 2000, -1600, -1.2); G.flat(QUAY, 1600, 2000, 6000, -1.2);

    const tree = B.detail((x, z, s, kind) => {
      // Draw exactly as many numbers from the shared stream as the previous
      // tree did, so the rest of the city keeps its layout; the new detail
      // comes from a private stream seeded here.
      const q = rng(Math.floor(r() * 2147483647) + 1);
      for (let i = 0; i < 101; i++) r();
      // Recorded for the realistic renderer, which replaces these meshes
      // (material w = -7 marks them) with its own trees at the same spots.
      TREES.push(x, z, s, kind || 0);
      B.at(x, z).color(PAL.trunk).mat(0, 0, 0, -7);
      const lean = (q() - 0.5) * 0.3 * s, la = q() * 6.283, tx = x + Math.cos(la) * lean, tz = z + Math.sin(la) * lean;
      B.frustum(B.circle(x, z, 0.32 * s, 7), 0.15, B.circle(x, z, 0.2 * s, 7), 0.6 * s, false);
      B.frustum(B.circle(x, z, 0.2 * s, 7), 0.6 * s, B.circle(tx, tz, 0.12 * s, 7), 2.8 * s, false);
      // Scaffold branches fork from the trunk and bend upwards to the crown.
      const nb = 3 + Math.floor(q() * 2), a0 = q() * 6.283, tips = [];
      for (let i = 0; i < nb; i++) {
        const a = a0 + i * 6.283 / nb + (q() - 0.5) * 0.7, y0 = (1.9 + q() * 0.7) * s, k = y0 / (2.8 * s);
        const rad = (0.85 + q() * 0.5) * s, y1 = (3.4 + q() * 0.9) * s;
        const base = [x + (tx - x) * k, y0, z + (tz - z) * k], tip = [tx + Math.cos(a) * rad, y1, tz + Math.sin(a) * rad];
        // One limb, angled up into the cluster that hides its end.
        B.beam(base, [base[0] + (tip[0] - base[0]) * 0.78, y0 + (y1 - y0) * 0.85, base[2] + (tip[2] - base[2]) * 0.78], 0.12 * s);
        tips.push(tip);
      }
      // Crown: overlapping smooth clusters at the branch ends, a core mass and
      // a leader on top give an irregular, natural silhouette.
      B.color(kind === 1 ? PAL.autumn[Math.floor(q() * PAL.autumn.length)] : PAL.leaf[Math.floor(q() * PAL.leaf.length)]).mat(7, 0, 0, -7);
      B.blob(tx, 4.15 * s, tz, 1.4 * s, 1.1 * s, 1.4 * s, q, true);
      for (const t of tips) B.blob(t[0], t[1] + 0.35 * s, t[2], (0.9 + q() * 0.35) * s, (0.78 + q() * 0.25) * s, (0.9 + q() * 0.35) * s, q, true);
      B.blob(tx + (q() - 0.5) * 0.6 * s, (5.0 + q() * 0.4) * s, tz + (q() - 0.5) * 0.6 * s, 1.0 * s, 0.9 * s, 1.0 * s, q, true);
    });
    const lamp = B.detail((x, z, dx, dz) => {
      // The realistic renderer swaps these (w = -7) for modelled lamps.
      LAMPS.push(x, z, dx, dz);
      B.at(x, z).color(PAL.metal).mat(0, 0, 0, -7);
      B.box(x - 0.1, 0.15, z - 0.1, x + 0.1, 7.2, z + 0.1, 0);
      B.beam([x, 7.1, z], [x + dx * 1.8, 7.3, z + dz * 1.8], 0.12);
      B.color([1, 0.8, 0.55]).mat(5, 7, 0, -7);
      B.flat(x + dx * 1.8 - 0.3, z + dz * 1.8 - 0.3, x + dx * 1.8 + 0.3, z + dz * 1.8 + 0.3, 7.0, true);
      pt(x + dx * 1.8, 6.8, z + dz * 1.8, LAMP, 3.2);
    });
    // Decorative detail draws from its own stream so the shared layout stream
    // (and with it every building and street) stays exactly as before.
    const deco = rng(77031);
    // A sloped fabric awning with a front valance and side cheeks.
    function canopy(a, b, f, o, horiz, c, striped) {
      const P = (t, d, y) => horiz ? [t, y, f + o * d] : [f + o * d, y, t];
      const out = 1.5, yi = 3.62, yo = 3.12, yv = 2.86, up = horiz ? [0, 1, o * 0.3] : [o * 0.3, 1, 0], fw = horiz ? [0, 0, o] : [o, 0, 0];
      const n = striped ? Math.max(2, Math.round((b - a) / 0.5)) : 1;
      for (let i = 0; i < n; i++) {
        const t0 = a + (b - a) * i / n, t1 = a + (b - a) * (i + 1) / n;
        B.color(striped && i % 2 ? tint([0.86, 0.83, 0.76], 0.9) : c);
        B.face(P(t0, 0, yi), P(t1, 0, yi), P(t1, out, yo), P(t0, out, yo), up);
        B.face(P(t0, out, yv), P(t1, out, yv), P(t1, out, yo), P(t0, out, yo), fw);
      }
      B.color(tint(c, 0.7));
      B.face(P(a, 0, yi - 0.03), P(b, 0, yi - 0.03), P(b, out, yo - 0.03), P(a, out, yo - 0.03), scl(up, -1));
      B.face(P(a, out - 0.02, yv), P(b, out - 0.02, yv), P(b, out - 0.02, yo), P(a, out - 0.02, yo), scl(fw, -1));
      for (const [t, sg] of [[a, -1], [b, 1]]) {
        const nn = horiz ? [sg, 0, 0] : [0, 0, sg], p0 = P(t, 0, yi), p1 = P(t, out, yo), p2 = P(t, out, yv);
        if (dot(cross(sub(p1, p0), sub(p2, p0)), nn) >= 0) B.tri(p0, p1, p2, nn, nn, nn, [0, 0], [0, 0], [0, 0]);
        else B.tri(p0, p2, p1, nn, nn, nn, [0, 0], [0, 0], [0, 0]);
      }
    }
    const awnings = B.detail((x0, z0, x1, z1, side) => {
      B.at((x0 + x1) / 2, (z0 + z1) / 2).mat(0);
      const horiz = side === "n" || side === "s", len = horiz ? x1 - x0 : z1 - z0;
      const n = Math.max(1, Math.floor(len / 7)), seg = len / n;
      const c = pick(PAL.awning);
      for (let i = 0; i < n; i++) {
        if (r() < 0.25) continue;
        B.color(r() < 0.7 ? c : pick(PAL.awning));
        const a = (horiz ? x0 : z0) + i * seg + 0.8, b = a + seg - 1.6;
        const f = side === "n" ? z0 : side === "s" ? z1 : side === "w" ? x0 : x1, o = side === "n" || side === "w" ? -1 : 1;
        canopy(a, b, f, o, horiz, B.col, deco() < 0.45);
      }
    });
    const roofStuff = B.detail((x0, z0, x1, z1, y, tank) => {
      B.at((x0 + x1) / 2, (z0 + z1) / 2);
      const w = x1 - x0, d = z1 - z0;
      for (let k = 0; k < 2; k++) {
        if (r() < 0.4) continue;
        const bx = x0 + 2 + r() * (w - 8), bz = z0 + 2 + r() * (d - 8);
        B.color(tint(PAL.concrete, 0.8)).mat(0).box(bx, y, bz, bx + 2 + r() * 4, y + 1.2 + r() * 1.5, bz + 2 + r() * 3);
      }
      if (tank && w > 10 && d > 10) {
        const tx = x0 + 3 + r() * (w - 6), tz = z0 + 3 + r() * (d - 6);
        B.color(PAL.wood).mat(0);
        for (const [ox, oz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) B.box(tx + ox * 1.2 - 0.1, y, tz + oz * 1.2 - 0.1, tx + ox * 1.2 + 0.1, y + 2, tz + oz * 1.2 + 0.1);
        B.prism(B.circle(tx, tz, 1.9, 10), y + 2, y + 5.4, false);
        B.color(PAL.dark).frustum(B.circle(tx, tz, 2.0, 10), y + 5.4, B.circle(tx, tz, 0.15, 10), y + 6.6, false);
      }
    });
    let fac = { fh: 3.6, sp: 3 };
    const facade = (c, shops, fh = 3.4 + r() * 0.5, sp = 2.6 + r() * 1.5) => { fac = { fh, sp }; return B.color(c).mat(1, fh, sp + (shops ? 100 : 0), r()); };

    // Street-facing relief: stone plinth, pilasters, a string course over the shop signs,
    // projecting bay windows. Stays within 0.75 m of the lot line (sidewalk is 5 m).
    const frontage = B.detail((x0, z0, x1, z1, h, sides, c, bays, fl = null) => {
      B.at((x0 + x1) / 2, (z0 + z1) / 2);
      for (const sd of sides) {
        const horiz = sd === "n" || sd === "s", a0 = horiz ? x0 : z0, a1 = horiz ? x1 : z1, len = a1 - a0;
        const face = sd === "n" ? z0 : sd === "s" ? z1 : sd === "w" ? x0 : x1, out = sd === "n" || sd === "w" ? -1 : 1;
        const slab = (a, b, o0, o1, y0, y1, fl = 3) => {
          const f0 = face + out * o0, f1 = face + out * o1;
          if (horiz) B.box(a, y0, Math.min(f0, f1), b, y1, Math.max(f0, f1), fl);
          else B.box(Math.min(f0, f1), y0, a, Math.max(f0, f1), y1, b, fl);
        };
        B.color(tint(c, 0.55)).mat(0);
        slab(a0, a1, -0.05, 0.18, 0.15, 0.75, 1);
        B.color(tint(c, 1.18)).mat(0);
        slab(a0 - 0.1, a1 + 0.1, -0.05, 0.32, 4.85, 5.2);
        const n = Math.max(2, Math.round(len / 7.5));
        const top = Math.min(h - 0.2, 4.85);
        for (let i = 0; i <= n; i++) {
          const a = a0 + len * i / n;
          slab(Math.max(a0, a - 0.3), Math.min(a1, a + 0.3), -0.05, 0.24, 0.75, top, 0);
        }
        if (bays && h > 13 && len > 9) {
          const nb = len > 22 ? 2 : 1;
          facade(tint(c, 1.06), false, 3.4, 1.2);
          for (let i = 0; i < nb; i++) {
            const m = a0 + len * (i + 0.5) / nb, w = 1.6 + r() * 0.6;
            slab(m - w, m + w, -0.05, 0.75, 5.6, h - 1.6, 3);
          }
        }
        const fq = (a, b, y0, y1, o, n2 = null) => {   // single outward quad o metres proud of the face
          const P = (t, y) => horiz ? [t, y, face + out * o] : [face + out * o, y, t];
          B.quad(P(a, y0), P(b, y0), P(b, y1), P(a, y1), n2 || (horiz ? [0, 0, out] : [out, 0, 0]), 0, b - a);
        };
        const ledge = (a, b, y0, y1, o, topFace) => {
          const P = (t, y, d) => horiz ? [t, y, face + out * d] : [face + out * d, y, t];
          fq(a, b, y0, y1, o);
          const y = topFace ? y1 : y0;
          B.face(P(a, y, 0), P(b, y, 0), P(b, y, o), P(a, y, o), [0, topFace ? 1 : -1, 0]);
        };
        // Storefronts: a fascia per bay with raised lettering (lit at night on
        // most shops) and occasional projecting blade signs.
        for (let i = 0; i < n; i++) {
          const b0 = a0 + len * i / n + 0.36, b1 = a0 + len * (i + 1) / n - 0.36;
          if (b1 - b0 < 1.6) continue;
          const sc = PAL.awning[Math.floor(deco() * PAL.awning.length)];
          B.color(tint(deco() < 0.5 ? PAL.dark : sc, 0.85)).mat(0);
          slab(b0, b1, -0.05, 0.2, 3.66, 4.46, 3);
          const lit = deco() < 0.75, lc = deco() < 0.6 ? [1, 0.86, 0.62] : deco() < 0.5 ? [0.6, 0.9, 1] : [1, 0.55, 0.6];
          B.color(lc).mat(lit ? 5 : 0, lit ? 1.4 + deco() : 0);
          let pp = b0 + 0.3 + deco() * (b1 - b0) * 0.18;
          const end = b1 - 0.3 - deco() * (b1 - b0) * 0.18;
          while (pp < end) {
            const w = 0.12 + deco() * 0.22;
            if (pp + w > end) break;
            if (deco() > 0.1) fq(pp, pp + w, 3.86, 4.24 - (deco() < 0.2 ? 0.08 : 0), 0.205);
            pp += w + 0.05 + (deco() < 0.14 ? 0.24 : 0);
          }
          if (deco() < 0.28) {
            const t = b0 + 0.12;
            B.color(PAL.metal).mat(0); slab(t - 0.03, t + 0.11, 0.22, 1.3, 5.86, 5.92, 1);
            B.color(lc).mat(5, 1.1 + deco()); slab(t, t + 0.08, 0.4, 1.25, 4.6, 5.82, 3);
          }
        }
        // Upper floors: stone sills under each window and shallow hood mouldings,
        // aligned to the facade shader's window grid; lower floors only.
        if (fl) {
          const ncell = Math.max(1, Math.round(len / fl.sp)), spc = len / ncell, limit = Math.min(18, (fl.top ?? h) - 0.6);
          B.color(tint(c, 1.14)).mat(0);
          for (let row = Math.ceil(5.4 / fl.fh); (row + 0.98) * fl.fh < limit; row++) {
            const ys = (row + 0.3) * fl.fh, yl = (row + 0.86) * fl.fh;
            for (let k = 0; k < ncell; k++) {
              const wa = a0 + (k + 0.17) * spc, wb = a0 + (k + 0.83) * spc;
              ledge(wa, wb, ys - 0.1, ys + 0.01, 0.13, true);
              ledge(wa + 0.04, wb - 0.04, yl, yl + 0.12, 0.08, false);
            }
          }
        }
      }
    });
    // Corner turrets frame the opening view down Station Ave toward South St.
    const OPEN_CORNERS = [[-235, 245], [-245, 245], [-235, 355], [-245, 355]];
    function turret(x, z, h, c, lantern) {
      B.at(x, z);
      facade(tint(c, 1.08), false, 3.4, 2.2);
      const ring = B.circle(x, z, 3.4, 8, 3.4, Math.PI / 8);
      B.prism(ring, 0.15, h + 4, false);
      B.color(tint(c, 1.22)).mat(0).prism(B.circle(x, z, 3.75, 8, 3.75, Math.PI / 8), h + 4, h + 4.7, true);
      if (lantern) {
        B.color([1, 0.78, 0.48]).mat(5, 1.8).prism(B.circle(x, z, 2.6, 8, 2.6, Math.PI / 8), h + 4.7, h + 6.2, false);
        pt(x, h + 5.5, z, [1, 0.62, 0.3], 3.5);
      }
      B.color(C(0x2c3c44)).mat(8).frustum(B.circle(x, z, 3.4, 8, 3.4, Math.PI / 8), h + (lantern ? 6.2 : 4.7), B.circle(x, z, 0.12, 8, 0.12, Math.PI / 8), h + (lantern ? 12.5 : 10), false);
    }
    function midrise(x0, z0, x1, z1, h, sides, kind) {
      B.at((x0 + x1) / 2, (z0 + z1) / 2);
      const L0 = [x0, z0, x1, z1];
      const c = kind === "low" ? pick(r() < 0.55 ? PAL.brick : PAL.paint) : pick(r() < 0.6 ? PAL.stone : PAL.brick);
      facade(c, sides.length > 0);
      const fl = { ...fac, top: h };
      let top = h;
      if (h > 34 && r() < 0.65) {
        const h1 = Math.round(h * (0.55 + r() * 0.2)), ins = 3 + r() * 3;
        fl.top = h1;
        B.box(x0, 0.15, z0, x1, h1, z1);
        B.color(tint(c, 1.15)).mat(0).box(x0 - 0.35, h1, z0 - 0.35, x1 + 0.35, h1 + 0.7, z1 + 0.35, 3);
        facade(c, false);
        B.box(x0 + ins, h1, z0 + ins, x1 - ins, h, z1 - ins);
        x0 += ins; z0 += ins; x1 -= ins; z1 -= ins;
      } else B.box(x0, 0.15, z0, x1, h, z1);
      B.color(tint(c, 1.2)).mat(0).box(x0 - 0.45, top, z0 - 0.45, x1 + 0.45, top + 0.9, z1 + 0.45, 3);
      // Roofline variety: mansards, street pediments, or plain roofs with plant.
      const roll = r(), w = x1 - x0, d = z1 - z0, y = top + 0.9;
      if (kind === "low" && roll < 0.3 && w > 8 && d > 8) {
        const k = Math.min(2.6, Math.min(w, d) * 0.2);
        B.color(C(0x2e3a44)).mat(8).frustum([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], y, [[x0 + k, z0 + k], [x1 - k, z0 + k], [x1 - k, z1 - k], [x0 + k, z1 - k]], y + 3.6, true);
        B.color(tint(c, 1.1)).mat(1, 3, 1.6, r());
        const dm = Math.max(1, Math.floor((sides.includes("n") || sides.includes("s") ? w : d) / 7));
        for (let i = 0; i < dm; i++) {
          if (sides.includes("e") || sides.includes("w")) {
            const zc = z0 + d * (i + 0.5) / dm, xe = sides.includes("e") ? x1 - k * 0.55 : x0 + k * 0.55;
            B.box(xe - 0.8, y + 0.6, zc - 0.9, xe + 0.8, y + 2.6, zc + 0.9);
          } else {
            const xc = x0 + w * (i + 0.5) / dm, ze = sides.includes("s") ? z1 - k * 0.55 : z0 + k * 0.55;
            B.box(xc - 0.9, y + 0.6, ze - 0.8, xc + 0.9, y + 2.6, ze + 0.8);
          }
        }
      } else if (roll < 0.55 && sides.length) {
        const sd = sides[0], horiz = sd === "n" || sd === "s", a0 = horiz ? x0 : z0, a1 = horiz ? x1 : z1, m = (a0 + a1) / 2, hw = (a1 - a0) * 0.18;
        const f = sd === "n" ? z0 : sd === "s" ? z1 : sd === "w" ? x0 : x1, o = sd === "n" || sd === "w" ? 1 : -1;
        B.color(tint(c, 1.2)).mat(0);
        if (horiz) B.box(m - hw, y, Math.min(f, f + o * 0.8), m + hw, y + 2.2, Math.max(f, f + o * 0.8), 1);
        else B.box(Math.min(f, f + o * 0.8), y, m - hw, Math.max(f, f + o * 0.8), y + 2.2, m + hw, 1);
        roofStuff(x0, z0, x1, z1, y, kind !== "tower" && r() < 0.35);
      } else roofStuff(x0, z0, x1, z1, y, kind !== "tower" && r() < 0.35);
      // Corner turrets: always at the Station Ave opening corners, sometimes elsewhere.
      const [a0, b0, a1, b1] = L0;
      for (const [qx, qz] of OPEN_CORNERS) {
        const ix = Math.abs(a0 - qx) < 1.5 ? a0 + 3.6 : Math.abs(a1 - qx) < 1.5 ? a1 - 3.6 : null;
        const iz = Math.abs(b0 - qz) < 1.5 ? b0 + 3.6 : Math.abs(b1 - qz) < 1.5 ? b1 - 3.6 : null;
        if (ix !== null && iz !== null) turret(ix, iz, h, c, true);
      }
      if (sides.length >= 2 && kind !== "tower" && r() < 0.12 && w > 12 && d > 12) {
        const ix = sides.includes("w") ? a0 + 3.6 : a1 - 3.6, iz = sides.includes("n") ? b0 + 3.6 : b1 - 3.6;
        turret(ix, iz, h, c, false);
      }
      frontage(a0, b0, a1, b1, h, sides, c, kind === "low" && r() < 0.45, fl);
      B.at((a0 + a1) / 2, (b0 + b1) / 2);
      for (const s of sides) if (r() < 0.75) awnings(x0, z0, x1, z1, s);
    }
    function tower(x0, z0, x1, z1, h, sides) {
      B.at((x0 + x1) / 2, (z0 + z1) / 2);
      const ph = 9 + Math.floor(r() * 3) * 4;
      facade(pick(PAL.stone), true, 4.6, 3.2);
      B.box(x0, 0.15, z0, x1, ph, z1);
      B.color(PAL.dark).mat(0).box(x0 - 0.3, ph, z0 - 0.3, x1 + 0.3, ph + 0.6, z1 + 0.3, 3);
      frontage(x0, z0, x1, z1, ph, sides, pick(PAL.stone), false, { fh: 4.6, sp: 3.2, top: ph });
      B.at((x0 + x1) / 2, (z0 + z1) / 2);
      for (const s of sides) if (r() < 0.5) awnings(x0, z0, x1, z1, s);
      const ins = 3 + r() * 4, g = pick(PAL.glass), fh = 3.8 + r() * 0.6, sp = 1.5 + r() * 1.4, seed = r();
      let a = [x0 + ins, z0 + ins, x1 - ins, z1 - ins];
      const tiers = h > 110 && r() < 0.7 ? 2 : 1;
      let y = ph;
      for (let t = 0; t < tiers; t++) {
        const yt = t === tiers - 1 ? h : Math.round(h * (0.62 + r() * 0.1));
        B.color(g).mat(2, fh, sp, seed).box(a[0], y, a[1], a[2], yt, a[3], 0);
        B.color(PAL.dark).mat(0).box(a[0] - 0.2, yt, a[1] - 0.2, a[2] + 0.2, yt + 0.5, a[3] + 0.2, 3);
        y = yt + 0.5;
        if (t < tiers - 1) { const k = 3 + r() * 3; a = [a[0] + k, a[1] + k, a[2] - k, a[3] - k]; }
      }
      const style = r();
      const cx = (a[0] + a[2]) / 2, cz = (a[1] + a[3]) / 2;
      if (style < 0.35) { // lit crown
        B.color([1, 0.86, 0.62]).mat(5, 2.2).box(a[0] + 0.6, y, a[1] + 0.6, a[2] - 0.6, y + 1.2, a[3] - 0.6, 0);
        B.color(g).mat(2, 4, 2, seed).frustum([[a[0] + 0.6, a[1] + 0.6], [a[2] - 0.6, a[1] + 0.6], [a[2] - 0.6, a[3] - 0.6], [a[0] + 0.6, a[3] - 0.6]], y + 1.2,
          [[cx - 3, cz - 3], [cx + 3, cz - 3], [cx + 3, cz + 3], [cx - 3, cz + 3]], y + 12);
      } else if (style < 0.6) {
        B.color(PAL.metal).mat(0).beam([cx, y, cz], [cx, y + 18 + r() * 14, cz], 0.6);
        pt(cx, y + 30, cz, [1, 0.12, 0.08], 4, 0.8);
      } else roofStuff(a[0], a[1], a[2], a[3], y, false);
    }
    function courtyard(x0, z0, x1, z1) {
      B.at((x0 + x1) / 2, (z0 + z1) / 2).color(PAL.grass).mat(10).box(x0, 0.15, z0, x1, 0.25, z1, 1);
      for (let i = 0; i < 3; i++) tree(x0 + 4 + r() * (x1 - x0 - 8), z0 + 4 + r() * (z1 - z0 - 8), 0.9 + r() * 0.4);
    }
    function plaza(x0, z0, x1, z1) {
      B.at((x0 + x1) / 2, (z0 + z1) / 2).color(tint(PAL.walk, 1.15)).mat(3, 2.4, 2.4).box(x0, 0.15, z0, x1, 0.22, z1, 1);
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      B.color(PAL.concrete).mat(0).prism(B.circle(cx, cz, 3.2, 12), 0.22, 0.8);
      B.color(C(0x9c6a3a)).mat(8).blob(cx, 3.2, cz, 1.2, 2.4, 1.2, r);
      for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) tree(cx + ox * (x1 - x0) * 0.32, cz + oz * (z1 - z0) * 0.32, 1);
    }
    function splits(a, b, n) {
      const w = Array.from({ length: n }, () => 0.7 + r() * 0.6), s = w.reduce((p, q) => p + q, 0);
      const out = [a]; let acc = a;
      for (let i = 0; i < n - 1; i++) { acc += (b - a) * w[i] / s; out.push(Math.round(acc)); }
      out.push(b); return out;
    }
    function block(x0, z0, x1, z1) {
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, dt = downtown(cx, cz);
      const kind = dt > 0.42 ? "tower" : dt > 0.14 ? "mid" : "low";
      const nx = kind === "tower" ? 2 : kind === "mid" ? 2 + (r() < 0.5) : 3 + (r() < 0.4);
      const nz = kind === "tower" ? 2 : kind === "mid" ? 2 + (r() < 0.5) : 3 + (r() < 0.4);
      const xs = splits(x0 + WALK, x1 - WALK, nx), zs = splits(z0 + WALK, z1 - WALK, nz);
      let towers = 0;
      for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
        const sides = [];
        if (j === 0) sides.push("n"); if (j === nz - 1) sides.push("s"); if (i === 0) sides.push("w"); if (i === nx - 1) sides.push("e");
        const g = 0.5;
        const lx0 = xs[i] + (i ? g : 0), lx1 = xs[i + 1] - (i < nx - 1 ? g : 0), lz0 = zs[j] + (j ? g : 0), lz1 = zs[j + 1] - (j < nz - 1 ? g : 0);
        if (!sides.length) { courtyard(lx0 + 1, lz0 + 1, lx1 - 1, lz1 - 1); continue; }
        if (r() < 0.06 && kind !== "tower") { plaza(lx0, lz0, lx1, lz1); continue; }
        if (kind === "tower" && (towers < 2 && r() < 0.6 || (i === 1 && j === 0 && towers === 0))) {
          towers++; tower(lx0, lz0, lx1, lz1, Math.round(70 + 150 * dt * (0.6 + r() * 0.6)), sides);
        } else if (kind === "low") midrise(lx0, lz0, lx1, lz1, Math.round(9 + r() * 15 + dt * 40), sides, "low");
        else midrise(lx0, lz0, lx1, lz1, Math.round(18 + r() * 22 + dt * 90), sides, kind);
      }
    }

    // ---------- landmarks ----------
    function terminal(x0, z0) { // NE of (-240,240): grand train hall with a glass barrel vault
      const cx = x0 + 50; B.at(cx, z0 + 50);
      B.color(tint(PAL.walk, 1.2)).mat(3, 3, 3).box(x0 + 5, 0.15, z0 + 5, x0 + 95, 0.22, z0 + 95, 1);
      const za = z0 + 12, zb = z0 + 92, R = 26, y0 = 12;
      facade(C(0xcfb08a), true, 6, 4.5);
      B.box(cx - R - 4, 0.15, za, cx - R, y0, zb); B.box(cx + R, 0.15, za, cx + R + 4, y0, zb);
      const N = 16, arc = i => [cx - R * Math.cos(i / N * Math.PI), y0 + R * Math.sin(i / N * Math.PI)];
      for (let i = 0; i < N; i++) {
        const [xa, ya] = arc(i), [xb, yb] = arc(i + 1);
        const n = norm([(xa + xb) / 2 - cx, (ya + yb) / 2 - y0, 0]);
        B.color(C(0x4a6470)).mat(2, 3.2, 2.2, 0.3);
        B.quad([xa, ya, za], [xb, yb, za], [xb, yb, zb], [xa, ya, zb], n, 0, zb - za);
        if (i % 2 === 0) { B.color(PAL.metal).mat(0); for (let z = za; z <= zb; z += 10) B.beam([xa, ya + 0.2, z], [xb, yb + 0.2, z], 0.5); }
      }
      for (const [z, s] of [[za, -1], [zb, 1]]) { // arched end screens with stone frame
        for (let i = 0; i < N; i++) {
          const [xa, ya] = arc(i), [xb, yb] = arc(i + 1);
          B.color(C(0x3e5864)).mat(2, 3, 2.5, 0.6);
          B.tri([cx, y0, z], [xa, ya, z], [xb, yb, z], [0, 0, s], [0, 0, s], [0, 0, s], [cx, y0], [xa, ya], [xb, yb]);
          B.tri([cx, y0, z], [xb, yb, z], [xa, ya, z], [0, 0, s], [0, 0, s], [0, 0, s], [cx, y0], [xb, yb], [xa, ya]);
          B.color(C(0xd9bf98)).mat(0).beam([xa, ya, z + s * 0.6], [xb, yb, z + s * 0.6], 1.6);
        }
        facade(C(0xd9bf98), true, 6, 5);
        B.box(cx - R - 6, 0.15, z - 3, cx + R + 6, y0, z + 3);
      }
      // clock tower at the corner nearest the intersection
      const tx = x0 + 10, tz = z0 + 90; B.at(tx, tz);
      facade(C(0xd2b48f), false, 5, 3).box(tx - 6, 0.15, tz - 6, tx + 6, 46, tz + 6);
      B.color(C(0xe8d7b0)).mat(0).box(tx - 6.6, 46, tz - 6.6, tx + 6.6, 47.5, tz + 6.6, 3);
      B.color(C(0x2f4f4a)).frustum([[tx - 6.6, tz - 6.6], [tx + 6.6, tz - 6.6], [tx + 6.6, tz + 6.6], [tx - 6.6, tz + 6.6]], 47.5, [[tx, tz], [tx + 0.01, tz], [tx + 0.01, tz + 0.01], [tx, tz + 0.01]], 60, false);
      B.color([1, 0.88, 0.6]).mat(5, 2.5);
      for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = [tx + nx * 6.05, 40, tz + nz * 6.05], n = [nx, 0, nz];
        const ring = B.circle(0, 0, 3, 16);
        for (let i = 0; i < 16; i++) {
          const j = (i + 1) % 16, P2 = q => nx ? [c[0], c[1] + q[1], c[2] + q[0]] : [c[0] + q[0], c[1] + q[1], c[2]];
          const a = P2(ring[i]), b = P2(ring[j]);
          if (dot(cross(sub(a, c), sub(b, c)), n) > 0) B.tri(c, a, b, n, n, n, [0, 0], [0, 0], [0, 0]); else B.tri(c, b, a, n, n, n, [0, 0], [0, 0], [0, 0]);
        }
        pt(c[0] + nx, 40, c[2] + nz, [1, 0.8, 0.5], 7);
      }
    }
    function park(x0, z0) { // NE of (0,0)
      const cx = x0 + 50, cz = z0 + 50;
      B.at(cx, cz).color(PAL.grass).mat(10).box(x0 + 3, 0.15, z0 + 3, x0 + 97, 0.24, z0 + 97, 1);
      B.color(C(0xb7a68a)).mat(3, 1.2, 1.2);
      B.box(cx - 2.5, 0.15, z0 + 3, cx + 2.5, 0.28, z0 + 97, 1); B.box(x0 + 3, 0.15, cz - 2.5, x0 + 97, 0.28, cz + 2.5, 1);
      B.prism(B.circle(cx, cz, 14, 24), 0.15, 0.3);
      B.color(PAL.white).mat(0).frustum(B.circle(cx, cz, 6, 20), 0.3, B.circle(cx, cz, 6.4, 20), 1.0, true);
      B.color(C(0x123848)).mat(6).prism(B.circle(cx, cz, 5.6, 20), 0.9, 1.02);
      B.color(PAL.white).mat(0).prism(B.circle(cx, cz, 0.7, 8), 1.0, 4.2).frustum(B.circle(cx, cz, 0.8, 12), 4.2, B.circle(cx, cz, 2.6, 12), 4.8);
      for (let i = 0; i < 10; i++) pt(cx + Math.cos(i) * 1.6, 5.2 + (i % 3) * 0.5, cz + Math.sin(i) * 1.6, [0.7, 0.85, 1], 1.6);
      // pond
      const pond = Array.from({ length: 18 }, (_, i) => { const a = i / 18 * Math.PI * 2, rr = 13 + Math.sin(i * 1.7) * 2.5; return [x0 + 76 + Math.cos(a) * rr, z0 + 76 + Math.sin(a) * rr * 0.8]; });
      B.color(C(0x9a9080)).mat(0).prism(pond.map(([x, z]) => [x0 + 76 + (x - x0 - 76) * 1.1, z0 + 76 + (z - z0 - 76) * 1.1]), 0.15, 0.32);
      B.color(C(0x0e3240)).mat(6).prism(pond, 0.15, 0.34);
      // pavilion
      const gx = x0 + 24, gz = z0 + 76;
      B.color(PAL.white).mat(0).prism(B.circle(gx, gz, 6.5, 8), 0.15, 0.9);
      for (const [px, pz] of B.circle(gx, gz, 5.4, 8)) B.box(px - 0.25, 0.9, pz - 0.25, px + 0.25, 5.6, pz + 0.25, 0);
      B.color(PAL.white).prism(B.circle(gx, gz, 6.2, 8), 5.6, 6.3);
      B.color(C(0x4f8a78)).mat(8).dome(gx, 6.3, gz, 6, 4, 12, 4);
      pt(gx, 4.5, gz, LAMP, 4);
      for (let i = 0; i < 46; i++) {
        const x = x0 + 8 + r() * 84, z = z0 + 8 + r() * 84;
        if (Math.abs(x - cx) < 6 || Math.abs(z - cz) < 6 || Math.hypot(x - cx, z - cz) < 18 || Math.hypot(x - x0 - 76, z - z0 - 76) < 18 || Math.hypot(x - gx, z - gz) < 10) continue;
        tree(x, z, 0.9 + r() * 0.7, r() < 0.2 ? 1 : 0);
      }
      for (let k = -40; k <= 40; k += 20) { if (k) { lamp(cx + 3.2, cz + k, -1, 0); lamp(cx + k, cz + 3.2, 0, -1); } }
    }
    function spire(x0, z0) { // NE of (240,-240): twisting supertall
      const cx = x0 + 50, cz = z0 + 50;
      B.at(cx, cz).color(tint(PAL.walk, 1.25)).mat(3, 4, 4).box(x0 + 5, 0.15, z0 + 5, x0 + 95, 0.24, z0 + 95, 1);
      B.color(C(0x2c4656)).mat(2, 5, 3, 0.1).prism(B.circle(cx, cz, 30, 8, 30, Math.PI / 8), 0.24, 11);
      B.color(PAL.dark).mat(0).prism(B.circle(cx, cz, 31, 8, 31, Math.PI / 8), 11, 12);
      const levels = 58, H = 5;
      const ring = i => { const t = i / levels, rad = 21 - 14 * Math.pow(t, 1.25); return B.circle(cx, cz, rad, 8, rad, i * 0.028 + Math.PI / 8); };
      for (let i = 0; i < levels; i++) {
        B.color(C(0x355a6e)).mat(2, 5, 2.6, 0.77).frustum(ring(i), 12 + i * H, ring(i + 1), 12 + (i + 1) * H, false);
        if (i % 12 === 11) B.color([1, 0.85, 0.6]).mat(5, 2.4).frustum(ring(i + 1).map(([x, z]) => [cx + (x - cx) * 1.04, cz + (z - cz) * 1.04]), 12 + (i + 1) * H - 0.6, ring(i + 1).map(([x, z]) => [cx + (x - cx) * 1.04, cz + (z - cz) * 1.04]), 12 + (i + 1) * H, false);
      }
      const top = 12 + levels * H, tr = ring(levels);
      B.color(PAL.metal).mat(0);
      for (const [x, z] of tr) B.beam([x, top, z], [cx, top + 34, cz], 0.6);
      B.color([1, 0.8, 0.55]).mat(5, 3).frustum(tr, top, tr.map(([x, z]) => [cx + (x - cx) * 0.6, cz + (z - cz) * 0.6]), top + 6);
      B.color(PAL.metal).mat(8).frustum(B.circle(cx, cz, 0.9, 6), top + 6, B.circle(cx, cz, 0.15, 6), top + 70, false);
      pt(cx, top + 70, cz, [1, 0.1, 0.05], 9, 0.7);
      pt(cx, top + 4, cz, [1, 0.75, 0.45], 26);
      for (const [x, z] of B.circle(cx, cz, 36, 8)) { lamp(x, z, (cx - x) / 36, (cz - z) / 36); }
    }
    function stadium(x0, z0) { // NE of (-240,-240)
      const cx = x0 + 50, cz = z0 + 50;
      B.at(cx, cz).color(tint(PAL.walk, 1.1)).mat(3, 3, 3).box(x0 + 5, 0.15, z0 + 5, x0 + 95, 0.22, z0 + 95, 1);
      B.color(C(0x3f7a3a)).mat(10, 1).box(cx - 30, 0.15, cz - 21, cx + 30, 0.4, cz + 21, 1);
      B.color(C(0xb35a3a)).mat(0).prism(B.circle(cx, cz, 34, 32, 25), 0.15, 0.38, true);
      B.color(C(0x3f7a3a)).mat(10, 1).box(cx - 28, 0.38, cz - 18, cx + 28, 0.45, cz + 18, 1);
      const seg = 40;
      for (let t = 0; t < 6; t++) {
        const rx = 35 + t * 2.4, rz = 26 + t * 2.4, y = 1.2 + t * 2.1;
        const inner = B.circle(cx, cz, rx, seg, rz), outer = B.circle(cx, cz, rx + 2.4, seg, rz + 2.4);
        B.color(t % 2 ? C(0x2a6b7a) : C(0xd06b3a)).mat(0);
        for (let i = 0; i < seg; i++) {
          const j = (i + 1) % seg, a = inner[i], b = inner[j], c = outer[j], d = outer[i];
          B.quad([a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]], [d[0], y, d[1]], [0, 1, 0]);
          const n = norm([cx - (a[0] + b[0]) / 2, 0, cz - (a[1] + b[1]) / 2]);
          B.quad([a[0], y - 2.1, a[1]], [b[0], y - 2.1, b[1]], [b[0], y, b[1]], [a[0], y, a[1]], n);
        }
      }
      facade(C(0xd8d2c4), false, 4.4, 6).prism(B.circle(cx, cz, 49.6, seg, 40.6), 0.15, 15.5, false);
      const roofIn = B.circle(cx, cz, 41, seg, 32), roofOut = B.circle(cx, cz, 50.5, seg, 41.5);
      B.color(PAL.white).mat(0);
      for (let i = 0; i < seg; i++) {
        const j = (i + 1) % seg, a = roofIn[i], b = roofIn[j], c = roofOut[j], d = roofOut[i];
        B.face([a[0], 18.5, a[1]], [b[0], 18.5, b[1]], [c[0], 16.5, c[1]], [d[0], 16.5, d[1]], [0, 1, 0]);
        B.face([a[0], 18.3, a[1]], [b[0], 18.3, b[1]], [c[0], 16.3, c[1]], [d[0], 16.3, d[1]], [0, -1, 0]);
      }
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const lx = cx + sx * 42, lz = cz + sz * 34;
        B.color(PAL.metal).mat(0).beam([lx, 0.15, lz], [lx, 34, lz], 1.0);
        B.color([0.9, 0.95, 1]).mat(5, 4).box(lx - 2.5, 33, lz - 2.5, lx + 2.5, 37, lz + 2.5);
        for (let k = 0; k < 4; k++) pt(lx - sx * 1.5 + (k % 2) * 1.2 - 0.6, 34 + (k >> 1) * 1.6, lz - sz * 1.5, [0.85, 0.92, 1], 6);
      }
    }
    function observatory(x0, z0) { // NE of (0,-360), on a terraced knoll beyond the north edge
      const cx = x0 + 50, cz = z0 + 50;
      B.at(cx, cz);
      B.color(PAL.grass).mat(10).frustum(B.circle(cx, cz, 48, 28), 0, B.circle(cx, cz, 40, 28), 5);
      B.color(C(0xcfc2a8)).mat(0).prism(B.circle(cx, cz, 40.6, 28), 4.6, 5.3);
      B.color(PAL.grass).mat(10).frustum(B.circle(cx, cz, 38, 28), 5.3, B.circle(cx, cz, 26, 28), 11);
      B.color(C(0xcfc2a8)).mat(0).prism(B.circle(cx, cz, 26.5, 28), 10.6, 11.4);
      B.color(C(0xb8ae9a)).mat(3, 1.5, 1.5).prism(B.circle(cx, cz, 24, 28), 11.4, 11.6);
      facade(C(0xe9e2d2), false, 5, 4).prism(B.circle(cx, cz, 13, 24), 11.6, 22);
      B.color(C(0xd6cdb8)).mat(0).prism(B.circle(cx, cz, 13.8, 24), 22, 23);
      B.color(PAL.white).mat(8).dome(cx, 23, cz, 13.2, 13.2, 24, 8, (i) => i === 6 || i === 7 ? C(0x15202a) : C(0xf1efe8));
      for (const [ox, oz] of [[-17, 14], [17, 14]]) {
        facade(C(0xe9e2d2), false, 4, 3).prism(B.circle(cx + ox, cz + oz, 4.5, 16), 11.6, 16);
        B.color(C(0xf1efe8)).mat(8).dome(cx + ox, 16, cz + oz, 4.6, 4.6, 16, 5);
      }
      pt(cx - 2, 33, cz - 8, [0.6, 0.75, 1], 5);
      for (const [x, z] of B.circle(cx, cz, 30, 10)) pt(x, 12.5, z, LAMP, 2.5);
    }
    function market(x0, z0) { // NE of (120,240)
      B.at(x0 + 50, z0 + 50).color(tint(PAL.walk, 1.2)).mat(3, 1.8, 1.8).box(x0 + 5, 0.15, z0 + 5, x0 + 95, 0.22, z0 + 95, 1);
      const hx0 = x0 + 8, hx1 = x0 + 92, hz0 = z0 + 8, hz1 = z0 + 50;
      facade(C(0xa8573e), true, 7.6, 5);
      B.box(hx0, 0.15, hz0, hx1, 8, hz1, 0);
      const teeth = 6, tw = (hz1 - hz0) / teeth;
      for (let k = 0; k < teeth; k++) {
        const za = hz0 + k * tw, zb = za + tw;
        B.color(C(0x5f7f88)).mat(2, 1.2, 1.6, 0.4).quad([hx0, 8, za], [hx1, 8, za], [hx1, 12.5, za], [hx0, 12.5, za], [0, 0, -1], 0, hx1 - hx0);
        B.color(C(0x7d3b2c)).mat(0).face([hx0, 12.5, za], [hx1, 12.5, za], [hx1, 8, zb], [hx0, 8, zb], [0, 1, 0.5]);
        for (const x of [hx0, hx1]) {
          const n = [x === hx0 ? -1 : 1, 0, 0];
          B.color(C(0xa8573e)).mat(0);
          if (x === hx0) B.tri([x, 8, za], [x, 8, zb], [x, 12.5, za], n, n, n, [0, 0], [0, 0], [0, 0]);
          else B.tri([x, 8, za], [x, 12.5, za], [x, 8, zb], n, n, n, [0, 0], [0, 0], [0, 0]);
        }
      }
      B.color(PAL.white).mat(0).box(hx0 - 0.4, 8, hz1 - 0.2, hx1 + 0.4, 8.8, hz1 + 0.6, 3);
      const stripes = [C(0xb8322a), C(0xe8dcc0), C(0x2b6a6a), C(0xd09a2a), C(0x3a4f8a)];
      let s = 0;
      for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
        const sx = x0 + 12 + i * 13.5, sz = z0 + 60 + j * 11, w = 4.5, d = 3.5;
        B.at(sx, sz).color(PAL.wood).mat(0).box(sx - w + 0.5, 0.22, sz - d + 0.5, sx + w - 0.5, 1.1, sz + d - 0.5);
        for (const [px, pz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) B.box(sx + px * (w - 0.3) - 0.08, 0.22, sz + pz * (d - 0.3) - 0.08, sx + px * (w - 0.3) + 0.08, 2.8, sz + pz * (d - 0.3) + 0.08, 0);
        B.color(stripes[s++ % stripes.length]).mat(0).frustum([[sx - w, sz - d], [sx + w, sz - d], [sx + w, sz + d], [sx - w, sz + d]], 2.8,
          [[sx - 0.4, sz - 0.2], [sx + 0.4, sz - 0.2], [sx + 0.4, sz + 0.2], [sx - 0.4, sz + 0.2]], 4.2);
        pt(sx, 2.4, sz, LAMP, 2.2);
      }
      B.color(PAL.metal).mat(0);
      for (let i = 0; i <= 6; i++) B.box(x0 + 5.5 + i * 13.5 - 0.1, 0.22, z0 + 54 - 0.1, x0 + 5.5 + i * 13.5 + 0.1, 6, z0 + 54 + 0.1, 0);
      for (let i = 0; i < 6; i++) for (let k = 0; k <= 8; k++) {
        const t = k / 8, x = x0 + 5.5 + (i + t) * 13.5, y = 6 - Math.sin(t * Math.PI) * 1.2;
        pt(x, y, z0 + 54, [1, 0.72, 0.4], 0.9);
        pt(x, y - 0.3, z0 + 92 - t * 2, [1, 0.72, 0.4], 0.9);
      }
    }
    function wharf(x0, z0) { // NE of (360,120): pier over the water with a wheel and lighthouse
      B.at(x0 + 50, z0 + 50);
      B.color(PAL.wood).mat(3, 0.35, 6).box(QUAY, -0.6, z0 + 12, x0 + 105, 0.15, z0 + 92, 1);
      B.color(C(0x3a2e24)).mat(0);
      for (let x = QUAY + 6; x < x0 + 105; x += 8) for (const z of [z0 + 12.5, z0 + 91.5]) B.box(x - 0.35, -1.2, z - 0.35, x + 0.35, 1.2, z + 0.35, 1);
      B.color(PAL.white).mat(0);
      for (const z of [z0 + 12.3, z0 + 91.7]) B.box(QUAY + 1, 1.0, z - 0.06, x0 + 105, 1.12, z + 0.06, 1);
      // warehouse
      facade(C(0x8c3f30), true, 4.5, 4).box(QUAY + 6, 0.15, z0 + 16, QUAY + 34, 8, z0 + 40, 0);
      B.color(C(0x4a5560)).mat(0);
      B.face([QUAY + 5.5, 8, z0 + 15.5], [QUAY + 34.5, 8, z0 + 15.5], [QUAY + 34.5, 12, z0 + 28], [QUAY + 5.5, 12, z0 + 28], [0, 1, -1]);
      B.face([QUAY + 5.5, 8, z0 + 40.5], [QUAY + 34.5, 8, z0 + 40.5], [QUAY + 34.5, 12, z0 + 28], [QUAY + 5.5, 12, z0 + 28], [0, 1, 1]);
      B.color(C(0x8c3f30)).mat(0);
      for (const x of [QUAY + 6, QUAY + 34]) { const n = [x < QUAY + 20 ? -1 : 1, 0, 0]; B.face([x, 8, z0 + 16], [x, 8, z0 + 40], [x, 12, z0 + 28], [x, 12, z0 + 28], n); }
      // wheel supports (the rim rotates in a separate dynamic mesh)
      const W = WHEEL;
      B.color(C(0xe8e4da)).mat(0);
      for (const sx of [-3.5, 3.5]) for (const sz of [-15, 15]) B.beam([W.x + sx, 0.15, W.z + sz], [W.x + sx * 0.4, W.y, W.z], 0.9);
      B.beam([W.x - 3, W.y, W.z], [W.x + 3, W.y, W.z], 1.2);
      // lighthouse
      const lx = x0 + 98, lz = z0 + 84; B.at(lx, lz);
      B.color(C(0x6d6a62)).mat(0).prism(B.circle(lx, lz, 5.5, 14), -1.2, 0.6);
      for (let k = 0; k < 6; k++) {
        const ra = 3.2 - k * 0.22, rb = 3.2 - (k + 1) * 0.22;
        B.color(k % 2 ? C(0xb32a22) : C(0xf0ece2)).mat(0).frustum(B.circle(lx, lz, ra, 14), 0.6 + k * 3.6, B.circle(lx, lz, rb, 14), 0.6 + (k + 1) * 3.6, false);
      }
      B.color(PAL.dark).mat(0).prism(B.circle(lx, lz, 2.6, 14), 22.2, 22.7);
      B.color([1, 0.85, 0.55]).mat(5, 5).prism(B.circle(lx, lz, 1.4, 10), 22.7, 25, false);
      B.color(C(0xb32a22)).mat(8).dome(lx, 25, lz, 1.7, 1.6, 10, 3);
      pt(lx, 24, lz, [1, 0.8, 0.5], 22);
      for (let x = QUAY + 10; x < x0 + 100; x += 18) { pt(x, 3.8, z0 + 13, LAMP, 2.4); pt(x, 3.8, z0 + 91, LAMP, 2.4); B.at(x, z0 + 13).color(PAL.metal).mat(0).box(x - 0.08, 0.15, z0 + 12.9, x + 0.08, 3.8, z0 + 13.1, 0); B.box(x - 0.08, 0.15, z0 + 90.9, x + 0.08, 3.8, z0 + 91.1, 0); }
    }

    // ---------- inner blocks ----------
    const marks = { "-230,130": terminal, "10,-110": park, "250,-350": spire, "-230,-350": stadium, "130,130": market };
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      const x0 = GRID[i] + HALF, x1 = GRID[i + 1] - HALF, z0 = GRID[j] + HALF, z1 = GRID[j + 1] - HALF;
      B.at((x0 + x1) / 2, (z0 + z1) / 2).color(PAL.walk).mat(3, 1.5, 1.5).box(x0, 0, z0, x1, 0.15, z1, 1);
      const L = marks[x0 + "," + z0];
      if (L) L(x0, z0); else block(x0, z0, x1, z1);
    }
    // perimeter walks and promenade
    B.color(PAL.walk).mat(3, 1.5, 1.5);
    for (let z = -EDGE - 7; z < EDGE + 7; z += 120) {
      const z1 = Math.min(z + 120, EDGE + 7);
      B.at(-EDGE - 3, z + 30).box(-EDGE - 7, 0, z, -EDGE, 0.15, z1, 1);
      B.at(EDGE + 3, z + 30).color(tint(PAL.walk, 1.12)).mat(3, 3, 0.6).box(EDGE, 0, z, QUAY, 0.15, z1, 1).color(PAL.walk).mat(3, 1.5, 1.5);
    }
    for (let x = -EDGE; x < EDGE; x += 120) {
      const x1 = Math.min(x + 120, EDGE);
      B.at(x + 30, -EDGE - 3).box(x, 0, -EDGE - 7, x1, 0.15, -EDGE, 1);
      B.at(x + 30, EDGE + 3).box(x, 0, EDGE, x1, 0.15, EDGE + 7, 1);
    }
    // quay wall + railing along the water
    for (let z = -1100; z < 1100; z += 120) {
      B.at(QUAY, z + 60).color(C(0x8a8478)).mat(0).box(QUAY - 0.8, -1.4, z, QUAY, 0.16, z + 120, 1);
      B.color(PAL.metal);
      for (let k = z; k < z + 120; k += 3) if (k < 20 || k > 104) B.box(QUAY - 0.7, 0.16, k, QUAY - 0.6, 1.1, k + 0.1, 1);
      const r0 = z, r1 = z + 120;
      if (r1 <= 20 || r0 >= 104) B.box(QUAY - 0.72, 1.05, r0, QUAY - 0.58, 1.15, r1, 1);
      else { if (r0 < 20) B.box(QUAY - 0.72, 1.05, r0, QUAY - 0.58, 1.15, 20, 1); if (r1 > 104) B.box(QUAY - 0.72, 1.05, 104, QUAY - 0.58, 1.15, r1, 1); }
    }

    // ---------- streetscape ----------
    const nearX = (x) => GRID.some(c => Math.abs(x - c) < 18);
    for (const c of GRID) for (const side of [-1, 1]) {
      for (let k = -EDGE + 4; k < EDGE - 4; k += 2) {
        if (nearX(k)) continue;
        const outer = (c === -360 && side < 0) || (c === 360 && side > 0);
        // north-south avenue at x=c
        {
          const x = c + side * (HALF + 1.6), z = k, dt = downtown(x, z);
          const sp = dt > 0.42 ? 22 : 16;
          if (((k + 400) % sp) < 2 && !(c === 360 && side > 0)) tree(x, z, 0.85 + r() * 0.35, r() < 0.12 ? 1 : 0);
          if (((k + 409) % 36) < 2) lamp(c + side * (HALF + 0.6), z, -side, 0);
        }
        // east-west street at z=c
        {
          const z = c + side * (HALF + 1.6), x = k, dt = downtown(x, z);
          const sp = dt > 0.42 ? 22 : 16;
          if (((k + 400) % sp) < 2) tree(x, z, 0.85 + r() * 0.35, r() < 0.12 ? 1 : 0);
          if (((k + 427) % 36) < 2) lamp(x, c + side * (HALF + 0.6), 0, -side);
        }
        void outer;
      }
    }
    // traffic signals at every intersection
    const signal = B.detail((gx, gz, sx, sz) => {
      const x = gx + sx * (HALF + 1), z = gz + sz * (HALF + 1);
      if (Math.abs(x) > EDGE + 6 || Math.abs(z) > EDGE + 6) return;
      SIGNALS.push(x, z, sx, sz);   // swapped (w = -7) for modelled signals
      B.at(x, z).color(PAL.metal).mat(0, 0, 0, -7).box(x - 0.12, 0.15, z - 0.12, x + 0.12, 6.2, z + 0.12);
      B.beam([x, 6, z], [x - sx * 6, 6, z], 0.14); B.beam([x, 6, z], [x, 6, z - sz * 6], 0.14);
      B.color(C(0x1b1d20)).box(x - sx * 6 - 0.25, 4.9, z - 0.25, x - sx * 6 + 0.25, 6, z + 0.25, 3);
      B.box(x - 0.25, 4.9, z - sz * 6 - 0.25, x + 0.25, 6, z - sz * 6 + 0.25, 3);
      B.color(C(0x1b1d20)).box(x - 0.17, 2.45, z - 0.17, x + 0.17, 3.0, z + 0.17, 3);
      pt(x - sx * 0.2, 2.8, z, [1, 0.5, 0.16], 0.55);
      pt(x, 2.62, z - sz * 0.2, [0.82, 0.93, 1], 0.5);
    });
    for (const gx of GRID) for (const gz of GRID) for (const [sx, sz] of [[1, 1], [-1, -1]]) signal(gx, gz, sx, sz);

    // ---------- outskirts (beyond the drivable grid) ----------
    const isOut = (x, z) => x < -392 || z < -392 || z > 392;
    for (let gx = -1100; gx < 380; gx += 34) for (let gz = -1100; gz < 1100; gz += 34) {
      const x = gx + 17, z = gz + 17;
      if (!isOut(x, z) || x > 352) continue;
      if (x > -10 && x < 128 && z > -490 && z < -370) continue;
      const far = Math.max(-x - EDGE, -z - EDGE, z - EDGE, 0);
      if (r() < 0.16) { if (far < 300) tree(x + (r() - 0.5) * 20, z + (r() - 0.5) * 20, 1 + r() * 0.5); continue; }
      const w = 14 + r() * 16, d = 14 + r() * 16, ox = x + (r() - 0.5) * (30 - w) - w / 2, oz = z + (r() - 0.5) * (30 - d) - d / 2;
      let h = (8 + r() * 26) * (1.1 - Math.min(far / 1400, 0.55));
      B.at(x, z);
      if (r() < 0.06) { h = 50 + r() * 80; B.color(pick(PAL.glass)).mat(2, 4, 2, r()).box(ox, 0, oz, ox + w, h, oz + d); }
      else { facade(pick(r() < 0.5 ? PAL.brick : PAL.stone), false); B.box(ox, 0, oz, ox + w, h, oz + d); }
    }
    // green belt just outside the perimeter walks
    for (let k = -EDGE - 20; k <= EDGE + 6; k += 13) {
      tree(-EDGE - 14 + r() * 4, k, 1 + r() * 0.4); tree(k, -EDGE - 14 + r() * 4, 1 + r() * 0.4);
      if (k < EDGE - 8) tree(k, EDGE + 14 + r() * 4, 1 + r() * 0.4);
    }
    // far shore silhouette across the bay
    for (let z = -2600; z < 2600; z += 55) {
      const x = 1700 + r() * 200, w = 25 + r() * 40, h = 10 + r() * 45 + (Math.abs(z) < 700 ? r() * 60 : 0);
      B.at(x, z).color(pick(PAL.stone)).mat(1, 4, 4, r()).box(x, -1.2, z, x + w, h, z + 40);
    }
    // Station Ave opening approach (x=-240, z 250-360): lit storefront trims and
    // parked cars on kerbs away from the route lane and the study sightlines.
    const parked = (x, z, dir, paint) => {
      // The realistic renderer swaps these (w = -7) for full sedans.
      PARKED.push(x, z, dir > 0 ? Math.PI : 0, pk % 6);
      B.at(x, z).color(C(0x101215)).mat(0, 0, 0, -7);
      for (const ax of [-1.35, 1.35]) for (const sx of [-0.82, 0.82]) B.box(x + sx - 0.12, 0, z + ax - 0.33, x + sx + 0.12, 0.66, z + ax + 0.33);
      B.color(paint).mat(8, 0, 0, -7).box(x - 0.88, 0.3, z - 2.2, x + 0.88, 0.86, z + 2.2);
      const f = dir, cab = (a, b) => [[x - 0.82, z + a], [x + 0.82, z + a], [x + 0.82, z + b], [x - 0.82, z + b]];
      B.color(C(0x0a0e13)).mat(9, 0, 0, -7).frustum(cab(-1.6 * f, 1.15 * f), 0.86, [[x - 0.66, z - 0.9 * f], [x + 0.66, z - 0.9 * f], [x + 0.66, z + 0.35 * f], [x - 0.66, z + 0.35 * f]], 1.36, false);
      B.color(paint).mat(8, 0, 0, -7).flat(x - 0.66, Math.min(z - 0.9 * f, z + 0.35 * f), x + 0.66, Math.max(z - 0.9 * f, z + 0.35 * f), 1.36);
      B.color([0.35, 0.03, 0.02]).mat(5, 1, 0, -7).box(x - 0.8, 0.62, z - 2.22 * f - 0.02, x + 0.8, 0.7, z - 2.22 * f + 0.02, 0);
    };
    const parkedPaint = [0x2b3440, 0x5b1a1e, 0x8d9296, 0x1d2a24, 0x40372c, 0x14181f].map(C);
    let pk = 0;
    for (const z of [291, 297.5, 311, 317.5, 331, 344]) parked(-248.4, z, 1, parkedPaint[pk++ % 6]);
    for (const z of [347]) parked(-231.6, z, -1, parkedPaint[pk++ % 6]);
    for (const z of [197, 204, 211]) parked(-231.6, z, -1, parkedPaint[pk++ % 6]);
    const trims = [[1, 0.62, 0.3], [0.35, 0.85, 0.9], [1, 0.42, 0.32], [0.95, 0.8, 0.5]];
    for (const [fx, out] of [[-225, -1], [-255, 1]]) for (let z = 252; z < 350; z += 8.5) {
      if (r() < 0.3) continue;
      const c = trims[Math.floor(r() * trims.length)], w = 4 + r() * 3;
      B.at(fx, z).color(c).mat(5, 1.6 + r() * 0.8);
      B.box(Math.min(fx, fx + out * 0.12), 3.72, z, Math.max(fx, fx + out * 0.12), 3.8, z + w, 0);
      if (r() < 0.35) B.box(Math.min(fx, fx + out * 1.1), 4.4, z + 0.4, Math.max(fx, fx + out * 1.1), 5.6, z + 0.5, 0);
      pt(fx + out * 0.5, 3.6, z + w / 2, c.map(v => v * 0.55), 1.6);
    }
    observatory(10, -470);
    wharf(370, 10);
    return { B, G, points: P, trees: TREES, parked: PARKED, lamps: LAMPS, signals: SIGNALS };
  }

  const WHEEL = { x: 452, y: 32, z: 52, r: 26, n: 16 };
  function buildWheel() {
    const B = Builder(false), P = [];
    B.color(C(0xf2efe6)).mat(0);
    const ring = (x, rad) => Array.from({ length: 48 }, (_, i) => [x, rad * Math.cos(i / 48 * 2 * Math.PI), rad * Math.sin(i / 48 * 2 * Math.PI)]);
    for (const x of [-1.6, 1.6]) {
      const a = ring(x, WHEEL.r), b = ring(x, WHEEL.r - 1.6);
      for (let i = 0; i < 48; i++) { B.beam(a[i], a[(i + 1) % 48], 0.45); if (i % 2 === 0) B.beam(b[i], b[(i + 1) % 48], 0.3); }
      for (let i = 0; i < WHEEL.n; i++) B.beam([x * 0.5, 0, 0], a[i * 3], 0.22);
    }
    for (let i = 0; i < 48; i += 2) B.beam(ring(-1.6, WHEEL.r)[i], ring(1.6, WHEEL.r)[i], 0.25);
    for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2; P.push([0, Math.cos(a) * (WHEEL.r + 0.3), Math.sin(a) * (WHEEL.r + 0.3)]); }
    return { B, lights: P };
  }

  // Traffic paints; index 0 is the original blue-grey used by the studies.
  const CAR_PAINTS = [0x4a5f70, 0x7a1d22, 0x1c1f24, 0xa9adb2, 0x2d3f5a, 0x5d6a5a];
  // Smoothly shaded original sedan: a lofted superellipse body with wheel
  // arches, a separate greenhouse (glass, pillars, roof), conformal lamps and
  // trim, mirrors and profiled tyres with five-spoke rims. Footprint matches
  // the previous model (about 1.98 x 4.84 m, +z forward).
  function buildCar(ego = false, paintHex = CAR_PAINTS[0]) {
    const B = Builder(false), Z2 = [0, 0];
    const paint = C(ego ? 0xe1ebe7 : paintHex), glassC = C(0x0b1016);
    const L = 2.42, W = 0.985, WZ = [-1.42, 1.38], WR = 0.35, AR = 0.455;
    const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const plan = z => { const p = z > 0 ? 5 : 6.5, q = Math.min(1, Math.abs(z) / L); return W * Math.pow(Math.max(0, 1 - Math.pow(q, p)), 1 / p); };
    const topY = z => 0.95 - 0.135 * sm(1.2, 2.36, z) - 0.05 * sm(-1.75, -2.42, z);
    const midY = z => 0.6 + 0.035 * sm(0, -2.42, z) - 0.03 * sm(1.0, 2.42, z);
    const botY = z => 0.27 + 0.14 * sm(1.9, 2.42, Math.abs(z));
    const archY = z => { let a = -1; for (const zw of WZ) { const d = z - zw; if (Math.abs(d) < AR) a = Math.max(a, WR + Math.sqrt(AR * AR - d * d)); } return a; };
    const zOf = u => -L * Math.cos(Math.PI * u), uOf = z => Math.acos(Math.max(-1, Math.min(1, -z / L))) / Math.PI;
    function body(u, v) {
      const z = zOf(u), w = plan(z), ym = midY(z), yt = topY(z), yb = botY(z);
      const ph = (v - 0.5) * Math.PI, c = Math.max(0, Math.cos(ph)), s = Math.sin(ph);
      const x = w * Math.pow(c, 0.3) * (1 - 0.075 * Math.max(0, s) ** 2);
      let y = s >= 0 ? ym + (yt - ym) * Math.pow(s, 0.3) : ym - (ym - yb) * Math.pow(-s, 0.42);
      const a = archY(z); if (y < a) y = a;
      return [x, y, z];
    }
    const cabZ0 = -1.8, cabZ1 = 1.3, zF = 0.16, zR = -0.88, RY = 1.355;
    const roofY = z => z > zF ? 0.95 + (RY - 0.95) * (1 - Math.pow(Math.min(1, (z - zF) / (cabZ1 - zF)), 1.5))
      : z < zR ? 0.95 + (RY - 0.95) * (1 - Math.pow(Math.min(1, (zR - z) / (zR - cabZ0)), 1.3)) : RY;
    function cabin(u, q) {
      const z = cabZ0 + (cabZ1 - cabZ0) * u, belt = topY(z) - 0.045;
      const X = plan(z) * 0.9 * (1 - 0.06 * sm(zF, cabZ1, z) - 0.05 * sm(zR, cabZ0, z));
      const H = Math.max(0.02, roofY(z) - belt), a = q * Math.PI / 2;
      return [(X - 0.17 * Math.sin(a)) * Math.pow(Math.max(0, Math.cos(a)), 0.5), belt + H * Math.pow(Math.sin(a), 0.55), z];
    }
    // Normals by central differences, oriented consistently over the patch.
    const raw = (fn, u, v) => {
      const e = 1e-3, uu = Math.min(1 - e, Math.max(e, u)), vv = Math.min(1 - e, Math.max(e, v));
      return cross(sub(fn(uu + e, vv), fn(uu - e, vv)), sub(fn(uu, vv + e), fn(uu, vv - e)));
    };
    const sgnOf = fn => dot(raw(fn, 0.5, 0.35), [1, 0, 0]) >= 0 ? 1 : -1;
    const SG = new Map([[body, sgnOf(body)], [cabin, sgnOf(cabin)]]);
    const nrm = (fn, u, v) => {
      const n = raw(fn, u, v), l = Math.hypot(n[0], n[1], n[2]);
      if (l < 1e-12) { const p = fn(u, v); return norm([p[0] + 1e-3, 0.3, p[2]]); }
      return scl(n, SG.get(fn) / l);
    };
    function tri3(a, b, c, na, nb, nc) {
      const f = cross(sub(b, a), sub(c, a));
      if (Math.hypot(f[0], f[1], f[2]) < 1e-10) return;
      if (dot(f, add(add(na, nb), nc)) >= 0) B.tri(a, b, c, na, nb, nc, Z2, Z2, Z2); else B.tri(a, c, b, na, nc, nb, Z2, Z2, Z2);
    }
    const M = p => [-p[0], p[1], p[2]];
    const T = (a, b, c, na, nb, nc) => { tri3(a, b, c, na, nb, nc); tri3(M(a), M(b), M(c), M(na), M(nb), M(nc)); };
    function grid(fn, nu, nv, matAt) {
      const P = [], N = [];
      for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) { P.push(fn(i / nu, j / nv)); N.push(nrm(fn, i / nu, j / nv)); }
      const id = (i, j) => i * (nv + 1) + j;
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
        const a = id(i, j), b = id(i + 1, j), c = id(i + 1, j + 1), d = id(i, j + 1);
        if (!matAt((i + 0.5) / nu, (j + 0.5) / nv, P[a], P[c])) continue;
        T(P[a], P[b], P[c], N[a], N[b], N[c]); T(P[a], P[c], P[d], N[a], N[c], N[d]);
      }
    }
    // Conformal patch lifted `off` metres off a surface (lamps, trim, seams).
    function patch(fn, u0, u1, v0, v1, nu, nv, off) {
      const at = (i, j) => { const u = u0 + (u1 - u0) * i / nu, v = v0 + (v1 - v0) * j / nv, n = nrm(fn, u, v); return [add(fn(u, v), scl(n, off)), n]; };
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
        const [a, na] = at(i, j), [b, nb] = at(i + 1, j), [c, nc] = at(i + 1, j + 1), [d, nd] = at(i, j + 1);
        T(a, b, c, na, nb, nc); T(a, c, d, na, nc, nd);
      }
    }
    const vAt = (z, y) => {
      const ym = midY(z), yt = topY(z), yb = botY(z);
      const s = y >= ym ? Math.pow(Math.min(1, (y - ym) / (yt - ym)), 1 / 0.3) : -Math.pow(Math.min(1, (ym - y) / (ym - yb)), 1 / 0.42);
      return Math.asin(s) / Math.PI + 0.5;
    };
    const uAtX = (v, x, front) => {
      let lo = front ? 0.75 : 0, hi = front ? 1 : 0.25;
      for (let k = 0; k < 32; k++) { const m = (lo + hi) / 2; if ((body(m, v)[0] > x) === front) lo = m; else hi = m; }
      return (lo + hi) / 2;
    };
    // Body shell: painted, with dark lower cladding.
    grid(body, 40, 14, (u, v, p, q) => {
      if ((p[1] + q[1]) / 2 < 0.395) B.color(C(0x16181b)).mat(0); else B.color(paint).mat(8);
      return true;
    });
    // Greenhouse: glass, A/B/C pillars, roof and a black window seal.
    grid(cabin, 22, 9, (u, q) => {
      const z = cabZ0 + (cabZ1 - cabZ0) * u;
      let kind = "glass";
      if (q < 0.1) kind = "seal";
      else if (q > 0.6) kind = z > zF + 0.02 || z < zR - 0.02 ? "glass" : "paint";
      else if (q > 0.5 && (z > zF || z < zR)) kind = "paint";
      else if (z > -0.42 && z < -0.26) kind = "seal";
      else if (z < -1.38) kind = "paint";
      if (kind === "glass") B.color(glassC).mat(9); else if (kind === "seal") B.color(C(0x0b0d10)).mat(8); else B.color(paint).mat(8);
      return true;
    });
    // Wheel houses (dark), visible through the arches.
    B.color(C(0x060607)).mat(0);
    for (const zw of WZ) B.box(-0.72, 0.27, zw - 0.46, 0.72, 0.81, zw + 0.46, 0);
    // Lamps and trim on the body.
    const zf = 2.25, zb = -2.3;
    let v0 = vAt(zf, 0.655), v1 = vAt(zf, 0.75), vm = (v0 + v1) / 2;
    B.color(C(0x0d1218)).mat(9); patch(body, uAtX(vm, 0.93, true), uAtX(vm, 0.44, true), vAt(zf, 0.63), vAt(zf, 0.775), 5, 2, 0.003);
    B.color([1, 0.92, 0.8]).mat(5, 6); patch(body, uAtX(vm, 0.88, true), uAtX(vm, 0.55, true), v0, v1, 4, 2, 0.006);
    B.color([0.85, 0.95, 1]).mat(5, 3); patch(body, uAtX(vm, 0.92, true), uAtX(vm, 0.5, true), vAt(zf, 0.758), vAt(zf, 0.77), 5, 1, 0.007);
    v0 = vAt(zf, 0.43); v1 = vAt(zf, 0.57); vm = (v0 + v1) / 2;
    B.color(C(0x0a0b0d)).mat(0); patch(body, uAtX(vm, 0.58, true), 1, v0, v1, 4, 2, 0.004);
    v0 = vAt(zb, 0.7); v1 = vAt(zb, 0.845); vm = (v0 + v1) / 2;
    B.color(C(0x2a0707)).mat(9); patch(body, 0, uAtX(vm, 0.95, false), v0, v1, 6, 2, 0.003);
    v0 = vAt(zb, 0.755); v1 = vAt(zb, 0.785); vm = (v0 + v1) / 2;
    B.color([1, 0.05, 0.03]).mat(5, 5.5); patch(body, 0, uAtX(vm, 0.92, false), v0, v1, 6, 1, 0.006);
    v0 = vAt(zb, 0.72); v1 = vAt(zb, 0.745); vm = (v0 + v1) / 2;
    B.color([0.6, 0.03, 0.02]).mat(5, 1.4); patch(body, 0, uAtX(vm, 0.9, false), v0, v1, 6, 1, 0.005);
    v0 = vAt(zb, 0.47); v1 = vAt(zb, 0.6); vm = (v0 + v1) / 2;
    B.color(C(0xd8d6cc)).mat(0); patch(body, 0, uAtX(vm, 0.26, false), v0, v1, 2, 1, 0.005);
    // Door shut lines and handles.
    B.color(C(0x07080a)).mat(0);
    for (const zs of [1.0, -0.33, -1.5]) patch(body, uOf(zs - 0.007), uOf(zs + 0.007), vAt(zs, 0.36), vAt(zs, 0.93), 1, 6, 0.0025);
    B.color(C(0x8c949b)).mat(8);
    for (const [za, zb2] of [[0.28, 0.42], [-0.84, -0.7]]) patch(body, uOf(za), uOf(zb2), vAt(za, 0.8), vAt(za, 0.83), 2, 1, 0.008);
    // High-mount stop lamp at the top of the rear glass.
    B.color([1, 0.04, 0.03]).mat(5, 3);
    patch(cabin, (-1.1 - cabZ0) / (cabZ1 - cabZ0), (-1.02 - cabZ0) / (cabZ1 - cabZ0), 0.9, 0.995, 1, 2, 0.005);
    // Mirrors.
    function ell(cx, cy, cz, rx, ry, rz) {
      const S = 8, R = 5, P = (i, j) => {
        const th = i / S * 2 * Math.PI, ph = -Math.PI / 2 + j / R * Math.PI;
        const n = [Math.cos(ph) * Math.cos(th), Math.sin(ph), Math.cos(ph) * Math.sin(th)];
        return [[cx + rx * n[0], cy + ry * n[1], cz + rz * n[2]], norm([n[0] / rx, n[1] / ry, n[2] / rz])];
      };
      for (let i = 0; i < S; i++) for (let j = 0; j < R; j++) {
        const [a, na] = P(i, j), [b, nb] = P(i + 1, j), [c, nc] = P(i + 1, j + 1), [d, nd] = P(i, j + 1);
        T(a, b, c, na, nb, nc); T(a, c, d, na, nc, nd);
      }
    }
    B.color(paint).mat(8); ell(0.985, 1.0, 1.04, 0.085, 0.06, 0.115);
    B.color(C(0x0b0d10)).mat(8); ell(0.9, 0.975, 1.08, 0.05, 0.025, 0.05);
    if (ego) {
      // A low roof fairing, smoked sensor window and pale ceramic cap
      // distinguish the observation vehicle even from directly above.
      B.color(C(0x182633)).mat(9).box(-.51,1.345,-.78,.51,1.375,-.04,1);
      B.color(paint).mat(8).prism(B.circle(0,-.4,.35,32),1.37,1.42);
      B.color(C(0x09151d)).mat(9).prism(B.circle(0,-.4,.31,32),1.42,1.57);
      B.color([.1,.72,.64]).mat(5,1.25).prism(B.circle(0,-.4,.312,32),1.52,1.536);
      B.color(paint).mat(8).prism(B.circle(0,-.4,.315,32),1.57,1.61);
      // Teal sill accent and smoked corner sensor windows.
      B.color([.1,.72,.64]).mat(5,1.25); patch(body, uOf(-0.95), uOf(0.95), vAt(0, 0.37), vAt(0, 0.392), 8, 1, 0.004);
      B.color(C(0x152029)).mat(9);
      patch(body, uOf(1.6), uOf(1.8), vAt(1.7, 0.63), vAt(1.7, 0.7), 2, 1, 0.004);
      patch(body, uOf(-1.95), uOf(-1.75), vAt(-1.85, 0.63), vAt(-1.85, 0.7), 2, 1, 0.004);
    }
    // Tyres with a rounded profile and dished five-spoke rims.
    const PROF = [[-0.11, 0.215], [-0.122, 0.29], [-0.1, 0.338], [-0.045, 0.352], [0.045, 0.352], [0.1, 0.338], [0.122, 0.29], [0.11, 0.215]];
    const PN = PROF.map((p, k) => { const a = PROF[Math.max(0, k - 1)], b = PROF[Math.min(PROF.length - 1, k + 1)], ta = b[0] - a[0], tr = b[1] - a[1], l = Math.hypot(ta, tr) || 1; return [-tr / l, ta / l]; });
    const rimC = C(ego ? 0xc4cacd : 0x8e9399), n = 20, nt = 16;
    for (const sx of [-1, 1]) for (const zw of WZ) {
      const xc = sx * 0.835;
      const D = (a, r, i, m = n) => { const t = i / m * 2 * Math.PI; return [xc + sx * a, WR + r * Math.sin(t), zw + r * Math.cos(t)]; };
      const NR = (k, i) => { const t = i / nt * 2 * Math.PI; return [sx * PN[k][0], PN[k][1] * Math.sin(t), PN[k][1] * Math.cos(t)]; };
      B.color(C(0x141516)).mat(0);
      for (let k = 0; k < PROF.length - 1; k++) for (let i = 0; i < nt; i++) {
        const a = D(PROF[k][0], PROF[k][1], i, nt), b = D(PROF[k][0], PROF[k][1], i + 1, nt), c = D(PROF[k + 1][0], PROF[k + 1][1], i + 1, nt), d = D(PROF[k + 1][0], PROF[k + 1][1], i, nt);
        const na = NR(k, i), nb = NR(k, i + 1), nc = NR(k + 1, i + 1), nd = NR(k + 1, i);
        tri3(a, b, c, na, nb, nc); tri3(a, c, d, na, nc, nd);
      }
      const nO = [sx, 0, 0];
      const disc = (a0, a1, r0, r1, i) => { const p = D(a0, r0, i), q = D(a0, r0, i + 1), s2 = D(a1, r1, i + 1), t2 = D(a1, r1, i); tri3(p, q, s2, nO, nO, nO); tri3(p, s2, t2, nO, nO, nO); };
      const spoke = i => ((i % n) + n) % 4 < 2;
      for (let i = 0; i < n; i++) {
        B.color(rimC).mat(8); disc(0.1, 0.11, 0.195, 0.222, i); disc(0.1, 0.092, 0, 0.05, i);
        if (spoke(i)) disc(0.085, 0.1, 0.05, 0.195, i);
        else { B.color(C(0x1d1f22)).mat(0); disc(0.03, 0.03, 0.05, 0.195, i); }
        if (spoke(i) !== spoke(i - 1)) {
          const t = i / n * 2 * Math.PI, tn = [0, Math.cos(t), -Math.sin(t)], nn = spoke(i) ? scl(tn, -1) : tn;
          B.color(tint(rimC, 0.6)).mat(8);
          const p = D(0.085, 0.05, i), q = D(0.1, 0.195, i), s2 = D(0.03, 0.195, i), t2 = D(0.03, 0.05, i);
          tri3(p, q, s2, nn, nn, nn); tri3(p, s2, t2, nn, nn, nn);
        }
      }
    }
    return B;
  }

  // The previous low-poly sedan, kept as the distant level of detail.
  function buildCarLow(ego=false, paintHex = CAR_PAINTS[0]) {
    const B = Builder(false);
    const paint = C(ego ? 0xe1ebe7 : paintHex);
    // cross-section loft: stations {z, yb, yt, hw, tw}
    function loft(st, matFor) {
      const ring = s => { const ym = s.yb + (s.yt - s.yb) * 0.55; return [[-s.hw, s.yb], [s.hw, s.yb], [s.hw, ym], [s.tw, s.yt], [-s.tw, s.yt], [-s.hw, ym]]; };
      for (let k = 0; k < st.length - 1; k++) {
        const A = ring(st[k]), Bq = ring(st[k + 1]), za = st[k].z, zb = st[k + 1].z;
        const cy = (st[k].yb + st[k].yt) / 2;
        for (let e = 0; e < 6; e++) {
          const f = (e + 1) % 6, a = [A[e][0], A[e][1], za], b = [A[f][0], A[f][1], za], c = [Bq[f][0], Bq[f][1], zb], d = [Bq[e][0], Bq[e][1], zb];
          if (!matFor(B, e, k)) continue;
          const mid = [(a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4 - cy, 0];
          B.face(a, b, c, d, mid);
        }
      }
      for (const [s, dir] of [[st[0], -1], [st[st.length - 1], 1]]) {
        const R = ring(s), n = [0, 0, dir];
        matFor(B, -1, -1);
        for (let e = 1; e < 5; e++) {
          const a = [R[0][0], R[0][1], s.z], b = [R[e][0], R[e][1], s.z], c = [R[e + 1][0], R[e + 1][1], s.z];
          if (dot(cross(sub(b, a), sub(c, a)), n) >= 0) B.tri(a, b, c, n, n, n, [0, 0], [0, 0], [0, 0]); else B.tri(a, c, b, n, n, n, [0, 0], [0, 0], [0, 0]);
        }
      }
    }
    loft([
      { z: -2.32, yb: 0.42, yt: 0.82, hw: 0.84, tw: 0.74 }, { z: -2.12, yb: 0.30, yt: 0.94, hw: 0.95, tw: 0.82 },
      { z: -1.0, yb: 0.27, yt: 0.95, hw: 0.98, tw: 0.84 }, { z: 1.2, yb: 0.27, yt: 0.9, hw: 0.98, tw: 0.84 },
      { z: 2.06, yb: 0.30, yt: 0.76, hw: 0.95, tw: 0.8 }, { z: 2.36, yb: 0.42, yt: 0.6, hw: 0.84, tw: 0.68 }
    ], (B, e) => { (e === 0 ? B.color(C(0x111214)).mat(0) : B.color(paint).mat(8)); return true; });
    loft([
      { z: -1.78, yb: 0.92, yt: 0.97, hw: 0.84, tw: 0.8 }, { z: -0.95, yb: 0.92, yt: 1.34, hw: 0.82, tw: 0.6 },
      { z: 0.12, yb: 0.92, yt: 1.37, hw: 0.82, tw: 0.6 }, { z: 1.3, yb: 0.92, yt: 0.95, hw: 0.84, tw: 0.8 }
    ], (B, e, k) => {
      if (e === 0) return false;
      if (e === 3 && k === 1) B.color(paint).mat(8); else B.color(C(0x0b1016)).mat(9);
      return true;
    });
    if (ego) {
      // A low roof fairing, smoked sensor window and pale ceramic cap
      // distinguish the observation vehicle even from directly above.
      B.color(C(0x182633)).mat(9).box(-.51,1.345,-.78,.51,1.375,-.04,1);
      B.color(paint).mat(8).prism(B.circle(0,-.4,.35,32),1.37,1.42);
      B.color(C(0x09151d)).mat(9).prism(B.circle(0,-.4,.31,32),1.42,1.57);
      B.color([.1,.72,.64]).mat(5,1.25).prism(B.circle(0,-.4,.312,32),1.52,1.536);
      B.color(paint).mat(8).prism(B.circle(0,-.4,.315,32),1.57,1.61);
      for (const side of [-1,1]) {
        B.color(paint).mat(8).box(side*.81, .8, -1.61, side*.87, .945, 1.14, 1);
        B.color(C(0x152029)).mat(9).box(side*.98,.52,-.98,side*.995,.556,.91,0);
      }
    }
    // wheels
    for (const sx of [-1, 1]) for (const z of [-1.42, 1.38]) {
      const x0 = sx * 0.76, x1 = sx * 1.0, n = 14;
      const rim = Array.from({ length: n }, (_, i) => [0.35 * Math.cos(i / n * 2 * Math.PI), 0.35 * Math.sin(i / n * 2 * Math.PI)]);
      B.color(C(0x18191b)).mat(0);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, nn = norm([0, (rim[i][1] + rim[j][1]) / 2, (rim[i][0] + rim[j][0]) / 2]);
        B.quad([x0, 0.35 + rim[i][1], z + rim[i][0]], [x0, 0.35 + rim[j][1], z + rim[j][0]], [x1, 0.35 + rim[j][1], z + rim[j][0]], [x1, 0.35 + rim[i][1], z + rim[i][0]], nn);
      }
      const n0 = [sx, 0, 0], c = [x1, 0.35, z];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        B.color(C(i % 2 ? 0x9a9ca0 : 0x5a5d62)).mat(8);
        const a = [x1, 0.35 + rim[i][1] * 0.72, z + rim[i][0] * 0.72], b = [x1, 0.35 + rim[j][1] * 0.72, z + rim[j][0] * 0.72];
        if (dot(cross(sub(a, c), sub(b, c)), n0) > 0) B.tri(c, a, b, n0, n0, n0, [0, 0], [0, 0], [0, 0]); else B.tri(c, b, a, n0, n0, n0, [0, 0], [0, 0], [0, 0]);
        B.color(C(0x18191b)).mat(0);
        const a2 = [x1, 0.35 + rim[i][1], z + rim[i][0]], b2 = [x1, 0.35 + rim[j][1], z + rim[j][0]];
        B.face(a, b, b2, a2, n0);
      }
    }
    B.color([1, 0.92, 0.8]).mat(5, 6);
    for (const s of [-1, 1]) B.box(s * 0.82, 0.6, 2.22, s * 0.52, 0.72, 2.37, 1);
    B.color(C(0x2a0707)).mat(9).box(-0.84, 0.66, -2.37, 0.84, 0.79, -2.26, 1);
    B.color([1, 0.05, 0.03]).mat(5, 5.5).box(-0.8, 0.72, -2.385, 0.8, 0.738, -2.37, 0);
    B.color([0.6, 0.03, 0.02]).mat(5, 1.4).box(-0.78, 0.68, -2.378, 0.78, 0.715, -2.372, 0);
    B.color([1, 0.04, 0.03]).mat(5, 3).box(-0.28, 1.27, -1.08, 0.28, 1.3, -1.04, 0);
    B.color(C(0x15171a)).mat(0).box(-0.45, 0.42, 2.3, 0.45, 0.6, 2.38, 1);
    B.color(paint).mat(8);
    for (const s of [-1, 1]) B.box(s * 0.86, 0.98, 0.9, s * 1.08, 1.1, 1.08, 1);
    // Sills, bumpers, beltline trim, daytime strip, plate and diffuser.
    B.color(C(0x15181c)).mat(0);
    for (const s of [-1, 1]) B.box(s * 0.97, 0.27, -1.0, s * 1.0, 0.4, 0.95, 0);
    B.box(-0.88, 0.3, 2.3, 0.88, 0.44, 2.42, 1).box(-0.86, 0.28, -2.42, 0.86, 0.44, -2.3, 1).box(-0.6, 0.24, -2.38, 0.6, 0.31, -2.0, 0);
    B.color(C(0x9aa3aa)).mat(8);
    for (const s of [-1, 1]) B.box(s * 0.845, 0.915, -1.7, s * 0.86, 0.94, 1.25, 0);
    B.color([0.85, 0.93, 1]).mat(5, 5).box(-0.7, 0.735, 2.33, 0.7, 0.755, 2.36, 0);
    B.color(C(0xd6d8d2)).mat(0).box(-0.23, 0.47, -2.43, 0.23, 0.6, -2.42, 0);
    B.color([1, 0.06, 0.04]).mat(5, 3);
    for (const s of [-1, 1]) B.box(s * 0.84 - 0.03, 0.62, -2.3, s * 0.84 + 0.03, 0.8, -2.05, 0);
    return B;
  }

  // ---------- GL ----------
  const COMMON = `
precision highp float; precision highp sampler2DShadow;
uniform vec3 uSun; uniform float uTime; uniform vec4 uWeather;
// Time of day: direct light colour, sky gradient, ambient and
// uEnv = (day sky blend, exposure, street lamps on, window warmth).
uniform vec3 uSunC, uSunDir, uSkyZen, uSkyHor, uSkyGlow, uAmbTop, uAmbBot, uAmbSide; uniform vec4 uEnv;
#define SUNC uSunC
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
vec3 haze(vec3 d){
  float h = d.y, s = max(dot(d, uSun), 0.0);
  vec3 c = mix(vec3(.024,.108,.20),vec3(.001,.004,.018),smoothstep(-.05,.38,h));
  c += vec3(.045,.032,.048)*exp(-abs(h)*10.)*s;
  // Twilight and daylight sky: zenith to horizon, a broad sun lobe and a tight halo.
  float sd = max(dot(d, uSunDir), 0.0);
  vec3 day = mix(uSkyHor, uSkyZen, smoothstep(-0.02, 0.55, h));
  day += uSkyGlow * (pow(sd, 5.0) * exp(-max(h, 0.0) * 2.5) * 0.9 + pow(sd, 90.0) * 0.6);
  day = mix(day, uSkyHor * 0.55 + uAmbBot * 0.4, 1.0 - smoothstep(-0.25, 0.0, h));
  c = mix(c, day, uEnv.x);
  // Weather: rain greys the sky, fog becomes a low mist lit warm by the city.
  float low = exp(-max(h, 0.0) * 5.0);
  float g = dot(uSkyHor * 0.45 + uSkyZen * 0.35 + uAmbTop * 0.2, vec3(0.333));
  vec3 rainC = mix(vec3(.026,.034,.046) * (.55 + .45 * low), vec3(g) * vec3(.9, .95, 1.05) * (.8 + .25 * low), uEnv.x);
  c = mix(c, rainC, uWeather.x * mix(.6, .85, uEnv.x));
  // Diffuse light through low fog. Keep the horizon warm and the upper air blue.
  float glow = pow(max(dot(d,normalize(vec3(.14,.08,-1.))),0.),8.) * (1.0 - uEnv.x);
  vec3 mist = mix(vec3(.032,.061,.107),vec3(.16,.101,.087),low);
  vec3 mistDay = vec3(g * 1.05) * vec3(1.0, .98, .95) * (.85 + .2 * low) + uSkyGlow * pow(sd, 4.0) * .25;
  c = mix(c, mix(mist+vec3(.31,.114,.048)*glow*low, mistDay, uEnv.x), uWeather.y*.93);
  return c;
}
vec3 tonemapRaw(vec3 c){ c *= 0.9 * uEnv.y; c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14); return sqrt(clamp(c, 0.0, 1.0)); }
// Filmic grade: ACES, then a gentle S-curve around mid grey, slightly richer
// colour, cool teal in the shadows and warm highlights. Blacks stay lifted a
// hair so night detail never crushes; the day grade is milder.
vec3 tonemap(vec3 c){
  vec3 g = tonemapRaw(c);
  float l = dot(g, vec3(0.2126, 0.7152, 0.0722));
  float day = uEnv.x;
  g = mix(vec3(l), g, mix(1.14, 1.07, day));
  vec3 s = g * g * (3.0 - 2.0 * g);
  g = mix(g, s, mix(0.30, 0.20, day));
  g += mix(vec3(-0.006, 0.004, 0.012), vec3(-0.004, 0.002, 0.008), day) * (1.0 - smoothstep(0.0, 0.45, l));
  g += vec3(0.014, 0.004, -0.012) * smoothstep(0.5, 1.0, l);
  return clamp(g * 0.985 + 0.008, 0.0, 1.0);
}
float fogAmount(vec3 P, vec3 cam){ float d = max(length(P - cam) - 5.0 - uWeather.y * 3.0, 0.0); float k = 0.0024 + uWeather.x * 0.0032 + uWeather.y * 0.0118;
  return clamp(1.0 - exp(-d * k * exp(-max(P.y, 0.0) * (0.005 + uWeather.y * 0.012))), 0.0, 1.0); }
`;
  const LIT_VS = cls => `#version 300 es
#define CLS_${cls}
${COMMON}
uniform vec3 uCam;
out vec4 vFog; out vec3 vRefl;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec3 aCol;
layout(location=3) in vec4 aMat; layout(location=4) in vec2 aUv;
uniform mat4 uVP, uModel, uLightVP;
out vec3 vPos, vNor, vCol; flat out vec4 vMat; out vec2 vUv; out vec4 vShadow;
void main(){
  vec4 w = uModel * vec4(aPos, 1.0); vPos = w.xyz; vNor = mat3(uModel) * aNor; vCol = aCol; vMat = aMat; vUv = aUv;
  vShadow = uLightVP * vec4(w.xyz + vNor * 0.35 + uSun * 0.6, 1.0);
  vec3 d = w.xyz - uCam;
  vFog = vec4(haze(normalize(d)), fogAmount(w.xyz, uCam));
#if defined(CLS_W) || defined(CLS_C)
  vec3 Rv = reflect(normalize(d), normalize(vNor));
  vRefl = haze(Rv) * (0.3 + 0.7 * smoothstep(-0.02, 0.4, Rv.y));
#elif defined(CLS_G)
  vec3 Rv = reflect(normalize(d), vec3(0.0, 1.0, 0.0));
  vRefl = haze(Rv) * pow(1.0 - max(-normalize(d).y, 0.0), 4.0) * 0.18;
#endif
  gl_Position = uVP * w;
}`;
  const LIT_FS = cls => `#version 300 es
#define CLS_${cls}
${COMMON}
uniform vec3 uCam; uniform float uOverlay; uniform sampler2DShadow uShadow; uniform vec4 uCar, uStudy; uniform float uCross, uBraking; uniform vec2 uBlock; uniform float uShadowTexel;
in vec3 vPos, vNor, vCol; flat in vec4 vMat; in vec2 vUv; in vec4 vShadow; in vec4 vFog; in vec3 vRefl;
out vec4 outColor;
float shadowAt(){
  vec3 s = vShadow.xyz / vShadow.w;
  if (s.x <= 0.0 || s.y <= 0.0 || s.x >= 1.0 || s.y >= 1.0 || s.z >= 1.0) return 1.0;
  return texture(uShadow, s);
}
float sdRect(vec2 d, float yaw, vec2 ext){
  float c = cos(yaw), s = sin(yaw);
  vec2 l = vec2(dot(d, vec2(c, s)), dot(d, vec2(s, -c)));
  vec2 q = abs(l) - ext; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}
float carShadow(vec3 P){
  if (uCar.w < 0.5 || P.y > 0.5) return 1.0;
  vec2 d = P.xz - uCar.xy;
  float a = smoothstep(-0.5, 0.7, sdRect(d, uCar.z, vec2(0.95, 2.3)));
  float b = smoothstep(-0.4, 1.2, sdRect(d + uSun.xz / max(uSun.y, 0.25) * 0.55, uCar.z, vec2(0.85, 2.0)));
  return min(0.3 + 0.7 * a, 0.45 + 0.55 * b);
}
vec3 light(vec3 alb, vec3 N, vec3 V, float sh, float spec, float pw){
  float ndl = max(dot(N, uSun), 0.0);
  vec3 amb = mix(uAmbBot, uAmbTop, N.y * 0.5 + 0.5);
  amb += uAmbSide * max(dot(N, normalize(vec3(uSun.x, 0.0, uSun.z))), 0.0);
  vec3 H = normalize(uSun + V);
  return alb * (SUNC * ndl * sh + amb) + SUNC * spec * pow(max(dot(N, H), 0.0), pw) * sh * ndl;
}
float band(float x, float a, float b, float w){ return smoothstep(a - w, a + w, x) - smoothstep(b - w, b + w, x); }
// Sodium pools under the kerbside lamps. Avenue lamps sit at z = 24 mod 36, street lamps
// at x = 6 mod 36, skipped within 18 m of an intersection (see buildCity).
const vec3 LAMPC = vec3(1.0, .52, .2);
float lampD, lampS;
void streetLamps(vec3 P, vec3 N, vec3 V, float pw){
  lampD = 0.0; lampS = 0.0;
  if (abs(P.x) > 380.0 || abs(P.z) > 380.0) return;
  for (int a = 0; a < 2; a++) {
    float u = a == 0 ? P.x : P.z, v = a == 0 ? P.z : P.x;
    float c = clamp(floor(u / 120.0 + 0.5) * 120.0, -360.0, 360.0);
    float ph = a == 0 ? 24.0 : 6.0;
    float k = ph + 36.0 * floor((v - ph) / 36.0 + 0.5);
    if (abs(k - floor(k / 120.0 + 0.5) * 120.0) < 18.0 || abs(k) > 366.0) continue;
    for (int sd = 0; sd < 2; sd++) {
      float sg = sd == 0 ? -1.0 : 1.0;
      vec3 L = a == 0 ? vec3(c + sg * 8.8, 6.75, k) : vec3(k, 6.75, c + sg * 8.8);
      vec3 d = L - P; float r2 = dot(d, d); vec3 l = d * inversesqrt(r2);
      float att = smoothstep(0.2, 0.8, l.y) / (1.0 + r2 * 0.05);
      lampD += att * max(dot(N, l), 0.0);
      lampS += att * pow(max(dot(N, normalize(l + V)), 0.0), pw) * step(0.0, dot(N, l));
    }
  }
  lampD *= uEnv.z; lampS *= uEnv.z;
}
void main(){
  // Overlay mode: the realistic renderer draws the world; only the additive
  // analytic overlays are needed here, so skip lighting and shadows entirely.
  if (uOverlay > 0.5) {
    vec3 ov = vec3(0.0);
#ifdef CLS_G
    {
      vec2 p = vPos.xz;
      bool inGrid = abs(p.x) <= 370.0 && abs(p.y) <= 370.0;
      float cx = clamp(floor(p.x / 120.0 + 0.5) * 120.0, -360.0, 360.0), cz = clamp(floor(p.y / 120.0 + 0.5) * 120.0, -360.0, 360.0);
      bool rv = inGrid && abs(p.x - cx) < 10.0, rh = inGrid && abs(p.y - cz) < 10.0;
      if (rv || rh) {
        vec3 col = vec3(0.0);
      vec2 d = p-uCar.xy, f = vec2(sin(uCar.z),-cos(uCar.z));
      float along=dot(d,f), across=abs(dot(d,vec2(-f.y,f.x)));
      // Straight-line stopping hypothesis. Distance is measured from the
      // front bumper. Only paint lines on the roadway, never through scenery.
      float ahead=along-2.37;
      if(uBraking>0. && ahead>=0. && ahead<uBraking+.16 && across<1.55){
        float edge=abs(across-1.04);
        float cap=abs(ahead-uBraking);
        float mark=min(edge,cap);
        float ink=1.-smoothstep(.035,.09+min(.22,fwidth(ahead)*.12),mark);
        col+=vec3(.025,.51,1.)*(ink+.28*exp(-mark*7.)+.07*step(across,1.04));
      }
      // Synthetic sensor at the frozen approach. Clip each road segment
      // against the truck footprint with a finite ray-box slab test.
      if(uStudy.w>0.){
        vec2 q=p-uStudy.xy;
        vec2 extent=vec2(1.23,4.);
        vec2 center=uBlock-uStudy.xy;
        vec2 inv=1./mix(q,vec2(.00001),lessThan(abs(q),vec2(.00001)));
        vec2 a=(center-extent)*inv,b=(center+extent)*inv;
        vec2 lo=min(a,b), hi=max(a,b);
        float enter=max(lo.x,lo.y), leave=min(hi.x,hi.y);
        if(enter>0. && enter<leave && leave<1. && length(q)<(uStudy.w==4.?100.:55.)){
          float stripe=smoothstep(.38,.48,fract((q.x+q.y)*.65));
          col+=vec3(1.,.31,.035)*(.11+.47*stripe);
        }
        if((uStudy.w==2.||uStudy.w==3.) && q.y<0. && q.y>=-40. && abs(q.x)<.19 && fract(q.y*.36)<.6)
          col+=vec3(.09,.73,1.);
        if(uCross<19. && abs(q.y+40.5)<.18 && q.x>uCross && q.x<18.)
          col+=vec3(1.,.48,.09);
        if(uStudy.w==3. && abs(q.y+16.667)<.18 && abs(q.x)<2.)col+=vec3(.12,1.,.58);
      }
        ov = col;
      }
    }
#endif
    outColor = vec4(clamp(ov * (1.0 - vFog.a * 0.6), 0.0, 1.0), 1.0); return;
  }
  int t = int(vMat.x + 0.5);
  vec3 N = normalize(vNor), P = vPos, V = normalize(uCam - P);
  float sh = shadowAt();
  vec3 col;
  float fogK = 1.0;
  vec3 ov = vec3(0.0);   // analytic overlays only, for the realistic renderer underneath
#if defined(CLS_W) || defined(CLS_C)
  {
    if (N.y > 0.6) {
      col = light(vCol * 0.55 * (0.8 + 0.4 * vnoise(P.xz * 0.7)), N, V, sh, 0.02, 8.0);
    } else {
      float fh = vMat.y, sp = vMat.z, seed = vMat.w; bool shops = sp > 50.0; if (shops) sp -= 100.0;
      vec2 g = vec2(vUv.x / sp, vUv.y / fh), cell = floor(g), f = fract(g), w = fwidth(g);
      float lod = clamp((max(w.x, w.y) - 0.18) * 3.0, 0.0, 1.0);
      float hh = hash(cell + seed * 131.7);
      // Break up lit floors with blinds, dark mullions and recessed interiors.
      float pane = smoothstep(.015,.05,abs(fract(g.x*3.)-.5));
      float blind = mix(.22,1.,smoothstep(.16,.26,f.y))*(.62+.38*step(fract(g.y*14.),.78));
      vec3 office = mix(vec3(1.,.51,.20),vec3(.25,.72,1.),step(.53,hash(vec2(cell.y,seed))))*mix(.65,blind*pane,1.-lod);
      vec3 R = reflect(-V, N); float ndv = max(dot(N, V), 0.0);
      float fr = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
      vec3 refl = vRefl + SUNC * 3.0 * pow(max(dot(R, uSun), 0.0), 300.0) * sh;
      float ao = 0.62 + 0.38 * smoothstep(0.0, 10.0, P.y);
#ifdef CLS_W
      {
        float win = (smoothstep(0.2 - w.x, 0.2 + w.x, f.x) - smoothstep(0.8 - w.x, 0.8 + w.x, f.x)) *
                    (smoothstep(0.3 - w.y, 0.3 + w.y, f.y) - smoothstep(0.86 - w.y, 0.86 + w.y, f.y));
        float lit = step(hh, 0.05 + 0.09 * fract(seed * 7.3)) * step(1.0, cell.y);
        vec3 wall = vCol * (0.92 + 0.12 * hash(vec2(cell.y, seed)));
        wall *= 1.0 - 0.18 * band(f.y, 0.88, 0.97, w.y);
        // Readable architecture: lit stone sills, a shadowed lintel above each
        // opening, slim pilasters between bays and grime at street level.
        float detailK = 1.0 - lod;
        wall *= 1.0 + 0.16 * band(f.y, 0.255, 0.3, w.y) * detailK;
        wall *= 1.0 - 0.22 * band(f.y, 0.86, 0.9, w.y) * detailK * (smoothstep(0.17, 0.2, f.x) - smoothstep(0.8, 0.83, f.x));
        wall *= 1.0 + 0.07 * (1.0 - band(f.x, 0.06, 0.94, w.x)) * detailK;
        wall *= 0.86 + 0.14 * smoothstep(0.0, 3.5, P.y);
        if (shops && vUv.y < 4.9) {
          float sx = fract(vUv.x / (sp * 2.0)), sw = fwidth(vUv.x / (sp * 2.0));
          float shopWin = (smoothstep(0.08 - sw, 0.08 + sw, sx) - smoothstep(0.92 - sw, 0.92 + sw, sx)) * band(vUv.y, 0.6, 3.3, 0.03);
          float signB = band(vUv.y, 3.7, 4.5, 0.03) * (smoothstep(0.1, 0.12, sx) - smoothstep(0.88, 0.9, sx));
          float sh2 = hash(vec2(floor(vUv.x / (sp * 2.0)), seed * 17.0));
          win = shopWin; lit = step(0.35, sh2) * (0.35 + 0.3 * fract(vUv.x * 0.37 + sh2 * 5.0));
          wall = mix(wall * 0.8, mix(vec3(0.5, 0.08, 0.05), vec3(0.04, 0.2, 0.18), step(0.6, sh2)), signB * 0.8);
        }
        win = mix(win, 0.38, lod);
        // Recessed glass: shadow under the lintel and down the jambs.
        float reveal = mix(1.0, smoothstep(0.86, 0.74, f.y) * (0.55 + 0.45 * smoothstep(0.2, 0.3, f.x)), 0.55 * (1.0 - lod));
        vec3 glass = (vec3(0.02, 0.024, 0.034) + refl * (0.14 + 0.6 * fr)) * reveal + office * lit * (.32 + hh * .7) * (1.0 - lod * 0.4) * mix(.12, 1.0, uEnv.w);
        streetLamps(P, N, V, 8.0);
        vec3 bounce = vec3(.075,.042,.02) * exp(-P.y * 0.11) * (1.0 + float(shops)) * uEnv.z;
        vec3 lit2 = light(wall, N, V, sh, 0.03, 12.0) * ao * mix(vec3(1.0), vec3(.86,.92,1.06), smoothstep(8.0, 60.0, P.y));
        col = mix(lit2 + wall * (LAMPC * lampD * 2.2 + bounce), glass, win);
      }
#else
      {
        float mull = (smoothstep(0.03, 0.03 + w.x * 1.5, f.x) - smoothstep(0.97 - w.x * 1.5, 0.97, f.x)) * smoothstep(0.2, 0.2 + w.y * 1.5, f.y);
        mull = mix(mull, 0.82, lod);
        float lit = step(hh, 0.08) * (1.0 - lod * 0.5);
        vec3 glass = vCol * 0.12 * (0.6 + 0.4 * hash(cell.yy + seed)) + refl * (0.18 + 0.82 * fr) * mix(vec3(1.0), vCol * 2.5 + 0.35, 0.35) + office * lit * .75 * mix(.12, 1.0, uEnv.w);
        col = mix(light(vCol * 0.5, N, V, sh, 0.1, 30.0), glass, mull) * mix(0.8, 1.0, ao);
      }
#endif
    }
  }
#endif
#ifdef CLS_P
  if (t == 3) {
    vec2 ts = vec2(vMat.y, vMat.z > 0.0 ? vMat.z : vMat.y);
    vec2 g = P.xz / ts, f = fract(g), w = fwidth(g);
    float grout = (1.0 - band(f.x, 0.04, 0.96, w.x)) + (1.0 - band(f.y, 0.04, 0.96, w.y));
    grout = mix(clamp(grout, 0.0, 1.0), 0.15, clamp(max(w.x, w.y) * 2.0 - 0.5, 0.0, 1.0));
    vec3 alb = vCol * (0.9 + 0.2 * hash(floor(g))) * (1.0 - 0.3 * grout);
    if (N.y < 0.5) alb = vCol * 0.8;
    col = light(alb, N, V, sh * carShadow(P), 0.05, 16.0) * carShadow(P);
    streetLamps(P, N, V, 24.0 + uWeather.x * 90.0);
    col += alb * LAMPC * lampD * 2.6 + LAMPC * lampS * (0.05 + uWeather.x * 0.25) * (1.0 - uWeather.y * 0.5);
    if (abs(P.x) < 372.0 && abs(P.z) < 372.0) {
      float cx = floor(P.x / 120.0 + 0.5) * 120.0, cz = floor(P.z / 120.0 + 0.5) * 120.0;
      float ax = abs(P.x - cx), az = abs(P.z - cz);
      bool ew = az < ax;                      // nearer an east-west street
      float off = ew ? az : ax, along = ew ? P.x : P.z, toX = ew ? ax : az;
      float shop = step(0.42, hash(vec2(floor(along / 6.5), ew ? cz : cx)));
      float spill = shop * smoothstep(9.5, 15.0, off) * step(off, 15.3) * smoothstep(16.0, 22.0, toX);
      vec3 sc = mix(vec3(1.0, .6, .3), vec3(1.0, .78, .55), hash(vec2(floor(along / 6.5) + 3.0, off)));
      col += sc * spill * (alb * 0.55 + 0.012 + 0.03 * uWeather.x);
    }
  } else {
    vec3 alb = vCol * (0.75 + 0.45 * vnoise(P.xz * 0.25));
    if (vMat.y > 0.5) alb *= 0.85 + 0.3 * step(0.5, fract(P.x / 6.0));
    float cs = carShadow(P);
    col = light(alb, N, V, sh * cs, 0.03, 8.0) * cs;
  }
#endif
#ifdef CLS_G
  {
    vec2 p = P.xz;
    bool inGrid = abs(p.x) <= 370.0 && abs(p.y) <= 370.0;
    float cx = clamp(floor(p.x / 120.0 + 0.5) * 120.0, -360.0, 360.0), cz = clamp(floor(p.y / 120.0 + 0.5) * 120.0, -360.0, 360.0);
    float dx = p.x - cx, dz = p.y - cz;
    bool rv = inGrid && abs(dx) < 10.0, rh = inGrid && abs(dz) < 10.0;
    vec3 alb; float spec = 0.05, pw = 8.0;
    if (rv || rh) {
      float n = vnoise(p * 0.45);
      alb = vec3(0.075, 0.072, 0.078) * (0.75 + 0.5 * n);
      float m = 0.0, y = 0.0, aw = max(fwidth(p.x) + fwidth(p.y), 0.01);
      if (rv != rh) {
        float a = rv ? abs(dx) : abs(dz), along = rv ? p.y : p.x, across = rv ? p.x : p.y;
        float toX = rv ? abs(dz) : abs(dx);
        float sgnA = rv ? dx : dz, sgnB = rv ? dz : dx;
        bool zebra = toX > 11.0 && toX < 15.0;
        if (zebra) m = step(fract(across / 1.15), 0.55) * step(a, 9.4);
        else {
          y = band(a, 0.12, 0.32, aw);
          m = band(a, 4.88, 5.12, aw) * step(fract(along / 9.0), 0.5) + band(a, 8.75, 8.95, aw);
          if (toX > 15.2 && toX < 15.8 && sgnA * sgnB * (rv ? 1.0 : -1.0) > 0.0) m = 1.0;
        }
      }
      float wear = 0.7 + 0.3 * n;
      alb = mix(alb, vec3(0.62), clamp(m, 0.0, 1.0) * wear);
      alb = mix(alb, vec3(0.62, 0.42, 0.06), clamp(y, 0.0, 1.0) * wear);
      spec = 0.32; pw = 22.0;
    } else if (inGrid) alb = vCol * 0.7;
    else alb = mix(vec3(0.035, 0.05, 0.022), vec3(0.07, 0.06, 0.04), vnoise(p * 0.04)) * (0.8 + 0.4 * vnoise(p * 0.5));
    float cs = carShadow(P);
    col = light(alb, N, V, sh * cs, spec, pw) * cs;
    if (rv || rh) {
      // Wet street. Project the view ray onto the two rows of shop fronts.
      // Fade fine ripples with screen footprint so distant asphalt never shimmers.
      float rippleK = 1.0 - smoothstep(0.08, 0.35, fwidth(p.x) + fwidth(p.y));
      vec2 ripple = (vec2(vnoise(p*vec2(4.,19.)),vnoise(p.yx*vec2(4.,19.)))-.5) * rippleK;
      vec2 ray = -V.xz + ripple*.043;
      vec2 hit = (sign(ray)*14.-vec2(dx,dz))/(ray+vec2(.00001));
      bool east = rv && (!rh || hit.x>hit.y);
      float dist = east ? hit.x : hit.y;
      float u = east ? p.y+ray.y*dist : p.x+ray.x*dist;
      float v = dist*V.y;
      float id = hash(vec2(floor(u/4.),floor(v/3.6)));
      vec3 tint = mix(vec3(1.,.41,.12),vec3(.04,.55,1.),step(.47,id));
      float streak = pow(max(0.,sin(u*1.57)),4.) * (.12+.88*step(.6,id));
      float wet = (.23+.77*vnoise(p*.9))*(.72+.56*ripple.x) * 0.8;
      float wk = 1.0 + uWeather.x * 1.6 - uWeather.y * 0.45;
      streak = mix(streak, .35 + .2 * streak, uWeather.y);
      col *= 1.0 - .3 * uWeather.x;
      col += cs*wet*wk*(vec3(.007,.028,.052)+tint*streak*.42*mix(.25, 1.0, uEnv.w)*exp(-abs(v)*(.1 - uWeather.x * .04)));
      if (uWeather.x > 0.) {
        // Rain: soft expanding rings near the viewer instead of hard sparkles.
        vec2 cell = floor(p * 1.6), fp = fract(p * 1.6) - 0.5;
        float ph = fract(uWeather.z * 1.3 + hash(cell));
        vec2 o = (vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5) * 0.5;
        float rr = length(fp - o) - ph * 0.42, rw = fwidth(p.x) * 1.6 + 0.02;
        float ringA = (1.0 - smoothstep(0.0, rw, abs(rr))) * (1.0 - ph) * step(0.55, hash(cell + 1.3));
        col += vec3(.07,.085,.11) * uWeather.x * ringA * cs * rippleK * (1. - smoothstep(4., 30., length(P - uCam)));
      }
      vec2 d = p-uCar.xy, f = vec2(sin(uCar.z),-cos(uCar.z));
      float along=dot(d,f), across=abs(dot(d,vec2(-f.y,f.x)));
      // Straight-line stopping hypothesis. Distance is measured from the
      // front bumper. Only paint lines on the roadway, never through scenery.
      vec3 col0 = col;
      float ahead=along-2.37;
      if(uBraking>0. && ahead>=0. && ahead<uBraking+.16 && across<1.55){
        float edge=abs(across-1.04);
        float cap=abs(ahead-uBraking);
        float mark=min(edge,cap);
        float ink=1.-smoothstep(.035,.09+min(.22,fwidth(ahead)*.12),mark);
        col+=vec3(.025,.51,1.)*(ink+.28*exp(-mark*7.)+.07*step(across,1.04));
      }
      // Synthetic sensor at the frozen approach. Clip each road segment
      // against the truck footprint with a finite ray-box slab test.
      if(uStudy.w>0.){
        vec2 q=p-uStudy.xy;
        vec2 extent=vec2(1.23,4.);
        vec2 center=uBlock-uStudy.xy;
        vec2 inv=1./mix(q,vec2(.00001),lessThan(abs(q),vec2(.00001)));
        vec2 a=(center-extent)*inv,b=(center+extent)*inv;
        vec2 lo=min(a,b), hi=max(a,b);
        float enter=max(lo.x,lo.y), leave=min(hi.x,hi.y);
        if(enter>0. && enter<leave && leave<1. && length(q)<(uStudy.w==4.?100.:55.)){
          float stripe=smoothstep(.38,.48,fract((q.x+q.y)*.65));
          col+=vec3(1.,.31,.035)*(.11+.47*stripe);
        }
        if((uStudy.w==2.||uStudy.w==3.) && q.y<0. && q.y>=-40. && abs(q.x)<.19 && fract(q.y*.36)<.6)
          col+=vec3(.09,.73,1.);
        if(uCross<19. && abs(q.y+40.5)<.18 && q.x>uCross && q.x<18.)
          col+=vec3(1.,.48,.09);
        if(uStudy.w==3. && abs(q.y+16.667)<.18 && abs(q.x)<2.)col+=vec3(.12,1.,.58);
      }
      ov = col - col0;
      float rear = max(0.,-along-2.);
      col += vec3(1.,.018,.006)*wet*exp(-abs(across-.7)*5.-rear*.65)*step(2.,-along);
      col += vec3(.055,.16,.26)*exp(-abs(across-.8)*.72-abs(along-6.)*.18)*smoothstep(2.,4.,along);
    }
    if (rv || rh) col += vRefl * cs * (1.0 + uWeather.x * 3.0);
    streetLamps(P, N, V, 18.0 + uWeather.x * 160.0 - uWeather.y * 10.0);
    col += cs * (alb * LAMPC * lampD * 2.4 + LAMPC * lampS * (0.035 + uWeather.x * 0.35) * (1.0 - uWeather.y * 0.6));
  }
#endif
#ifdef CLS_S
  if (t == 5) {
    col = vCol * vMat.y * mix(.45, 1.0, uEnv.w); fogK = 0.6;
    // Lamps: saturated rim, hot core where the lens faces the viewer.
    float face = pow(abs(dot(N, V)), 2.0);
    float red = step(vCol.g * 2.5 + 0.02, vCol.r);
    col *= mix(0.75, 1.15, face);
    col += vec3(1.0, 0.42, 0.3) * red * face * vMat.y * 0.35;
  } else if (t == 7) {
    float wrapL = clamp((dot(N, uSun) + 0.35) / 1.35, 0.0, 1.0);
    vec3 amb = mix(vec3(.003,.007,.02),vec3(.01,.03,.06), N.y * 0.5 + 0.5);
    float back = pow(max(dot(-V, uSun), 0.0), 4.0);
    col = vCol * (SUNC * wrapL * sh * 0.14 + amb * 1.7) + vCol * vec3(1.0, 0.7, 0.3) * SUNC * back * 0.35 * sh;
    float leaf = 0.55 + 0.6 * vnoise(P.xz * 2.3 + P.y * 1.7) * (0.6 + 0.4 * vnoise(P.zy * 5.1));
    streetLamps(P, N, V, 4.0);
    float under = smoothstep(0.3, -0.6, N.y);   // canopy undersides glow over the lamps
    col = col * leaf * mix(0.7, 1.0, abs(dot(N, V))) + vCol * LAMPC * (lampD * 2.0 + under * lampS * 0.6 + lampD * 0.8) * leaf;
  } else {
    col = light(vCol, N, V, sh, 0.04, 12.0) * (0.7 + 0.3 * smoothstep(0.0, 6.0, P.y));
    streetLamps(P, N, V, 12.0);
    col += vCol * LAMPC * lampD * 2.0;
  }
#endif
#ifdef CLS_A
  {
    vec2 p = P.xz; float tt = uTime;
    vec3 n = normalize(vec3(sin(p.x * 0.11 + tt * 0.9) * 0.05 + sin(p.y * 0.23 - tt * 1.3 + p.x * 0.05) * 0.04 + (vnoise(p * 0.35 + tt * 0.4) - 0.5) * 0.16, 1.0,
                            cos(p.y * 0.13 - tt * 0.7) * 0.05 + sin(p.x * 0.19 + p.y * 0.07 + tt) * 0.04 + (vnoise(p.yx * 0.31 - tt * 0.37) - 0.5) * 0.16));
    vec3 R = reflect(-V, n); R.y = abs(R.y);
    float fr = 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
    col = vCol * 0.25 + haze(R) * (0.08 + fr * 0.95) + SUNC * 9.0 * pow(max(dot(R, uSun), 0.0), 260.0) * sh;
  }
#endif
#ifdef CLS_R
  {
    vec3 R = reflect(-V, N); float ndv = max(dot(N, V), 0.0);
    float fr = 0.05 + 0.95 * pow(1.0 - ndv, 5.0);
    // Clear-coated paint: a crisp sky/street horizon line in the reflection,
    // darker street below, a tight coat highlight and a broader base sheen.
    vec3 sky = haze(R), street = mix(vec3(.012, .014, .02), uAmbBot * 2.0, uEnv.x);
    vec3 refl = mix(street, sky, smoothstep(-0.04, 0.06, R.y));
    bool glassM = t == 9;
    vec3 base = light(vCol * (glassM ? 0.3 : 0.82), N, V, sh, glassM ? 0.0 : 0.12, glassM ? 1.0 : 24.0);
    float coat = glassM ? 1.0 : 0.55;
    col = base * (glassM ? 1.0 : mix(0.9, 1.0, ndv)) + refl * fr * coat + SUNC * 6.0 * pow(max(dot(R, uSun), 0.0), 400.0) * sh;
    if (!glassM) col *= mix(0.7, 1.0, smoothstep(0.25, 0.95, P.y));   // rocker and wheel-arch occlusion
    streetLamps(P, N, V, glassM ? 220.0 : 140.0);
    col += vCol * (glassM ? 0.3 : 0.9) * LAMPC * lampD * 1.8 + LAMPC * lampS * (glassM ? 0.9 : 0.75) * (0.35 + fr);
  }
#endif
  col = mix(col, vFog.rgb, vFog.a * fogK);
  if(uStudy.w<0.){
    // Range is measured on visible surfaces only, from this synthetic camera.
    float r=length(P-uCam);
    vec3 range=mix(vec3(1.,.42,.08),vec3(.03,.52,.92),smoothstep(6.,24.,r));
    float contour=1.-smoothstep(.0,.085,abs(fract(r*.2+.5)-.5));
    col=range*(.22+abs(dot(N,V))*.38+contour*.45)*exp(-r*.036);
  }
  if (uOverlay > 0.5) { outColor = vec4(clamp(ov * (1.0 - vFog.a * fogK * 0.6), 0.0, 1.0), 1.0); return; }
  outColor = vec4(uStudy.w < 0. ? tonemapRaw(col) : tonemap(col), 1.0);
}`;
  const DEPTH_VS = `#version 300 es
layout(location=0) in vec3 aPos; uniform mat4 uLightVP, uModel;
void main(){ gl_Position = uLightVP * uModel * vec4(aPos, 1.0); }`;
  const DEPTH_FS = `#version 300 es
precision mediump float; void main(){}`;
  const SKY_VS = `#version 300 es
out vec2 vNdc;
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0; vNdc = p; gl_Position = vec4(p, 1.0, 1.0); }`;
  const SKY_FS = `#version 300 es
${COMMON}
uniform vec3 uF, uR, uU; uniform vec2 uTan; uniform vec2 uFraming;
in vec2 vNdc; out vec4 outColor;
void main(){
  vec3 d = normalize(uF + (vNdc.x-uFraming.x) * uTan.x * uR + (vNdc.y-uFraming.y) * uTan.y * uU);
  vec3 c = haze(d);
  float s = dot(d, uSun);
  c += mix(vec3(1.2, 1.45, 1.8), vec3(14.0, 11.0, 7.5) * (1.0 - 0.85 * max(uWeather.x, uWeather.y)), uEnv.x * step(0.0, uSunDir.y)) * smoothstep(0.99955, 0.99975, s);
  if (d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.08) * vec2(0.55, 1.6) + vec2(uTime * 0.006, 0.0);
    float n = vnoise(uv * 1.1) * 0.55 + vnoise(uv * 2.7 + 3.1) * 0.3 + vnoise(uv * 6.1 + 1.7) * 0.15;
    float cl = smoothstep(0.52, 0.78, n) * smoothstep(0.02, 0.14, d.y) * (1.0 - smoothstep(0.45, 0.8, d.y));
    vec3 cc = mix(vec3(0.42, 0.24, 0.32), vec3(1.25, 0.58, 0.30), pow(max(s, 0.0), 2.5) * 0.8 + 0.2 * (1.0 - d.y));
    vec3 ccDay = mix(uSkyZen * 1.5 + uSkyHor * 0.5, uSkyGlow * 1.2, pow(max(dot(d, uSunDir), 0.0), 3.0)) + uAmbTop * 0.25;
    c = mix(c, mix(cc, ccDay, uEnv.x), cl * mix(0.018, 0.42, uEnv.x));
  }
  outColor = vec4(tonemap(c), 1.0);
}`;
  const RAIN_FS = `#version 300 es
${COMMON}
uniform float uAspect; uniform vec2 uFraming;
in vec2 vNdc; out vec4 outColor;
void main(){
  vec2 uv = (vNdc - uFraming) * vec2(uAspect, 1.0);
  float a = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i), sc = 9.0 + fi * 7.0;
    vec2 q = uv * vec2(sc, sc * 0.16);
    q.x += q.y * 0.9 * (0.14 - fi * 0.02);
    q.y += uWeather.z * (2.6 + fi * 0.9);
    vec2 cell = floor(q), f = fract(q);
    float h = hash(cell + fi * 7.1), x0 = 0.2 + 0.6 * h;
    float w = 0.05 + 0.025 * (2.0 - fi);
    float streak = smoothstep(w, 0.0, abs(f.x - x0)) * smoothstep(0.0, 0.5, f.y) * smoothstep(1.0, 0.7, f.y) * step(0.5, hash(cell.yx + fi * 3.3));
    a += streak * (0.55 - fi * 0.14);
  }
  float lit = 0.75 + 0.5 * smoothstep(0.4, -0.6, vNdc.y);
  outColor = vec4(vec3(.5,.56,.66) * a * lit * uWeather.x * .2, 1.0);
}`;
  const BLOT_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aUv;
uniform mat4 uVP; out vec2 vUv;
void main(){ vUv = aUv; gl_Position = uVP * vec4(aPos, 1.0); }`;
  const BLOT_FS = `#version 300 es
precision mediump float; in vec2 vUv; out vec4 outColor;
void main(){ float r = length(vUv); outColor = vec4(0.0, 0.0, 0.0, smoothstep(1.0, 0.15, r) * 0.55); }`;
  // Street-space perception overlay, ground only. vData = (metres to the ray's
  // end, obstacle hit 0..1, unused). Fine range arcs, a crisp obstacle contour
  // with a soft inner bloom, and a heading-up close-range ring with ticks.
  const FIELD_FS = `#version 300 es
${COMMON}
uniform vec3 uCam; uniform vec3 uEgo; in vec3 vPos, vData; out vec4 outColor;
float line(float d, float w, float px){ return 1.0 - smoothstep(w, w + px, abs(d)); }
void main(){
  vec2 q = vPos.xz - uEgo.xy;
  float r = length(q), px = max(fwidth(r), 0.012);
  vec3 near = vec3(0.30, 0.55, 1.0), far = vec3(0.18, 0.34, 0.98);
  vec3 c = mix(near, far, smoothstep(6.0, 60.0, r));
  float wash = (0.028 + 0.045 * (1.0 - smoothstep(8.0, 60.0, r))) * smoothstep(3.2, 6.5, r);
  float arcs = 0.0;
  for (int i = 1; i <= 4; i++) arcs += line(r - 15.0 * float(i), 0.035, px * 1.2) * (i == 4 ? 0.3 : 0.36);
  // Close-range ring with heading-up ticks every 30 degrees.
  vec2 fw = vec2(sin(uEgo.z), -cos(uEgo.z));
  float ang = atan(dot(q, vec2(-fw.y, fw.x)), dot(q, fw));
  float tick = line(fract(ang / 0.5235988 + 0.5) - 0.5, 0.0, fwidth(ang / 0.5235988) * 1.5 + 0.02);
  float ring = line(r - 5.0, 0.03, px * 1.2) * 0.55 + tick * line(r - 5.45, 0.3, px) * 0.32;
  ring += line(r - 5.0, 0.0, 0.9) * exp(-ang * ang * 30.0) * 0.5;   // forward marker
  float pulse = exp(-abs(r - mod(uWeather.z * 9.0, 60.0)) * 1.2) * 0.05 * step(0.01, uWeather.z);
  // Obstacle edge: crisp line, soft inner glow; open sky beyond range fades.
  float d = vData.x, hit = vData.y, dpx = max(fwidth(d), 0.01);
  float contour = hit * (line(d, 0.04, dpx * 1.3) * 0.75 + exp(-d * 1.6) * 0.22);
  float open = 1.0 - (1.0 - hit) * exp(-d * 0.6) * 0.9;
  vec3 hot = vec3(0.68, 0.82, 1.0);
  vec3 col = c * ((wash + pulse) * open + arcs) + mix(c, hot, 0.5) * (contour + ring);
  col *= (1.0 - fogAmount(vPos, uCam) * 0.75) * mix(1.4, 1.0, uEnv.z);
  outColor = vec4(col, 1.0);
}`;
  const GLOW_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aData;
uniform mat4 uVP; out vec3 vPos, vData;
void main(){ vPos = aPos; vData = aData; gl_Position = uVP * vec4(aPos, 1.0); }`;
  const GLOW_FS = `#version 300 es
${COMMON}
uniform vec3 uCam; in vec3 vPos, vData; out vec4 outColor;
void main(){
  int k = int(vData.z + 0.5); vec3 c; float a;
  if (k == 6) {
    // Soft light cone under a street lamp; denser in fog, streaked in rain.
    float u = vData.x, v = vData.y;
    float body = pow(max(1.0 - u * u, 0.0), 2.0) * smoothstep(0.0, 0.12, v) * (1.0 - 0.55 * v);
    float streak = 0.75 + 0.6 * step(0.82, fract(u * 5.3 + v * 1.7 + uWeather.z * 2.3)) * uWeather.x;
    a = body * streak * (0.028 + 0.05 * uWeather.y + 0.02 * uWeather.x) * uEnv.z;
    c = vec3(1.0, 0.6, 0.28);
  } else if (k == 7) {
    // Kerbside steam, drifting with the weather clock (frozen when still).
    float u = vData.x, v = vData.y, tt = uWeather.z;
    vec2 q = vec2(u * 1.6 + sin(v * 3.0 + tt * 0.7) * 0.25, v * 1.4 - tt * 0.35);
    float n = vnoise(q * 2.2) * 0.6 + vnoise(q * 4.7 + 3.1) * 0.4;
    float shape = pow(max(1.0 - u * u, 0.0), 1.5) * smoothstep(0.0, 0.15, v) * (1.0 - smoothstep(0.45, 1.0, v));
    a = shape * smoothstep(0.35, 0.75, n) * (0.11 + 0.08 * uWeather.y);
    c = vec3(0.75, 0.62, 0.52);
  } else if(k>=3){
    float edge=1.-smoothstep(.44,1.,abs(vData.y));
    c=k==3?vec3(.9,.95,1.):k==4?vec3(.04,.78,1.):vec3(1.,.57,.09);
    a=edge*(k==4?step(fract(vData.x/3.),.58):1.);
  } else if (k == 0) {
    float along = vData.x, side = vData.y;
    float edge = 1.0 - smoothstep(0.35, 1.0, abs(side));
    float ch = fract((along - abs(side) * 1.6) / 8.0 - uTime * 0.9);
    float bandv = smoothstep(0.0, 0.05, ch) * (1.0 - smoothstep(0.14, 0.3, ch));
    float fade = smoothstep(4.0, 14.0, along) * (1.0 - smoothstep(170.0, 420.0, along));
    a = edge * fade * (0.22 + 0.8 * bandv);
    c = vec3(.02,.65,1.);
  } else if (k == 1) {
    float u = vData.x, v = vData.y;
    float core = exp(-u * u * 40.0), soft = pow(max(1.0 - u * u, 0.0), 3.0);
    a = (core * 0.9 + soft * 0.35) * (0.45 + 0.55 * exp(-v * 5.0)) * (1.0 - smoothstep(0.55, 1.0, v));
    a *= 0.85 + 0.15 * sin(uTime * 2.0 - v * 40.0);
    c = vec3(1.0, 0.62, 0.28);
  } else {
    float r = length(vData.xy), p = fract(uTime * 0.45);
    a = (smoothstep(0.07, 0.0, abs(r - 0.86)) * 0.8 + smoothstep(0.08, 0.0, abs(r - p)) * (1.0 - p) * 0.7) * step(r, 1.0);
    c = vec3(1.0, 0.6, 0.26);
  }
  a *= k == 1 ? exp(-length(vPos - uCam) * 0.0003) : exp(-length(vPos - uCam) * 0.0008);
  if (k < 6) a *= 1.0 + (1.0 - uEnv.z) * 0.9;
  outColor = vec4(c * a, 1.0);
}`;
  const PT_VS = `#version 300 es
${COMMON}
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aCol; layout(location=2) in vec2 aSize;
uniform mat4 uVP; uniform vec3 uCam; uniform float uPx;
out vec3 vCol;
void main(){
  gl_Position = uVP * vec4(aPos, 1.0);
  float d = max(length(aPos - uCam), 0.5);
  gl_PointSize = clamp(aSize.x * uPx / d * (1.0 + uWeather.y * 1.7 + uWeather.x * .45), 1.5, 56.0 + uWeather.y * 40.0);
  float on = aSize.y > 0.0 ? step(0.35, fract(uTime * aSize.y)) : 1.0;
  vCol = aCol * on * (1.0 - fogAmount(aPos, uCam) * (0.85 - uWeather.y * 0.35)) * clamp(aSize.x * uPx / d / 1.5, 0.25, 1.0) * (1.0 - uWeather.y * .35) * mix(.4, 1.0, uEnv.z);
}`;
  const PT_FS = `#version 300 es
precision mediump float; in vec3 vCol; out vec4 outColor;
void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-r * r * 4.5) * (1.0 - r); outColor = vec4(vCol * max(a, 0.0) * 0.9, 1.0); }`;

  function createCityWorld(canvas) {
    // Software rasterisers (SwiftShader, llvmpipe) get no MSAA and a smaller pixel budget.
    let software = false;
    try {
      const probe = document.createElement("canvas").getContext("webgl2");
      const info = probe && probe.getExtension("WEBGL_debug_renderer_info");
      software = !!info && /swiftshader|llvmpipe|software|basic render/i.test(probe.getParameter(info.UNMASKED_RENDERER_WEBGL));
      const lose = probe && probe.getExtension("WEBGL_lose_context"); if (lose) lose.loseContext();
    } catch (e) { software = false; }
    const gl = canvas.getContext("webgl2", { antialias: !software, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("RoadLens city needs WebGL2");
    function program(vs, fs) {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("City shader: " + gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("City program: " + gl.getProgramInfoLog(p));
      const u = {};
      for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
      return { p, u };
    }
    const lits = Object.fromEntries(ORDER.map(c => [c, program(LIT_VS(c), LIT_FS(c))]));
    const depth = program(DEPTH_VS, DEPTH_FS), sky = program(SKY_VS, SKY_FS),
      glow = program(GLOW_VS, GLOW_FS), pts = program(PT_VS, PT_FS), rain = program(SKY_VS, RAIN_FS), blot = program(BLOT_VS, BLOT_FS), fieldProg = program(GLOW_VS, FIELD_FS);

    function litVAO(data, idx, usage = gl.STATIC_DRAW) {
      const vao = gl.createVertexArray(), buf = gl.createBuffer(), ib = gl.createBuffer();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, usage);
      const S = 60;
      [[0, 3, 0], [1, 3, 12], [2, 3, 24], [3, 4, 36], [4, 2, 52]].forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, S, o); });
      gl.bindVertexArray(null);
      return { vao, buf, ib, count: idx.length, verts: data.length / 15 };
    }
    function simpleVAO(layout, stride) {
      const vao = gl.createVertexArray(), buf = gl.createBuffer();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      layout.forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, stride, o); });
      gl.bindVertexArray(null);
      return { vao, buf, count: 0 };
    }

    // Static city in one buffer, drawn per 120 m chunk.
    const city = buildCity();
    const chunks = [];
    let nv = 0, ni = 0;
    for (const m of city.B.meshes.values()) { nv += m.v.length; ni += m.i.length; }
    const all = new Float32Array(nv), allIdx = new Uint32Array(ni);
    {
      let ov = 0, oi = 0;
      for (const m of city.B.meshes.values()) {
        if (!m.i.length) continue;
        const base = ov / 15;
        all.set(m.v, ov);
        for (let k = 0; k < m.i.length; k++) allIdx[oi + k] = m.i[k] + base;
        chunks.push({ first: oi, count: m.i.length, min: m.min, max: m.max, detail: m.detail, cls: m.cls,
          reach: m.detail ? 240 : m.max[1] > 50 ? 2000 : 1000, c: [(m.min[0] + m.max[0]) / 2, (m.min[2] + m.max[2]) / 2] });
        ov += m.v.length; oi += m.i.length;
      }
    }
    const stat = litVAO(all, allIdx);
    const multi = gl.getExtension("WEBGL_multi_draw");
    const mdCounts = new Int32Array(chunks.length), mdOffsets = new Int32Array(chunks.length);
    const meshSet = B => [...B.meshes.values()].filter(m => m.i.length).map(m => Object.assign(litVAO(new Float32Array(m.v), new Uint32Array(m.i)), { cls: m.cls, raw: m }));
    const truck = Builder(false);
    truck.color(C(0xc4cfda)).mat(8).box(-1.23,.65,-4,1.23,3.65,2.1);
    truck.color(C(0x34617c)).mat(8).box(-1.21,.4,2.1,1.21,2.92,4);
    truck.color(C(0x121a25)).mat(9).box(-1.22,1.8,2.4,1.22,2.77,4.01);
    truck.color(C(0x282f36)).mat(0).box(-1.15,.44,-4.04,1.15,.67,3.95);
    for(const side of [-1,1]){
      for(const axle of [-2.9,-1.9,3.1])
        truck.color(C(0x15171a)).mat(0).box(side-.19,.02,axle-.4,side+.19,.85,axle+.4);
      truck.color(C(0x657783)).mat(8).box(side*.94-.023,.8,-4.04,side*.94+.023,3.55,-4);
      truck.color([1,.025,.006]).mat(5,3).box(side*.93-.16,.58,-4.06,side*.93+.16,.72,-4.04);
    }
    truck.color(C(0x182c40)).mat(0).box(-.02,.75,-4.02,.02,3.65,-4);
    // Cab fairing, grille, bumpers, lamps, tanks, ribs and markers.
    truck.color(C(0x2d5470)).mat(8).frustum([[-1.18,2.2],[1.18,2.2],[1.18,3.55],[-1.18,3.55]],2.92,[[-1.05,2.2],[1.05,2.2],[1.05,2.75],[-1.05,2.75]],3.5,true);
    truck.color(C(0x0d1116)).mat(0).box(-.78,.62,4,.78,1.55,4.05);
    truck.color(C(0x8a949c)).mat(8).box(-1.22,.32,3.98,1.22,.6,4.16);
    truck.color(C(0x1b1f24)).mat(0).box(-1.05,.42,-4.14,1.05,.56,-4.04).box(-.9,.2,-4.12,-.82,.56,-3.9).box(.82,.2,-4.12,.9,.56,-3.9);
    truck.color([1,.88,.66]).mat(5,4);
    for(const side of [-1,1])truck.box(side*.98-.17,.82,4.04,side*.98+.17,1.02,4.08,1);
    truck.color([1,.45,.06]).mat(5,2.4);
    for(const xm of [-.9,-.3,.3,.9])truck.box(xm-.07,3.66,1.95,xm+.07,3.73,2.05,1);
    for(const side of [-1,1]){
      truck.color(C(0x1b1f24)).mat(0).box(side*1.23-.01,1.55,3.65,side*1.42,1.62,3.72).box(side*1.38,1.25,3.62,side*1.46,2.05,3.75);
      truck.color(C(0xa9b3ba)).mat(8).prism(truck.circle(side*.98,1.0,.27,8),.45,.95);
      truck.color(C(0x9fabb6)).mat(8);
      for(let zr=-3.4;zr<2;zr+=.95)truck.box(side*1.23-.02,.7,zr-.035,side*1.25,3.6,zr+.035,0);
      truck.color([1,.45,.06]).mat(5,2);
      for(const zr of [-3.6,-1.2,1.4])truck.box(side*1.235,.86,zr-.06,side*1.25,.95,zr+.06,0);
      truck.color(C(0x3b4650)).mat(0).box(side*.55-.03,.75,-4.03,side*.55+.03,3.5,-4.01,0);
    }
    truck.color(C(0xd8dde0)).mat(0).box(-.25,.62,-4.16,.25,.76,-4.15,1);
    const truckMesh=meshSet(truck);
    const ground = meshSet(city.G), carHi = CAR_PAINTS.map(h => meshSet(buildCar(false, h))), carLow = CAR_PAINTS.map(h => meshSet(buildCarLow(false, h))), carMesh = carHi[0], egoMesh = meshSet(buildCar(true));
    const wheel = buildWheel(), wheelMesh = meshSet(wheel.B);
    // Realistic renderer (city-beauty.js, three.js) draws the world on a canvas
    // underneath; this canvas then adds only the analytic overlays. ?classic
    // keeps the original renderer. Geometry, layout and motion are shared.
    let beauty = null;
    if (typeof window.createCityBeauty === "function" && !/[?&]classic\b/.test(location.search)) {
      try {
        const under = document.createElement("canvas");
        under.id = "worldBeauty"; under.setAttribute("aria-hidden", "true");
        canvas.parentNode.insertBefore(under, canvas);
        const sets = { truck: truckMesh, ground, carMesh, ego: egoMesh, wheel: wheelMesh };
        carHi.forEach((m, k) => sets["carHi" + k] = m); carLow.forEach((m, k) => sets["carLow" + k] = m);
        for (const [k, list] of Object.entries(sets)) list.id = k;
        beauty = window.createCityBeauty(under, {
          all, allIdx, chunks, points: city.points, trees: city.trees, parked: city.parked, lamps: city.lamps, signalPosts: city.signals, grid: GRID, landmarks: LANDMARKS, wheel: WHEEL,
          sets: Object.fromEntries(Object.entries(sets).map(([k, list]) => [k, list.map(m => ({ v: new Float32Array(m.raw.v), i: new Uint32Array(m.raw.i), cls: m.cls }))]))
        });
        canvas.classList.add("overlay");
      } catch (e) { console.warn("RoadLens: realistic renderer unavailable, using classic", e); beauty = null; }
    }
    const gondola = litVAO(new Float32Array(0), new Uint32Array(0), gl.DYNAMIC_DRAW);
    const staticPts = simpleVAO([[0, 3, 0], [1, 3, 12], [2, 2, 24]], 32);
    gl.bindBuffer(gl.ARRAY_BUFFER, staticPts.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(city.points), gl.STATIC_DRAW);
    staticPts.count = city.points.length / 8;
    const dynPts = simpleVAO([[0, 3, 0], [1, 3, 12], [2, 2, 24]], 32);
    const glowBuf = simpleVAO([[0, 3, 0], [1, 3, 12]], 24), fieldBuf = simpleVAO([[0, 3, 0], [1, 3, 12]], 24);
    let fieldData = new Float32Array(0); const fieldCache = { edge: null, x: NaN, z: NaN, n: 0, sum: NaN, count: 0, cap: 0 };
    const emptyVAO = gl.createVertexArray();

    // Static sun shadow map, rendered once.
    const SM = 2048;
    const shadowTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, shadowTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SM, SM, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    const bias = new Float32Array([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1]);
    const I = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const wheelModel = a => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, WHEEL.x, WHEEL.y, WHEEL.z, 1]); };
    // Re-baked only when the light direction moves a few degrees (see render).
    let lightTex, shadowDir = null, shadowAt = -1e9;
    function bakeShadow(dir) {
      const lightView = lookAt(scl(dir, 1500), [0, 0, 0], Math.abs(dir[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0]);
      let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (const x of [-560, 560]) for (const y of [-2, 400]) for (const z of [-560, 560]) {
        const p = xform(lightView, [x, y, z]); for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]); }
      }
      const lightVP = mul(ortho(lo[0], hi[0], lo[1], hi[1], -hi[2] - 10, -lo[2] + 10), lightView);
      lightTex = mul(bias, lightVP);
      shadowDir = dir.slice(); shadowAt = performance.now();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, SM, SM); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(2.5, 6); gl.disable(gl.CULL_FACE);
      gl.useProgram(depth.p); gl.uniformMatrix4fv(depth.u.uLightVP, false, lightVP);
      gl.uniformMatrix4fv(depth.u.uModel, false, I);
      gl.bindVertexArray(stat.vao); gl.drawElements(gl.TRIANGLES, stat.count, gl.UNSIGNED_INT, 0);
      gl.uniformMatrix4fv(depth.u.uModel, false, wheelModel(0));
      for (const m of wheelMesh) { gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0); }
      gl.disable(gl.POLYGON_OFFSET_FILL); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(null);
    }
    bakeShadow(SUN);

    // ---------- time of day ----------
    // Keyframes over solar elevation (degrees). The night row is the original
    // night palette, so hour 22 (the default) renders as before.
    const MOONC = [0.0608, 0.144, 0.2688];
    const KEYS = [
      // e, skyBlend, exposure, lamps, windows, zenith, horizon, glow, ambTop, ambBot, ambSide, sunC
      [-12, 0, 1, 1, 1, [.01, .025, .075], [.05, .07, .16], [.1, .05, .06], [.036, .07, .13], [.012, .014, .022], [.008, .018, .03], MOONC],
      [-8, .6, 1.03, 1, 1, [.01, .025, .075], [.05, .07, .16], [.1, .05, .06], [.05, .085, .16], [.016, .018, .03], [.008, .016, .026], MOONC.map(v => v * .5)],
      [-4, 1, 1.08, 1, 1, [.02, .05, .14], [.12, .14, .28], [.35, .16, .14], [.08, .11, .2], [.03, .03, .045], [.006, .01, .016], MOONC.map(v => v * .1)],
      [-1, 1, 1.0, .9, .9, [.06, .1, .24], [.55, .3, .25], [.9, .35, .18], [.15, .16, .25], [.06, .045, .05], [.004, .006, .008], [0, 0, 0]],
      [2, 1, .95, .6, .7, [.12, .2, .42], [1, .5, .24], [1.6, .62, .22], [.3, .3, .4], [.14, .09, .07], [0, 0, 0], [1.6, .67, .24]],
      [8, 1, .86, .1, .35, [.18, .34, .7], [1, .72, .48], [1.3, .8, .45], [.45, .52, .72], [.22, .16, .12], [0, 0, 0], [2.6, 1.82, 1.1]],
      [20, 1, .78, 0, .15, [.16, .36, .78], [.66, .77, .92], [1, .9, .75], [.55, .7, .98], [.27, .24, .2], [0, 0, 0], [3, 2.76, 2.4]],
      [60, 1, .75, 0, .12, [.12, .32, .78], [.6, .74, .92], [.9, .88, .8], [.6, .76, 1.05], [.3, .28, .24], [0, 0, 0], [3.2, 3.07, 2.88]]];
    const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    function environment(hourIn, weather) {
      const hour = Number.isFinite(+hourIn) && hourIn !== null && hourIn !== "" ? (((+hourIn) % 24) + 24) % 24 : 22;
      const th = (hour - 6) / 24 * Math.PI * 2;
      const sunDir = norm([Math.cos(th), Math.sin(th) * 0.88, Math.sin(th) * 0.42]);
      const e = Math.asin(clamp(sunDir[1], -1, 1)) * 180 / Math.PI;
      let k = 0; while (k < KEYS.length - 2 && e > KEYS[k + 1][0]) k++;
      const A = KEYS[k], Bk = KEYS[k + 1], f = clamp((e - A[0]) / (Bk[0] - A[0]), 0, 1), u = f * f * (3 - 2 * f);
      const mixN = i => A[i] + (Bk[i] - A[i]) * u, mixV = i => lerp3(A[i], Bk[i], u);
      const env = { hour, e, sunDir, skyBlend: mixN(1), exposure: mixN(2), lamps: mixN(3), windows: mixN(4),
        zen: mixV(5), hor: mixV(6), glow: mixV(7), ambTop: mixV(8), ambBot: mixV(9), ambSide: mixV(10), sunC: mixV(11) };
      // Dawn is a touch pinker and cooler than dusk.
      const fade = t => t * t * (3 - 2 * t);
      const dawn = hour < 12 ? fade(clamp((10 - Math.abs(e - 2)) / 4, 0, 1)) : 0;
      env.hor = env.hor.map((v,i) => v * (1 + dawn * [-.03,-.12,.12][i]));
      env.glow = env.glow.map((v,i) => v * (1 + dawn * [0,-.14,.15][i]));
      // Fade cloud cover into the lighting as the sun clears the horizon.
      const cloud = (weather === "rain" ? .75 : weather === "fog" ? .8 : 0)
        * fade(clamp((e + 2) / 4, 0, 1));
      if (cloud) {
        env.sunC = env.sunC.map(v => v * (1 - cloud));
        env.ambTop = env.ambTop.map(v => v * (1 - cloud * .2) + cloud * .06 * env.skyBlend);
        env.ambBot = env.ambBot.map(v => v * (1 + cloud * .25));
        env.exposure *= 1 + cloud * .12;
      }
      // Direct light: the sun above the horizon, otherwise the moon (both are
      // near zero at the hand-over). Low suns are lifted a little for shadows.
      if (e > -2) { const d = sunDir.slice(); d[1] = Math.max(d[1], 0.09); env.light = norm(d); }
      else env.light = SUN;
      return env;
    }
    function setEnv(u, env) {
      if (u.uSun) gl.uniform3fv(u.uSun, env.light);
      const put = (n, v) => { if (u[n]) gl.uniform3fv(u[n], v); };
      put("uSunC", env.sunC); put("uSunDir", env.sunDir); put("uSkyZen", env.zen); put("uSkyHor", env.hor);
      put("uSkyGlow", env.glow); put("uAmbTop", env.ambTop); put("uAmbBot", env.ambBot); put("uAmbSide", env.ambSide);
      if (u.uEnv) gl.uniform4f(u.uEnv, env.skyBlend, env.exposure, env.lamps, env.windows);
    }

    // ---------- camera ----------
    const cam = { init: false, yaw: 0, dist: 7, fov: 0.98, last: 0, prevYaw: 0, rate: 0, mode: "", px: 0, pz: 0 };
    function solid(x, z) {
      if (x > QUAY) return false;
      if (Math.abs(x) > EDGE + 6 || Math.abs(z) > EDGE + 6) return Math.abs(x) > 392 || Math.abs(z) > 392;
      let dx = 1e9, dz = 1e9;
      for (const c of GRID) { dx = Math.min(dx, Math.abs(x - c)); dz = Math.min(dz, Math.abs(z - c)); }
      if (dx <= LOT || dz <= LOT) return false;
      return !(x > 10 && x < 110 && z > -110 && z < -10);
    }
    function viewFor(s, aspect) {
      const t = +s.time || 0, yaw = +s.yaw || 0, speed = +s.speed || 0, x = +s.x || 0, z = +s.z || 0;
      const mode = s.camera === "driver" ? "driver" : s.camera === "surround" ? "surround" : "chase";
      let dt = clamp(t - cam.last, 0, 0.1);
      if (!cam.init || mode !== cam.mode || Math.hypot(x - cam.px, z - cam.pz) > 40 || t < cam.last) {
        cam.init = true; cam.yaw = yaw; cam.dist = 7; cam.prevYaw = yaw; cam.rate = 0; dt = 0; cam.mode = mode;
        cam.yawV = 0; cam.off = 0; cam.offV = 0; cam.turn = 0; cam.ax = x; cam.az = z; cam.lookYaw = yaw; cam.lookV = 0;
        cam.lag = 0; cam.lagV = 0; cam.acc = 0; cam.prevSpd = speed;
        cam.fov = mode === "driver" ? 1.2 : 0.98;
      }
      cam.last = t; cam.px = x; cam.pz = z;
      const fwd = a => [Math.sin(a), 0, -Math.cos(a)];
      const rate = dt > 0 ? wrap(yaw - cam.prevYaw) / dt : 0;
      cam.rate += (clamp(rate, -3, 3) - cam.rate) * (1 - Math.exp(-dt * 5)); cam.prevYaw = yaw;
      const spd = Math.max(0, speed);
      if (mode === "driver") {
        const f = fwd(yaw), rgt = [Math.cos(yaw), 0, Math.sin(yaw)];
        const eye = [x - rgt[0] * 0.36 - f[0] * 0.2, 1.2, z - rgt[2] * 0.36 - f[2] * 0.2];
        const ly = yaw + clamp(cam.rate * 0.22, -0.35, 0.35);
        const look = add(eye, add(scl(fwd(ly), 12), [0, -0.75, 0]));
        cam.fov += (1.2 + spd * 0.004 - cam.fov) * (1 - Math.exp(-dt * 3));
        return { eye, look, fov: cam.fov, near: 0.12 };
      }
      if (mode === "surround") {
        // Near-overhead, heading-up: the car sits just below centre with more
        // road ahead than behind. The heading is lightly damped so steering
        // jitter doesn't spin the map; position is rigid (no lag, no clipping:
        // the eye stays 21 m above the car, over the roadway).
        if (dt > 0 && !s.depthView) {
          const k = 1 - Math.exp(-dt * (s.still ? 12 : 7));
          cam.yaw = wrap(cam.yaw + wrap(yaw - cam.yaw) * k);
        } else cam.yaw = yaw;
        const f = fwd(cam.yaw), portrait = aspect < 0.85;
        const back = portrait ? 3.5 : 5.4, ahead = portrait ? 1.1 : 2.8;
        const eye = [x - f[0] * back, 21, z - f[2] * back];
        const look = [x + f[0] * ahead, 0, z + f[2] * ahead];
        cam.fov = 0.98; cam.dist = 7;
        return { eye, look, fov: portrait ? 1.02 : 0.98, near: 0.5 };
      }
      // Chase: critically damped springs (time-based, no overshoot) for the
      // heading and for the camera's sideways offset, so lane changes and
      // guided waypoint kinks read as smooth arcs. Travel along the road stays
      // rigid. Depth inspection, studies and the intro snap with no lag.
      const rigid = !!(s.depthView || s.study || s.turn || Number.isFinite(s.approach));
      const spring = (xv, vv, w) => {
        const tmp = (vv + w * xv) * dt, e = Math.exp(-w * dt);
        return [(xv + tmp) * e, (vv - w * tmp) * e];
      };
      if (rigid || !dt) {
        if (rigid || !Number.isFinite(cam.yawV)) { cam.yaw = yaw; cam.yawV = 0; cam.off = 0; cam.offV = 0; cam.turn = 0; cam.lookYaw = yaw; cam.lookV = 0; }
      } else {
        const prev = cam.yaw, ye = wrap(cam.yaw - yaw);
        const [e1, v1] = spring(ye, cam.yawV, s.still ? 4.6 : 3.4);
        cam.yaw = yaw + e1; cam.yawV = clamp(v1, -4, 4);
        // The aim point follows the heading faster than the body of the
        // camera, but still continuously, so a heading step never snaps it.
        const [l1, lv] = spring(wrap((cam.lookYaw ?? yaw) - yaw), cam.lookV || 0, s.still ? 9 : 7);
        cam.lookYaw = yaw + l1; cam.lookV = clamp(lv, -8, 8);
        cam.turn = (cam.turn || 0) + (wrap(cam.yaw - prev) / dt - (cam.turn || 0)) * (1 - Math.exp(-dt * 6));
        // Sideways offset of the follow point from the car, measured across
        // the camera heading. The previous point is re-expressed relative to
        // the car's new position, then eased back towards zero.
        const r0 = [Math.cos(cam.yaw), Math.sin(cam.yaw)];
        if (s.still) { cam.off = 0; cam.offV = 0; }
        else {
          const ax = (cam.ax ?? x) - x, az = (cam.az ?? z) - z;
          const off = clamp(ax * r0[0] + az * r0[1], -2.5, 2.5);
          const [o1, ov] = spring(off, cam.offV, 4.2);
          cam.off = o1; cam.offV = clamp(ov, -6, 6);
        }
      }
      cam.ax = x + Math.cos(cam.yaw) * cam.off; cam.az = z + Math.sin(cam.yaw) * cam.off;
      // Along the road: the camera hangs back as the car pulls away and
      // closes in as it brakes, on a lightly damped spring (it settles with a
      // small overshoot, like a camera car following). Impacts jolt it.
      if (dt > 0) {
        const acc = (speed - (cam.prevSpd ?? speed)) / dt;
        cam.acc = (cam.acc || 0) + (clamp(acc, -16, 9) - (cam.acc || 0)) * (1 - Math.exp(-dt * 5));
      }
      cam.prevSpd = speed;
      if (rigid || s.still || !dt) { cam.lag = 0; cam.lagV = 0; }
      else {
        const w = 4.2, zeta = 0.62, target = clamp(cam.acc * 0.11, -1.1, 1.0);
        cam.lagV = (cam.lagV || 0) + (w * w * (target - (cam.lag || 0)) - 2 * zeta * w * (cam.lagV || 0)) * dt;
        cam.lag = clamp((cam.lag || 0) + cam.lagV * dt, -1.4, 1.4);
      }
      const jolt = rigid ? 0 : (window.cityImpact?.shake?.() || 0);
      // Anticipate bends along the selected route. Ease back to the
      // trailing shot when the driver drags or leaves the guided ride.
      let bend=0;
      if(s.guided&&!s.still&&!s.look){
        const target=s.route.find(p=>Math.hypot(p.x-x,p.z-z)>16);
        if(target)bend=clamp(wrap(Math.atan2(target.x-x,z-target.z)-yaw),-.8,.8);
      }
      if(!dt||s.still)cam.bend=0;
      cam.bend+=(bend-cam.bend)*(1-Math.exp(-dt*3));
      const lift=Math.abs(cam.bend);
      const want = 6.6 + spd * 0.09 + lift*2, h = 2.2 + spd * 0.03 + lift*2.6;
      const back = fwd(cam.yaw);
      let free = want;
      for (let i = 1; i <= 12; i++) {
        const d = want * i / 12;
        if (solid(x - back[0] * d, z - back[2] * d)) { free = Math.max(2.6, d - 1.2); break; }
      }
      cam.dist += (free - cam.dist) * (1 - Math.exp(-dt * (free < cam.dist ? 14 : 2.5)));
      if (dt === 0) cam.dist = free;
      const ox = Math.cos(cam.yaw) * cam.off, oz = Math.sin(cam.yaw) * cam.off;
      const dEye = cam.dist + (cam.lag || 0), jx = jolt * Math.sin(t * 61) * 0.35, jy = jolt * Math.sin(t * 47 + 1) * 0.22;
      const eye = [x + ox - back[0] * dEye + Math.cos(cam.yaw) * jx, h + Math.max(0, want - cam.dist) * 0.25 + jy, z + oz - back[2] * dEye + Math.sin(cam.yaw) * jx];
      // Lead with the smoothed turn rate (spring velocity), not the raw
      // per-frame heading change, which jumps at each waypoint.
      const turnRate = s.still ? 0 : clamp(cam.turn || 0, -3, 3);
      const lead = fwd((cam.lookYaw ?? yaw) + cam.bend*.55 + clamp(turnRate * 0.12, -0.25, 0.25));
      const look = [x + ox * 0.5 + lead[0] * (3 + spd * 0.18), 1.15, z + oz * 0.5 + lead[2] * (3 + spd * 0.18)];
      cam.fov += (0.98 + spd * 0.0075 - cam.fov) * (1 - Math.exp(-dt * 2.5));
      if (dt === 0) cam.fov = 0.98 + spd * 0.0075;
      return { eye, look, fov: cam.fov, near: 0.3 };
    }

    // ---------- frustum culling ----------
    function planes(m) {
      const p = [];
      for (const [s, r] of [[1, 0], [-1, 0], [1, 1], [-1, 1], [1, 2], [-1, 2]])
        p.push([m[3] + s * m[r], m[7] + s * m[4 + r], m[11] + s * m[8 + r], m[15] + s * m[12 + r]]);
      return p;
    }
    function visible(pl, mn, mx) {
      for (const p of pl) {
        const x = p[0] > 0 ? mx[0] : mn[0], y = p[1] > 0 ? mx[1] : mn[1], z = p[2] > 0 ? mx[2] : mn[2];
        if (p[0] * x + p[1] * y + p[2] * z + p[3] < 0) return false;
      }
      return true;
    }

    // ---------- adaptive resolution ----------
    let scale = 1, lastFrame = 0, avg = 33, lastAdapt = 0, draws = 0, tris = 0, cw = 0, ch = 0;
    function resize() {
      const w = Math.max(1, canvas.clientWidth || canvas.width), h = Math.max(1, canvas.clientHeight || canvas.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      // Allow a Retina viewport to resolve the fine sensor arcs and
      // window mullions. Keep the lower ceiling for CPU-only rendering.
      const cap = Math.sqrt((software ? 3.2e5 : 4.15e6) / (w * h * dpr * dpr));
      const k = dpr * Math.min(1, cap) * scale;
      const W = Math.max(2, Math.round(w * k)), H = Math.max(2, Math.round(h * k));
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      cw = W; ch = H;
      return w / h;
    }

    function gondolaData(angle) {
      const B = Builder(false), cols = PAL.awning;
      for (let i = 0; i < WHEEL.n; i++) {
        const a = angle + i / WHEEL.n * Math.PI * 2;
        const y = WHEEL.y + Math.cos(a) * WHEEL.r, z = WHEEL.z + Math.sin(a) * WHEEL.r;
        B.color(cols[i % cols.length]).mat(8).box(WHEEL.x - 1.1, y - 3.4, z - 1.2, WHEEL.x + 1.1, y - 1.2, z + 1.2, 3);
        B.color(PAL.metal).mat(0).box(WHEEL.x - 0.08, y - 1.2, z - 0.08, WHEEL.x + 0.08, y, z + 0.08, 0);
      }
      const v = [], i = [];
      for (const m of B.meshes.values()) { const base = v.length / 15; for (const x of m.v) v.push(x); for (const k of m.i) i.push(k + base); }
      return [new Float32Array(v), new Uint32Array(i)];
    }

    // ---------- pedestrians ----------
    // Built per frame on the CPU: a handful of oriented boxes per walker, limbs
    // swung about hip and shoulder by the controller's stride phase.
    const walkerVAO = litVAO(new Float32Array(0), new Uint32Array(0), gl.DYNAMIC_DRAW);
    const blotVAO = simpleVAO([[0, 3, 0], [1, 2, 12]], 20);
    const lin = h => C(h);
    const COATS = [0x2b3a4c, 0x5a2a2a, 0x3c4a3a, 0x6b5a44, 0x1f2328, 0x7d6b58, 0x40324a, 0x8a3b2c].map(lin);
    const LEGS = [0x1c1f26, 0x2b2f38, 0x3a3428, 0x14161a, 0x4b4f58].map(lin);
    const SKIN = [0xe0b394, 0xc68a64, 0x8d5a3c, 0x5c3a28, 0xf0c8a8].map(lin);
    const HAIR = [0x1a1410, 0x3b2416, 0x6b4a2a, 0x9a9690, 0x2a1a12].map(lin);
    const UMB = [0x111317, 0x6d1520, 0x1c3a5e, 0x2f4a36, 0xb8a27a].map(lin);
    const idHash = id => { const str = String(id ?? ""); let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296; };
    function walkerData(list, eye, rain, wt = null) {
      const v = [], ix = [];
      let n = 0;
      for (const w of list) {
        if (!w || !isFinite(w.x) || !isFinite(w.z)) continue;
        if (Math.hypot(w.x - eye[0], w.z - eye[2]) > 220 || n++ > 80) continue;
        const yaw = +w.yaw || 0, st = +w.stride || 0, go = !!w.walking;
        const fx = Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = Math.sin(yaw);
        const gy = drivable(w.x, w.z, 0) ? 0 : 0.15;
        const h = idHash(w.id ?? (w.x * 7.1 + w.z));
        const pick5 = (arr, k) => arr[Math.floor(((h * 9973 * (k + 1)) % 1) * arr.length)];
        const coat = pick5(COATS, 1), legs = pick5(LEGS, 2), skin = pick5(SKIN, 3), hair = pick5(HAIR, 4);
        // Silhouettes: adult, child, jogger, elder, shopper, phone user and dog,
        // each with its own proportions, posture and gait.
        const kind = w.kind || "adult";
        const longCoat = kind === "elder" || (kind === "adult" && ((h * 31) % 1) < 0.4);
        const umbrella = rain && kind !== "jogger" && kind !== "child" && kind !== "dog" && kind !== "phone" && ((h * 57) % 1) < 0.75;
        const bag = kind === "adult" && ((h * 83) % 1) < 0.3;
        const sc = kind === "child" ? 0.6 + ((h * 13) % 1) * 0.08 : kind === "dog" ? 1 : 0.94 + ((h * 13) % 1) * 0.12;
        const swing = go ? Math.sin(st) : 0;
        const bob = go ? Math.abs(Math.cos(st)) * (kind === "jogger" ? 0.07 : 0.035) : 0;
        const idle = !go && wt !== null ? Math.sin(wt * 1.1 + h * 40) * 0.035 : 0;
        const lean = kind === "jogger" ? 0.16 : kind === "elder" ? 0.2 : kind === "phone" ? 0.08 : idle;
        const W = (lx, ly, lz) => [w.x + (rx * lx + fx * lz) * sc, gy + (ly + bob) * sc, w.z + (rz * lx + fz * lz) * sc];
        const Wn = (lx, ly, lz) => [rx * lx + fx * lz, ly, rz * lx + fz * lz];
        // box in walker space, rotated by `a` about the x axis through (py, pz)
        const cube = (x0, y0, z0, x1, y1, z1, col, a = 0, py = 0, pz = 0, glow = 0) => {
          const c = Math.cos(a), sn = Math.sin(a);
          const R = (y, z) => [py + (y - py) * c - (z - pz) * sn, pz + (y - py) * sn + (z - pz) * c];
          const P = (x, y, z) => { const [ry, rz2] = R(y, z); return W(x, ry, rz2); };
          const N = (x, y, z) => { const ry = y * c - z * sn, rz2 = y * sn + z * c; return Wn(x, ry, rz2); };
          const faces = [
            [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0]],
            [[x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [-1, 0, 0]],
            [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0]],
            [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0], [0, -1, 0]],
            [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]],
            [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]]];
          for (const [a1, b1, c1, d1, nn] of faces) {
            const base = v.length / 15, nw = N(...nn);
            for (const q of [a1, b1, c1, d1]) { const pw = P(...q); v.push(pw[0], pw[1], pw[2], nw[0], nw[1], nw[2], col[0], col[1], col[2], glow ? 5 : 0, glow, 0, 0, 0, 0); }
            // winding: counter-clockwise seen from the normal side
            const e1 = sub(P(...b1), P(...a1)), e2 = sub(P(...c1), P(...a1));
            if (dot(cross(e1, e2), nw) >= 0) ix.push(base, base + 1, base + 2, base, base + 2, base + 3);
            else ix.push(base, base + 2, base + 1, base, base + 3, base + 2);
          }
        };
        // Near the camera, limbs, torso and head become rounded tapered
        // capsules (8 sides, eased ends); far walkers keep the cheap boxes.
        const nearW = Math.hypot(w.x - eye[0], w.z - eye[2]) < 45;
        const box = (x0, y0, z0, x1, y1, z1, col, a = 0, py = 0, pz = 0, glow = 0) => {
          if (!nearW) return cube(x0, y0, z0, x1, y1, z1, col, a, py, pz, glow);
          const c = Math.cos(a), sn = Math.sin(a);
          const P = (x, y, z) => W(x, py + (y - py) * c - (z - pz) * sn, pz + (y - py) * sn + (z - pz) * c);
          const N = (x, y, z) => Wn(x, y * c - z * sn, y * sn + z * c);
          const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = (x1 - x0) / 2, hz = (z1 - z0) / 2, hy = y1 - y0;
          const m = Math.max(1e-3, Math.min(hx, hz)), ry = Math.min(hy * 0.25, m * 0.9), K = 8, base = v.length / 15;
          const put = (p, nw) => v.push(p[0], p[1], p[2], nw[0], nw[1], nw[2], col[0], col[1], col[2], glow ? 5 : 0, glow, 0, 0, 0, 0);
          for (const [yy, k, ny] of [[y0, 0.72, -0.75], [y0 + ry, 1, 0], [y1 - ry, 1, 0], [y1, 0.72, 0.75]])
            for (let i = 0; i < K; i++) {
              const t = (i + 0.5) / K * Math.PI * 2, ct = Math.cos(t), st = Math.sin(t);
              const qx = Math.sign(ct) * Math.pow(Math.abs(ct), 0.7), qz = Math.sign(st) * Math.pow(Math.abs(st), 0.7);
              put(P(cx + hx * k * qx, yy, cz + hz * k * qz), N(...norm([ct * m / Math.max(hx, 1e-3), ny, st * m / Math.max(hz, 1e-3)])));
            }
          put(P(cx, y0, cz), N(0, -1, 0)); put(P(cx, y1, cz), N(0, 1, 0));
          const t3 = (i0, i1, i2) => {
            const A = i0 * 15, Bv = i1 * 15, Cv = i2 * 15;
            const e1 = [v[Bv] - v[A], v[Bv + 1] - v[A + 1], v[Bv + 2] - v[A + 2]], e2 = [v[Cv] - v[A], v[Cv + 1] - v[A + 1], v[Cv + 2] - v[A + 2]];
            const nn = [v[A + 3] + v[Bv + 3] + v[Cv + 3], v[A + 4] + v[Bv + 4] + v[Cv + 4], v[A + 5] + v[Bv + 5] + v[Cv + 5]];
            if (dot(cross(e1, e2), nn) >= 0) ix.push(i0, i1, i2); else ix.push(i0, i2, i1);
          };
          for (let rr = 0; rr < 3; rr++) for (let i = 0; i < K; i++) {
            const j = (i + 1) % K, p0 = base + rr * K + i, p1 = base + rr * K + j, q0 = p0 + K, q1 = p1 + K;
            t3(p0, p1, q1); t3(p0, q1, q0);
          }
          const cb = base + 4 * K;
          for (let i = 0; i < K; i++) { const j = (i + 1) % K; t3(cb, base + i, base + j); t3(cb + 1, base + 3 * K + j, base + 3 * K + i); }
        };
        if (kind === "dog") {
          const fur = [[0.32, 0.22, 0.14], [0.06, 0.05, 0.05], [0.6, 0.52, 0.4], [0.42, 0.3, 0.2]][Math.floor(h * 4) % 4].map(c => c * c);
          box(-0.13, 0.32, -0.36, 0.13, 0.55, 0.32, fur);
          box(-0.1, 0.45, 0.28, 0.1, 0.66, 0.52, fur);
          box(-0.05, 0.47, 0.5, 0.05, 0.56, 0.6, [0.02, 0.02, 0.02]);
          box(-0.03, 0.48, -0.5, 0.03, 0.54, -0.34, fur, 0.5 + idle * 6, 0.5, -0.36);
          for (const [lx, lz, ph] of [[-0.08, 0.22, 0], [0.08, 0.22, 3.14], [-0.08, -0.26, 3.14], [0.08, -0.26, 0]])
            box(lx - 0.035, 0.0, lz - 0.035, lx + 0.035, 0.35, lz + 0.035, fur, go ? Math.sin(st + ph) * 0.6 : 0, 0.35, lz);
          continue;
        }
        const legSwing = kind === "jogger" ? 0.75 : kind === "elder" ? 0.24 : kind === "child" ? 0.5 : 0.42;
        const shoe = kind === "jogger" ? [0.7, 0.72, 0.75] : [0.03, 0.03, 0.035];
        for (const sd of [-1, 1]) {
          const a = swing * legSwing * sd;
          if (kind === "jogger") {
            box(sd * 0.105 - 0.075, 0.55, -0.075, sd * 0.105 + 0.075, 0.93, 0.075, legs, a, 0.93, 0);
            box(sd * 0.105 - 0.06, 0.08, -0.06, sd * 0.105 + 0.06, 0.56, 0.06, skin, a, 0.93, 0);
          } else box(sd * 0.105 - 0.075, 0.08, -0.075, sd * 0.105 + 0.075, 0.93, 0.075, legs, a, 0.93, 0);
          box(sd * 0.105 - 0.065, 0.0, -0.07, sd * 0.105 + 0.065, 0.09, 0.17, shoe, a, 0.93, 0);
        }
        // Upper body leans about the hips: torso, head and arms share the tilt.
        const L = (x0, y0, z0, x1, y1, z1, col, g = 0) => box(x0, y0, z0, x1, y1, z1, col, lean, 0.93, 0, g);
        if (longCoat) box(-0.2, 0.5, -0.13, 0.2, 0.96, 0.12, coat);
        const torso = kind === "jogger" ? [[0.85, 0.2, 0.12], [0.12, 0.5, 0.75], [0.85, 0.82, 0.2]][Math.floor(h * 3) % 3].map(c => c * c) : coat;
        L(-0.19, 0.9, -0.115, 0.19, 1.44, 0.11, torso);
        L(-0.07, 1.42, -0.06, 0.07, 1.49, 0.06, skin);
        L(-0.09, 1.48, -0.1, 0.09, 1.72, 0.1, skin);
        L(-0.1, 1.62, -0.115, 0.1, 1.76, 0.07, kind === "elder" ? [0.55, 0.55, 0.53] : hair);
        if (kind === "jogger") L(-0.11, 1.7, -0.12, 0.11, 1.78, 0.2, [0.04, 0.05, 0.07]);
        if (bag) L(-0.15, 1.0, -0.24, 0.15, 1.38, -0.11, pick5(LEGS, 6));
        if (kind === "child") L(-0.16, 1.02, -0.27, 0.16, 1.36, -0.11, [0.75, 0.3, 0.12]);
        const sz = (1.38 - 0.93) * Math.sin(lean), sy = 0.93 + (1.38 - 0.93) * Math.cos(lean);
        const armSwing = kind === "jogger" ? 0.9 : kind === "elder" ? 0.15 : 0.38;
        for (const sd of [-1, 1]) {
          const hold = umbrella && sd > 0, phone = kind === "phone" && sd > 0, cane = kind === "elder" && sd > 0;
          let a = hold ? -0.95 : phone ? -2.3 : cane ? -0.35 : -swing * armSwing * sd;
          if (kind === "jogger" && !hold) a -= 0.35;
          a += lean;
          box(sd * 0.245 - 0.055, sy - 0.58, sz - 0.06, sd * 0.245 + 0.055, sy + 0.04, sz + 0.06, torso === coat ? coat : torso, a, sy, sz);
          box(sd * 0.245 - 0.045, sy - 0.67, sz - 0.045, sd * 0.245 + 0.045, sy - 0.57, sz + 0.045, skin, a, sy, sz);
          if (phone) box(sd * 0.2 - 0.04, sy - 0.74, sz - 0.01, sd * 0.2 + 0.04, sy - 0.6, sz + 0.02, [0.55, 0.75, 1], a, sy, sz, 1.2);
          if (kind === "bags") box(sd * 0.27 - 0.03, sy - 1.0, sz - 0.17, sd * 0.27 + 0.03, sy - 0.66, sz + 0.17, sd > 0 ? [0.75, 0.6, 0.4] : [0.55, 0.1, 0.12], a, sy, sz);
        }
        if (kind === "elder") box(0.3, 0.0, 0.2, 0.33, 0.82, 0.23, [0.12, 0.08, 0.05]);
        if (umbrella) {
          const ux = 0.2, uz = 0.5, uc = pick5(UMB, 7), base = v.length / 15;
          box(ux - 0.012, 1.0, uz - 0.012, ux + 0.012, 2.08, uz + 0.012, [0.05, 0.05, 0.05]);
          const top = W(ux, 2.2, uz), K = 10, R = 0.58;
          const b0 = v.length / 15;
          for (let i = 0; i < K; i++) {
            const a0 = i / K * Math.PI * 2, a1 = (i + 1) / K * Math.PI * 2;
            const p0 = W(ux + Math.cos(a0) * R, 1.95, uz + Math.sin(a0) * R), p1 = W(ux + Math.cos(a1) * R, 1.95, uz + Math.sin(a1) * R);
            let nn = norm(cross(sub(p1, top), sub(p0, top))); if (nn[1] < 0) nn = scl(nn, -1);
            const bi = v.length / 15;
            for (const q of [top, p0, p1]) v.push(q[0], q[1], q[2], nn[0], nn[1], nn[2], uc[0], uc[1], uc[2], 0, 0, 0, 0, 0, 0);
            if (dot(cross(sub(p0, top), sub(p1, top)), nn) >= 0) ix.push(bi, bi + 1, bi + 2, bi, bi + 2, bi + 1);
            else ix.push(bi, bi + 2, bi + 1, bi, bi + 1, bi + 2); // two-sided canopy
          }
          void base; void b0;
        }
      }
      return [new Float32Array(v), new Uint32Array(ix)];
    }
    function blotData(walkers, vans, eye) {
      const out = [];
      const ell = (x, z, y, yaw, hw, hl) => {
        const fx = Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = Math.sin(yaw);
        const P = (a, b) => [x + rx * a * hw + fx * b * hl, y, z + rz * a * hw + fz * b * hl, a, b];
        const q = [P(-1, -1), P(1, -1), P(1, 1), P(-1, -1), P(1, 1), P(-1, 1)];
        for (const p of q) out.push(...p);
      };
      for (const w of walkers) if (w && isFinite(w.x) && Math.hypot(w.x - eye[0], w.z - eye[2]) < 220)
        ell(w.x, w.z, (drivable(w.x, w.z, 0) ? 0 : 0.15) + 0.025, +w.yaw || 0, w.kind === "child" || w.kind === "dog" ? 0.26 : 0.42, w.kind === "dog" ? 0.55 : w.kind === "child" ? 0.32 : 0.5);
      for (const c of vans) if (c && isFinite(c.x)) ell(c.x, c.z, 0.025, +c.yaw || 0, 1.65, 3.6);
      return new Float32Array(out);
    }

    // Project the selected point through the exact camera used for this frame.
    // Suppress labels during depth inspection and when their target is hidden.
    function annotate(s,vp){
      const w=canvas.clientWidth,h=canvas.clientHeight;
      function tag(x,y,z,text,warm=false){
        const clip=i=>vp[i]*x+vp[i+4]*y+vp[i+8]*z+vp[i+12];
        const d=clip(3);
        if(d<=0)return;
        const px=(1+clip(0)/d)*w/2,py=(1-clip(1)/d)*h/2;
        if(px<10||px>w-10||py<108||py>h*.69)return;
        return {x:px,y:py,text,warm};
      }
      if(s.cue?.junction)return tag(s.cue.junction.x,.1,s.cue.junction.z,"Junction",true);
      if(s.cue?.pedestrian && isFinite(s.cue.pedestrian.x) && isFinite(s.cue.pedestrian.z)){
        const tp=tag(s.cue.pedestrian.x,1.95,s.cue.pedestrian.z,"Pedestrian",true);
        if(tp)return tp;
      }
      if(s.cue?.subject){
        const a=s.cue.subject;
        return tag(a.x,1.6,a.z,s.cue.result?"Actual path":"Tracking",!!s.cue.result);
      }
      if(Number.isFinite(s.approach)){
        if(s.time<3.6)return tag(s.x,0,s.z-s.braking-2.37,"Braking · "+Math.round(s.braking)+" m");
        return tag(-232.5,3.6,269,"Truck",true);
      }
      if(s.turn){
        const a=s.turn.actor;
        return tag(a.x,1.42,a.z,s.turn.outcome.length?(s.turn.linked?"Possible turn":"Actual turn"):s.turn.seconds<0?"Watch this car":"Last seen",!!s.turn.outcome.length);
      }
      const q=s.study;
      if(!q||q.entry>.12)return;
      if(q.proof && !q.shift)return tag(q.x+4,2.5,q.z-7,"View blocked",true);
      if((q.reveal&&q.lift>.9) || (q.proof&&q.shift&&q.lift<.1))
        return tag(q.x+18-6*q.seconds,1.43,q.z-40.5,"Cross traffic",true);
      if(q.layer===1 && q.lift>.85)
        return tag(q.x+(q.shift?-18:18),0,q.z-40.5,"Hidden road",true);
      if(!q.layer)return tag(q.x+4,2.5,q.z-7,"Truck",true);
    }

    function render(s) {
      s = s || {};
      const now = performance.now();
      // A long pause in a study is not a slow GPU frame.
      if (lastFrame && now-lastFrame < 1000) avg += (Math.min(now - lastFrame, 250) - avg) * 0.08;
      lastFrame = now;
      if (now - lastAdapt > 900) {
        lastAdapt = now;
        if (avg > 36 && scale > 0.45) scale = Math.max(0.45, scale * 0.9);
        else if (avg < 25 && scale < 1) scale = Math.min(1, scale * 1.06);
      }
      const aspect = resize();
      const t = +s.time || 0, x = +s.x || 0, z = +s.z || 0, yaw = +s.yaw || 0;
      const v = viewFor(s, aspect);
      // A gentle shoulder move after the reveal keeps the crossing in
      // frame. Keep the driver camera and the sensor study untouched.
      if(s.guided&&s.camera==="chase"&&!s.still&&!s.depthView&&!s.look){
        const dt=clamp(t-(cam.shotTime??t),0,.12);
        const goal=s.cue?.pedestrian?1:0;
        cam.shot=(cam.shot||0)+(goal-(cam.shot||0))*(1-Math.exp(-dt*1.65));
        cam.shotTime=t;
        v.eye[0]-=Math.cos(yaw)*cam.shot*1.45;
        v.eye[2]-=Math.sin(yaw)*cam.shot*1.45;
        v.eye[1]+=cam.shot*1.1;
        v.look[1]+=cam.shot*.48;
        v.fov-=cam.shot*.105;
      }else cam.shot=0;
      const blend = s.introBlend || 0, k = blend*blend*(3-2*blend);
      const turn = (s.look || 0) + k*(.32+.09*Math.sin(t*.16));
      const pivot = s.camera === "driver" ? v.eye.slice() : [x,0,z];
      for (const point of [v.eye,v.look]) {
        const dx = point[0]-pivot[0], dz = point[2]-pivot[2];
        point[0] = pivot[0]+Math.cos(turn)*dx-Math.sin(turn)*dz;
        point[2] = pivot[2]+Math.sin(turn)*dx+Math.cos(turn)*dz;
      }
      v.look[1] += (s.pitch || 0)*10;
      v.eye[1] += (s.tour || 0)*1.5;
      v.fov += Math.max(0,1-aspect)*.46;
      // Crane down along the street, keeping the car in frame.
      v.eye[1] += k*6.2;
      v.eye[2] += k*8;
      v.look[1] += k*2.25;
      v.look[2] -= k*5;
      const opening=Number.isFinite(s.approach);
      const scene=s.study || (opening||s.station?{x:-237.5,z:278,entry:s.approach}:null);
      // Synthetic weather. Rain moves with s.time only and freezes when s.still is set.
      const wxMix = s.weather === "rain" ? [1, 0] : s.weather === "fog" ? [0, 1] : [0, 0];
      const WV = new Float32Array(scene?.depth || s.depthView ? [0, 0, 0, 0] : [wxMix[0], wxMix[1], s.still ? 0 : t % 600, 0]);
      const ENV = environment(s.hour, s.weather);
      {
        const c = dot(ENV.light, shadowDir), now = performance.now();
        if (c < 0.9994 && (now - shadowAt > 1500 || c < 0.95)) bakeShadow(ENV.light);
      }
      // Study camera. From the sensor (lift 0) it rises straight back along the
      // avenue to a lower oblique view centred on the road, the truck and the
      // crossing lane. Staying over the avenue keeps buildings out of the frame.
      const portrait=aspect<.85;
      const studyView=(ox,oz,h,e)=>({
        eye:[ox-(portrait?4.5:3.5)*h-4*e,1.35+(portrait?36:27)*h+7*e,oz+(portrait?14:12)*h+14*e],
        look:[ox+3-2.4*h,1.3-1.3*h+2*e,oz-13-9*h+5*e],
        fov:(portrait?1.45:1.08)+h*.18});
      if(s.study || opening){
        const {x:ox,lift=0,entry=1}=scene;
        const oz=opening?z:scene.z;
        const h=lift, e=entry;
        const sv=studyView(ox,oz,h,e);
        v.eye=sv.eye;
        v.look=sv.look;
        // Rise over the obstruction while the car is still moving, then
        // descend to the exact sensor origin for the freeze.
        const crane=opening?Math.sin(Math.PI*clamp((s.time-2)/6,0,1))**2:0;
        v.eye[1]+=crane*24;
        v.look[2]-=crane*17;
        v.fov=(portrait?1.45:1.08)+h*.18;
      }
      let turnFraming=aspect<.85?.19:.29;
      if(s.turn){
        const {cx,cz}=s.turn;
        v.eye=[cx-1,aspect<.85?64:33,cz+23];
        const progress=clamp(s.turn.seconds/4,0,1);
        const arc=s.still?0:progress*progress*(3-2*progress);
        v.eye[0]+=arc*3;
        v.eye[1]+=arc*4;
        v.look=[cx+(s.turn.linked?2:-4),0,cz-2-arc*6];
        v.fov=aspect<.85?1.53:1.16;
        // Ease in from the study's oblique view over the same junction.
        const T=clamp(Number.isFinite(+s.turn.transition)&&s.turn.transition!==null?+s.turn.transition:1,0,1);
        if(T<1){
          const a=studyView(cx+2.5,cz+38,1,0),m=(p,q)=>p.map((w,i)=>w+(q[i]-w)*T);
          v.eye=m(a.eye,v.eye);v.look=m(a.look,v.look);v.fov=a.fov+(v.fov-a.fov)*T;
          const fa=.12+(aspect<.85?.16:.26);
          turnFraming=fa+(turnFraming-fa)*T;
        }
      }
      const proj = perspective(v.fov, aspect, v.near, 6000), view = lookAt(v.eye, v.look, [0, 1, 0]);
      const introOffset=aspect<.85?.53:.13;
      const framing=s.turn ? turnFraming : s.study ? .12+(aspect<.85?.16:.26)*s.study.lift+(introOffset-.12)*s.study.entry : (opening?.12+(introOffset-.12)*s.approach:0);
      const offset=aspect>1.16?.43*(scene?.entry||0):0;
      proj[8]=-offset;
      proj[9]=-framing;
      const vp = mul(proj, view), pl = planes(vp);
      draws = 0; tris = 0;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true);
      gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.disable(gl.BLEND);

      const f = [Math.sin(yaw), 0, -Math.cos(yaw)], rt = [Math.cos(yaw), 0, Math.sin(yaw)];
      // Model x maps to world left so the basis stays right-handed (the car is symmetric).
      const carM = new Float32Array([-rt[0], 0, -rt[2], 0, 0, 1, 0, 0, f[0], 0, f[2], 0, x, 0, z, 1]);
      const angle = t * Math.PI * 2 / 150, wheelM = wheelModel(angle);
      const [gv0, gi0] = gondolaData(angle);
      gl.bindVertexArray(gondola.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gondola.buf); gl.bufferData(gl.ARRAY_BUFFER, gv0, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gondola.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, gi0, gl.DYNAMIC_DRAW);
      gl.bindVertexArray(null);
      const order = [];
      for (const c of chunks) {
        const d = Math.max(0, Math.hypot(c.c[0] - v.eye[0], c.c[1] - v.eye[2]) - 85);
        if (d < c.reach && visible(pl, c.min, c.max)) order.push([d, c]);
      }
      order.sort((a, b) => a[0] - b[0]);
      const walkers = Array.isArray(s.walkers) ? s.walkers : [], vans = Array.isArray(s.vans) ? s.vans : [];
      const [wv0, wi0] = walkers.length ? walkerData(walkers, v.eye, s.weather === "rain", s.still ? null : t) : [null, null];
      if (wi0 && wi0.length) {
        gl.bindVertexArray(walkerVAO.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, walkerVAO.buf); gl.bufferData(gl.ARRAY_BUFFER, wv0, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, walkerVAO.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, wi0, gl.DYNAMIC_DRAW);
        gl.bindVertexArray(null);
      }
      const inst = [];
      for(const actor of s.turn?[s.turn.actor]:(s.cars||[])){
        const ca=Math.cos(actor.yaw), sa=Math.sin(actor.yaw);
        // Stable paint per traffic id; distant cars use the light model.
        const k=s.turn||!Number.isFinite(+actor.id)?0:Math.abs(Math.round(+actor.id))%CAR_PAINTS.length;
        const far=Math.hypot(actor.x-v.eye[0],actor.z-v.eye[2])>60;
        inst.push([new Float32Array([-ca,0,-sa,0,0,1,0,0,sa,0,-ca,0,actor.x,0,actor.z,1]),(far?carLow:carHi)[k],actor]);
      }
      for(const van of vans){
        if(!van||!isFinite(van.x)||!isFinite(van.z))continue;
        const ca=Math.cos(+van.yaw||0), sa=Math.sin(+van.yaw||0), kx=2.6/2.46, ky=3/3.73, kz=6/8.32;
        inst.push([new Float32Array([-ca*kx,0,-sa*kx,0,0,ky,0,0,sa*kz,0,-ca*kz,0,van.x,0,van.z,1]),truckMesh,van]);
      }
      if(s.camera!=="driver" || scene?.lift>.12 || scene?.entry>.15)inst.push([carM,egoMesh,{x,z,yaw,speed:s.speed,braking:s.braking,ego:true}]);
      if(scene){
        const truckOffset=scene.shift?-5:5;
        inst.push([new Float32Array([-1,0,0,0,0,1,0,0,0,0,-1,0,scene.x+truckOffset,0,scene.z-11,1]),truckMesh,null]);
        if(scene.reveal){
          const lateral=18-6*scene.seconds;
          inst.push([new Float32Array([0,0,1,0,0,1,0,0,-1,0,0,0,scene.x+lateral,0,scene.z-40.5,1]),carMesh,null]);
        }
      }
      // Until the realistic renderer has compiled and the hero car is in, show
      // nothing rather than flashing the classic look (give up after 10 s).
      const beautyWait = !!beauty && !!beauty.ready && !beauty.ready() && performance.now() < 10000 && !(scene?.depth || s.depthView);
      if (beautyWait !== canvas.classList.contains("pending")) { canvas.classList.toggle("pending", beautyWait); canvas.previousElementSibling?.classList.toggle("pending", beautyWait); }
      const beautyOn = !!beauty && (!beauty.ready || beauty.ready()) && !(scene?.depth || s.depthView);
      canvas.classList.toggle("overlay", beautyOn);
      if (beauty) beauty.visible(beautyOn);
      if (beautyOn) {
        try {
          // Pedestrians as animated people in the realistic renderer; dogs keep
          // their classic geometry.
          let people = null, dogPair = null;
          if (beauty.peopleReady && beauty.peopleReady()) {
            people = []; const dogs = [];
            for (const w of walkers) {
              if (!w || !isFinite(w.x) || !isFinite(w.z) || Math.hypot(w.x - v.eye[0], w.z - v.eye[2]) > 170) continue;
              if (w.kind === "dog") { dogs.push(w); continue; }
              people.push({ x: w.x, y: drivable(w.x, w.z, 0) ? 0 : 0.15, z: w.z, yaw: +w.yaw || 0, stride: +w.stride || 0, walking: !!w.walking, kind: w.kind || "adult", h: idHash(w.id ?? (w.x * 7.1 + w.z)) });
            }
            if (dogs.length) { const [dv, di] = walkerData(dogs, v.eye, false, s.still ? null : t); if (di.length) dogPair = [dv, di]; }
          }
          beauty.frame({ people, rain: s.weather === "rain", proj, view, eye: v.eye, look: v.look, fov: v.fov, near: v.near, aspect, time: t, env: ENV, weather: WV, still: !!s.still,
            hour: ENV.hour, weatherName: s.weather || "clear", inst: inst.map(([M, list, a]) => [M, list.id, a]), wheelM,
            gondola: gi0.length ? [gv0, gi0] : null, walkers: people ? dogPair : (wi0 && wi0.length ? [wv0, wi0] : null),
            signals: s.signals || null, ego: { x, z, yaw, braking: s.braking || 0 }, scale, frameMs: avg });
        } catch (e) { console.warn("RoadLens: realistic renderer failed, using classic", e); beauty.visible(false); beauty = null; canvas.classList.remove("overlay"); }
      }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shadowTex);
      for (const cls of ORDER) {
        const { p, u: U } = lits[cls];
        gl.useProgram(p);
        gl.uniformMatrix4fv(U.uVP, false, vp); gl.uniformMatrix4fv(U.uLightVP, false, lightTex);
        if (U.uCam) gl.uniform3fv(U.uCam, v.eye);
        setEnv(U, ENV);
        if (U.uTime) gl.uniform1f(U.uTime, t);
        if (U.uCar) {
          const car=s.turn?.actor || s;
          gl.uniform4f(U.uCar,car.x,car.z,car.yaw,1);
        }
        if(U.uBraking)gl.uniform1f(U.uBraking,s.braking||0);
        if (U.uWeather) gl.uniform4fv(U.uWeather, WV);
      if(U.uCross)gl.uniform1f(U.uCross,scene?.reveal?18-6*scene.seconds:20);
        const truckOffset=scene?.shift?-5:5;
        // During the ride the occluder stays fixed while the origin travels.
        // The experiment instead keeps its original origin during the scrub.
        if(U.uBlock)gl.uniform2f(U.uBlock,(scene?.x||0)+truckOffset,(scene?.z||0)-11);
        const nearby=(opening||s.station)&&Math.abs(x+240)<10&&z>271&&z<325;
        if(U.uStudy)gl.uniform4f(U.uStudy,s.study?scene.x:x,s.study?scene.z:z,0,
          s.depthView||scene?.depth?-1:scene?.proof?0:nearby?4:scene?.layer===2?(scene.brake?3:2):scene?.layer||0);
        if (U.uShadow) gl.uniform1i(U.uShadow, 0);
        if (U.uOverlay) gl.uniform1f(U.uOverlay, beautyOn ? 1 : 0);
        const model = (M, list) => { gl.uniformMatrix4fv(U.uModel, false, M); for (const m of list) if (m.cls === cls) { gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0); draws++; } };
        for(const [M,list] of inst)model(M,list);
        gl.uniformMatrix4fv(U.uModel, false, I);
        gl.bindVertexArray(stat.vao);
        let n = 0;
        for (const [, c] of order) if (c.cls === cls) {
          if (multi) { mdCounts[n] = c.count; mdOffsets[n] = c.first * 4; n++; }
          else { gl.drawElements(gl.TRIANGLES, c.count, gl.UNSIGNED_INT, c.first * 4); draws++; }
          tris += c.count / 3;
        }
        if (multi && n) { multi.multiDrawElementsWEBGL(gl.TRIANGLES, mdCounts, 0, gl.UNSIGNED_INT, mdOffsets, 0, n); draws++; }
        if (cls === "R") { gl.bindVertexArray(gondola.vao); gl.drawElements(gl.TRIANGLES, gi0.length, gl.UNSIGNED_INT, 0); }
        if (cls === "S" && wi0 && wi0.length) { gl.bindVertexArray(walkerVAO.vao); gl.drawElements(gl.TRIANGLES, wi0.length, gl.UNSIGNED_INT, 0); draws++; }
        gl.disable(gl.CULL_FACE); model(wheelM, wheelMesh); gl.enable(gl.CULL_FACE);
        model(I, ground);
      }

      // soft contact shadows under walkers and vans
      if (!beautyOn && (walkers.length || vans.length) && !(scene?.depth || s.depthView)) {
        const bd = blotData(walkers, vans, v.eye);
        if (bd.length) {
          gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.CULL_FACE);
          gl.useProgram(blot.p); gl.uniformMatrix4fv(blot.u.uVP, false, vp);
          gl.bindVertexArray(blotVAO.vao); gl.bindBuffer(gl.ARRAY_BUFFER, blotVAO.buf);
          gl.bufferData(gl.ARRAY_BUFFER, bd, gl.DYNAMIC_DRAW);
          gl.drawArrays(gl.TRIANGLES, 0, bd.length / 5); draws++;
          gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE);
        }
      }
      // sky behind everything
      gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
      if (!beautyOn) {
      gl.useProgram(sky.p);
      const fw = norm(sub(v.look, v.eye)), rr = norm(cross(fw, [0, 1, 0])), uu = cross(rr, fw);
      gl.uniform3fv(sky.u.uF, fw); gl.uniform3fv(sky.u.uR, rr); gl.uniform3fv(sky.u.uU, uu);
      gl.uniform2f(sky.u.uFraming,offset,framing);
      gl.uniform2f(sky.u.uTan, Math.tan(v.fov / 2) * aspect, Math.tan(v.fov / 2));
      setEnv(sky.u, ENV); gl.uniform1f(sky.u.uTime, t);
      if (sky.u.uWeather) gl.uniform4fv(sky.u.uWeather, WV);
      gl.bindVertexArray(emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); draws++;
      }

      // additive light: route guidance, destination beacon, lamps
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthFunc(gl.LESS); gl.disable(gl.CULL_FACE);
      // Perception field (free drive only): a fan from the ego to each ray's
      // first hit, split radially so it follows kerb heights and stays
      // depth-tested against buildings, vehicles and walkers. Geometry goes
      // into one reused array and is rebuilt only when the scan changes.
      const field = s.field;
      if (field && !s.depthView && !s.study && !s.turn && !Number.isFinite(s.approach) && !scene?.depth &&
          Array.isArray(field.edge) && field.edge.length >= 2) {
        const E = field.edge, n = E.length, N = 6;
        let sum = 0;   // catches edge arrays updated in place
        for (let m = 0; m < n; m++) { const e = E[m]; if (e) sum += (+e.x || 0) * 1.3 + (+e.z || 0) * 0.7 + (+e.depth || 0); }
        if (fieldCache.edge !== E || fieldCache.x !== x || fieldCache.z !== z || fieldCache.n !== n || fieldCache.sum !== sum) {
          const need = n * N * 36;
          if (fieldData.length < need) fieldData = new Float32Array(need);
          const F = fieldData; let o = 0;
          const ground = (px, pz) => drivable(px, pz, 0) ? 0.06 : 0.21;
          const segs = n - 1;
          for (let m = 0; m < segs; m++) {
            const A = E[m], Bq = E[(m + 1) % n];
            if (!A || !Bq || !Number.isFinite(+A.x) || !Number.isFinite(+A.z) || !Number.isFinite(+Bq.x) || !Number.isFinite(+Bq.z)) continue;
            const la = Math.hypot(A.x - x, A.z - z), lb = Math.hypot(Bq.x - x, Bq.z - z);
            const ha = (Number.isFinite(+A.depth) ? +A.depth : la) < 59.5 ? 1 : 0;
            const hb = (Number.isFinite(+Bq.depth) ? +Bq.depth : lb) < 59.5 ? 1 : 0;
            for (let k = 0; k < N; k++) {
              const t0 = k / N, t1 = (k + 1) / N;
              const a0x = x + (A.x - x) * t0, a0z = z + (A.z - z) * t0, a1x = x + (A.x - x) * t1, a1z = z + (A.z - z) * t1;
              const b0x = x + (Bq.x - x) * t0, b0z = z + (Bq.z - z) * t0, b1x = x + (Bq.x - x) * t1, b1z = z + (Bq.z - z) * t1;
              const a0y = ground(a0x, a0z), a1y = ground(a1x, a1z), b0y = ground(b0x, b0z), b1y = ground(b1x, b1z);
              const da0 = la * (1 - t0), da1 = la * (1 - t1), db0 = lb * (1 - t0), db1 = lb * (1 - t1);
              F[o++]=a0x;F[o++]=a0y;F[o++]=a0z;F[o++]=da0;F[o++]=ha;F[o++]=0;
              F[o++]=a1x;F[o++]=a1y;F[o++]=a1z;F[o++]=da1;F[o++]=ha;F[o++]=0;
              F[o++]=b1x;F[o++]=b1y;F[o++]=b1z;F[o++]=db1;F[o++]=hb;F[o++]=0;
              F[o++]=a0x;F[o++]=a0y;F[o++]=a0z;F[o++]=da0;F[o++]=ha;F[o++]=0;
              F[o++]=b1x;F[o++]=b1y;F[o++]=b1z;F[o++]=db1;F[o++]=hb;F[o++]=0;
              F[o++]=b0x;F[o++]=b0y;F[o++]=b0z;F[o++]=db0;F[o++]=hb;F[o++]=0;
            }
          }
          fieldCache.edge = E; fieldCache.x = x; fieldCache.z = z; fieldCache.n = n; fieldCache.sum = sum; fieldCache.count = o / 6;
          gl.bindBuffer(gl.ARRAY_BUFFER, fieldBuf.buf);
          if (fieldCache.cap < F.length) { gl.bufferData(gl.ARRAY_BUFFER, F.byteLength, gl.DYNAMIC_DRAW); fieldCache.cap = F.length; }
          if (o) gl.bufferSubData(gl.ARRAY_BUFFER, 0, F, 0, o);
        }
        if (fieldCache.count) {
          gl.useProgram(fieldProg.p);
          gl.uniformMatrix4fv(fieldProg.u.uVP, false, vp);
          if (fieldProg.u.uCam) gl.uniform3fv(fieldProg.u.uCam, v.eye);
          if (fieldProg.u.uEgo) gl.uniform3f(fieldProg.u.uEgo, x, z, yaw);
          if (fieldProg.u.uWeather) gl.uniform4fv(fieldProg.u.uWeather, WV);
          setEnv(fieldProg.u, ENV);
          gl.bindVertexArray(fieldBuf.vao);
          gl.drawArrays(gl.TRIANGLES, 0, fieldCache.count); draws++;
          gl.bindVertexArray(null);
        }
      }
      const gv = [];
      // A sightline from the frozen sensor to a fixed road sample. Draw the
      // hidden portion dashed. The truck slab, not its screen position, sets the cut.
      if(s.study && scene.layer===1 && scene.lift>.5){
        const tx=18,tz=-40.5;
        const hit=scene.shift?1:Math.max((5-1.23)/tx,-7/tz);
        for(let i=0;i<64;i++){
          const t=i/64,u=(i+1)/64;
          if(t>=hit && i%3===0)continue;
          const pt=(f,edge)=>gv.push(scene.x+tx*f+edge*.13,.12,scene.z+tz*f+edge*.057,0,edge,t<hit?3:5);
          pt(t,-1);pt(t,1);pt(u,1);pt(u,1);pt(u,-1);pt(t,-1);
        }
      }
      if(s.turn){
        // Ground paths use scene coordinates, with depth testing against the street.
        function ribbon(points,kind){
          let along=0;
          for(let i=1;i<points.length;i++){
            const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z;
            const len=Math.hypot(dx,dz);
            if(len<.001)continue;
            const w=kind===4?.36:.28, nx=-dz*w/len,nz=dx*w/len;
            const vertex=(p,side,d)=>gv.push(p.x+nx*side,.085,p.z+nz*side,d,side,kind);
            vertex(a,-1,along);vertex(a,1,along);vertex(b,1,along+len);
            vertex(b,1,along+len);vertex(b,-1,along+len);vertex(a,-1,along);
            along+=len;
          }
        }
        ribbon(s.turn.trail,3);ribbon(s.turn.projected,4);ribbon(s.turn.outcome,5);
      }
      const route = Array.isArray(s.route) ? s.route : [];
      let along = 0;
      for (let i = 0; i + 1 < route.length && along < 700; i++) {
        const a = route[i], b = route[i + 1];
        const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz);
        if (!(L > 0.01)) continue;
        const px = -dz / L * 0.9, pz = dx / L * 0.9, ex = dx / L * 0.9, ez = dz / L * 0.9;
        const A = [a.x - ex, a.z - ez], Bp = [b.x + ex, b.z + ez], a0 = along - 0.9, a1 = along + L + 0.9;
        const y = 0.07 + (i % 2) * 0.004;
        gv.push(A[0] + px, y, A[1] + pz, a0, 1, 0, A[0] - px, y, A[1] - pz, a0, -1, 0, Bp[0] - px, y, Bp[1] - pz, a1, -1, 0,
          A[0] + px, y, A[1] + pz, a0, 1, 0, Bp[0] - px, y, Bp[1] - pz, a1, -1, 0, Bp[0] + px, y, Bp[1] + pz, a1, 1, 0);
        along += L;
      }
      const dest = s.destination;
      if (dest && isFinite(dest.x) && isFinite(dest.z)) {
        const lm = LANDMARKS[dest.id], bx = lm ? lm[0] : dest.x, bz = lm ? lm[1] : dest.z;
        const tc = norm([v.eye[0] - bx, 0, v.eye[2] - bz]), rx = -tc[2] * 6, rz = tc[0] * 6, H = 420;
        gv.push(bx - rx, 0, bz - rz, -1, 0, 1, bx + rx, 0, bz + rz, 1, 0, 1, bx + rx, H, bz + rz, 1, 1, 1,
          bx - rx, 0, bz - rz, -1, 0, 1, bx + rx, H, bz + rz, 1, 1, 1, bx - rx, H, bz - rz, -1, 1, 1);
        const R = 9, dx = dest.x, dz = dest.z, y = 0.09;
        gv.push(dx - R, y, dz - R, -1, -1, 2, dx + R, y, dz - R, 1, -1, 2, dx + R, y, dz + R, 1, 1, 2,
          dx - R, y, dz - R, -1, -1, 2, dx + R, y, dz + R, 1, 1, 2, dx - R, y, dz + R, -1, 1, 2);
      }
      // Atmosphere near the camera: lamp cones on the analytic lamp grid (see
      // buildCity: heads 8.8 m off the centre line, avenue lamps at z = 24 mod 36,
      // street lamps at x = 6 mod 36) and a few steam vents in the roadway.
      if (!beautyOn && !(scene?.depth || s.depthView)) {
        const ex = v.eye[0], ez = v.eye[2], R = software ? 70 : 100;
        const lamps = [];
        for (const c of GRID) for (const sg of [-1, 1]) {
          const lx = c + sg * 8.8;
          if (Math.abs(lx - ex) < R) for (let k = 24 + 36 * Math.floor((ez - R - 24) / 36); k < ez + R; k += 36)
            if (Math.abs(k) <= 366 && GRID.every(g => Math.abs(k - g) >= 18)) lamps.push([lx, k]);
          const lz = c + sg * 8.8;
          if (Math.abs(lz - ez) < R) for (let k = 6 + 36 * Math.floor((ex - R - 6) / 36); k < ex + R; k += 36)
            if (Math.abs(k) <= 366 && GRID.every(g => Math.abs(k - g) >= 18)) lamps.push([k, lz]);
        }
        lamps.sort((a, b) => Math.hypot(a[0] - ex, a[1] - ez) - Math.hypot(b[0] - ex, b[1] - ez));
        for (const [lx, lz] of ENV.lamps > 0.03 ? lamps.slice(0, software ? 10 : 18) : []) {
          const dx = lx - ex, dz = lz - ez, L = Math.hypot(dx, dz) || 1, px = -dz / L, pz = dx / L;
          const top = 0.35, bot = 3.4, y0 = 6.7, y1 = 0.05;
          const q = [[lx - px * top, y0, lz - pz * top, -1, 0], [lx + px * top, y0, lz + pz * top, 1, 0],
            [lx + px * bot, y1, lz + pz * bot, 1, 1], [lx - px * bot, y1, lz - pz * bot, -1, 1]];
          for (const i of [0, 1, 2, 0, 2, 3]) gv.push(q[i][0], q[i][1], q[i][2], q[i][3], q[i][4], 6);
        }
        let vents = 0;
        for (const c of GRID) for (let m = -300; m <= 300 && vents < 6; m += 120) for (const vertical of [true, false]) {
          const hh = Math.abs(Math.sin(c * 12.9898 + m * 78.233 + (vertical ? 3 : 7)) * 43758.5453) % 1;
          if (hh > 0.45) continue;
          const along = m + (hh - 0.22) * 120, off = (hh * 7 % 1 < 0.5 ? -1 : 1) * 2.5;
          const x = vertical ? c + off : along, z = vertical ? along : c + off;
          const dx = x - ex, dz = z - ez, L = Math.hypot(dx, dz);
          if (L > 80 || L < 4) continue;
          vents++;
          const px = -dz / L, pz = dx / L, w = 1.6, H = 4.2;
          const q = [[x - px * w, 0.05, z - pz * w, -1, 0], [x + px * w, 0.05, z + pz * w, 1, 0], [x + px * w, H, z + pz * w, 1, 1], [x - px * w, H, z - pz * w, -1, 1]];
          for (const i of [0, 1, 2, 0, 2, 3]) gv.push(q[i][0], q[i][1], q[i][2], q[i][3], q[i][4], 7);
        }
      }
      if (gv.length) {
        gl.useProgram(glow.p);
        gl.uniformMatrix4fv(glow.u.uVP, false, vp); gl.uniform3fv(glow.u.uCam, v.eye);
        setEnv(glow.u, ENV); gl.uniform1f(glow.u.uTime, t);
        if (glow.u.uWeather) gl.uniform4fv(glow.u.uWeather, WV);
        gl.bindVertexArray(glowBuf.vao); gl.bindBuffer(gl.ARRAY_BUFFER, glowBuf.buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(gv), gl.DYNAMIC_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, gv.length / 6); draws++;
      }
      if(scene?.depth||s.depthView){
        gl.disable(gl.BLEND);gl.depthMask(true);gl.bindVertexArray(null);return;
      }
      gl.useProgram(pts.p);
      gl.uniformMatrix4fv(pts.u.uVP, false, vp); gl.uniform3fv(pts.u.uCam, v.eye);
      setEnv(pts.u, ENV); gl.uniform1f(pts.u.uTime, t);
      if (pts.u.uWeather) gl.uniform4fv(pts.u.uWeather, WV);
      gl.uniform1f(pts.u.uPx, ch / (2 * Math.tan(v.fov / 2)));
      if (!beautyOn) { gl.bindVertexArray(staticPts.vao); gl.drawArrays(gl.POINTS, 0, staticPts.count); }
      const dp = [];
      const lamps={green:[.14,1,.52],amber:[1,.55,.04],red:[1,.055,.02]};
      const height={red:5.75,amber:5.48,green:5.2};
      for(const light of s.signals||GRID.flatMap(x=>GRID.map(z=>({x,z,ns:"green",ew:"red"})))){
        for(const sign of [-1,1]){
          const {x,z,ns,ew}=light;
          dp.push(x+5*sign,height[ns],z+11.3*sign,...lamps[ns],1.5,0);
          dp.push(x+11.3*sign,height[ew],z+5*sign,...lamps[ew],1.5,0);
        }
      }
      if(s.turn?.projected.length){
        const end=s.turn.projected.at(-1);
        dp.push(end.x,.16,end.z,.05,.8,1,1.8,0);
      }
      for(const car of s.cars||[]){
        const c=Math.cos(car.yaw),sn=Math.sin(car.yaw);
        for(const side of [-.68,.68]){
          dp.push(car.x+c*side+sn*2.42,.68,car.z+sn*side-c*2.42, .8,.91,1,1.25,0);
          const br=car.braking?1:0;
          dp.push(car.x+c*side-sn*2.42,.72,car.z+sn*side+c*2.42, 1+br*.9,.08+br*.04,.02,.85+br*.7,0);
        }
        if(car.braking){
          dp.push(car.x-sn*1.05,1.29,car.z+c*1.05, 1.3,.06,.02,.55,0);
          const wet=1+(WV[0]||0)*1.5;
          dp.push(car.x-sn*3.4,.05,car.z+c*3.4, .32*wet,.015*wet,.005,2.8,0);
        }
      }
      if(s.cue?.prediction&&!s.depthView){
        const {origin:a,prediction:b}=s.cue;
        for(let i=1;i<=12;i++){
          const size=s.cue.pedestrian?(i===12?.72:.27):(i===12?2.3:1.1);
          dp.push(a.x+(b.x-a.x)*i/12,.15,a.z+(b.z-a.z)*i/12,1,.56,.09,size,0);
        }
      }
      const lampCar=s.turn?.actor || {x,z,yaw};
      const cLamp=Math.cos(lampCar.yaw),sLamp=Math.sin(lampCar.yaw);
      const at=(lx,ly,lz)=>[lampCar.x+cLamp*lx+sLamp*lz,ly,lampCar.z+sLamp*lx-cLamp*lz];
      for (const sx of [-0.67, 0.67]) { const p = at(sx, 0.66, 2.42); dp.push(p[0], p[1], p[2], 1, 0.85, 0.65, 0.9, 0); }
      for (const sx of [-0.7, 0.7]) { const p = at(sx, 0.72, -2.42); dp.push(p[0], p[1], p[2], 1, 0.08, 0.05, 0.6, 0); }
      for (const p of wheel.lights) {
        const c = Math.cos(angle), sn = Math.sin(angle);
        dp.push(WHEEL.x + p[0], WHEEL.y + p[1] * c - p[2] * sn, WHEEL.z + p[1] * sn + p[2] * c, 1, 0.7, 0.38, 1.3, 0);
      }
      gl.bindVertexArray(dynPts.vao); gl.bindBuffer(gl.ARRAY_BUFFER, dynPts.buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(dp), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.POINTS, 0, dp.length / 8); draws += 2;
      if (WV[0] > 0) {
        gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
        gl.useProgram(rain.p);
        setEnv(rain.u, ENV); gl.uniform4fv(rain.u.uWeather, WV); gl.uniform1f(rain.u.uAspect, aspect);
        if (rain.u.uFraming) gl.uniform2f(rain.u.uFraming, offset, framing);
        gl.bindVertexArray(emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); draws++;
        gl.enable(gl.DEPTH_TEST);
      }

      gl.disable(gl.BLEND); gl.depthMask(true); gl.bindVertexArray(null);
      return annotate(s,vp);
    }

    return {
      render, drive, drivable: (x, z) => drivable(x, z, 0),
      landmarks: Object.fromEntries(Object.entries(LANDMARKS).map(([k, v]) => [k, { x: v[0], z: v[1] }])),
      info: () => ({ beauty: !!beauty && canvas.classList.contains("overlay"), width: cw, height: ch, scale, software, frameMs: avg, vertices: stat.verts, triangles: stat.count / 3, chunks: chunks.length, draws, drawnTriangles: tris })
    };
  }
  window.createCityWorld = createCityWorld;
})();
