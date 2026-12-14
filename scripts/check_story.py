"""Regression for the guided RoadLens visit (photo -> exterior -> back).

Checks, on desktop (1440x900) and mobile (390x844, touch):
  * the visit opens on the calibrated photograph at the recorded frame;
  * the move to the exterior is one continuous, eased camera path with no
    dark gap (middle-band luminance of every sampled frame stays close to the
    photograph and the arrival shot) and no visual jump between samples;
  * the truck stays on screen and moves smoothly throughout the move;
  * the recording clock and photo crop never change;
  * labels stay short and free of technical jargon;
  * skip, return, Explore hand-off, keyboard focus and reduced motion.

    python3 scripts/check_story.py [--page FILE] [--executable-path CHROMIUM]

The page must already be packaged (scripts/package_viewer.py). Network access
is blocked; the check only reads the local file.
"""
import argparse
import base64
import json
import re
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

PAGE = Path(__file__).resolve().parents[1] / "camera-study/scene/RoadLens.html"
VIEWS = {"desktop": dict(viewport={"width": 1440, "height": 900}),
         "mobile": dict(viewport={"width": 390, "height": 844}, is_mobile=True,
                        has_touch=True, device_scale_factor=2)}
JARGON = re.compile(r"lidar|sweep|\brays?\b|av2|reconstruct|box estimate|truck box|"
                    r"visibility estimate|point cloud|frame \d|calibrat|\bsec\b|\d+\.\d+\s*s\b", re.I)
SHOTS = 8              # screenshots during one move
DARK_RATIO = .55       # in-flight luminance must stay above this share of the ends
JUMP = .6              # coarse guard: mean pixel change per second between screenshots
FADE = 2.5             # max photograph opacity change per second (a cut is ~1 per frame)
STEP_PX = .2           # max truck step per sampled frame, as a share of the short side

# Samples every animation frame of the move without touching the DOM.
SAMPLER = """() => { window.__story = []; const c = document.querySelector('canvas'),
  plate = document.querySelector('#plate'), pos = document.querySelector('#position');
  (function tick(t){ window.__story.push({t, pos:Number(pos.value),
    plate:Number(getComputedStyle(plate).opacity), truck:c.truckAt && [...c.truckAt]});
    if (!window.__stopStory) requestAnimationFrame(tick); })(performance.now()); }"""
STATS = """async shots => { const size = [48, 32], out = [];
  let prev = null;
  for (const src of shots) {
    const img = new Image(); img.src = 'data:image/jpeg;base64,' + src; await img.decode();
    const c = new OffscreenCanvas(...size), g = c.getContext('2d');
    // middle band only: skip header and the caption block.
    g.drawImage(img, 0, img.height * .12, img.width, img.height * .46, 0, 0, ...size);
    const d = g.getImageData(0, 0, ...size).data, lum = [];
    for (let i = 0; i < d.length; i += 4) lum.push((.2126*d[i] + .7152*d[i+1] + .0722*d[i+2]) / 255);
    const mean = lum.reduce((a, b) => a + b) / lum.length;
    const change = prev ? lum.reduce((a, v, i) => a + Math.abs(v - prev[i]), 0) / lum.length : 0;
    out.push({mean, change}); prev = lum;
  }
  return out; }"""


class Failure(AssertionError):
    pass


def check(ok, message):
    if not ok:
        raise Failure(message)


def labels(page):
    text = page.evaluate("""() => ['#sceneLabel', '#sceneTitle', '#sceneCopy', '#storyNext', '#explore']
      .map(s => document.querySelector(s).textContent.trim())""")
    visible = page.evaluate("""() => [...document.querySelectorAll('main *')]
      .filter(e => e.checkVisibility?.() && !e.closest('dialog') && !e.children.length)
      .map(e => e.textContent.trim()).filter(Boolean).join(' | ')""")
    jargon = JARGON.search(visible)
    check(not jargon, f"technical wording on screen: {jargon and jargon.group(0)!r}")
    words = [len(re.findall(r"[^\W\d_][\w’']*", t)) for t in text]
    check(words[2] <= 26, f"caption too long ({words[2]} words): {text[2]!r}")
    check(words[1] <= 4 and words[0] <= 5, f"title or label too long: {text[:2]!r}")
    return text


def focused(page, selector):
    check(page.evaluate("s => document.activeElement === document.querySelector(s)", selector),
          f"{selector} should have focus")


