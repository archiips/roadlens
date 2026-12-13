"""Exercise the private offline package in local Chrome with Playwright."""
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=False)
    page = browser.new_page(viewport={"width":1440,"height":900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(Path("camera-study/scene/RoadLens.html").resolve().as_uri())
    page.wait_for_selector("#go:enabled", timeout=15000)
    page.click("#go")
    page.wait_for_selector("#layers:visible")
    page.check("#predict")
    page.screenshot(path="data/predictions.jpg")
    frame = page.input_value("#time")
    for i in [0,24,8,0,int(frame)]:
        page.fill("#time",str(i))
        assert page.evaluate("""i=>{
          const f=recording.frames[i];
          return document.querySelector('#plate').src.endsWith(f.photo) &&
            document.querySelector('#boxes').dataset.key.startsWith(f.frame+',') &&
            document.querySelectorAll('#boxes button').length===recording.detector.byFrame[f.frame].length;
        }""",i)
    page.locator("#boxes button").first.click(timeout=2500)
    assert "score" in page.inner_text("#caption")
    page.click("#play")
    page.wait_for_function("document.querySelector('#time').value==='24'",timeout=6000)
    page.check("#laser")
    page.wait_for_function("Number(document.querySelector('#plate').style.opacity)<0.23")
    # An empty detector response must clear all boxes on seek.
    page.evaluate("recording.detector.byFrame[recording.frames[1].frame]=[]")
    page.fill("#time","1")
    assert page.locator("#boxes button").count() == 0
    assert "No predictions" in page.inner_text("#caption")
    page.fill("#time","24")
    page.set_viewport_size({"width":390,"height":844})
    page.emulate_media(reduced_motion="reduce")
    page.screenshot(path="data/reveal.jpg")
    page.click('[data-position="2"]')
    assert not page.is_visible("#boxes button")
    page.click("#go")
    assert page.is_visible("#layers")
    assert not errors, errors
    browser.close()
    print("Replay checks passed")
