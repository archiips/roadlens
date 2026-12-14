"""Inspect the real offline forecast and its return to the recorded timeline."""
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser=pw.chromium.launch(channel="chrome",headless=False)
    page=browser.new_page(viewport={"width":1440,"height":900})
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.goto(Path("camera-study/scene/RoadLens.html").resolve().as_uri() + "?explore=1")
    page.wait_for_selector("#go:enabled")
    page.screenshot(path="data/overview5.jpg")
    assert page.get_attribute("#time","max")=="6.8"
    for w,h in [(390,844),(1440,900)]:
        page.set_viewport_size({"width":w,"height":h})
        for at in ("0","1.7","3.4","5.1","6.8"):
            page.fill("#time",at)
            assert page.inner_text("#clock")==f"{float(at)-6.8:.2f} s"
            assert page.is_hidden("#truck")
            for shape in ("#ghost","#actualBox"):
                box=page.locator(shape).bounding_box()
                assert 0<box["x"]<w-box["width"]
                assert 0<box["y"]<page.locator("footer").bounding_box()["y"]-box["height"]
            if at in ("0","3.4","6.8"):
                page.screenshot(path=f"data/opening-{w}-{at}.jpg")
    page.fill("#time","2.37")
    page.click("#future")
    page.click("#back")
    assert page.input_value("#time")=="2.37"
    page.fill("#time","0")
    page.click("#play")
    page.wait_for_function("Number(document.querySelector('#time').value)<1")
    page.wait_for_timeout(1200)
    page.screenshot(path="data/approach.jpg")
    page.wait_for_function("document.querySelector('#play').textContent==='Play'")
    assert page.input_value("#time")=="6.8"
    assert page.inner_text("#clock")=="0.00 s"
    for width,height in [(1440,900),(390,844)]:
        page.set_viewport_size({"width":width,"height":height})
        page.click("#future")
        page.select_option("#case","junction")
        page.click("#guess button:nth-child(3)")
        page.wait_for_function("document.querySelector('#horizon').value==='4'")
        assert not page.get_attribute("#outcome","d")
        page.click("#actual")
        page.wait_for_function("document.querySelector('#horizon').value==='4'")
        assert "9.79 m" in page.inner_text("#caption")
        assert page.get_attribute("#actualBox","d")
        assert float(page.get_attribute("#observed","cy")) < page.locator("footer").bounding_box()["y"]-12
        page.screenshot(path=f"data/junction-{width}.jpg")
        page.select_option("#case","approach")
        assert page.input_value("#time")=="16"
        assert not page.get_attribute("#outcome","d")
        page.click("#guess button:nth-child(2)")
        page.wait_for_function("document.querySelector('#horizon').value==='2'")
        assert page.get_attribute("#prediction","d") and not page.get_attribute("#outcome","d")
        page.click("#actual")
        page.wait_for_function("document.querySelector('#horizon').value==='2'")
        assert "0.29 m" in page.inner_text("#caption")
        page.screenshot(path=f"data/future-{width}.jpg")
        page.fill("#horizon","1")
        assert "+1.00 s" in page.inner_text("#elapsed")
        page.click("#back")
        assert page.input_value("#time")=="6.8"
        page.emulate_media(reduced_motion="reduce")
    page.set_viewport_size({"width":1440,"height":900})
    page.click("#go")
    page.check("#laser")
    page.screenshot(path="data/range5.jpg")
    page.goto(Path("camera-study/scene/RoadLens.html").resolve().as_uri()+"?study=junction")
    page.wait_for_selector("#guess button")
    assert page.input_value("#case")=="junction" and page.is_hidden("#result")
    assert not page.get_attribute("#outcome","d")
    page.locator("#guess button").nth(1).click()
    page.click("#actual")
    page.wait_for_function("document.querySelector('#caption').textContent.includes('9.79 m')")
    assert not errors,errors
    browser.close()
    print("Futures interaction checks passed")
