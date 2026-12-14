/* RoadLens city routing: window.cityRoute(pose, destination) -> [{x,z}, ...]
 * Starts at the exact pose, merges gradually into the right-hand lane (2.5 m right of
 * the centre line), never U-turns or reverses (it loops around blocks instead), rounds
 * every corner, and ends in a kerbside pull-off 7.5 m right of the centre line,
 * 23-36 m from the destination junction, preferably after passing through it.
 * World: x east, z south, yaw 0 = north, forward (sin yaw, -cos yaw). Classic script. */
(function () {
  "use strict";
  const G = [-360, -240, -120, 0, 120, 240, 360], N = 7, SP = 120;
  const LANE = 2.5, KERB = 7.5, HALF_W = 0.98, HALF_L = 2.4;
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // N E S W; yaw = d * PI/2
  const right = d => [-DIRS[d][1], DIRS[d][0]];
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const idx = v => clamp(Math.round((v + 360) / SP), 0, N - 1);
  const nb = (i, j, d) => { const a = i + DIRS[d][0], b = j + DIRS[d][1]; return a >= 0 && a < N && b >= 0 && b < N ? [a, b] : null; };

  // Static kerbside obstacles, axis-aligned {x, z, hx, hz}. Vans mirror city.js
  // crossings (21 m upstream, 8 m right of every approach); the study truck and
  // the parked cars on Station Ave mirror city-world.js.
  const OBST = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const axis = (i + 2 * j + 3) % 4, yaw = axis * Math.PI / 2, c = Math.round(Math.cos(yaw)), s = Math.round(Math.sin(yaw));
    const x = G[i] - s * 21 + c * 8, z = G[j] + c * 21 + s * 8;
    if (Math.max(Math.abs(x), Math.abs(z)) > 370 || Math.hypot(x + 232.5, z - 267) < 30) continue;
    OBST.push(s ? { x, z, hx: 3, hz: 1.3, kind: "van" } : { x, z, hx: 1.3, hz: 3, kind: "van" });
  }
  OBST.push({ x: -232.5, z: 267, hx: 1.46, hz: 4.16, kind: "truck" });
  for (const z of [291, 297.5, 311, 317.5, 331, 344]) OBST.push({ x: -248.4, z, hx: 0.88, hz: 2.2, kind: "car" });
  for (const z of [347, 197, 204, 211]) OBST.push({ x: -231.6, z, hx: 0.88, hz: 2.2, kind: "car" });

  // Obstacle extents in edge coordinates: along from junction u in direction d, lateral to the right.
  function local(o, ux, uz, d) {
    const [dx, dz] = DIRS[d], [rx, rz] = right(d);
    const a = (o.x - ux) * dx + (o.z - uz) * dz, l = (o.x - ux) * rx + (o.z - uz) * rz;
    const ha = dx ? o.hx : o.hz, hl = dx ? o.hz : o.hx;
    return [a - ha, a + ha, l - hl, l + hl];
  }
  // Kerb stop at `s` metres along edge (i,j,d) is clear if the parked body plus the
  // pull-in (10 m behind) and pull-out (5 m ahead) corridors miss every obstacle.
  function clear(i, j, d, s) {
    const ux = G[i], uz = G[j];
    const a0 = s - HALF_L - 10, a1 = s + HALF_L + 14, l0 = KERB - HALF_W - 0.5, l1 = KERB + HALF_W + 0.3;
    for (const o of OBST) {
      const [b0, b1, m0, m1] = local(o, ux, uz, d);
      if (b1 > a0 && b0 < a1 && m1 > l0 && m0 < l1) return false;
    }
    return true;
  }
  function bestStop(i, j, d, before) {
    let best = null, score = Infinity;
    for (let L = 23; L <= 36; L += 0.5) {
      const s = before ? SP - L : L;
      if (!clear(i, j, d, s)) continue;
      const k = Math.abs(L - 30);
      if (k < score) { score = k; best = s; }
    }
    return best;
  }

  // A turn (or straight pass) through junction (i,j) from din to dout, sampled along
  // its rounded lane path, must keep 1 m from every obstacle.
  const manoeuvre = new Map();
  function open(i, j, din, dout) {
    const key = i + "," + j + "," + din + "," + dout;
    if (manoeuvre.has(key)) return manoeuvre.get(key);
    const J = [G[i], G[j]], ra = right(din), rb = right(dout), pts = [];
    const A = [J[0] - DIRS[din][0] * 16 + ra[0] * LANE, J[1] - DIRS[din][1] * 16 + ra[1] * LANE];
    const C = [J[0] + DIRS[dout][0] * 16 + rb[0] * LANE, J[1] + DIRS[dout][1] * 16 + rb[1] * LANE];
    if (din === dout) for (let t = 0; t <= 1; t += 1 / 16) pts.push([A[0] + (C[0] - A[0]) * t, A[1] + (C[1] - A[1]) * t]);
    else {
      const B = [J[0] + (ra[0] + rb[0]) * LANE, J[1] + (ra[1] + rb[1]) * LANE];
      const lenA = Math.hypot(A[0] - B[0], A[1] - B[1]), lenC = Math.hypot(C[0] - B[0], C[1] - B[1]);
      const S0 = [B[0] + (A[0] - B[0]) * 11 / lenA, B[1] + (A[1] - B[1]) * 11 / lenA], S1 = [B[0] + (C[0] - B[0]) * 11 / lenC, B[1] + (C[1] - B[1]) * 11 / lenC];
      pts.push(A, C);
      for (let t = 0; t <= 1; t += 0.1) { const u = 1 - t; pts.push([u * u * S0[0] + 2 * u * t * B[0] + t * t * S1[0], u * u * S0[1] + 2 * u * t * B[1] + t * t * S1[1]]); }
    }
    const ok = !pts.some(([x, z]) => OBST.some(o => Math.abs(x - o.x) < o.hx + 1.0 && Math.abs(z - o.z) < o.hz + 1.0));
    manoeuvre.set(key, ok);
    return ok;
  }
  const mergeNeed = e => 10 + 4 * Math.abs(e.lat - LANE) + 14 * e.ang;
  const TURN = (a, b) => b === a ? 0 : b === (a + 1) % 4 ? 12 : b === (a + 3) % 4 ? 22 : Infinity;

  // Possible current edges for the pose: the travel direction nearest the heading
  // on a road, or any exit within ~100 degrees when inside a junction.
  function startEdges(p) {
    const yaw = +p.yaw || 0, i0 = idx(p.x), j0 = idx(p.z), ox = p.x - G[i0], oz = p.z - G[j0];
    const out = [];
    const add = (i, j, d) => {
      if (!nb(i, j, d)) return;
      const [dx, dz] = DIRS[d], [rx, rz] = right(d), x0 = p.x - G[i], z0 = p.z - G[j];
      out.push({ i, j, d, p: x0 * dx + z0 * dz, lat: x0 * rx + z0 * rz, ang: Math.abs(wrap(yaw - d * Math.PI / 2)) });
    };
    if (Math.abs(ox) < 10.5 && Math.abs(oz) < 10.5) {
      for (let d = 0; d < 4; d++) if (Math.abs(wrap(yaw - d * Math.PI / 2)) <= 0.8) add(i0, j0, d);
      // Perpendicular exits only when the junction offers nothing ahead (grid perimeter).
      if (!out.length) for (let d = 0; d < 4; d++) if (Math.abs(wrap(yaw - d * Math.PI / 2)) <= 1.75) add(i0, j0, d);
    } else if (Math.abs(ox) <= Math.abs(oz)) { // avenue, travel along z
      const d = Math.cos(yaw) >= 0 ? 0 : 2;
      const j = d === 0 ? (oz > 0 ? j0 + 1 : j0) : (oz > 0 ? j0 : j0 - 1);
      add(i0, clamp(j, 0, N - 1), d);
    } else {                                     // street, travel along x
      const d = Math.sin(yaw) >= 0 ? 1 : 3;
      const i = d === 1 ? (ox > 0 ? i0 : i0 - 1) : (ox > 0 ? i0 + 1 : i0);
      add(clamp(i, 0, N - 1), j0, d);
    }
    if (!out.length) for (let d = 0; d < 4; d++) if (Math.abs(wrap(yaw - d * Math.PI / 2)) <= 1.8) add(i0, j0, d);
    return out;
  }

  function search(pose, di, dj) {
    // Goal edges: kerb stops after the junction (preferred) or on its approaches.
    const goals = new Map();
    for (let d = 0; d < 4; d++) {
      if (nb(di, dj, d)) { const s = bestStop(di, dj, d, false); if (s !== null) goals.set(di + "," + dj + "," + d, { s, pen: 0 }); }
      const u = nb(di, dj, (d + 2) % 4);
      if (u) { const s = bestStop(u[0], u[1], d, true); if (s !== null) {
        const k = u[0] + "," + u[1] + "," + d, g = goals.get(k);
        goals.set(k, g ? g : { s, pen: 90 });
      } }
    }
    let best = null;
    const dist = new Map(), heap = [];
    const push = (cost, i, j, din, prev, start, forced = false) => {
      const k = i + "," + j + "," + din + (forced ? "f" : "");
      if (dist.has(k) && dist.get(k).cost <= cost) return;
      dist.set(k, { cost, prev, start, i, j, din, forced });
      heap.push([cost, k]);
    };
    for (const e of startEdges(pose)) {
      const yc = 45 * e.ang + 2 * Math.abs(e.lat - LANE);
      const g = goals.get(e.i + "," + e.j + "," + e.d);
      const need = Math.max(22, mergeNeed(e) + 10);
      if (g && g.s - e.p >= need) {
        const c = yc + g.s - e.p + g.pen;
        if (!best || c < best.cost) best = { cost: c, start: e, chain: [], goal: { i: e.i, j: e.j, d: e.d, s: g.s } };
      }
      const v = nb(e.i, e.j, e.d);
      // Too little room to merge before the next junction: go straight through it.
      const forced = SP - e.p - (LANE + 12) < mergeNeed(e) && !!(v && nb(v[0], v[1], e.d));
      if (v && SP - e.p > 8) push(yc + SP - e.p, v[0], v[1], e.d, null, e, forced);
    }
    while (heap.length) {
      heap.sort((a, b) => a[0] - b[0]);
      const [cost, k] = heap.shift();
      const st = dist.get(k);
      if (st.cost < cost) continue;
      if (best && cost > best.cost) break;
      for (let d = 0; d < 4; d++) {
        const t = TURN(st.din, d);
        if (t === Infinity || !nb(st.i, st.j, d) || (st.forced && d !== st.din) || !open(st.i, st.j, st.din, d)) continue;
        const g = goals.get(st.i + "," + st.j + "," + d);
        if (g) {
          const c = cost + t + g.s + g.pen;
          if (!best || c < best.cost) best = { cost: c, end: k, goal: { i: st.i, j: st.j, d, s: g.s } };
        }
        const v = nb(st.i, st.j, d);
        push(cost + t + SP, v[0], v[1], d, k, st.start);
      }
    }
    if (!best) return null;
    if (best.chain) return { start: best.start, edges: [{ i: best.start.i, j: best.start.j, d: best.start.d }], goal: best.goal };
    const states = [];
    for (let k = best.end; k; k = dist.get(k).prev) states.unshift(dist.get(k));
    const start = states[0].start, edges = [{ i: start.i, j: start.j, d: start.d }];
    for (const st of states.slice(1)) edges.push({ i: dist.get(st.prev).i, j: dist.get(st.prev).j, d: st.din });
    edges.push({ i: best.goal.i, j: best.goal.j, d: best.goal.d });
    return { start, edges, goal: best.goal };
  }

  const at = (e, along, lat) => {
    const [dx, dz] = DIRS[e.d], [rx, rz] = right(e.d);
    return { x: G[e.i] + dx * along + rx * lat, z: G[e.j] + dz * along + rz * lat };
  };
  const smooth = t => t * t * (3 - 2 * t);

  function forwardRoute(pose, destination) {
    if (!pose || !isFinite(pose.x) || !isFinite(pose.z)) return [];
    const first = { x: pose.x, z: pose.z };
    if (!destination || !isFinite(destination.x) || !isFinite(destination.z)) return [first];
    const plan = search(pose, idx(destination.x), idx(destination.z));
    if (!plan) return [first];
    const { start, edges, goal } = plan;
    const yaw = +pose.yaw || 0;
    const T = 11;
    const turnsAfterFirst = edges.length > 1 && edges[1].d !== edges[0].d;
    // Lay out anchors: merge, corners (rounded later), pull-off.
    const anchors = [{ ...first }];
    // Where the first edge's free straight ends.
    let firstEnd = SP - 10;
    for (let k = 1; k < edges.length; k++) { if (edges[k].d !== edges[0].d) break; firstEnd += SP; }
    if (edges.length > 1 && turnsAfterFirst) firstEnd = SP - LANE - T - 1;
    const firstTurn = edges.findIndex(e => e.d !== edges[0].d);
    const straightOnly = firstTurn < 0, nE = edges.length;
    let mergeEnd = start.p, skipCorner = false;
    const dLat = Math.abs(start.lat - LANE), ang = start.ang;
    if (dLat > 0.3 || ang > 0.08) {
      const room = straightOnly ? SP * (nE - 1) + goal.s - start.p - 14 : firstEnd - start.p;
      const need = mergeNeed(start);
      let P1, T1d, m;
      if (!straightOnly && room < 0.6 * need && ang < 0.5) {
        // Cramped before a turn: hold the current line, then turn straight into the lane.
        const a = edges[firstTurn - 1], b = edges[firstTurn], J = { x: G[b.i], z: G[b.j] };
        const ra = right(a.d), rb = right(b.d), l = clamp(start.lat, -KERB, KERB);
        anchors.push({ x: J.x + ra[0] * l + rb[0] * LANE, z: J.z + ra[1] * l + rb[1] * LANE, round: true });
        skipCorner = true; mergeEnd = firstTurn === nE - 1 ? LANE + T + 1 : -Infinity;
      } else if (!straightOnly && room < 0.6 * need) {
        // Cramped before a turn: one curve from the pose into the lane after the corner.
        const e1 = edges[firstTurn], a2 = Math.max(20, need - Math.max(0, room));
        P1 = at(e1, a2, LANE); T1d = e1.d; skipCorner = true; m = need;
        mergeEnd = firstTurn === nE - 1 ? a2 : -Infinity;
      } else {
        m = clamp(Math.min(need, room), 5, 48);
        P1 = at(start, start.p + m, LANE); T1d = start.d; mergeEnd = start.p + m;
      }
      if (P1) {
      const P0 = first;
      const k = Math.hypot(P1.x - P0.x, P1.z - P0.z);
      const k0 = k * (skipCorner ? 0.55 : ang > 0.5 ? 0.8 : 1);
      const T0 = [Math.sin(yaw) * k0, -Math.cos(yaw) * k0], T1 = [DIRS[T1d][0] * k, DIRS[T1d][1] * k];
      const turnAng = Math.abs(wrap(T1d * Math.PI / 2 - yaw));
      const n = clamp(Math.round(m / 5) + Math.round(turnAng * 9), 3, 20);
      for (let q = 1; q < n; q++) {
        const t = q / n, t2 = t * t, t3 = t2 * t;
        const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
        anchors.push({ x: h00 * P0.x + h10 * T0[0] + h01 * P1.x + h11 * T1[0], z: h00 * P0.z + h10 * T0[1] + h01 * P1.z + h11 * T1[1] });
      }
      anchors.push(P1);
      }
    }
    for (let k = 0; k + 1 < edges.length; k++) {
      const a = edges[k], b = edges[k + 1];
      if (a.d === b.d) continue;
      if (skipCorner && k + 1 === firstTurn) continue;
      const J = { x: G[b.i], z: G[b.j] }, ra = right(a.d), rb = right(b.d);
      anchors.push({ x: J.x + (ra[0] + rb[0]) * LANE, z: J.z + (ra[1] + rb[1]) * LANE, round: true });
    }
    // Pull-off: S-curve from the lane to the kerb, aligned with the road at the stop.
    const fe = edges[edges.length - 1];
    let enter = -Infinity;
    if (straightOnly) enter = mergeEnd - SP * (nE - 1);
    else if (skipCorner && firstTurn === nE - 1) enter = mergeEnd;
    else if (nE > 1 && edges[nE - 2].d !== fe.d) enter = LANE + T + 1;
    const pl = clamp(goal.s - Math.max(enter, goal.s - 22), 8, 22);
    const p0 = goal.s - pl;
    anchors.push(at(fe, p0, LANE));
    const run = pl - 3;   // settle straight for the last 3 m so the car stops aligned
    for (const t of [0.25, 0.5, 0.75]) anchors.push(at(fe, p0 + run * t, LANE + (KERB - LANE) * smooth(t)));
    anchors.push(at(fe, goal.s - 3, KERB), at(fe, goal.s, KERB));
    // Round corners with quadratic Beziers like city.js, never past half a leg.
    const out = [anchors[0]];
    for (let k = 1; k < anchors.length; k++) {
      const b = anchors[k];
      if (!b.round) { out.push({ x: b.x, z: b.z }); continue; }
      const a = out[out.length - 1], c = anchors[k + 1];
      const dab = Math.hypot(b.x - a.x, b.z - a.z), dbc = Math.hypot(c.x - b.x, c.z - b.z);
      const r = Math.min(T, dab * 0.45, dbc * 0.45);
      const s0 = { x: b.x + (a.x - b.x) * r / dab, z: b.z + (a.z - b.z) * r / dab }, s1 = { x: b.x + (c.x - b.x) * r / dbc, z: b.z + (c.z - b.z) * r / dbc };
      for (let q = 0; q <= 10; q++) {
        const t = q / 10, u = 1 - t;
        out.push({ x: u * u * s0.x + 2 * u * t * b.x + t * t * s1.x, z: u * u * s0.z + 2 * u * t * b.z + t * t * s1.z });
      }
    }
    // Drop duplicates and collinear middles so straight stretches stay sparse.
    const clean = [out[0]];
    for (let k = 1; k < out.length; k++) {
      const p = out[k], q = clean[clean.length - 1];
      if (Math.hypot(p.x - q.x, p.z - q.z) < 0.05) continue;
      if (clean.length >= 2 && k < out.length) {
        const o = clean[clean.length - 2];
        const h1 = Math.atan2(q.x - o.x, o.z - q.z), h2 = Math.atan2(p.x - q.x, q.z - p.z);
        if (Math.abs(wrap(h2 - h1)) < 1e-4 && clean.length > 1 && k > 1) clean.pop();
      }
      clean.push(p);
    }
    clean[0] = first;
    return clean.map((p, k) => k ? { x: Math.round(p.x * 1000) / 1000, z: Math.round(p.z * 1000) / 1000 } : p);
  }
  // Check the swept merge corridor. If boxed in at the kerb, make
  // space at walking speed first, keeping the vehicle facing forward.
  function clearMerge(points) {
    let left=55;
    for(let i=1;i<points.length&&left>0;i++){
      const a=points[i-1], b=points[i], dx=b.x-a.x, dz=b.z-a.z;
      const len=Math.hypot(dx,dz), steps=Math.ceil(Math.min(len,left)*2);
      for(let k=0;k<=steps;k++){
        const t=k/steps*Math.min(1,left/len);
        const x=a.x+dx*t,z=a.z+dz*t;
        if(OBST.some(o=>Math.abs(x-o.x)<o.hx+1&&Math.abs(z-o.z)<o.hz+1))return false;
      }
      left-=len;
    }
    return true;
  }
  function cityRoute(pose,destination){
    const path=forwardRoute(pose,destination);
    if(path.length<2||clearMerge(path))return path;
    const yaw=pose.yaw||0;
    for(let d=3;d<=18;d+=3){
      const rear={x:pose.x-d*Math.sin(yaw),z:pose.z+d*Math.cos(yaw),yaw};
      if(Math.max(Math.abs(rear.x),Math.abs(rear.z))>367||!clearMerge([pose,rear]))break;
      const exit=forwardRoute(rear,destination);
      if(exit.length>1&&clearMerge(exit))return [path[0],{...exit[0],reverse:true},...exit.slice(1)];
    }
    return [path[0]];
  }
  cityRoute.obstacles = OBST;
  window.cityRoute = cityRoute;
})();
