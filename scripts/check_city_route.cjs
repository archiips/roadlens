// node scripts/check_city_route.cjs : checks camera-study/city-route.js without a browser.
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const src = fs.readFileSync(path.join(__dirname, "..", "camera-study", "city-route.js"), "utf8");
const ctx = { window: {}, Math, isFinite, Number };
vm.runInNewContext(src, ctx);
const cityRoute = ctx.window.cityRoute;
const G = [-360, -240, -120, 0, 120, 240, 360];
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const heading = (a, b) => Math.atan2(b.x - a.x, a.z - b.z);
const dist = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
const near = v => G.reduce((p, c) => Math.abs(c - v) < Math.abs(p - v) ? c : p);
const drivable = (x, z, m = 0) => {
  if (Math.abs(x) > 370 - m + 0.01 || Math.abs(z) > 370 - m + 0.01) return false;
  return Math.abs(x - near(x)) <= 10 - m || Math.abs(z - near(z)) <= 10 - m;
};
const OB = cityRoute.obstacles;
let failures = 0, checked = 0;
const fail = (name, msg) => { failures++; if (failures < 40) console.log("FAIL", name, msg); };

// Replays city.js advance(): flags in-place rotation (|turn| > 1.1) and returns the final pose.
function simulate(pose, route) {
  const p = { ...pose, speed: 0 }, guide = route.slice(1).map(q => ({ ...q }));
  let stalls = 0, t = 0;
  const len = pts => pts.slice(1).reduce((s, q, i) => s + dist(pts[i], q), 0);
  while (guide.length && t < 400) {
    const dt = 1 / 30, goal = guide[0], d = dist(p, goal);
    if(goal.reverse){
      if(Math.abs(wrap(heading(p,goal)-p.yaw-Math.PI))>.01)throw Error("reverse alignment");
      p.x=goal.x;p.z=goal.z;t+=d/1.6;guide.shift();continue;
    }
    const turn = wrap(heading(p, goal) - p.yaw), left = len([p, ...guide]);
    const sp = Math.min(22, Math.sqrt(8 * left), Math.sqrt(10 * d + 36));
    p.yaw += Math.max(-dt * 2.15, Math.min(dt * 2.15, turn));
    t += dt;
    if (Math.abs(turn) > 1.1) { p.speed = 0; stalls++; continue; }
    p.speed += Math.max(-7 * dt, Math.min(5 * dt, sp - p.speed));
    const step = p.speed * dt;
    if (step >= d || d < .035) { p.x = goal.x; p.z = goal.z; guide.shift(); }
    else { p.x += (goal.x - p.x) * step / d; p.z += (goal.z - p.z) * step / d; }
  }
  return { pose: { x: p.x, z: p.z, yaw: wrap(p.yaw) }, stalls, done: !guide.length, t };
}

