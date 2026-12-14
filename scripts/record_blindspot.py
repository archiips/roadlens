"""Capture the real Chrome journey into the frozen exterior. Keep footage private."""
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=False)
    size = {"width":1440, "height":900}
    context = browser.new_context(viewport=size,record_video_dir="data",record_video_size=size)
    page = context.new_page()
    page.goto(Path("camera-study/scene/RoadLens.html").resolve().as_uri() + "?explore=1")
    page.wait_for_selector("#go:enabled")
    page.emulate_media(reduced_motion="reduce")
    page.click("#go")
    page.emulate_media(reduced_motion="no-preference")
    trim = page.evaluate("performance.now()/1000")
    wait = page.wait_for_timeout
    wait(1500)
    page.click("#go")
    page.wait_for_selector("#target:visible")
    wait(1600)
    page.click("#target")
    page.wait_for_selector("#hit:visible")
    wait(1700)
    page.mouse.move(650,450)
    page.mouse.down()
    page.mouse.move(1030,450,steps=55)
    page.mouse.move(380,450,steps=95)
    page.mouse.up()
    wait(1500)
    page.click("#origin")
    page.wait_for_selector("#layers:visible")
    wait(1500)
    context.close()
    source = page.video.path()
    browser.close()
    subprocess.run(["ffmpeg","-loglevel","error","-y","-ss",str(trim),"-i",str(source),
                    "-c:v","libx264","-crf","17","-pix_fmt","yuv420p","-movflags","+faststart",
                    "data/Blindspot.mp4"],check=True)
