"""Exercise the offline simulation and verify the underlying visit survives."""
import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright

PAGE = Path(__file__).resolve().parents[1] / "camera-study/scene/RoadLens.html"


def snapshot(page):
    return page.evaluate("""() => {
      const $ = s=>document.querySelector(s);
      return [$('#time').value, $('#clock').textContent, $('#angle').value,
        $('#trace').ariaPressed, $('#fly').ariaPressed, $('#context').checked,
        $('#truck').checked, $('#laser').checked, $('#density').value, $('#speed').value,
        $('#target').style.cssText, $('#origin').style.cssText, $('#orbit').dataset.blocked,
        JSON.stringify(recording.frames[$('#time').value].truck), recording.futures.junction.forecast.cutoff];
    }""")


def mask(page, name):
    return page.eval_on_selector('#'+name+'Mask', 'c=>c.toDataURL()')


def in_view(page, selector):
    box = page.locator(selector).bounding_box()
    assert box and 0 <= box["x"] <= page.viewport_size["width"] - box["width"] + .1, (selector, box)
    assert 0 <= box["y"] <= page.viewport_size["height"] - box["height"] + .1, (selector, box)
    return box


def check(page, width):
    page.set_viewport_size({"width": width, "height": 900 if width == 1440 else 844})
    page.click('[data-position="1"]')
    if width == 1440:
        page.check("#predict")
        first = page.locator("#boxes button").first
        first.click()
        label = first.get_attribute("aria-label")
        page.click("#go")
        page.click("#simulate")
        page.keyboard.press("End")
        page.click("#return")
        page.click("#go")
        assert first.get_attribute("aria-pressed") == "true"
        assert label in page.inner_text("#caption")
        page.fill("#time", "0")
        page.fill("#time", "16")
        assert page.locator('#boxes [aria-pressed="true"]').count() == 0
        page.uncheck("#predict")
    page.uncheck("#truck")
    page.check("#laser")
    page.fill("#density", "72")
    page.select_option("#speed", ".5")
    page.click("#go")
    page.uncheck("#context")
    page.fill("#angle", "17")
    page.click("#trace")
    page.fill("#time", "8")
    assert page.is_disabled("#simulate")
    for frame, count in [(16, 323), (0, 387), (24, 266)]:
        page.fill("#time", str(frame))
        if frame == 24:
            page.click("#fly")
            page.keyboard.down("w")
            page.wait_for_timeout(350)
            page.keyboard.up("w")
        before = snapshot(page)
        in_view(page, "#simulate")
        page.focus("#simulate")
        page.keyboard.press("Enter")
        assert page.is_visible("#simulation") and page.evaluate("document.activeElement.id") == "shift"
        for control in ["#shift", "#movingBox", "#beforeMask", "#afterMask", "#return", "#resetShift"]:
            in_view(page, control)
        original = mask(page, "before")
        assert original == mask(page, "after")
        assert page.text_content("#beforeCount") == f"{count} / 561 blocked"
        assert page.input_value("#shift") == "0"
        page.keyboard.press("ArrowRight")
        assert page.input_value("#shift") == "0.25"
        assert original != mask(page, "after")
        if frame == 16:
            assert page.text_content("#afterCount") == "243 / 561 blocked"
        page.keyboard.press("End")
        assert page.text_content("#afterCount") == "0 / 561 blocked"
        assert original == mask(page, "before")
        page.click("#resetShift")
        assert original == mask(page, "after")
        box = in_view(page, "#movingBox")
        x, y = box["x"] + box["width"]/2, box["y"] + box["height"]/2
        if width == 390:
            session = page.context.new_cdp_session(page)
            for event, points in [("touchStart", [{"x":x,"y":y}]),
                                  ("touchMove", [{"x":x-70,"y":y}]), ("touchEnd", [])]:
                session.send("Input.dispatchTouchEvent", {"type":event,"touchPoints":points})
            session.detach()
        else:
            page.mouse.move(x,y)
            page.mouse.down()
            page.mouse.move(x-110,y,steps=6)
            page.mouse.up()
        assert page.input_value("#shift") == "2"
        assert page.text_content("#afterCount") == "0 / 561 blocked"
        page.keyboard.press("w")
        if frame == 24:
            page.keyboard.press("Escape")
        else:
            page.click("#return")
        assert page.is_hidden("#simulation")
        assert page.evaluate("document.activeElement.id") == "simulate"
        assert before == snapshot(page)
        print(width, frame, count, "to zero and restored", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--executable-path")
    args = parser.parse_args()
    launch = ({"executable_path":args.executable_path, "args":["--use-gl=angle", "--use-angle=swiftshader"]}
              if args.executable_path else {"channel":"chrome", "headless":False})
    with sync_playwright() as pw:
        browser = pw.chromium.launch(**launch)
        for width in (1440, 390):
            page = browser.new_page(reduced_motion="reduce", has_touch=width == 390)
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.add_init_script("""Object.defineProperty(window,'recording',{
              set(value){value.frames[8].truck=null;this.testClip=value},
              get(){return this.testClip}
            })""")
            page.goto(PAGE.as_uri() + "?explore=1")
            page.wait_for_selector("#go:enabled")
            check(page, width)
            assert not errors, errors
            page.close()
        browser.close()
