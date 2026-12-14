"""Exercise the private offline package in local Chrome with Playwright."""
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=False)
    page = browser.new_page(viewport={"width":1440,"height":900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    # Inject a missing annotation into frame 8 in this test page only.
    page.add_init_script("""Object.defineProperty(window,'recording',{
      set(value){value.frames[8].truck=null;this.testClip=value},
      get(){return this.testClip}
    })""")
    page.goto(Path("camera-study/scene/RoadLens.html").resolve().as_uri() + "?explore=1")
    page.wait_for_selector("#go:enabled", timeout=15000)
    page.click("#go")
    page.wait_for_selector("#layers:visible")
    page.check("#predict")
    page.screenshot(path="data/predictions.jpg")
    frame = page.input_value("#time")
    for i in [0,24,8,0,int(frame)]:
        page.fill("#time",str(i))
        assert page.is_disabled("#truck") == (i == 8)
        assert page.evaluate("""i=>{
          const f=recording.frames[i];
          const k=f.intrinsics, scale=Math.max(innerWidth/k.width_px,innerHeight/k.height_px);
          const top=(innerHeight-k.height_px*scale)/2;
          const expected=recording.detector.byFrame[f.frame].filter(
            ([id,s,x,y,r,b])=>b*scale+top>0 && y*scale+top<innerHeight);
          return document.querySelector('#plate').src.endsWith(f.photo) &&
            document.querySelector('#boxes').dataset.key.startsWith(f.frame+',') &&
            document.querySelectorAll('#boxes button').length===expected.length;
        }""",i)
    page.locator("#boxes button").first.click(timeout=2500)
    assert "score" in page.inner_text("#caption")
    assert page.input_value("#speed") == "1"
    for rate in ("1", ".5", ".25"):
        page.select_option("#speed",rate)
        page.fill("#time","0")
        page.evaluate("""()=>{
          window.changes=[];
          const clock=document.querySelector('#clock');
          const observer=new MutationObserver(()=>{
            changes.push([performance.now(),Number(document.querySelector('#time').value)]);
            if(changes.at(-1)[1]===24)observer.disconnect();
          });
          observer.observe(clock,{childList:true});
        }""")
        page.click("#play")
        page.wait_for_function("document.querySelector('#time').value==='24'",timeout=6500)
        changes=page.evaluate("changes")
        duration=changes[-1][0]-changes[0][0]
        assert abs(duration-1150/float(rate))<350
        print(rate,len(changes),"updates, longest gap ms",max(b[0]-a[0] for a,b in zip(changes,changes[1:])))
    page.fill("#time","0")
    page.evaluate("""()=>{
      window.samples=[];
      function record(t){
        samples.push(t);
        if(document.querySelector('#time').value!=='24')requestAnimationFrame(record);
      }
      requestAnimationFrame(record);
    }""")
    page.click("#play")
    page.wait_for_function("document.querySelector('#time').value==='24'",timeout=6000)
    print(page.evaluate("""()=>{
      const gaps=samples.slice(1).map((t,i)=>t-samples[i]).sort((a,b)=>a-b);
      const bytes=recording.frames.reduce((sum,f)=>sum+f.count*10+
        f.intrinsics.width_px*f.intrinsics.height_px*4,0);
      return {p95AnimationMs:gaps[Math.floor(gaps.length*.95)],samples:gaps.length,
        rgbaAndPackedPointMiB:bytes/1048576};
    }"""))
    page.check("#laser")
    page.wait_for_function("Number(document.querySelector('#plate').style.opacity)<=0.451")
    page.fill("#density","90")
    page.wait_for_function("Number(document.querySelector('#plate').style.opacity)<0.23")
    # An empty detector response must clear all boxes on seek.
    page.evaluate("recording.detector.byFrame[recording.frames[1].frame]=[]")
    page.fill("#time","1")
    assert page.locator("#boxes button").count() == 0
    assert "No predictions" in page.inner_text("#caption")
    page.fill("#time","24")
    page.set_viewport_size({"width":390,"height":844})
    page.emulate_media(reduced_motion="reduce")
    page.wait_for_function("""[...document.querySelectorAll('#boxes button')].every(b=>{
        const r=b.getBoundingClientRect();
        return r.right>0 && r.left<innerWidth && r.top<innerHeight && r.bottom>0;
    })""")
    page.screenshot(path="data/reveal.jpg")
    page.click('[data-position="2"]')
    assert not page.is_visible("#boxes button")
    page.click("#target")
    assert page.is_visible("#hit")
    page.fill("#time","8")
    assert page.is_disabled("#trace") and page.is_hidden("#target") and page.is_hidden("#hit")
    assert "unknown" in page.inner_text("#caption")
    page.fill("#time","16")
    assert page.is_visible("#target") and page.is_visible("#hit")
    page.click("#go")
    assert page.is_visible("#layers")
    assert not errors, errors
    browser.close()
    print("Replay checks passed")
