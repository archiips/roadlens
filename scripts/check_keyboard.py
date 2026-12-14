"""Visit the packaged WebGL viewer without pointer input or scripted focus."""
import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright


PAGE = Path(__file__).resolve().parents[1] / "camera-study/scene/RoadLens.html"


def focused(page, selector):
    state = page.evaluate("""selector => {
      const el = document.activeElement, rect = el.getBoundingClientRect();
      return {
        control:el.id || el.dataset.fly || el.tagName,
        match:el.matches(selector),
        visible:el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none',
        inside:rect.width>0 && rect.height>0 && rect.left>=0 && rect.top>=0 &&
               rect.right<=innerWidth && rect.bottom<=innerHeight
      };
    }""", selector)
    assert state["match"] and state["visible"] and state["inside"], (selector, state)


def visit(page, skip=False):
    press = page.keyboard.press

    def tab(selector, reverse=False):
        for _ in range(24):
            press("Shift+Tab" if reverse else "Tab")
            if page.evaluate("s => document.activeElement.matches(s)", selector):
                focused(page, selector)
                return
        raise AssertionError(f"Tab did not reach {selector}")

    if skip:
        tab("#go")
        press("Enter")
        page.wait_for_selector("#skip:visible")
        tab("#skip")
        press("Space")
        focused(page, "#go")
        assert page.input_value("#position") == "1" and page.is_hidden("#skip")
        return

    tab("#future")
    clock = page.inner_text("#clock")
    press("Enter")
    focused(page, "#case")
    tab("#guess button")
    press("Space")
    focused(page, "#horizon")
    press("Home")
    assert page.input_value("#horizon") == "0"
    tab("#actual")
    press("Enter")
    assert "turns right" in page.inner_text("#caption")
    tab("#back")
    press("Enter")
    focused(page, "#future")
    assert page.inner_text("#clock") == clock

    tab('[data-position="1"]')
    press("Enter")
    tab("#predict", reverse=True)
    press("Space")
    tab("#boxes button", reverse=True)
    press("Enter")
    label = page.get_attribute('#boxes [aria-pressed="true"]', "aria-label")
    assert label in page.inner_text("#caption")
    tab("#laser")
    press("Space")
    tab("#density", reverse=True)
    press("ArrowRight")
    assert page.input_value("#density") == "56"
    tab('[data-position="2"]')
    press("Enter")
    focused(page, "#fly")
    tab("#angle")
    press("ArrowRight")
    assert page.input_value("#angle") == "0.1"
    tab("#trace")
    press("Space")
    assert page.is_visible("#hit")
    tab("#fly", reverse=True)
    press("Enter")
    tab('[data-fly="d"]', reverse=True)
    x = page.locator("#target").bounding_box()["x"]
    press("Enter")
    moved = page.locator("#target").bounding_box()["x"]
    assert moved < x - 1
    press("ArrowRight")
    assert page.locator("#target").bounding_box()["x"] < moved - 1
    assert page.get_attribute("#orbit", "data-blocked") == "323"
    press("Escape")
    focused(page, "#fly")
    assert abs(page.locator("#target").bounding_box()["x"] - x) < 1

    tab("#simulate")
    press("Space")
    focused(page, "#shift")
    press("End")
    assert page.inner_text("#beforeCount") != page.inner_text("#afterCount")
    tab("#resetShift")
    press("Enter")
    assert page.input_value("#shift") == "0"
    press("Escape")
    focused(page, "#simulate")
    assert page.is_visible("#hit") and page.input_value("#angle") == "0.1"
    tab("#origin", reverse=True)
    press("Enter")
    focused(page, "#go")
    assert page.input_value("#time") == "16" and page.is_checked("#laser")
    assert page.get_attribute('#boxes [aria-pressed="true"]', "aria-label") == label
    tab("#position", reverse=True)
    press("End")
    focused(page, "#fly")


def guided_camera(page):
    """Check continuous travel, interruption and an unchanged recording clock."""
    press = page.keyboard.press
    page.goto(PAGE.as_uri())
    page.wait_for_selector("#storyNext:enabled")
    assert "RoadLens" in page.title() and page.inner_text("header strong") == "RoadLens"
    assert page.is_hidden("#play") and page.input_value("#position") == "1"
    frame = page.input_value("#time")
    press("Tab")
    focused(page, "#storyNext")
    press("Enter")
    page.wait_for_function("Number(document.querySelector('#position').value) > 1.15")
    assert 1 < float(page.input_value("#position")) < 2
    assert page.input_value("#time") == frame
    page.wait_for_selector("#simulate:visible", timeout=15000)
    focused(page, "#simulate")
    assert page.get_attribute("#orbit", "data-blocked") == "323"
    press("Enter")
    focused(page, "#shift")
    press("End")
    press("Escape")
    focused(page, "#simulate")
    press("Shift+Tab")
    focused(page, "#explore")
    press("Shift+Tab")
    focused(page, "#storyNext")
    press("Enter")
    press("Space")
    assert page.input_value("#position") == "1" and page.input_value("#time") == frame
    press("Tab")
    press("Enter")
    focused(page, "#go")
    assert page.is_visible("#play") and page.is_hidden("#journey")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--executable-path")
    args = parser.parse_args()
    launch = ({"executable_path": args.executable_path, "args": ["--use-gl=angle", "--use-angle=swiftshader"]}
              if args.executable_path else {"channel": "chrome", "headless": False})
    with sync_playwright() as pw:
        browser = pw.chromium.launch(**launch)
        for width, height, motion in [(1440, 900, "reduce"), (390, 844, "reduce"), (1440, 900, "no-preference")]:
            page = browser.new_page(viewport={"width": width, "height": height}, reduced_motion=motion)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(PAGE.as_uri() + "?explore=1")
            page.wait_for_selector("#go:enabled")
            visit(page, skip=motion == "no-preference")
            if motion == "no-preference":
                guided_camera(page)
            assert not errors, errors
            print(f"Passed {width}×{height} {motion}")
            page.close()
        browser.close()


if __name__ == "__main__":
    main()
