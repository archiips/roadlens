"""Check reduced point detail during busy movement and full detail restored at rest.

Opens the packaged viewer with ?motion-detail=low, which forces the stable point
subset that slow GPUs select automatically, and compares canvas pixels at one
exterior pose: a busy frame must keep the street visible and spread across the
frame, and the settled frame must match full detail, also after a context
toggle. Busy redraws must not rewrite unchanged overlay text or ARIA state
(orbit at a fixed pose, and overview playback), which would force software
relayout and repaint every frame. The free camera must reduce while a movement
key is held and restore after release. ?motion-detail=full must never reduce.
Adaptive engagement and fresh-page warm-up are reported only, because they
depend on the GPU (fast GPUs keep full detail).

    python3 scripts/check_motion_detail.py [--page PATH] [--executable-path /usr/bin/chromium]
"""
import argparse
import base64
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

PAGE = Path(__file__).resolve().parents[1] / "camera-study/scene/RoadLens.html"
# Re-dispatch the current orbit angle every frame: busy redraws at an unchanged pose.
HOLD = """ms => { const a = document.querySelector('#angle'), v = a.value, end = performance.now() + ms;
  (function f() { a.value = v; a.dispatchEvent(new Event('input', {bubbles: true}));
    if (performance.now() < end) requestAnimationFrame(f); })(); }"""
RECORD = """ms => new Promise(done => { const seen = new Set(), end = performance.now() + ms;
  (function f() { seen.add(document.querySelector('canvas').dataset.detail);
    performance.now() < end ? requestAnimationFrame(f) : done([...seen]); })(); })"""
# Count text and ARIA/data mutations on overlay elements for `ms` (style moves are allowed).
WATCH = """([selectors, ms]) => new Promise(done => { let n = 0; const o = new MutationObserver(l => n += l.length);
  for (const s of selectors) o.observe(document.querySelector(s), {childList: true, characterData: true, subtree: true,
    attributes: true, attributeFilter: ['aria-pressed', 'aria-label', 'data-blocked', 'data-unknown']});
  setTimeout(() => { o.disconnect(); done(n); }, ms); })"""
