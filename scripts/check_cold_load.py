"""Pace the single private page at 10 Mbps over loopback in a fresh Chromium context."""
import argparse
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

PAGE = Path(__file__).resolve().parents[1] / "camera-study/scene/RoadLens.html"
RATE = 10_000_000 / 8
ROUTE = "/roadlens"


class Exhibit(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != ROUTE:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(PAGE.stat().st_size))
        self.end_headers()
        start = time.monotonic()
        with PAGE.open("rb") as page:
            while chunk := page.read(32768):
                time.sleep(max(0, start + page.tell()/RATE - time.monotonic()))
                self.wfile.write(chunk)


def measure(browser, url):
    page = browser.new_page(viewport={"width":1440,"height":900}, service_workers="block")
    attempts, errors = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def route(request):
        if request.request.url == url:
            request.continue_()
        else:
            attempts.append(request.request.resource_type)
            request.abort()

    page.route("**/*", route)
    page.route_web_socket("**/*", lambda ws: (attempts.append("socket"), ws.close()))
    page.add_init_script("""new PerformanceObserver(list=>{
        for(const e of list.getEntries()){
          if(e.identifier==='street-preview' && e.renderTime>0 && !window.firstPlate)
            window.firstPlate=e.renderTime;
        }
    }).observe({type:'element', buffered:true})""")
    page.goto(url, wait_until="commit")
    page.wait_for_function("window.firstPlate || document.querySelector('#go:enabled')", timeout=90000)
    first = page.evaluate("window.firstPlate")
    previews = []
    if first:
        assert page.is_hidden("footer") and page.is_visible("#plate")
        page.screenshot(path="data/validation/cold.jpg", timeout=10000)
        for w, h in ((1440, 900), (390, 844)):
            page.set_viewport_size({"width": w, "height": h})
            toggle = page.locator("#previewToggle")
            assert not toggle.is_checked() and page.is_hidden("#preview svg")
            original_box = toggle.bounding_box()
            if w == 1440:
                page.keyboard.press("Tab")
                assert toggle.evaluate("e=>e===document.activeElement")
                page.keyboard.press("Space")
            else:
                page.locator('label[for="previewToggle"]').click()
            assert page.is_visible("#previewKey") and page.is_visible("#preview svg")
            assert toggle.bounding_box() == original_box, "toggle moved after revealing labels"
            previews.append(page.evaluate("""() => {
                const svg=document.querySelector('#preview svg');
                const plate=document.querySelector('#plate');
                return {width:innerWidth,height:innerHeight,ms:performance.now(),
                  photoPosition:getComputedStyle(plate).objectPosition,
                  corners:Array.from(svg.querySelector('polygon').points,p=>{
                    const q=new DOMPoint(p.x,p.y).matrixTransform(svg.getScreenCTM());
                    return [q.x,q.y];
                  })};
            }"""))
            assert not page.evaluate("!!window.recording")
            page.screenshot(path=f"data/validation/preview-{w}.jpg", timeout=10000)
            page.keyboard.press("Space")
            assert not toggle.is_checked() and page.is_hidden("#preview svg")
        page.set_viewport_size({"width":1440,"height":900})
    page.wait_for_selector("#storyNext:enabled", timeout=90000)
    ready = page.evaluate("performance.now()")
    assert page.is_hidden("#preview") and page.is_hidden("#preview svg")
    if previews:
        assert page.locator("#storyNext").evaluate("el=>el.matches(':focus-visible')")
    frame = page.evaluate("""() => {
        const f=recording.frames[recording.start];
        return {k:f.intrinsics,points:f.crossing};
    }""")
    k = frame["k"]
    for sample in previews:
        assert sample["photoPosition"] == "0% 50%"
        w, h = sample["width"], sample["height"]
        scale = max(w/k["width_px"], h/k["height_px"])
        top = (h-k["height_px"]*scale)/2
        assert len(sample["corners"]) == len(frame["points"]) == 4
        for (u,v), (x,y,z) in zip(sample["corners"],frame["points"]):
            assert 0 <= u < w and 0 <= v < h
            assert abs(u-(k["cx_px"]+k["fx_px"]*x/z)*scale) < .1
            assert abs(v-top-(k["cy_px"]+k["fy_px"]*y/z)*scale) < .1
    print(json.dumps(dict(first_plate_ms=first, preview_toggle_ms=[p["ms"] for p in previews],
                          interactive_ms=ready,
                          bytes=PAGE.stat().st_size, unexpected=attempts, errors=errors)))
    assert first and first <= 3000 and not attempts and not errors
    assert ready >= PAGE.stat().st_size/RATE*1000 - 100
    page.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--executable-path")
    args = parser.parse_args()
    launch = ({"executable_path":args.executable_path, "args":["--use-gl=angle","--use-angle=swiftshader"]}
              if args.executable_path else {"channel":"chrome","headless":False})
    with ThreadingHTTPServer(("127.0.0.1",0), Exhibit) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            browser = pw.chromium.launch(**launch)
            measure(browser, f"http://127.0.0.1:{server.server_port}{ROUTE}")
            browser.close()
        finally:
            server.shutdown()
