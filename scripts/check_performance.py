"""Measure the packaged RoadLens.html locally at 1440x900 and print JSON estimates.

Local-only: opens camera-study/scene/RoadLens.html over file://. HTTP(S) requests
and WebSocket connections are intercepted by Playwright routes (>=1.48 for
WebSockets) and aborted before dispatch, then reported. Results are estimates
for one machine and run; see the "caveats" field in the output.

    python3 scripts/check_performance.py [--headless] [--cycles 5] [--visits 3] [--out data/perf.json]
        [--executable-path /usr/bin/chromium]

The default browser is installed Google Chrome (channel=chrome). --executable-path
launches that Chromium binary instead (e.g. on Linux).

Exit status is 1 when an outgoing HTTP(S)/WS attempt, a page error, or an
incomplete playback/transition/reveal is seen (listed under "failures").
"""
import argparse
import json
import math
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PAGE = ROOT / "camera-study/scene/RoadLens.html"
VIEWPORT = {"width": 1440, "height": 900}
REMOTE = re.compile(r"^(https?|wss?):", re.I)
# Safety ceilings only (a stuck animation fails instead of hanging); expected
# durations are measured or derived from the packaged recording.
TRANSITION_LIMIT_MS = 20000
SETTLE_LIMIT_MS = 10000

# Installed before any page script: records readiness, paint, long tasks and
# Event Timing entries, and exposes samplers driven entirely from the page.
INIT = r"""
(() => {
  const P = window.__perf = {marks:{}, longtasks:[], events:[]};
  const now = () => performance.now();
  const watch = () => {
    const go = document.querySelector("#go");
    if (!go) return false;
    const check = () => { if (!go.disabled && P.marks.ready == null) P.marks.ready = now(); };
    new MutationObserver(check).observe(go, {attributes:true, attributeFilter:["disabled"]});
    check();
    return true;
  };
  if (!watch()) new MutationObserver((_, obs) => { if (watch()) obs.disconnect(); })
    .observe(document, {childList:true, subtree:true});
  const observe = (type, fn, extra={}) => {
    try { new PerformanceObserver(l => l.getEntries().forEach(fn)).observe({type, buffered:true, ...extra}); }
    catch (e) {}
  };
  observe("paint", e => { P.marks[e.name] = e.startTime; });
  // The calibrated preview photo is streamed ahead of the inline recording.
  observe("element", e => { if (e.identifier === "street-preview" && P.marks.preview == null)
    P.marks.preview = e.renderTime || e.loadTime; });
  observe("largest-contentful-paint", e => { P.marks.lcp = e.startTime; P.marks.lcpElement = e.element?.tagName || null; });
  observe("longtask", e => P.longtasks.push([e.startTime, e.duration]));
  observe("event", e => P.events.push({name:e.name, start:e.startTime, duration:e.duration,
    delay:e.processingStart - e.startTime, processing:e.processingEnd - e.processingStart}), {durationThreshold:16});
  const frame = () => new Promise(r => requestAnimationFrame(r));
  P.frame = frame;
  const level = () => document.querySelector("canvas")?.dataset.detail ?? "1";
  // rAF intervals for `ms`, optionally calling drive(t, i) at the start of each frame
  // and timing the synchronous handler cost it triggers.
  P.sample = async (ms, drive=null) => {
    const stamps = [], handler = [], detail = [];
    const t0 = await frame();
    let t = t0;
    while (t - t0 < ms) {
      stamps.push(t);
      if (drive) { const a = now(); drive(t - t0, stamps.length); handler.push(now() - a); }
      t = await frame();
      detail.push(level());
    }
    stamps.push(t);
    return {intervals: stamps.slice(1).map((s, i) => s - stamps[i]), handler, detail};
  };
  P.until = async (test, limit) => {
    const stamps = [], detail = [], t0 = await frame();
    let t = t0;
    stamps.push(t);
    while (!test() && t - t0 < limit) { t = await frame(); stamps.push(t); detail.push(level()); }
    return {intervals: stamps.slice(1).map((s, i) => s - stamps[i]), completed: !!test(), elapsed: t - t0, detail};
  };
  P.setInput = (el, value) => { el.value = String(value); el.dispatchEvent(new Event("input", {bubbles:true})); };
  // Untrusted input events: handler cost, time to next rAF (frame that paints it)
  // and to the following rAF (that frame has been submitted).
  P.scrub = async (selector, values) => {
    const el = document.querySelector(selector), rows = [];
    for (const v of values) {
      await frame();
      const a = now(); P.setInput(el, v); const b = now();
      const c = await frame(); const d = await frame();
      rows.push([b - a, c - a, d - a]);
    }
    return rows;
  };
})();
"""


