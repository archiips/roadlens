"""Check the descriptive replay shown when WebGL 2 is unavailable.

Opens the packaged RoadLens.html over file:// (or --page), disables WebGL with an
init script and checks the fallback at 1440x900 and 390x844, with and without
reduced motion: recorded photos, keyboard seeking, the simulation dialog and
return, and the junction forecast reveal. Also checks that a browser with WebGL 2
still gets the interactive viewer. HTTP(S) and WebSocket attempts are aborted
before dispatch and fail the check.

    python3 scripts/check_fallback.py [--page PATH] [--headless]
        [--executable-path /usr/bin/chromium] [--browser-arg=--use-gl=angle ...]
        [--screenshots DIR]

The default browser is installed Google Chrome (channel=chrome), headed like the
other checks. Exit status 1 lists every failed expectation.
"""
import argparse
import json
import re
import sys
from pathlib import Path
from playwright.sync_api import TimeoutError as PlaywrightTimeout, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PAGE = ROOT / "camera-study/scene/RoadLens.html"
NO_WEBGL = r"""
(() => {
  const block = proto => {
    if (!proto) return;
    const original = proto.getContext;
    proto.getContext = function (type, ...rest) {
      return /webgl/i.test(String(type)) ? null : original.call(this, type, ...rest);
    };
  };
  block(window.HTMLCanvasElement && HTMLCanvasElement.prototype);
  block(window.OffscreenCanvas && OffscreenCanvas.prototype);
})();
"""
FRAME = """() => { const s = document.querySelector('main.fallback input[type=range]');
  const i = Number(s.value), f = window.recording.frames[i], img = document.querySelector('main.fallback img');
  return {index: i, max: Number(s.max), valuetext: s.getAttribute('aria-valuetext'),
          seconds: (f.ms / 1000).toFixed(2) + ' s', truck: !!f.truck,
          packagedPhoto: img.src === 'data:image/jpeg;base64,' + f.photo,
          decoded: img.complete && img.naturalWidth > 0}; }"""


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--page", default=str(PAGE), help="packaged HTML to open (default: the real package)")
    ap.add_argument("--headless", action="store_true")
    ap.add_argument("--executable-path", help="launch this Chromium/Chrome binary instead of channel=chrome")
    ap.add_argument("--browser-arg", action="append", default=[], help="extra browser flag (repeatable)")
    ap.add_argument("--screenshots", help="write screenshots to this directory (none by default)")
    args = ap.parse_args()
    page_path = Path(args.page).resolve()
    if not page_path.is_file():
        sys.exit(f"missing {page_path}")
    if args.executable_path and not Path(args.executable_path).is_file():
        sys.exit(f"missing browser executable {args.executable_path}")
    shots = Path(args.screenshots) if args.screenshots else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    browser_kind = {"executable_path": args.executable_path} if args.executable_path else {"channel": "chrome"}

    failures, results, remote = [], {}, []

    def check(ok, message):
        if not ok:
            failures.append(message)
        return ok

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=args.headless, args=args.browser_arg, **browser_kind)

        def context(viewport, motion, webgl, perturb=False):
            ctx = browser.new_context(viewport=viewport, reduced_motion=motion, service_workers="block")

            def block_http(route):
                remote.append(route.request.url.split("?", 1)[0].split("#", 1)[0][:60])
                route.abort("blockedbyclient")

            def block_ws(route):
                remote.append(route.url.split("?", 1)[0][:60])
                route.close()

            ctx.route(re.compile(r"^https?://", re.I), block_http)
            ctx.route_web_socket(re.compile(r"^wss?://", re.I), block_ws)
            if not webgl:
                ctx.add_init_script(NO_WEBGL)
            if perturb:
                ctx.add_init_script("""Object.defineProperty(window, "recording", {
                  set(clip) {
                    for(const row of clip.futures.junction.observed)row.view[0]+=1000;
                    this.testClip=clip;
                  },
                  get(){return this.testClip}
                })""")
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)[:200]))
            page.on("console", lambda m: errors.append(m.text[:200]) if m.type == "error" else None)
            return ctx, page, errors

        # WebGL 2 available: the interactive viewer must still start, not the fallback.
        ctx, page, errors = context({"width": 1440, "height": 900}, "no-preference", True)
        page.goto(page_path.as_uri(), wait_until="commit", timeout=120000)
        has_webgl = page.evaluate("!!document.createElement('canvas').getContext('webgl2')")
        page.wait_for_function("document.querySelector('main.fallback') || "
                               "(document.querySelector('#go') && !document.querySelector('#go').disabled)",
                               timeout=120000)
        fallback = page.locator("main.fallback").count() == 1
        results["webgl_available"] = {"webgl2": has_webgl, "fallback_shown": fallback}
        check(fallback != has_webgl, f"WebGL2={has_webgl} but fallback_shown={fallback}")
        check(not errors, f"webgl run errors: {errors}")
        ctx.close()

        for viewport in ({"width": 1440, "height": 900}, {"width": 390, "height": 844}):
            for motion in ("no-preference", "reduce"):
                tag = f"{viewport['width']}x{viewport['height']}-{motion}"
                fail_count = len(failures)
                ctx, page, errors = context(viewport, motion, False)
                note = lambda m: f"{tag}: {m}"
                page.goto(page_path.as_uri(), wait_until="commit", timeout=120000)
                try:
                    page.wait_for_selector("main.fallback", timeout=120000)
                    page.wait_for_function("document.querySelector('main.fallback img')?.complete")
                except PlaywrightTimeout:
                    check(False, note("fallback did not appear without WebGL (is startFallback packaged?)"))
                    check(not errors, note(f"page/console errors: {errors}"))
                    results[tag] = {"passed": False}
                    ctx.close()
                    continue
                check(page.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches") == (motion == "reduce"),
                      note("reduced-motion emulation not applied"))
                check(page.evaluate("!document.createElement('canvas').getContext('webgl2')"),
                      note("WebGL was not disabled"))

                # Structure: only <main> replaced, dialog intact and closed.
                dialog = page.evaluate("""() => { const d = document.querySelector('dialog#simulation');
                  return d && {open: d.open, inMain: !!d.closest('main'),
                    parts: ['#plan','#shift','#return','#resetShift','#beforeMask','#afterMask']
                      .every(s => d.querySelector(s))}; }""")
                check(dialog and not dialog["open"] and not dialog["inMain"] and dialog["parts"],
                      note(f"simulation dialog not intact: {dialog}"))
                check(page.locator("main #go, main canvas").count() == 0, note("viewer controls left in <main>"))
                check(page.locator("main h1").is_visible(), note("heading not visible"))
                check(page.evaluate("document.documentElement.scrollWidth <= innerWidth"),
                      note("horizontal overflow"))
                box = page.locator("main.fallback img").bounding_box()
                check(box and box["x"] >= 0 and box["x"] + box["width"] <= viewport["width"] + 1,
                      note("photo wider than the window"))
                start = page.evaluate(FRAME)
                check(start["packagedPhoto"] and start["decoded"], note("photo is not the decoded packaged frame"))
                check(start["index"] == page.evaluate("window.recording.start"), note("did not open at recording.start"))
                check(start["seconds"] in start["valuetext"], note("slider time text does not match frame"))
                check(page.get_by_text("Unknown", exact=True).count() == 1 and
                      page.get_by_text("Annotated", exact=True).count() == 1 and
                      page.get_by_text("Hidden", exact=True).count() == 1,
                      note("annotated/hidden/unknown explanation missing"))

                # Keyboard: Tab order reaches every control, with a visible focus ring.
                page.evaluate("document.activeElement?.blur()")
                reached = []
                for _ in range(14):
                    page.keyboard.press("Tab")
                    reached.append(page.evaluate("""() => { const e = document.activeElement;
                      return {name: e === document.body ? '<body>' :
                                (e.getAttribute('aria-label') || e.textContent || e.type || '').trim().slice(0, 30),
                              outline: getComputedStyle(e).outlineStyle}; }"""))
                names = [r["name"] for r in reached]
                for wanted in ("← Previous", "Recorded frame", "Move the truck ↗", "Reveal recording"):
                    check(wanted in names, note(f"Tab never reached {wanted!r}"))
                check(all(r["outline"] != "none" for r in reached if r["name"] in
                          ("Recorded frame", "Move the truck ↗", "Reveal recording")), note("focus ring missing"))

                # Keyboard seeking on the frame slider.
                slider = page.locator("main.fallback input[type=range]")
                slider.focus()
                page.keyboard.press("ArrowLeft")
                f = page.evaluate(FRAME)
                check(f["index"] == start["index"] - 1 and f["packagedPhoto"] and f["seconds"] in f["valuetext"],
                      note("ArrowLeft did not show the previous packaged frame"))
                page.keyboard.press("Home")
                f = page.evaluate(FRAME)
                check(f["index"] == 0 and page.get_by_role("button", name="← Previous").is_disabled(),
                      note("Home did not reach the first frame"))
                page.keyboard.press("End")
                f = page.evaluate(FRAME)
                check(f["index"] == f["max"] and page.get_by_role("button", name="Next →").is_disabled(),
                      note("End did not reach the last frame"))
                page.get_by_role("button", name="← Previous").focus()
                page.keyboard.press("Enter")
                check(page.evaluate(FRAME)["index"] == f["max"] - 1, note("Previous button did not step back"))
                for _ in range(f["max"] - 1 - start["index"]):
                    page.keyboard.press("Enter")
                f = page.evaluate(FRAME)
                check(f["index"] == start["index"] and f["packagedPhoto"], note("could not step back to start"))
                if shots:
                    page.screenshot(path=str(shots / f"fallback-{tag}.png"), full_page=True)

                # Simulation from the current frame, then return (Escape and Back button).
                sim = page.get_by_role("button", name="Move the truck ↗")
                check(sim.is_enabled() == f["truck"], note("simulation button state does not match truck annotation"))
                if f["truck"]:
                    for how in ("Escape", "#return"):
                        sim.focus()
                        page.keyboard.press("Enter")
                        opened = page.evaluate("document.querySelector('#simulation').open")
                        frozen = page.evaluate("document.querySelector('#frozen').textContent") if opened else ""
                        check(opened and f["seconds"] in frozen, note(f"simulation did not open at this frame ({how})"))
                        if opened and shots and how == "Escape":
                            page.screenshot(path=str(shots / f"simulation-{tag}.png"))
                        if how == "Escape":
                            page.keyboard.press("Escape")
                        else:
                            page.locator("#return").focus()
                            page.keyboard.press("Enter")
                        back = page.evaluate("""() => ({open: document.querySelector('#simulation').open,
                          focus: (document.activeElement.textContent || '').trim()})""")
                        check(not back["open"], note(f"simulation did not close via {how}"))
                        check(back["focus"] == "Move the truck ↗", note(f"focus not returned after {how}: {back}"))
                        check(page.evaluate(FRAME)["index"] == f["index"], note(f"frame changed after {how}"))

                # Junction forecast: recorded outcome hidden until an explicit reveal.
                reveal = page.get_by_role("button", name="Reveal recording")
                expected = page.evaluate("""() => { const j = window.recording.futures.junction;
                  const rows = j.observed.filter(r => r.seconds <= j.forecast.horizon + 1e-6);
                  return {error: rows.at(-1).error.toFixed(2), horizon: String(j.forecast.horizon)}; }""")
                status = page.locator("main.fallback [role=status]")
                check(reveal.get_attribute("aria-expanded") == "false" and status.inner_text() == "",
                      note("recorded outcome shown before reveal"))
                check(page.evaluate("[...document.querySelectorAll('main.fallback svg g')].every(g => "
                                    "getComputedStyle(g).visibility === 'hidden')"),
                      note("recorded path drawn before reveal"))
                check(f"for {expected['horizon']} s" in page.inner_text("main.fallback"), note("forecast horizon missing"))
                reveal.focus()
                page.keyboard.press("Space")
                text = status.inner_text()
                check(page.get_by_role("button", name="Hide recording").get_attribute("aria-expanded") == "true",
                      note("reveal not reported as expanded"))
                check(expected["error"] + " m" in text and "Recorded outcome" in text,
                      note("revealed text does not match packaged forecast error"))
                check(page.evaluate("[...document.querySelectorAll('main.fallback svg g')].some(g => "
                                    "getComputedStyle(g).visibility === 'visible')"),
                      note("recorded path not drawn after reveal"))
                if shots:
                    page.screenshot(path=str(shots / f"forecast-{tag}.png"), full_page=True)
                page.get_by_role("button", name="Hide recording").press("Enter")
                check(status.inner_text() == "", note("hide did not conceal the outcome"))

                check(page.evaluate("document.getAnimations().length") == 0, note("unexpected running animations"))
                check(not errors, note(f"page/console errors: {errors}"))
                results[tag] = {"passed": len(failures) == fail_count, "start_frame": start["index"],
                                "frames": start["max"] + 1, "tab_stops": names}
                ctx.close()
        # The unrevealed graphic must not hint at the turn through its bounds.
        plots = []
        for perturb in (False, True):
            ctx, page, errors = context({"width":1440, "height":900}, "reduce", False, perturb)
            page.goto(page_path.as_uri())
            plot = page.locator("main.fallback .fb-plan")
            if plot.count():
                plots.append(plot.screenshot())
            check(not errors, "forecast perturbation produced errors")
            ctx.close()
        check(len(plots) == 2 and plots[0] == plots[1], "held-out positions changed the hidden forecast view")
        browser.close()

    results["remote_attempts_blocked"] = len(remote)
    check(not remote, "remote HTTP(S)/WebSocket attempts were made")
    results["failures"] = failures
    print(json.dumps(results, indent=2, ensure_ascii=False))
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