function check(name, pose, dest, opts = {}) {
  checked++;
  const r = cityRoute(pose, dest);
  if (!Array.isArray(r) || r.length < 3) return fail(name, "too short " + JSON.stringify(r)), null;
  if (r[0].x !== pose.x || r[0].z !== pose.z) fail(name, "first point is not the pose");
  for (const q of r) if (!isFinite(q.x) || !isFinite(q.z) || !drivable(q.x, q.z, 0.9)) { fail(name, "off road " + q.x.toFixed(1) + "," + q.z.toFixed(1)); break; }
  // Smooth: first segment close to the heading, then gentle bends only.
  const segs = [];
  for (let i = 1; i < r.length; i++) if (dist(r[i - 1], r[i]) > 1e-3) segs.push({ a: r[i - 1], b: r[i], h: wrap(heading(r[i - 1], r[i])+(r[i].reverse?Math.PI:0)), L: dist(r[i - 1], r[i]) });
  if (Math.abs(wrap(segs[0].h - pose.yaw)) > 1.05) fail(name, "first segment turns " + wrap(segs[0].h - pose.yaw).toFixed(2));
  for (let i = 1; i < segs.length; i++) {
    const dh = Math.abs(wrap(segs[i].h - segs[i - 1].h));
    if (dh > 0.62) { fail(name, "sharp bend " + dh.toFixed(2) + " at " + segs[i].a.x.toFixed(1) + "," + segs[i].a.z.toFixed(1)); break; }
    if (dh < 1e-4) { fail(name, "redundant straight waypoint"); break; }
  }
  // Right-hand lane on straight lane segments away from the start merge and the pull-off.
  const total = segs.reduce((s, q) => s + q.L, 0);
  let run = 0;
  for (const s of segs) {
    const mid = { x: (s.a.x + s.b.x) / 2, z: (s.a.z + s.b.z) / 2 };
    run += s.L;
    if (run - s.L < (opts.merge || 45) || run > total - 25) continue;
    const card = Math.round(s.h / (Math.PI / 2)) * Math.PI / 2;
    if (Math.abs(wrap(s.h - card)) > 0.02) continue;
    const rx = Math.round(Math.cos(card)), rz = Math.round(Math.sin(card));
    const lat = rx ? (mid.x - near(mid.x)) * rx : (mid.z - near(mid.z)) * rz;
    if (Math.abs(lat - 2.5) > 0.3) { fail(name, "not in right lane, lateral " + lat.toFixed(2) + " at " + mid.x.toFixed(1) + "," + mid.z.toFixed(1)); break; }
  }
  // Pull-off: aligned with the road, 7-8 m right of centre, 23-36 m from the target junction.
  const end = r[r.length - 1], last = segs[segs.length - 1];
  const card = Math.round(last.h / (Math.PI / 2)) * Math.PI / 2;
  if (Math.abs(wrap(last.h - card)) > 0.12) fail(name, "stop not aligned " + wrap(last.h - card).toFixed(2));
  const fx = Math.round(Math.sin(card)), fz = Math.round(-Math.cos(card)), rx = Math.round(Math.cos(card)), rz = Math.round(Math.sin(card));
  const J = { x: near(dest.x), z: near(dest.z) };
  const along = (end.x - J.x) * fx + (end.z - J.z) * fz, lat = (end.x - J.x) * rx + (end.z - J.z) * rz;
  if (!(Math.abs(along) >= 23 && Math.abs(along) <= 36)) fail(name, "stop " + along.toFixed(1) + " m from junction");
  if (!(lat >= 7 && lat <= 8)) fail(name, "stop lateral " + lat.toFixed(2));
  if (opts.after && along < 0) fail(name, "stop before the junction, expected after");
  // Car body (4.8 x 1.96) clear of vans, truck and parked cars by 0.3 m.
  const hx = fx ? 2.4 : 0.98, hz = fx ? 0.98 : 2.4;
  for (const o of OB) if (Math.abs(end.x - o.x) < hx + o.hx + 0.3 && Math.abs(end.z - o.z) < hz + o.hz + 0.3) fail(name, "stop overlaps " + o.kind);
  // Path never passes through an obstacle.
  outer: for (const s of segs) for (let k = 0; k <= Math.ceil(s.L / 1.5); k++) {
    const t = k / Math.ceil(s.L / 1.5), x = s.a.x + (s.b.x - s.a.x) * t, z = s.a.z + (s.b.z - s.a.z) * t;
    for (const o of OB) if (Math.abs(x - o.x) < o.hx + 0.9 && Math.abs(z - o.z) < o.hz + 0.9) { fail(name, "path hits " + o.kind + " at " + x.toFixed(1) + "," + z.toFixed(1)); break outer; }
  }
  const sim = simulate(pose, r);
  if (!sim.done) fail(name, "autopilot did not arrive");
  if (sim.stalls > (opts.stalls || 0)) fail(name, "autopilot rotated in place " + sim.stalls + " frames");
  return { route: r, end: sim.pose, along };
}

const START = { x: -237.5, z: 278, yaw: 0 };
const all = [];
for (const x of G) for (const z of G) all.push({ x, z });
const places = { terminal: [-240, 240], park: [0, 0], spire: [240, -240], wharf: [360, 120], stadium: [-240, -240], observatory: [0, -360], market: [120, 240] };

