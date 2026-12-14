"use strict";
// Oriented rectangles in metres (x east, z south, yaw 0 north, forward
// (sin yaw, -cos yaw)). The move from `before` to `after` is swept in short
// sub-steps so fast cars cannot tunnel and turning in place cannot rotate a
// corner into a neighbour. Contact removes the velocity component pointing
// into the other body, measured relative to that body's own motion, and keeps
// a damped tangent so glancing blows scrape along. Moves that do not deepen an
// existing overlap are always allowed, so the driver can reverse or steer out.
(() => {
  const CAR = {halfLength: 2.4, halfWidth: 1};
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const axes = p => [[Math.sin(p.yaw), -Math.cos(p.yaw)], [Math.cos(p.yaw), Math.sin(p.yaw)]];
  const extent = (basis, n, l, w) => Math.abs(dot(basis[0], n)) * l + Math.abs(dot(basis[1], n)) * w;
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

  // Separating-axis test. Returns penetration depth and the normal pointing
  // from the body towards the car, or null when separated.
  function overlap(p, b) {
    const A = axes(p), Bx = axes(b), bl = b.halfLength ?? 2.4, bw = b.halfWidth ?? 1;
    const d = [p.x - b.x, p.z - b.z];
    let depth = Infinity, normal = null;
    for (const n of [...A, ...Bx]) {
      const r = extent(A, n, CAR.halfLength, CAR.halfWidth) + extent(Bx, n, bl, bw);
      const s = dot(d, n), o = r - Math.abs(s);
      if (o <= 0) return null;
      if (o < depth) { depth = o; normal = n.map(v => v * (s < 0 ? -1 : 1)); }
    }
    return {depth, normal};
  }
  const lerp = (a, b, t) => ({x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: a.yaw + wrap(b.yaw - a.yaw) * t});
  const velocity = b => {
    const v = Number.isFinite(b.speed) && !b.walker ? b.speed : 0;
    return [Math.sin(b.yaw || 0) * v, -Math.cos(b.yaw || 0) * v];
  };
  // Worst penetration of pose p against the listed bodies, ignoring overlaps
  // that already existed at the start unless they got deeper.
  function blocking(p, list, start) {
    let worst = null;
    for (let k = 0; k < list.length; k++) {
      const o = overlap(p, list[k]);
      if (!o) continue;
      if (start[k] && o.depth <= start[k].depth + 1e-3) continue;
      if (!worst || o.depth > worst.o.depth) worst = {o, b: list[k]};
    }
    return worst;
  }

  function cityContact(before, after, bodies, dt = 1 / 30) {
    if (!after || !before || !Array.isArray(bodies) || !bodies.length) return after;
    const reach = Math.hypot(after.x - before.x, after.z - before.z) + 9;
    const list = bodies.filter(b => b && Number.isFinite(b.x) && Number.isFinite(b.z) &&
      Math.abs(after.x - b.x) < reach && Math.abs(after.z - b.z) < reach);
    if (!list.length) return after;
    const start = list.map(b => overlap(before, b));
    const turn = Math.abs(wrap(after.yaw - before.yaw));
    const move = Math.hypot(after.x - before.x, after.z - before.z);
    const n = Math.min(64, Math.max(1, Math.ceil(move / 0.2), Math.ceil(turn / 0.03)));
    let safe = 0, hit = null;
    for (let k = 1; k <= n; k++) {
      const h = blocking(lerp(before, after, k / n), list, start);
      if (h) { hit = h; break; }
      safe = k / n;
    }
    if (!hit) return after;
    // Refine the first contact between the last safe and the blocked sample.
    let lo = safe, hi = safe + 1 / n;
    for (let i = 0; i < 6; i++) {
      const mid = (lo + hi) / 2, h = blocking(lerp(before, after, mid), list, start);
      if (h) { hi = mid; hit = h; } else lo = mid;
    }
    const at = lerp(before, after, lo);
    const {o, b} = hit, normal = o.normal;
    // Relative motion: what is left of this step, seen from the other body.
    const vb = velocity(b);
    const remaining = dt * (1 - lo);
    const rest = [(after.x - before.x) * (1 - lo) - vb[0] * remaining, (after.z - before.z) * (1 - lo) - vb[1] * remaining];
    const inward = dot(rest, normal);
    const fwd = axes(at)[0];
    if (b.walker) return {...before, ...at, speed: 0, contact: true, contactWith: "walker"};
    if (inward >= 0 && !start.some(Boolean)) {
      // The other body is pulling away faster than the car closes: no impulse.
      return {...after, ...at, contact: true, contactWith: b.walker ? "walker" : "vehicle", contactBody: b, contactNormal: normal};
    }
    // Keep a damped tangent of the remaining motion (glancing scrape).
    const tangent = [rest[0] - normal[0] * Math.min(0, inward) + vb[0] * remaining, rest[1] - normal[1] * Math.min(0, inward) + vb[1] * remaining];
    const slide = 0.75, align = 1 - dot(normal, fwd) ** 2;
    let out = {...after, ...at, contact: true, contactWith: "vehicle", contactBody: b, contactNormal: normal};
    const slid = {x: at.x + tangent[0] * slide, z: at.z + tangent[1] * slide, yaw: at.yaw};
    if (!blocking(slid, list, start)) Object.assign(out, slid);
    // Rotation that would push a corner into the body is held at the safe angle.
    out.speed = (after.speed || 0) * slide * align;
    if (Math.abs(out.speed) < 0.3) out.speed = 0;
    return out;
  }

  // Free distance along the heading before the car's front would touch a body
  // (for guided driving). `lane` is the half-width of the swept corridor.
  cityContact.clearance = (pose, bodies, lane = 1.3, range = 40) => {
    const f = [Math.sin(pose.yaw), -Math.cos(pose.yaw)], r = [Math.cos(pose.yaw), Math.sin(pose.yaw)];
    let best = range;
    for (const b of bodies || []) {
      if (!b || !Number.isFinite(b.x)) continue;
      const d = [b.x - pose.x, b.z - pose.z], along = dot(d, f), side = dot(d, r);
      if (along < -2 || along > range + 8) continue;
      const Bx = axes(b), bl = b.halfLength ?? 2.4, bw = b.halfWidth ?? 1;
      if (Math.abs(side) - extent(Bx, r, bl, bw) > lane) continue;
      const gap = along - extent(Bx, f, bl, bw) - CAR.halfLength;
      if (gap < best) best = Math.max(0, gap);
    }
    return best;
  };
  // Deadlock guard: a fleet car may stop yielding to the guided car when the
  // guided car has been held still and the fleet car is what blocks it.
  cityContact.releases = (car, state, heldFor) => {
    if (!state || heldFor < 1.2 || Math.abs(state.speed || 0) > 0.3) return false;
    const f = [Math.sin(state.yaw), -Math.cos(state.yaw)], r = [Math.cos(state.yaw), Math.sin(state.yaw)];
    const d = [car.x - state.x, car.z - state.z];
    return dot(d, f) > 0 && dot(d, f) < 16 && Math.abs(dot(d, r)) < 3.5;
  };
  cityContact.overlap = overlap;
  window.cityContact = cityContact;
})();
