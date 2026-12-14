"use strict";
// Momentum on impact. city-contact.js keeps bodies from passing through each
// other; this file decides what the hit does afterwards. Closing speed along
// the contact normal is exchanged as an impulse between the driven car and
// the body it struck (equal-ish masses, low restitution), so a head-on tap
// bounces the car back, a glancing blow spins both, and a struck fleet car
// skids, pauses and then eases back into its lane. Parked cars are shoved
// with their handbrake on (heavier, skid to a stop fast) and stay where they
// end up; a hard stop against a wall or kerb bounces the car back a little.
// Walkers are never thrown.
(() => {
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const cross = (r, v) => r[0] * v[1] - r[1] * v[0];
  const fwd = yaw => [Math.sin(yaw), -Math.cos(yaw)];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const MASS = {ego: 1, car: 1, van: 1.9}, INERTIA = 3.4, RESTITUTION = 0.22;
  // Share of the off-centre impulse that becomes spin (the rest is lost to
  // scrubbing tyres and crumpling panels).
  const TWIST = 0.5;
  // Sideways slide and spin left on the driven car after a hit.
  const kick = {vx: 0, vz: 0, w: 0};
  // Parked cars that have been shoved: body -> slide state. `moved` maps the
  // car's original position ("x,z" to 1 dp) to its current pose for renderers.
  const slides = new Map(), moved = new Map();
  const isParked = b => !b.fleet && !b.van && !b.walker && !Number.isFinite(b.speed);
  function slideOf(b) {
    let k = slides.get(b);
    if (!k) {
      if (b.x0 === undefined) Object.defineProperties(b, {x0: {value: b.x}, z0: {value: b.z}, yaw00: {value: b.yaw || 0}});
      k = {vx: 0, vz: 0, w: 0, key: b.x0.toFixed(1) + "," + b.z0.toFixed(1), yaw0: b.yaw00};
      slides.set(b, k);
    }
    return k;
  }
  // A sliding parked car that runs into another body stops against it; into
  // another parked car it passes momentum on (equal masses), so hard hits shunt.
  function shunt(b, k, bodies) {
    const ov = window.cityContact.overlap;
    for (const o of bodies) {
      if (o === b || o.walker || !Number.isFinite(o.x)) continue;
      if (Math.abs(o.x - b.x) > 7 || Math.abs(o.z - b.z) > 7) continue;
      const hit = ov(b, o);
      if (!hit) continue;
      const n = hit.normal;
      b.x += n[0] * hit.depth; b.z += n[1] * hit.depth;
      const vn = k.vx * n[0] + k.vz * n[1];
      if (vn >= 0) continue;
      if (isParked(o)) {
        const ko = slideOf(o), vo = ko.vx * n[0] + ko.vz * n[1], j = -(1 + 0.2) * (vn - vo) / 2;
        k.vx += n[0] * j; k.vz += n[1] * j; ko.vx -= n[0] * j; ko.vz -= n[1] * j;
      } else { k.vx -= n[0] * vn; k.vz -= n[1] * vn; }
    }
  }
  function slideParked(dt, bodies) {
    for (const [b, k] of slides) {
      const v = Math.hypot(k.vx, k.vz), slow = Math.max(0, v - 9 * dt);   // handbrake on
      if (v > 1e-6) { k.vx *= slow / v; k.vz *= slow / v; }
      k.w *= Math.exp(-dt * 4);
      b.x += k.vx * dt; b.z += k.vz * dt; b.yaw = (b.yaw || 0) + k.w * dt;
      if (bodies) shunt(b, k, bodies);
      moved.set(k.key, {x: b.x, z: b.z, dyaw: b.yaw - k.yaw0});
      if (slow < 0.02 && Math.abs(k.w) < 0.02) slides.delete(b);
    }
  }
  let lastHit = {at: -1e9, mag: 0};

  // Carry the driven car's residual slide and spin into the next pose.
  function drift(pose, dt) {
    if (Math.abs(kick.vx) + Math.abs(kick.vz) + Math.abs(kick.w) < 1e-3) return pose;
    const out = {...pose, x: pose.x + kick.vx * dt, z: pose.z + kick.vz * dt, yaw: pose.yaw + kick.w * dt};
    const grip = Math.exp(-dt * 4.5), spin = Math.exp(-dt * 3.2);   // tyres scrub it off
    kick.vx *= grip; kick.vz *= grip; kick.w *= spin;
    return out;
  }

  function bodyVelocity(b) {
    const f = fwd(b.yaw || 0), v = Number.isFinite(b.speed) ? b.speed : 0, k = b.fleet?.knock;
    return [f[0] * v + (k ? k.vx : 0), f[1] * v + (k ? k.vz : 0)];
  }

  // Contact-aware step for the driven car: sweep, then exchange momentum.
  function resolve(before, after, bodies, dt) {
    slideParked(dt, bodies);
    // Walls and kerbs: the drive step stops the car dead when it cannot
    // scrape along. A hard stop becomes a small bounce and a jolt.
    const v0 = before.speed || 0;
    if (Math.abs(v0) > 2 && after.speed === 0 && Math.hypot(after.x - before.x, after.z - before.z) < Math.abs(v0) * dt * 0.5) {
      // A short recoil as a slide (speed stays 0, so nothing reads it as
      // reversing): about 0.4 m back from a 60 km/h hit.
      const f = fwd(after.yaw || 0), rb = -Math.sign(v0) * Math.min(1.8, Math.abs(v0) * 0.11);
      kick.vx += f[0] * rb; kick.vz += f[1] * rb;
      lastHit = {at: performance.now(), mag: Math.min(1, Math.abs(v0) / 14)};
    }
    const driven = drift(after, dt);
    const out = window.cityContact(before, driven, bodies, dt);
    const b = out.contactBody, n = out.contactNormal;
    if (!out.contact || !b || !n || b.walker) return out;
    const fe = fwd(before.yaw || 0), ve = [fe[0] * (before.speed || 0) + kick.vx, fe[1] * (before.speed || 0) + kick.vz];
    const vb = bodyVelocity(b), vn = dot([ve[0] - vb[0], ve[1] - vb[1]], n);
    if (vn > -0.4) return out;   // resting contact, nothing to exchange
    const parkedCar = isParked(b), movable = !!b.fleet || parkedCar;
    const m2 = parkedCar ? ((b.halfLength ?? 2.4) > 3 ? 3 : 1.4) : movable ? (b.van ? MASS.van : MASS.car) : Infinity;
    const j = -(1 + RESTITUTION) * vn / (1 / MASS.ego + (movable ? 1 / m2 : 0));
    const J = [n[0] * j, n[1] * j];
    // New velocity of the driven car: the part along its heading becomes
    // speed, the rest a decaying sideways slide.
    const v1 = [ve[0] + J[0] / MASS.ego, ve[1] + J[1] / MASS.ego], f1 = fwd(out.yaw);
    const sp = dot(v1, f1);
    kick.vx = v1[0] - f1[0] * sp; kick.vz = v1[1] - f1[1] * sp;
    // Off-centre blows spin the car about its middle; the contact point is
    // taken halfway between the two centres.
    const r = [(b.x - out.x) * 0.5, (b.z - out.z) * 0.5];
    kick.w = clamp(kick.w + TWIST * cross(r, J) / INERTIA, -1.5, 1.5);
    out.speed = Math.abs(sp) < 0.25 ? 0 : sp;
    if (parkedCar) {
      const k = slideOf(b);
      k.vx -= J[0] / m2; k.vz -= J[1] / m2;
      const rb = [(out.x - b.x) * 0.5, (out.z - b.z) * 0.5];
      k.w = clamp(k.w + TWIST * cross(rb, [-J[0], -J[1]]) / (INERTIA * m2), -1.2, 1.2);
    } else if (movable) {
      const car = b.fleet, k = car.knock || (car.knock = {dx: 0, dz: 0, dyaw: 0, vx: 0, vz: 0, w: 0, stun: 0});
      // The struck car's lane motion stops (it brakes); the knock carries
      // the impulse it received as a skid away from the hit.
      k.vx += -J[0] / m2 + fwd(b.yaw)[0] * (b.speed || 0) * 0.5;
      k.vz += -J[1] / m2 + fwd(b.yaw)[1] * (b.speed || 0) * 0.5;
      const rb = [(out.x - b.x) * 0.5, (out.z - b.z) * 0.5];
      k.w = clamp(k.w + TWIST * cross(rb, [-J[0], -J[1]]) / (INERTIA * m2), -1.6, 1.6);
      k.stun = Math.max(k.stun, 1.3 + Math.min(1.8, j * 0.15));
      car.speed = 0;
    }
    lastHit = {at: performance.now(), mag: Math.min(1, j / 9)};
    out.impact = j;
    return out;
  }

  // Advance a fleet car's knock. Returns true while it should stay stopped.
  function fleet(car, dt) {
    const k = car.knock;
    if (!k) return false;
    const v = Math.hypot(k.vx, k.vz), slow = Math.max(0, v - 7.5 * dt);   // skidding on locked wheels
    if (v > 1e-6) { k.vx *= slow / v; k.vz *= slow / v; }
    k.w *= Math.exp(-dt * 2.6);
    k.dx += k.vx * dt; k.dz += k.vz * dt; k.dyaw += k.w * dt;
    k.stun -= dt;
    if (k.stun <= 0 && slow < 0.05) {
      // Collect itself and steer back into the lane over the next few car
      // lengths of travel (not on the spot, which would slide it sideways).
      const e = Math.exp(-(Math.abs(car.speed || 0) * dt) * 0.3 - dt * 0.15);
      k.dx *= e; k.dz *= e; k.dyaw *= e;
      if (Math.hypot(k.dx, k.dz) < 0.04 && Math.abs(k.dyaw) < 0.01) { car.knock = null; return false; }
      return false;
    }
    return true;
  }
  // Apply the knock to the pose drawn and collided against this frame.
  function offset(a, car) {
    Object.defineProperty(a, "fleet", {value: car, enumerable: false, configurable: true});
    const k = car.knock;
    if (k) { a.x += k.dx; a.z += k.dz; a.yaw += k.dyaw; }
    return a;
  }
  // Camera jolt: 0..1, decaying over ~0.6 s after the last hit.
  function shake(nowMs = performance.now()) {
    const t = (nowMs - lastHit.at) / 1000;
    return t < 0 || t > 1 ? 0 : lastHit.mag * Math.exp(-t * 6);
  }
  window.cityImpact = {resolve, fleet, offset, shake, drift, moved, _kick: kick};
})();