def stats(values):
    v = sorted(x for x in values if x is not None and math.isfinite(x))
    if not v:
        return {"n": 0}
    q = lambda p: v[min(len(v) - 1, max(0, math.ceil(p * len(v)) - 1))]
    return {"n": len(v), "mean": round(sum(v) / len(v), 2), "p50": round(q(.5), 2),
            "p95": round(q(.95), 2), "p99": round(q(.99), 2), "max": round(v[-1], 2)}


def frame_report(sample, note=None):
    iv = sample["intervals"]
    out = {"raf_interval_ms": stats(iv),
           "frames_over_33_4ms": sum(x > 33.4 for x in iv),
           "frames_over_50ms": sum(x > 50 for x in iv),
           "approx_fps": round(1000 * len(iv) / sum(iv), 1) if iv and sum(iv) else None}
    if sample.get("handler"):
        out["sync_handler_ms"] = stats(sample["handler"])
    levels = [float(d) for d in sample.get("detail", []) if d]
    if levels:
        # Fraction of each point cloud drawn; below 1 = adaptive motion subset.
        out["motion_detail"] = {"reduced_frames": sum(v < 1 for v in levels), "frames": len(levels),
                                "min": min(levels)}
    if "completed" in sample:
        out["completed"] = sample["completed"]
        out["elapsed_ms"] = round(sample["elapsed"], 1)
    if note:
        out["note"] = note
    return out


def processes(marker):
    """RSS of the launched Chrome and its descendants, grouped by --type."""
    try:
        rows = subprocess.run(["ps", "-axo", "pid=,ppid=,rss=,command="], capture_output=True,
                              text=True, timeout=10).stdout.splitlines()
    except Exception as e:
        return {"error": str(e)}
    procs = {}
    for row in rows:
        parts = row.split(None, 3)
        if len(parts) == 4 and parts[0].isdigit():
            procs[int(parts[0])] = (int(parts[1]), int(parts[2]), parts[3])
    roots = [p for p, (_, _, cmd) in procs.items()
             if marker in cmd and "--type=" not in cmd and "crashpad" not in cmd]
    tree, frontier = set(roots), list(roots)
    while frontier:
        parent = frontier.pop()
        for pid, (ppid, _, _) in procs.items():
            if ppid == parent and pid not in tree:
                tree.add(pid); frontier.append(pid)
    groups, pids = {}, {}
    for pid in tree:
        cmd = procs[pid][2]
        m = re.search(r"--type=(\S+)", cmd)
        kind = m.group(1) if m else ("crashpad" if "crashpad" in cmd else "browser")
        if kind == "utility":
            s = re.search(r"--utility-sub-type=(\S+)", cmd)
            kind = "utility:" + (s.group(1).split(".")[-1] if s else "?")
        groups[kind] = groups.get(kind, 0) + procs[pid][1]
        pids.setdefault(kind, []).append(pid)
    if not tree or not sum(groups.values()):
        # Never report 0 MB for processes that were not found or not readable.
        return {"error": "no browser process RSS found for this run; process memory not measured"}
    out = {"basis": "estimate: sum of ps RSS over this run's browser process tree "
                    "(shared pages are counted in every process that maps them, so this overstates)",
           "rss_mb_by_type": {k: round(v / 1024, 1) for k, v in sorted(groups.items())},
           "rss_mb_total": round(sum(groups.values()) / 1024, 1), "process_count": len(tree)}
    if shutil.which("footprint") and tree:
        # macOS phys_footprint includes IOKit/GPU-backed allocations that RSS may miss.
        foot = {}
        for kind in ("browser", "gpu-process", "renderer"):
            total = 0
            for pid in pids.get(kind, []):
                try:
                    text = subprocess.run(["footprint", "-p", str(pid)], capture_output=True,
                                          text=True, timeout=20).stdout
                    m = re.search(r"phys_footprint:\s*([\d.]+)\s*([KMG]B)", text) or \
                        re.search(r"Footprint:\s*([\d.]+)\s*([KMG]B)", text)
                    if m:
                        total += float(m.group(1)) * {"KB": 1 / 1024, "MB": 1, "GB": 1024}[m.group(2)]
                except Exception:
                    pass
            if total:
                foot[kind] = round(total, 1)
        if foot:
            out["footprint_mb_by_type"] = foot
    return out