OVERLAYS = ["#source", "#caption", "#note", "h1", "#target", "#orbit"]
# Compare screenshots in a 2D canvas (no image libraries needed).
COMPARE = """async ([a, b]) => {
  const load = async s => { const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    return g.getImageData(0, 0, bmp.width, bmp.height); };
  const [x, y] = [await load(a), await load(b)], w = x.width, h = x.height, cols = 8, rows = 5;
  const lit = d => d[0] > 110 || d[1] > 110 || d[2] > 110;
  let litA = 0, litB = 0, diff = 0; const cellA = new Array(cols * rows).fill(0), cellB = cellA.slice();
  for (let i = 0; i < w * h; i++) {
    const p = i * 4, A = x.data.subarray(p, p + 3), B = y.data.subarray(p, p + 3);
    const cell = Math.min(rows - 1, Math.floor((i / w | 0) * rows / h)) * cols + Math.min(cols - 1, Math.floor((i % w) * cols / w));
    if (lit(A)) { litA++; cellA[cell]++; }
    if (lit(B)) { litB++; cellB[cell]++; }
    if (Math.abs(A[0] - B[0]) > 24 || Math.abs(A[1] - B[1]) > 24 || Math.abs(A[2] - B[2]) > 24) diff++;
  }
  const busy = cellA.map((n, i) => [n, cellB[i]]).filter(([n]) => n > w * h / cols / rows * .02);
  return {litA, litB, diff: diff / (w * h), cells: busy.length, covered: busy.filter(([, m]) => m > 0).length};
}"""


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--page", default=str(PAGE), help="packaged HTML (default: the real package)")
    ap.add_argument("--executable-path")
    args = ap.parse_args()
    url = Path(args.page).resolve().as_uri()
    launch = ({"executable_path": args.executable_path, "args": ["--use-gl=angle", "--use-angle=swiftshader"]}
              if args.executable_path else {"channel": "chrome", "headless": False})
    failures, report = [], {}

    def check(ok, message):
        if not ok:
            failures.append(message)
        return ok

    with sync_playwright() as pw:
        browser = pw.chromium.launch(**launch)

        def exterior(query):
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(url + (query + "&" if query else "?") + "explore=1")
            page.wait_for_selector("#go:enabled", timeout=120000)
            for shown in ("#layers", "#orbit"):
                page.click("#go")
                page.click("#skip")
                page.wait_for_selector(shown + ":visible")
            page.wait_for_function("document.querySelector('canvas').dataset.detail === '1'", timeout=5000)
            return page, errors

        def detail(page):
            return page.get_attribute("canvas", "data-detail")

        def shot(page):
            return base64.b64encode(page.screenshot(type="png")).decode()

        page, errors = exterior("?motion-detail=low")
        compare = browser.new_page()
        full = shot(page)
        pins = [page.locator(s).bounding_box() for s in ("#origin", "#target")]
        page.evaluate(HOLD, 3000)
        page.wait_for_function("document.querySelector('canvas').dataset.detail !== '1'", timeout=3000)
        level = detail(page)
        busy = shot(page)
        check(level == detail(page) and float(level) < 1, f"busy frame not reduced ({level})")
        check([page.locator(s).bounding_box() for s in ("#origin", "#target")] == pins,
              "camera marker or crossing label moved during a busy redraw at the same pose")
        writes = page.evaluate(WATCH, [OVERLAYS, 800])
        report["orbit_overlay_mutations_while_busy"] = writes
        check(writes == 0, f"busy orbit redraws rewrote unchanged overlay text/ARIA ({writes} mutations)")
        page.wait_for_function("document.querySelector('canvas').dataset.detail === '1'", timeout=6000)
        settled = shot(page)
        reduced = compare.evaluate(COMPARE, [full, busy])
        restored = compare.evaluate(COMPARE, [full, settled])
        report["orbit"] = {"busy_detail": level, "reduced_vs_full": reduced, "restored_vs_full": restored}
        check(reduced["diff"] > 0.002 and reduced["litB"] < reduced["litA"], "busy frame shows no reduced detail")
        check(reduced["litB"] > 0.25 * reduced["litA"], "busy frame lost most of the visible street")
        check(reduced["cells"] and reduced["covered"] >= 0.9 * reduced["cells"],
              "reduced points do not cover the busy regions of the frame")
        check(restored["diff"] < 0.001, f"settled frame differs from full detail ({restored['diff']:.4f})")

        # Context toggles stay exact after reduced frames.
        page.uncheck("#context")
        check("single sweep" in page.inner_text("#source").lower(), "context off not reported")
        page.check("#context")
        toggled = compare.evaluate(COMPARE, [full, shot(page)])
        report["context_toggle_vs_full"] = toggled
        check(detail(page) == "1" and toggled["diff"] < 0.001, "context toggle after reduced frames is not exact")

        # Free camera: reduced while a key is held, full detail after release.
        page.click("#fly")
        before = page.locator("#target").bounding_box()
        page.keyboard.down("w")
        held = page.evaluate(RECORD, 500)
        page.keyboard.up("w")
        page.wait_for_function("document.querySelector('canvas').dataset.detail === '1'", timeout=6000)
        after = page.locator("#target").bounding_box()
        report["free_camera"] = {"held_levels": held, "target_dx": round(after["x"] - before["x"], 2)}
        check(any(v != "1" for v in held), "free camera did not reduce while W was held")
        check(abs(after["x"] - before["x"]) > 5, "free camera did not move")
        page.keyboard.press("Escape")
        check(page.get_attribute("#fly", "aria-pressed") == "false", "Escape did not reset the free camera")
        check(not errors, f"page errors: {errors}")
        page.close()

        # ?motion-detail=full keeps full detail while busy.
        page, errors = exterior("?motion-detail=full")
        page.evaluate(HOLD, 1200)
        levels = page.evaluate(RECORD, 1000)
        report["full_override_levels"] = levels
        check(levels == ["1"], f"motion-detail=full reduced detail: {levels}")
        check(not errors, f"page errors: {errors}")
        page.close()

        # Overview playback on a fresh page: no overlay rewrites while the tour runs.
        # Frames before the first reduced frame are reported (GPU dependent).
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url + "?explore=1")
        page.wait_for_selector("#go:enabled", timeout=120000)
        page.fill("#time", "0")
        page.click("#play")
        warm = page.evaluate("""() => new Promise(done => { let frames = 0, last = 0; const slow = [], t0 = performance.now();
          (function f(t) { if (last) slow.push(Math.round(t - last)); last = t; frames++;
            if (document.querySelector('canvas').dataset.detail !== '1' || t - t0 > 2000) done({frames, intervals: slow});
            else requestAnimationFrame(f); })(); })""")
        writes = page.evaluate(WATCH, [["#source", "#caption", "#note", "h1"], 1500])
        page.click("#play")
        report["overview_playback"] = {"overlay_mutations": writes, "frames_before_reduction": warm["frames"],
                                       "warmup_intervals_ms": warm["intervals"]}
        check(writes == 0, f"overview playback rewrote unchanged overlay text ({writes} mutations)")
        check(not errors, f"page errors: {errors}")
        page.close()

        # Adaptive default: informational (depends on this GPU).
        page, errors = exterior("")
        page.evaluate(HOLD, 2500)
        levels = page.evaluate(RECORD, 2200)
        page.wait_for_function("document.querySelector('canvas').dataset.detail === '1'", timeout=6000)
        report["adaptive_levels_while_busy"] = sorted(levels)
        check(not errors, f"page errors: {errors}")
        browser.close()

    report["failures"] = failures
    print(json.dumps(report, indent=2))
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
