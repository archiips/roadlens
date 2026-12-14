"""Regression for camera-study/city-world.js (RoadLens open-world city renderer + drive physics).

    python3 scripts/check_city_world.py [--executable-path CHROMIUM] [--max-frame-ms N]

Loads the script as a classic file:// script in a temporary page (nothing is written to the
project), blocks the network, and checks:
  * drive(): top speed ~24 m/s, braking, reverse, coasting, steering sign (yaw clockwise),
    kerb collision stops the car, sliding along a kerb keeps rolling, network edge, dt sub-stepping,
    inputs are not mutated;
  * drivable(): every road of the 7x7 grid, blocks and water are not drivable;
  * render(): no errors, image not blank in chase and driver cameras at desktop and mobile sizes,
    route guidance and destination beacon change the image, a timed drive loop (reported).
"""
import argparse
import json
import re
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

SCRIPT = Path(__file__).resolve().parents[1] / "camera-study/city-world.js"
SIZES = {"desktop": dict(viewport={"width": 1280, "height": 760}),
         "mobile": dict(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)}

PAGE = """<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%%;background:#000}
canvas{width:100vw;height:100vh;display:block}</style><canvas id="c"></canvas>
<script src="%s"></script>"""

PHYSICS = r"""() => {
  const W = window.createCityWorld(document.getElementById('c'));
  const out = [], ok = (cond, msg) => { if (!cond) out.push(msg); };
  const run = (p, inp, secs, dt = 1/30) => { for (let t = 0; t < secs - 1e-9; t += dt) p = W.drive(p, inp, dt); return p; };
  const start = {x: -240, z: 300, yaw: 0, speed: 0};
  const frozen = JSON.stringify(start);
  let p = run(start, {throttle: 1, steer: 0, brake: false}, 12);
  ok(JSON.stringify(start) === frozen, 'drive() mutated its input pose');
  ok(p.speed > 22 && p.speed <= 24.6, 'top speed ' + p.speed.toFixed(2));
  ok(Math.abs(p.x + 240) < 0.01 && p.z < 120, 'straight drive left the avenue: ' + JSON.stringify(p));
  const fast = {x: -240, z: 200, yaw: 0, speed: 20};
  let b = run(fast, {throttle: 0, steer: 0, brake: true}, 2);
  ok(b.speed === 0, 'brake did not stop the car: ' + b.speed);
  let r = run({...start}, {throttle: -1, steer: 0, brake: false}, 5);
  ok(r.speed < -3 && r.speed >= -7.5 && r.z > 300, 'reverse: ' + JSON.stringify(r));
  let c = run(fast, {throttle: 0, steer: 0, brake: false}, 3);
  ok(c.speed > 0 && c.speed < 20, 'coasting: ' + c.speed);
  let sr = run({x: -240, z: 200, yaw: 0, speed: 10}, {throttle: 0.3, steer: 1}, 0.4);
  let sl = run({x: -240, z: 200, yaw: 0, speed: 10}, {throttle: 0.3, steer: -1}, 0.4);
  ok(sr.yaw > 0.05 && sr.x > -240, 'steer +1 should turn right/clockwise: ' + JSON.stringify(sr));
  ok(sl.yaw < -0.05 && sl.x < -240, 'steer -1 should turn left: ' + JSON.stringify(sl));
  let wall = run({x: -240, z: 300, yaw: Math.PI / 2, speed: 10}, {throttle: 1}, 3);
  ok(wall.x < -229 && Math.abs(wall.speed) < 0.5, 'kerb did not stop the car: ' + JSON.stringify(wall));
  let slide = run({x: -236, z: 300, yaw: 0.5, speed: 14}, {throttle: 0.6}, 2.5);
  ok(slide.z < 280 && slide.x < -229, 'car did not slide along the kerb: ' + JSON.stringify(slide));
  let edge = run({x: -240, z: -300, yaw: 0, speed: 20}, {throttle: 1}, 8);
  ok(edge.z > -370 && W.drivable(edge.x, edge.z), 'left the network at the north edge: ' + JSON.stringify(edge));
  let a = W.drive({x: -240, z: 250, yaw: 0, speed: 12}, {throttle: 1, steer: 0.4}, 0.2);
  let s6 = run({x: -240, z: 250, yaw: 0, speed: 12}, {throttle: 1, steer: 0.4}, 0.2);
  ok(['x', 'z', 'yaw', 'speed'].every(k => Math.abs(a[k] - s6[k]) < 1e-6), 'dt > 1/30 is not sub-stepped');
  ok(['x', 'z', 'yaw', 'speed'].every(k => Number.isFinite(a[k])), 'non-finite pose');
  const grid = [-360, -240, -120, 0, 120, 240, 360];
  for (const g of grid) for (let t = -360; t <= 360; t += 30) {
    ok(W.drivable(g, t) && W.drivable(t, g), 'road not drivable at ' + g + ',' + t);
    if (grid.some(h => Math.abs(t - h) < 12)) continue;
    for (const s of [-1, 1]) {
      ok(W.drivable(g + s * 9.5, t) && !W.drivable(g + s * 10.5, t), 'avenue width wrong at x=' + g + ' z=' + t);
      ok(W.drivable(t, g + s * 9.5) && !W.drivable(t, g + s * 10.5), 'street width wrong at z=' + g + ' x=' + t);
    }
  }
  ok(!W.drivable(-180, 180) && !W.drivable(60, -60) && !W.drivable(420, 60) && !W.drivable(0, -380), 'blocks, water or outskirts are drivable');
  return {failures: out, top: +p.speed.toFixed(2), wall: +wall.x.toFixed(2), slide: [+slide.x.toFixed(2), +slide.z.toFixed(2)], info: W.info()};
}"""

