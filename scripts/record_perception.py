"""Capture a private walkthrough of real controls in the offline exhibit."""
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=False)
    size = {"width": 1440, "height": 900}
    context = browser.new_context(viewport=size, record_video_dir="data", record_video_size=size)
    page = context.new_page()
    page.goto(Path("camera-study/scene/RoadLens.html").resolve().as_uri() + "?explore=1")
    page.wait_for_selector("#go:enabled")
    trim = page.evaluate("performance.now()/1000")
    wait = page.wait_for_timeout
    wait(1700)
    page.click("#go")
    page.wait_for_selector("#layers:visible")
    wait(1400)
    page.check("#laser")
    wait(1900)
    page.screenshot(path="data/depth.jpg")
    wait(1300)
    page.uncheck("#laser")
    wait(1750)
    page.check("#predict")
    wait(1500)
    page.locator('button[data-kind="Person"]').first.click(timeout=3000)
    selected = page.evaluate("performance.now()/1000") - trim
    page.screenshot(path="data/selected.jpg")
    wait(2600)
    page.uncheck("#predict")
    page.fill("#time", "0")
    page.select_option("#speed", ".25")
    page.click("#play")
    page.wait_for_function("document.querySelector('#time').value==='24'")
    wait(900)
    page.click("#go")
    page.wait_for_selector('[data-position="2"][aria-current]')
    wait(2300)
    context.close()
    source = page.video.path()
    browser.close()
    # Screencast can omit static DOM changes. Hold the actual selected frame.
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", str(trim), "-i", str(source),
                    "-i", "data/selected.jpg", "-filter_complex",
                    f"[0:v][1:v]overlay=enable='between(t,{selected},{selected+2.5})'",
                    "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
                    "data/Perception.mp4"], check=True)
