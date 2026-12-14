"""Traverse the packaged exhibit using only touch input in mobile Chromium."""
import argparse

from playwright.sync_api import sync_playwright

from check_simulation import PAGE, in_view, snapshot


def visit(page):
    session = page.context.new_cdp_session(page)

    def touch(kind, x=None, y=None):
        points = [] if x is None else [{"x": x, "y": y}]
        # Let the finger settle before lifting to avoid generating a fling.
        if kind == "End":
            page.wait_for_timeout(50)
        session.send("Input.dispatchTouchEvent", {"type": "touch" + kind, "touchPoints": points})

    def center(selector):
        box = in_view(page, selector)
        return box["x"] + box["width"]/2, box["y"] + box["height"]/2

    page.tap("#future")
    page.locator("#guess button").first.tap()
    page.tap("#actual")
    assert "turns right" in page.inner_text("#caption")
    page.tap("#back")
    page.tap("#go")
    page.tap("#predict")
    page.locator("#boxes button").last.tap()
    selected = '#boxes [aria-pressed="true"]'
    label = page.get_attribute(selected, "aria-label")
    page.tap("#laser")
    page.tap("#go")
    page.tap("#trace")
    assert page.is_visible("#hit")
    touch("Start", 150, 420)
    touch("Move", 215, 420)
    touch("End")
    assert float(page.input_value("#angle")) > 5
    page.tap("#fly")
    assert page.get_attribute("#fly", "aria-pressed") == "true"
    heading = page.locator("#target").bounding_box()["x"]
    touch("Start", 200, 400)
    touch("Move", 215, 405)
    touch("End")
    assert abs(page.locator("#target").bounding_box()["x"] - heading) > 1
    marker = "() => document.querySelector('#target').style.left"
    initial = page.evaluate(marker)
    touch("Start", *center('[data-fly="d"]'))
    page.wait_for_function("x => document.querySelector('#target').style.left !== x", arg=initial)
    touch("Cancel")
    page.evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
    stopped = page.evaluate(marker)
    page.wait_for_timeout(400)
    assert page.evaluate(marker) == stopped, "camera kept moving after touch cancellation"
    assert page.get_attribute("#orbit", "data-blocked") == "323"
    before = snapshot(page)
    page.tap("#simulate")
    x, y = center("#movingBox")
    touch("Start", x, y)
    touch("Move", x-70, y)
    touch("End")
    assert page.text_content("#afterCount") == "0 / 561 blocked"
    page.tap("#resetShift")
    assert page.input_value("#shift") == "0"
    page.tap("#return")
    assert snapshot(page) == before
    page.tap("#fly")
    page.tap("#go")
    assert page.is_checked("#laser") and page.get_attribute(selected, "aria-label") == label
    session.detach()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--executable-path")
    args = parser.parse_args()
    launch = ({"executable_path": args.executable_path, "args": ["--use-gl=angle", "--use-angle=swiftshader"]}
              if args.executable_path else {"channel": "chrome", "headless": False})
    with sync_playwright() as pw:
        browser = pw.chromium.launch(**launch)
        page = browser.new_page(viewport={"width": 390, "height": 844}, has_touch=True,
                                is_mobile=True, reduced_motion="reduce")
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(PAGE.as_uri() + "?explore=1")
        page.wait_for_selector("#go:enabled")
        visit(page)
        assert not errors, errors
        browser.close()
        print("Touch visit passed at 390×844")