def memory(page, cdp, marker):
    try:
        cdp.send("HeapProfiler.collectGarbage")
    except Exception:
        pass
    page.wait_for_timeout(250)
    out = {}
    try:
        h = cdp.send("Runtime.getHeapUsage")
        out["js_heap_used_mb"] = round(h["usedSize"] / 2**20, 2)
        out["js_heap_total_mb"] = round(h["totalSize"] / 2**20, 2)
    except Exception as e:
        out["js_heap_error"] = str(e)
    try:
        metrics = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}
        for k in ("Nodes", "JSEventListeners", "Documents", "Frames", "LayoutObjects"):
            if k in metrics:
                out[k] = int(metrics[k])
    except Exception:
        pass
    pm = page.evaluate("performance.memory ? {used:performance.memory.usedJSHeapSize,"
                       "limit:performance.memory.jsHeapSizeLimit} : null")
    if pm:
        out["performance_memory_used_mb"] = round(pm["used"] / 2**20, 2)
    out["process"] = processes(marker)
    return out


def growth(series, key):
    vals = [s.get(key) for s in series if isinstance(s.get(key), (int, float))]
    if len(vals) < 2:
        return None
    return {"first": vals[0], "last": vals[-1], "delta": round(vals[-1] - vals[0], 2),
            "per_cycle": round((vals[-1] - vals[0]) / (len(vals) - 1), 3)}


def proc_growth(series, path):
    vals = []
    for s in series:
        v = s.get("process", {})
        for k in path:
            v = v.get(k, {}) if isinstance(v, dict) else {}
        if isinstance(v, (int, float)):
            vals.append(v)
    return growth([{"v": v} for v in vals], "v")


class Incomplete(Exception):
    """A playback, travel or reveal did not finish; later steps would measure the wrong state."""


def fail(failures, message):
    failures.append(message)
    raise Incomplete(message)


def settle(page, test, limit_ms, label, failures, note=None):
    """Sample rAF until the in-page `test` expression holds; record a failure if it never does."""
    s = page.evaluate(f"window.__perf.until(() => ({test}), {int(limit_ms)})")
    if not s["completed"]:
        fail(failures, f"{label}: incomplete after {int(limit_ms)} ms safety limit")
    return frame_report(s, note)


def move(page, target, label, failures):
    """Click the travel button (trusted) and sample frames until the move lands on `target`.

    The viewer reveals #skip on the first animation frame, so "started" is tracked
    inside the same rAF sampler rather than checked synchronously after the click.
    """
    page.click("#go")
    s = page.evaluate("""([target, limit]) => {
      const skip = document.querySelector('#skip'), pos = document.querySelector('#position');
      let started = false;
      return window.__perf.until(() => {
        started = started || !skip.hidden;
        return started && skip.hidden && Number(pos.value) === target;
      }, limit).then(r => ({...r, started}));
    }""", [target, TRANSITION_LIMIT_MS])
    if not s["started"]:
        fail(failures, f"{label}: transition did not start")
    if not s["completed"]:
        fail(failures, f"{label}: incomplete after {TRANSITION_LIMIT_MS} ms safety limit")
    out = frame_report(s, "real travel animation, sampled until it lands")
    out["started"] = s["started"]
    return out


def travel(page, target, label, failures):
    """Click the travel button and skip its animation (for repeated cycles only)."""
    page.click("#go")
    page.wait_for_selector("#skip:visible", timeout=5000)
    page.click("#skip")
    page.wait_for_selector("#skip", state="hidden", timeout=5000)
    if float(page.input_value("#position")) != target:
        fail(failures, f"{label}: skip did not land on position {target}")