// Opening: northbound Station Ave toward the Spire stays northbound for 400 m.
{
  const r = check("start→spire", START, { x: 240, z: -240 }).route;
  let s = 0;
  for (let i = 1; i < r.length && s < 400; i++) {
    s += dist(r[i - 1], r[i]);
    if (Math.abs(r[i].x + 237.5) > 0.05 || r[i].z >= r[i - 1].z) { fail("start→spire", "left northbound Station Ave at " + s.toFixed(0) + " m"); break; }
  }
}
check("start→terminal (after)", START, { x: -240, z: 240 }, { after: true });
for (const d of all) check("start→" + d.x + "," + d.z, START, d);
// Wrong lane: northbound in the southbound lane, and a car parked on the far kerb.
for (const d of all) check("wrong-lane→" + d.x + "," + d.z, { x: -242.5, z: 300, yaw: 0 }, d, { merge: 60 });
for (const d of all) check("far-kerb→" + d.x + "," + d.z, { x: -170, z: 127.5, yaw: -Math.PI / 2 }, d, { merge: 60 });
// Destination behind the car must loop around a block, not U-turn.
check("behind", { x: -237.5, z: 200, yaw: 0 }, { x: -240, z: 360 });
check("behind-east", { x: 60, z: 122.5, yaw: -Math.PI / 2 }, { x: 240, z: 120 });
// Perimeter: facing out of the grid at the corners and edges, plus inside junctions.
const edgePoses = [
  { x: 362.5, z: -300, yaw: 0 }, { x: -357.5, z: 300, yaw: Math.PI }, { x: 300, z: 362.5, yaw: Math.PI / 2 },
  { x: -300, z: -362.5, yaw: -Math.PI / 2 }, { x: 362.5, z: -362, yaw: 0 }, { x: -362, z: 362, yaw: Math.PI },
  { x: 2, z: 3, yaw: 0.6 }, { x: 120, z: -240, yaw: 2.2 }, { x: -238, z: 330, yaw: 0.9 }
];
edgePoses.forEach((p, k) => { for (const d of all) check("edge" + k + "→" + d.x + "," + d.z, p, d, { merge: 60 }); });
// Successive destinations from each kerb stop, twice through every place.
let pose = { ...START };
const order = ["terminal", "spire", "park", "wharf", "market", "stadium", "observatory", "terminal", "wharf", "observatory", "stadium", "market", "park", "spire"];
for (const id of order) {
  const [x, z] = places[id];
  const res = check("chain→" + id, pose, { x, z }, { merge: 60 });
  if (!res) break;
  pose = res.end;
}
// Random poses on lanes, kerbs and junctions.
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for(const clearance of [14,2]){
seed=7;
for (let n = 0; n < 300; n++) {
  const c = G[Math.floor(rnd() * 7)], along = -365 + rnd() * 730, lat = [-7.5, -2.5, 2.5, 7.5][Math.floor(rnd() * 4)];
  const vertical = rnd() < 0.5, yaw = vertical ? (rnd() < 0.5 ? 0 : Math.PI) : (rnd() < 0.5 ? Math.PI / 2 : -Math.PI / 2);
  const p = vertical ? { x: c + lat, z: along, yaw } : { x: along, z: c + lat, yaw };
  // Repeat the broad sweep with tight parking starts.
  if (OB.some(o => Math.abs(p.x - o.x) < o.hx + clearance && Math.abs(p.z - o.z) < o.hz + clearance)) continue;
  const d = all[Math.floor(rnd() * 49)];
  check("random" + n, p, d, { merge: 60 });
}
}
const missing = cityRoute({ x: 1, z: 2, yaw: 0 }, null);
if (missing.length !== 1) fail("null destination", JSON.stringify(missing));
console.log(failures ? failures + " failures in " + checked + " routes" : "ok " + checked + " routes");
process.exit(failures ? 1 : 0);