RENDER = r"""async () => {
  const canvas = document.getElementById('c'), W = window.__w || (window.__w = window.createCityWorld(canvas));
  const out = [], ok = (cond, msg) => { if (!cond) out.push(msg); };
  const probe = document.createElement('canvas'), g = probe.getContext('2d', {willReadFrequently: true});
  const grab = state => {
    W.render(state);
    probe.width = 96; probe.height = 64; g.drawImage(canvas, 0, 0, 96, 64);
    const d = g.getImageData(0, 0, 96, 64).data, lum = [];
    for (let i = 0; i < d.length; i += 4) lum.push((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255);
    const mean = lum.reduce((a, b) => a + b) / lum.length;
    const sd = Math.sqrt(lum.reduce((a, b) => a + (b - mean) ** 2, 0) / lum.length);
    return {lum, mean, sd};
  };
  const diff = (a, b) => a.lum.reduce((s, v, i) => s + Math.abs(v - b.lum[i]), 0) / a.lum.length;
  const changed = (a, b) => a.lum.filter((v, i) => Math.abs(v - b.lum[i]) > 0.015).length;
  const pose = {x: -240, z: 300, yaw: 0, speed: 0};
  let chase, driver;
  for (let i = 0; i < 4; i++) chase = grab({...pose, time: i / 30, camera: 'chase', route: [], destination: null});
  for (let i = 0; i < 4; i++) driver = grab({...pose, time: 1 + i / 30, camera: 'driver', route: [], destination: null});
  ok(chase.mean > 0.08 && chase.sd > 0.05, 'chase image blank or flat ' + chase.mean.toFixed(3) + '/' + chase.sd.toFixed(3));
  ok(driver.mean > 0.08 && driver.sd > 0.05, 'driver image blank or flat');
  ok(diff(chase, driver) > 0.02, 'driver and chase cameras look the same');
  const edge = Array.from({length:361},(_,i)=>{
    const a=i*Math.PI/180;
    return {x:pose.x+60*Math.sin(a),z:pose.z-60*Math.cos(a),depth:60};
  });
  const top = {...pose, time:1.5, camera:'surround', route:[], destination:null};
  const overhead=grab(top), scan=grab({...top,field:{edge}});
  ok(overhead.sd>.04 && diff(overhead,driver)>.02, 'overhead camera missing');
  ok(changed(overhead,scan)>30,'surround scan missing');
  const rear=grab({...pose,time:1.6,camera:'driver',look:Math.PI,route:[],destination:null});
  ok(rear.sd>.035 && diff(rear,driver)>.02,'rear camera missing');
  const route = [{x: -240, z: 300}, {x: -240, z: 240}, {x: -240, z: 0}, {x: 240, z: 0}];
  const plain = grab({...pose, time: 2, camera: 'chase', route: [], destination: null});
  const guided = grab({...pose, time: 2, camera: 'chase', route, destination: {x: -240, z: 240, name: 'Union Terminal', id: 'terminal'}});
  ok(changed(plain, guided) >= 12, 'route and destination did not visibly change the image (' + changed(plain, guided) + ' px)');
  const odd = grab({x: 1e9, z: NaN, yaw: 'x', speed: undefined, time: 3, camera: 'other', route: [{x: 0, z: 0}], destination: {x: 1, z: 2}});
  ok(Number.isFinite(odd.mean), 'render() failed on malformed input');
  // Timed drive loop through rAF, as the integration does.
  const frames = await new Promise(res => {
    let p = {...pose}, t = 0, n = 0, last = 0; const times = [];
    function f(now) {
      if (last) { times.push(now - last); const dt = Math.min(0.1, (now - last) / 1000); t += dt;
        let r = dt; while (r > 0) { const st = Math.min(1 / 30, r); p = W.drive(p, {throttle: 1, steer: Math.sin(t) * 0.3}, st); r -= st; } }
      last = now; W.render({...p, time: t, camera: n % 200 < 100 ? 'chase' : 'driver', route: [], destination: null});
      if (++n < 140) requestAnimationFrame(f); else res(times.slice(40));
    }
    requestAnimationFrame(f);
  });
  frames.sort((a, b) => a - b);
  return {failures: out, chase: +chase.mean.toFixed(3), driver: +driver.mean.toFixed(3), guidedPixels: changed(plain, guided),
          frameMedianMs: +frames[frames.length >> 1].toFixed(1), frameP90Ms: +frames[Math.floor(frames.length * 0.9)].toFixed(1), info: W.info()};
}"""


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--executable-path", help="Chromium binary (default: Playwright's Chrome)")
    ap.add_argument("--max-frame-ms", type=float, default=0, help="fail if the median frame exceeds this (0: report only)")
    args = ap.parse_args()
    launch = ({"executable_path": args.executable_path, "args": ["--use-gl=angle", "--use-angle=swiftshader"]}
              if args.executable_path else {"channel": "chrome", "headless": False})
    failed = False
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        page_path = Path(tmp) / "city.html"
        page_path.write_text(PAGE % SCRIPT.as_uri())
        browser = pw.chromium.launch(**launch)
        for size, opts in SIZES.items():
            ctx = browser.new_context(**opts)
            ctx.route(re.compile(r"^https?://"), lambda route: route.abort())
            ctx.route_web_socket(re.compile(".*"), lambda ws: None)
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: m.type == "error" and errors.append(m.text))
            page.goto(page_path.as_uri())
            page.wait_for_function("typeof window.createCityWorld === 'function'")
            result = {}
            if size == "desktop":
                result["physics"] = page.evaluate(PHYSICS)
            result["render"] = page.evaluate(RENDER)
            fails = sum((r["failures"] for r in result.values()), [])
            fails += [f"page error: {e}" for e in errors]
            if args.max_frame_ms and result["render"]["frameMedianMs"] > args.max_frame_ms:
                fails.append(f"median frame {result['render']['frameMedianMs']} ms > {args.max_frame_ms}")
            for r in result.values():
                r.pop("failures")
            print(size, "FAILED: " + "; ".join(fails) if fails else "ok", json.dumps(result))
            failed |= bool(fails)
            ctx.close()
        browser.close()
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
