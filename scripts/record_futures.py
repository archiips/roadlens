"""Capture the annotated approach and the real forecast reveal, privately."""
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome",headless=False)
    size = {"width":1440,"height":900}
    context = browser.new_context(viewport=size,record_video_dir="data",record_video_size=size)
    page = context.new_page()
    page.goto(Path("camera-study/scene/RoadLens.html").resolve().as_uri() + "?explore=1")
    page.wait_for_selector("#go:enabled")
    wait = page.wait_for_timeout
    start = page.evaluate("performance.now()/1000")
    page.click("#play")
    page.wait_for_function("document.querySelector('#play').textContent==='Play'")
    wait(600)
    page.click("#future")
    wait(2200)
    page.click("#guess button:nth-child(2)")
    page.wait_for_function("document.querySelector('#horizon').value==='4'")
    wait(1200)
    page.click("#actual")
    page.wait_for_function("document.querySelector('#horizon').value==='4'")
    assert "9.79 m" in page.inner_text("#caption")
    wait(3000)
    context.close()
    source=page.video.path()
    browser.close()
    subprocess.run(["ffmpeg","-loglevel","error","-y","-ss",str(start),"-i",str(source),
                    "-c:v","libx264","-crf","17","-pix_fmt","yuv420p","-movflags","+faststart",
                    "data/Futures.mp4"],check=True)