def photo(page):
    return page.evaluate("""() => { const p = document.querySelector('#plate');
      return {opacity: Number(getComputedStyle(p).opacity), crop: p.style.objectPosition, src: p.currentSrc.length}; }""")


def open_visit(page, reduced=False):
    page.emulate_media(reduced_motion="reduce" if reduced else "no-preference")
    page.goto(PAGE.as_uri())
    page.wait_for_selector("#storyNext:enabled", timeout=60000)
    page.wait_for_timeout(400)
    check(page.evaluate("document.querySelector('main').classList.contains('guided')"), "visit is not guided")
    check(page.input_value("#position") == "1", "visit should open on the photograph")
    start = photo(page)
    check(start["opacity"] > .99, "photograph should be fully visible at the start")
    return page.input_value("#time"), start


def shoot(page):
    t = page.evaluate("performance.now()")
    return t, base64.b64encode(page.screenshot(type="jpeg", quality=60)).decode()


def follow(page, to, size):
    """Run one guided move, sampling frames; returns samples and screenshots."""
    page.evaluate("window.__stopStory = false")
    page.evaluate(SAMPLER)
    shots = [shoot(page)]
    if size == "mobile":
        page.tap("#storyNext")
    else:
        page.click("#storyNext")
    check(page.evaluate("document.querySelector('main').classList.contains('travelling')"), "move did not start")
    labels(page)
    for _ in range(60):
        page.wait_for_timeout(350)
        if len(shots) <= SHOTS:
            shots.append(shoot(page))
        if not page.evaluate("document.querySelector('main').classList.contains('travelling')"):
            break
    else:
        raise Failure("move did not finish within ~20 s")
    page.wait_for_timeout(600)
    shots.append(shoot(page))
    page.evaluate("window.__stopStory = true")
    check(page.input_value("#position") == str(to), f"move should end at {to}")
    return page.evaluate("window.__story"), shots


def assess(page, samples, shots, size, outward):
    view = VIEWS[size]["viewport"]
    stats = page.evaluate(STATS, [b for _, b in shots])
    times = [t for t, _ in shots]
    for s, a, b in zip(stats[1:], times, times[1:]):
        s["change"] /= max(.001, (b - a) / 1000)
    ends = min(stats[0]["mean"], stats[-1]["mean"])
    darkest = min(s["mean"] for s in stats)
    series = " ".join(f"{s['mean']:.2f}/{s['change']:.2f}" for s in stats)
    check(darkest >= DARK_RATIO * ends, f"dark gap: darkest frame {darkest:.3f} vs ends {ends:.3f} [{series}]")
    jump = max(s["change"] for s in stats[1:])
    check(jump <= JUMP, f"visual jump {jump:.3f}/s between samples [{series}]")
    # Opacity change per second over windows of at least a quarter second.
    fade, j = 0, 0
    for i, a in enumerate(samples):
        j = max(j, i + 1)
        while j < len(samples) and samples[j]["t"] - a["t"] < 250:
            j += 1
        if j < len(samples):
            b = samples[j]
            fade = max(fade, abs(b["plate"] - a["plate"]) / ((b["t"] - a["t"]) / 1000))
    check(fade <= FADE, f"photograph cuts instead of dissolving ({fade:.1f}/s)")
    pos = [s["pos"] for s in samples]
    moving = [s for s in samples if 1 < s["pos"] < 2]
    check(len(moving) >= 5, "too few in-flight frames sampled")
    steps = [b - a for a, b in zip(pos, pos[1:])]
    check(all(d >= -1e-6 for d in steps) if outward else all(d <= 1e-6 for d in steps),
          "camera path reverses direction")
    # The photograph must still be on screen when the camera starts to move
    # (dissolve overlaps the move, no blank moment between them).
    first = next(s for s in samples if s["pos"] > 1.001) if outward else next(s for s in reversed(samples) if s["pos"] > 1.001)
    check(first["plate"] < .98, "camera moved before the measured street appeared")
    trucks = [s["truck"] for s in moving if s["truck"]]
    check(len(trucks) == len(moving), "truck position not reported during the guided move")
    margin = 8
    check(all(-margin <= x <= view["width"] + margin and -margin <= y <= view["height"] + margin for x, y in trucks),
          "truck leaves the frame during the move")
    limit = STEP_PX * min(view.values())
    step = max((abs(b[0] - a[0]) + abs(b[1] - a[1]) for a, b in zip(trucks, trucks[1:])), default=0)
    check(step <= limit, f"truck jumps {step:.0f}px between frames")
    return {"frames": len(samples), "darkest": round(darkest / ends, 2), "max_change_per_s": round(jump, 3),
            "photo_fade_per_s": round(fade, 2),
            "truck_step_px": round(step), "luminance": [round(s["mean"], 3) for s in stats]}


