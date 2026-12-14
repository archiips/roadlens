"""Check that orbit changes the visitor view only, including portrait crops."""
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=False)
    page = browser.new_page(viewport={"width":1440,"height":900})
    errors = []
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.goto(Path("camera-study/scene/RoadLens.html").resolve().as_uri() + "?explore=1")
    page.wait_for_selector("#go:enabled",timeout=15000)
    page.click("#go")
    page.wait_for_selector("#layers:visible")
    assert "photo" in page.inner_text("#truckLabel")
    page.uncheck("#truck")
    page.click("#go")
    page.wait_for_selector("#orbit:visible")
    assert page.is_hidden("#truck")
    page.uncheck("#context")
    assert "single sweep" in page.inner_text("#source").lower()
    assert page.get_attribute("#orbit","data-blocked")=="323"
    page.check("#context")
    assert "13 sweeps" in page.inner_text("#source").lower()
    page.mouse.move(700,430)
    page.mouse.down()
    page.mouse.move(970,440,steps=8)
    page.mouse.up()
    assert float(page.input_value("#angle")) > 10
    page.click("#target")
    assert page.is_visible("#hit") and page.get_attribute("#trace","aria-pressed")=="true"
    before=page.locator("#target").bounding_box()
    page.click("#fly")
    page.keyboard.down("w")
    page.wait_for_timeout(650)
    page.keyboard.up("w")
    page.keyboard.down("e")
    page.wait_for_timeout(350)
    page.keyboard.up("e")
    after=page.locator("#target").bounding_box()
    assert abs(before["x"]-after["x"])>5
    assert page.get_attribute("#orbit","data-blocked")=="323"
    page.mouse.move(700,430)
    page.mouse.down()
    page.mouse.move(810,470,steps=5)
    page.mouse.up()
    assert page.locator("#target").bounding_box()!=after
    page.screenshot(path="data/free-camera.jpg")
    page.keyboard.press("Escape")
    assert page.get_attribute("#fly","aria-pressed")=="false"
    assert abs(page.locator("#target").bounding_box()["x"]-before["x"])<1
    for w,h in [(1440,900),(390,844)]:
        page.set_viewport_size({"width":w,"height":h})
        for angle in ["-22","22","0"]:
            page.fill("#angle",angle)
            page.wait_for_timeout(200)
            assert page.input_value("#time")=="16"
            assert page.get_attribute("#orbit","data-blocked")=="323"
            assert page.get_attribute("#orbit","data-unknown")=="2"
            for selector in ["#origin","#target","#hit"]:
                rect=page.locator(selector).bounding_box()
                print(w,angle,selector,int(rect["x"]),int(rect["y"]),flush=True)
                assert 0<=rect["x"]<=w-rect["width"] and 0<=rect["y"]<=h-rect["height"]
            assert page.locator("#origin").bounding_box()["y"]+16 < page.locator("footer").bounding_box()["y"]
            page.screenshot(path=f"data/orbit-{w}-{angle}.jpg")
    for frame,count in [(0,387),(24,266),(16,323)]:
        page.fill("#time",str(frame))
        assert page.get_attribute("#orbit","data-blocked")==str(count)
    page.emulate_media(reduced_motion="reduce")
    page.click("#origin")
    assert page.input_value("#position")=="1" and page.is_hidden("#origin")
    assert not page.is_checked("#truck")
    page.check("#truck")
    page.uncheck("#truck")
    page.click("#go")
    assert page.is_visible("#hit") and "sightline" in page.inner_text("#caption")
    assert not errors, errors
    browser.close()