def playback(page, expected_ms, speed, label, failures, ended_at, note):
    """Click Play (trusted) and sample frames until playback stops; require it to reach the end."""
    limit = 2 * expected_ms / speed + 5000
    page.click("#play")
    started = page.inner_text("#play") == "Pause"
    if not started:
        fail(failures, f"{label}: playback did not start")
    out = settle(page, "document.querySelector('#play').textContent === 'Play'", limit, label, failures, note)
    out["started"] = started
    out["expected_ms_from_recording"] = round(expected_ms / speed, 1)
    out["ended_at"] = page.input_value("#time")
    if float(out["ended_at"]) != float(ended_at):
        fail(failures, f"{label}: stopped at {out['ended_at']}, expected {ended_at}")
    return out


def reveal(page, on, label, failures):
    """Toggle the LiDAR reveal (trusted) and wait until the photo blend reaches its end state."""
    page.set_checked("#laser", on)
    end = "1 - Number(document.querySelector('#density').value) / 100" if on else "1"
    return settle(page, f"Math.abs(Number(document.querySelector('#plate').style.opacity) - ({end})) < 1e-3",
                  SETTLE_LIMIT_MS, label, failures)


def simulate(page, label, failures):
    """Open the truck simulation, move and reset the shift, then return (trusted input)."""
    if page.is_disabled("#simulate"):
        return
    page.click("#simulate")
    if not page.evaluate("document.querySelector('#simulation').open"):
        fail(failures, f"{label}: dialog did not open")
    page.fill("#shift", "1")
    page.click("#resetShift")
    page.click("#return")
    if page.evaluate("document.querySelector('#simulation').open") or page.input_value("#shift") != "0":
        fail(failures, f"{label}: did not reset and return")