def story(browser, size):
    ctx = browser.new_context(**VIEWS[size])
    ctx.route(re.compile(r"^https?://"), lambda route: route.abort())
    ctx.route_web_socket(re.compile(".*"), lambda ws: None)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    report = {}
    try:
        frame, start = open_visit(page)
        labels(page)
        samples, shots = follow(page, 2, size)
        report["outward"] = assess(page, samples, shots, size, True)
        check(page.get_attribute("#orbit", "data-blocked") == "323", "blocked-ray count changed")
        check(page.is_visible("#simulate"), "truck control should appear on arrival")
        focused(page, "#simulate")
        check(photo(page)["opacity"] < .01, "photograph should be gone outside")
        check(page.input_value("#time") == frame, "recording frame changed on the way out")
        labels(page)
        samples, shots = follow(page, 1, size)
        report["return"] = assess(page, samples, shots, size, False)
        back = photo(page)
        check(back["opacity"] > .99 and back["crop"] == start["crop"] and back["src"] == start["src"],
              "photograph not restored exactly")
        check(page.input_value("#time") == frame, "recording frame changed on return")

        # Skip mid-move, by keyboard on desktop.
        if size == "desktop":
            page.focus("#storyNext")
            page.keyboard.press("Enter")
            page.wait_for_function("Number(document.querySelector('#position').value) > 1.02")
            page.keyboard.press("Enter")
        else:
            page.tap("#storyNext")
            page.wait_for_function("Number(document.querySelector('#position').value) > 1.02")
            page.tap("#storyNext")
        check(page.input_value("#position") == "2", "skip should land outside")
        check(not page.evaluate("document.querySelector('main').classList.contains('travelling')"), "skip left the move running")
        check(page.inner_text("#sceneTitle") == "The blind spot", "skip should show the arrival chapter")
        check(photo(page)["opacity"] < .01, "photograph left over after skip")

        # Return, then hand off to Explore mid-move.
        page.click("#storyNext")
        page.wait_for_function("Number(document.querySelector('#position').value) < 1.97")
        page.click("#explore")
        check(page.input_value("#position") == "1", "Explore should finish the move it interrupted")
        check(page.is_visible("#play") and page.is_hidden("#journey"), "Explore controls missing")
        check(page.evaluate("document.querySelector('canvas').truckAt === null"), "guided framing kept in Explore")
        check(photo(page)["crop"] == start["crop"] and page.input_value("#time") == frame, "Explore changed the frame")

        # Reduced motion: no camera flight, direct cut, same frame.
        frame, _ = open_visit(page, reduced=True)
        page.evaluate(SAMPLER)
        page.click("#storyNext")
        page.wait_for_timeout(400)
        page.evaluate("window.__stopStory = true")
        inflight = [s for s in page.evaluate("window.__story") if 1 < s["pos"] < 2]
        check(not inflight and page.input_value("#position") == "2", "reduced motion should not animate the camera")
        check(page.input_value("#time") == frame, "reduced motion changed the frame")
        check(page.evaluate("getComputedStyle(document.querySelector('#chapter')).animationName") == "none",
              "reduced motion should not animate captions")
        page.click("#storyNext")
        check(page.input_value("#position") == "1" and photo(page)["opacity"] > .99, "reduced-motion return failed")
        check(not errors, f"page errors: {errors}")
        return report
    finally:
        ctx.close()


def main():
    global PAGE
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--page", type=Path, default=PAGE)
    parser.add_argument("--executable-path", help="Chromium binary (default: Playwright's Chrome)")
    parser.add_argument("--only", choices=sorted(VIEWS))
    args = parser.parse_args()
    PAGE = args.page.resolve()
    launch = ({"executable_path": args.executable_path, "args": ["--use-gl=angle", "--use-angle=swiftshader"]}
              if args.executable_path else {"channel": "chrome", "headless": False})
    failed = False
    with sync_playwright() as p:
        browser = p.chromium.launch(**launch)
        for size in [args.only] if args.only else VIEWS:
            try:
                print(size, "ok", json.dumps(story(browser, size)))
            except Failure as e:
                failed = True
                print(size, "FAILED:", e)
        browser.close()
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