def wait_ready(page, timeout=120000):
    page.wait_for_function("window.__perf && window.__perf.marks.ready != null", timeout=timeout)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--headless", action="store_true",
                    help="headless Chrome (GPU/vsync may differ; headed is the default like other checks)")
    ap.add_argument("--cycles", type=int, default=5, help="repeated in-session interaction cycles")
    ap.add_argument("--visits", type=int, default=3, help="page loads (first + reloads)")
    ap.add_argument("--out", help="also write the JSON here")
    ap.add_argument("--executable-path", help="launch this Chromium/Chrome binary instead of channel=chrome")
    args = ap.parse_args()
    if not PAGE.exists():
        sys.exit(f"missing {PAGE}")
    if args.executable_path and not Path(args.executable_path).is_file():
        sys.exit(f"missing browser executable {args.executable_path}")
    browser = {"executable_path": args.executable_path} if args.executable_path else {"channel": "chrome"}

    size = PAGE.stat().st_size
    html = PAGE.read_bytes()
    refs = sorted({m.decode() for m in re.findall(rb"(?:https?|wss?)://[A-Za-z0-9.\-]+", html)})
    # Bytes up to the end of the streamed preview <img> (None if the package has no inline preview).
    tag = html.find(b'<img id="plate" src="data:')
    preview_bytes = html.find(b">", tag) + 1 if tag >= 0 else None
    del html

    remote, requests, ws, errors, console_errors, failures = [], [], [], [], [], []
    origin = lambda url: re.match(r"^[A-Za-z]+://[^/?#]*", url).group(0) if REMOTE.match(url) else url[:40]
    result = {"page": str(PAGE.relative_to(ROOT)) if PAGE.is_relative_to(ROOT) else PAGE.name, "bytes": size}
    profile = tempfile.mkdtemp(prefix="roadlens-perf-")
    try:
        with sync_playwright() as pw:
            ctx = pw.chromium.launch_persistent_context(
                profile, **browser, headless=args.headless, viewport=VIEWPORT,
                reduced_motion="no-preference", service_workers="block",
                args=["--enable-precise-memory-info", "--window-size=1440,1000"])

            def block_http(route):
                remote.append(origin(route.request.url))
                route.abort("blockedbyclient")

            def block_ws(route):
                # No connect_to_server(): the socket is never opened to a server.
                ws.append(origin(route.url))
                route.close(code=1008, reason="blocked by check_performance")

            # Registered before any page navigation.
            ctx.route(re.compile(r"^https?://", re.I), block_http)
            ctx.route_web_socket(re.compile(r"^wss?://", re.I), block_ws)
            ctx.add_init_script(INIT)
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            page.on("request", lambda r: requests.append(r.url.split(":", 1)[0]) or
                    (remote.append(origin(r.url)) if REMOTE.match(r.url) else None))
            page.on("websocket", lambda w: ws.append(origin(w.url)))
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: console_errors.append(m.text[:200]) if m.type == "error" else None)
            cdp = ctx.new_cdp_session(page)
            cdp.send("Performance.enable")

            try:
                # Visits: cold-ish first load, then reloads (OS file cache warm after the first).
                visits, url = [], PAGE.as_uri() + "?explore=1"
                for v in range(max(1, args.visits)):
                    wall = time.perf_counter()
                    page.goto(url, wait_until="commit", timeout=120000) if v == 0 else \
                        page.reload(wait_until="commit", timeout=120000)
                    wait_ready(page)
                    marks = page.evaluate("""() => { const n = performance.getEntriesByType('navigation')[0] || {};
                      return {...window.__perf.marks, domContentLoaded:n.domContentLoadedEventEnd, load:n.loadEventEnd}; }""")
                    visit = {"visit": v + 1, "wall_to_ready_ms": round(1000 * (time.perf_counter() - wall), 1),
                             **{k: (round(x, 1) if isinstance(x, (int, float)) else x) for k, x in marks.items()}}
                    visit["memory"] = memory(page, cdp, profile)
                    visits.append(visit)
                result["visits"] = visits

                info = page.evaluate("""() => {
                  const c = document.createElement('canvas').getContext('webgl2');
                  const d = c && c.getExtension('WEBGL_debug_renderer_info');
                  return {userAgent:navigator.userAgent, devicePixelRatio:devicePixelRatio,
                    innerWidth, innerHeight, reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches,
                    webglRenderer: d ? c.getParameter(d.UNMASKED_RENDERER_WEBGL) : (c ? c.getParameter(c.RENDERER) : null),
                    hardwareConcurrency:navigator.hardwareConcurrency, deviceMemory:navigator.deviceMemory ?? null};
                }""")
                result["settings"] = {"browser": (f"Chromium executable {args.executable_path}" if args.executable_path
                                                  else "installed Chrome, channel=chrome") + ", persistent temp profile",
                                      "headless": args.headless, "viewport": VIEWPORT, "platform": platform.platform(),
                                      "machine": platform.machine(), "python": platform.python_version(), **info}

                # Durations come from the packaged recording (numbers only), not constants.
                camera_ms = page.evaluate("window.recording.frames.map(f => f.ms)")
                last = len(camera_ms) - 1
                overview_s = float(page.get_attribute("#time", "max"))
                assert last > 0 and overview_s > 0, "expected an Overview and several camera frames"
                result["timeline"] = {"overview_seconds": overview_s, "camera_indices": last + 1,
                                      "camera_span_ms": camera_ms[-1] - camera_ms[0]}
                phases = {}
                # Overview: real playback from the start of the opening to 0.00 s at 1x.
                page.select_option("#speed", "1")
                page.fill("#time", "0")
                page.evaluate("window.__perf.longtasks.length = 0")
                phases["overview_playback"] = playback(
                    page, 1000 * overview_s, 1, "overview_playback", failures, overview_s,
                    f"real Play from 0 to {overview_s} s at 1x")
                phases["overview_playback"]["longtasks"] = len(page.evaluate("window.__perf.longtasks"))

                # Overview scrub (seconds, step .01).
                values = [round(overview_s * i / 34, 2) for i in range(35)]
                rows = page.evaluate("v => window.__perf.scrub('#time', v)", values)
                scrub = {"overview_seconds": {"handler_ms": stats([r[0] for r in rows]),
                                              "to_next_raf_ms": stats([r[1] for r in rows]),
                                              "to_following_raf_ms": stats([r[2] for r in rows])}}

                # Trusted drag on the slider; Event Timing durations run to the next paint.
                page.evaluate("window.__perf.events.length = 0")
                box = page.locator("#time").bounding_box()
                y = box["y"] + box["height"] / 2
                page.mouse.move(box["x"] + 4, y); page.mouse.down()
                for i in range(41):
                    page.mouse.move(box["x"] + 4 + (box["width"] - 8) * i / 40, y)
                    page.wait_for_timeout(16)
                page.mouse.up()
                page.wait_for_timeout(300)
                ev = page.evaluate("window.__perf.events")
                scrub["overview_trusted_drag_event_timing"] = {
                    "entries_over_16ms": len(ev),
                    "duration_to_paint_ms": stats([e["duration"] for e in ev]),
                    "processing_ms": stats([e["processing"] for e in ev]),
                    "names": sorted({e["name"] for e in ev})}

                # Into the vehicle (position 1) then the exterior orbit (position 2).
                phases["travel_overview_to_street"] = move(page, 1, "travel_overview_to_street", failures)
                page.wait_for_selector("#layers:visible", timeout=10000)
                assert page.get_attribute("#time", "max") == str(last), "camera slider does not match recording"
                phases["travel_street_to_exterior"] = move(page, 2, "travel_street_to_exterior", failures)
                page.wait_for_selector("#orbit:visible", timeout=10000)

                for state in (True, False):
                    tag = "context_on" if state else "context_off"
                    page.wait_for_selector("#orbit:visible")
                    page.set_checked("#context", state)
                    phases[f"exterior_travel_out_{tag}"] = move(page, 1, f"exterior_travel_out_{tag}", failures)
                    phases[f"exterior_travel_in_{tag}"] = move(page, 2, f"exterior_travel_in_{tag}", failures)
                    page.wait_for_selector("#orbit:visible")
                    s = page.evaluate("""() => { const a = document.querySelector('#angle');
                      return window.__perf.sample(4000, t => window.__perf.setInput(a, (60 * Math.sin(t / 4000 * 2 * Math.PI)).toFixed(1))); }""")
                    phases[f"exterior_orbit_sweep_{tag}"] = frame_report(s, "#angle driven each rAF, +-60 deg over 4 s")
                    page.fill("#angle", "0")
                    page.fill("#time", "0")
                    phases[f"exterior_camera_playback_{tag}"] = playback(
                        page, camera_ms[-1] - camera_ms[0], 1, f"exterior_camera_playback_{tag}", failures, last,
                        f"real Play across {last + 1} camera indices at 1x")
                    rows = page.evaluate("v => window.__perf.scrub('#time', v)",
                                         list(range(last + 1)) + list(range(last - 1, -1, -1)))
                    scrub[f"exterior_camera_index_{tag}"] = {"handler_ms": stats([r[0] for r in rows]),
                                                            "to_next_raf_ms": stats([r[1] for r in rows]),
                                                            "to_following_raf_ms": stats([r[2] for r in rows])}
                page.set_checked("#context", True)
                result["frames"] = phases
                result["scrub"] = scrub

                # Repeated interaction growth within one session.
                series = [memory(page, cdp, profile)]
                for c in range(args.cycles):
                    page.evaluate("v => window.__perf.scrub('#time', v)", list(range(last + 1)))
                    for state in (False, True):
                        page.set_checked("#context", state)
                    page.evaluate("""() => { const a = document.querySelector('#angle');
                      return window.__perf.sample(1000, t => window.__perf.setInput(a, (40 * Math.sin(t / 160)).toFixed(1))); }""")
                    page.fill("#angle", "0")
                    travel(page, 1, f"cycle {c + 1} exterior->street", failures)
                    page.wait_for_selector("#layers:visible")
                    reveal(page, True, f"cycle {c + 1} LiDAR reveal on", failures)
                    reveal(page, False, f"cycle {c + 1} LiDAR reveal off", failures)
                    travel(page, 2, f"cycle {c + 1} street->exterior", failures)
                    page.wait_for_selector("#orbit:visible")
                    simulate(page, f"cycle {c + 1} simulation", failures)
                    series.append(memory(page, cdp, profile))
                result["repeated_interaction"] = {
                    "cycles": args.cycles,
                    "cycle": f"camera scrub 0-{last}, context off/on, 1 s orbit sweep, travel 2->1->2 (skipped), "
                             "LiDAR reveal on/off (each waited to completion), simulation open, shift, reset, return",
                    "js_heap_used_mb": growth(series, "js_heap_used_mb"),
                    "dom_nodes": growth(series, "Nodes"),
                    "js_event_listeners": growth(series, "JSEventListeners"),
                    "process_rss_total_mb": proc_growth(series, ["rss_mb_total"]),
                    "gpu_process_rss_mb": proc_growth(series, ["rss_mb_by_type", "gpu-process"]),
                    "renderer_rss_mb": proc_growth(series, ["rss_mb_by_type", "renderer"]),
                    "gpu_process_footprint_mb": proc_growth(series, ["footprint_mb_by_type", "gpu-process"]),
                    "samples": series}
                result["repeated_visits"] = {
                    "wall_to_ready_ms": [v["wall_to_ready_ms"] for v in visits],
                    "js_heap_used_mb": growth([v["memory"] for v in visits], "js_heap_used_mb"),
                    "process_rss_total_mb": proc_growth([v["memory"] for v in visits], ["rss_mb_total"])}
            except Incomplete as e:
                result["aborted"] = f"stopped after incomplete step: {e}"
            finally:
                ctx.close()
    finally:
        shutil.rmtree(profile, ignore_errors=True)

    mbit = size * 8 / 1e6
    result["network_estimate_not_measured"] = {
        "single_file_mb": round(size / 1e6, 2),
        "transfer_s_at": {f"{r}Mbps": round(mbit / r, 1) for r in (10, 25, 50, 100)},
        "preview_bytes": preview_bytes,
        "preview_transfer_s_at": ({f"{r}Mbps": round(preview_bytes * 8 / 1e6 / r, 2) for r in (10, 25, 50, 100)}
                                  if preview_bytes else None),
        "note": "Pure payload/bandwidth; excludes latency, TLS, compression and server behaviour. "
                "The preview photo is inline near the start of the file and can paint after preview_bytes "
                "arrive; controls (visits[].ready) need the whole file plus local decode. "
                "scripts/check_cold_load.py measures a paced cold load."}
    schemes = {}
    for s in requests:
        schemes[s] = schemes.get(s, 0) + 1
    result["network_check"] = {
        "outgoing_remote_requests": sorted(set(remote)), "websockets": ws,
        "request_schemes_seen": schemes,
        "static_url_references_in_html": refs,
        "passed": not remote and not ws}
    result["failures"] = failures
    result["page_errors"] = errors
    result["console_errors"] = console_errors[:20]
    result["caveats"] = [
        "Local file:// timing: visits[].ready is performance.now() when #go first enabled (all frames decoded, "
        "renderers built); it includes local disk read and parse, not network transfer. Visit 1 may already be "
        "served from the OS file cache.",
        "visits[].preview is the Element Timing render time of the streamed preview photo (first meaningful "
        "image); it precedes ready, when controls enable. lcp usually matches the preview.",
        "motion_detail reports frames drawn with the adaptive point subset (fraction of each cloud). It engages "
        "only after full-detail motion frames are measured slow, so it varies by GPU; full detail returns at rest.",
        "rAF intervals reflect main-thread frame cadence, not confirmed display presentation; GPU execution is "
        "asynchronous, so sync_handler_ms counts JS + WebGL command submission only.",
        "Scrub to_next_raf_ms approximates input->frame start; to_following_raf_ms is a later bound that the "
        "painted frame was submitted. Event Timing durations (trusted drag) include paint but are rounded to 8 ms "
        "and only entries >=16 ms are recorded.",
        "js_heap_* is V8 heap from CDP after forced GC. Process RSS (ps) is an estimate over this run's browser "
        "processes; summing RSS double-counts shared pages (notably on Linux). On Apple Silicon GPU memory is "
        "unified and may be only partly attributed to gpu-process RSS; footprint, when present, is macOS "
        "phys_footprint and closer to GPU-backed totals. Neither is decoded texture memory alone. A memory value "
        "that could not be read is reported as an error, never as 0.",
        "Playback and travel limits are safety ceilings; expected playback time is derived from the recording "
        "and actual elapsed_ms is measured. Incomplete playback, travel or reveal is listed under failures.",
        "Page HTTP(S) requests and WebSockets are aborted by Playwright routes before dispatch and reported by "
        "origin only. Browser-internal traffic (not issued by the page) is outside Playwright routing.",
        "Headless or a busy desktop changes GPU path and vsync; compare runs only under the same settings. "
        "Safari is not measured by this script.",
        "Automation adds CDP overhead; treat single-run numbers as estimates, and repeat for variance."]

    text = json.dumps(result, indent=2)
    print(text)
    if args.out:
        Path(args.out).write_text(text + "\n")
    sys.exit(0 if result["network_check"]["passed"] and not errors and not failures else 1)


if __name__ == "__main__":
    main()
