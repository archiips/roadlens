"""Exercise the playable city and validate all junctions with a deterministic clock."""
import argparse
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

CITY = Path(__file__).resolve().parents[1] / "camera-study/City.html"
# Set ROADLENS_URL (e.g. https://archiips.dev/roadlens/) to run the same checks
# against a deployed copy; requests to that site are then expected.
URL = os.environ.get("ROADLENS_URL", "")

# Observe the production controller's inputs to the renderer. The live UI test
# keeps real WebGL and wall-clock time. The route sweep omits GPU work only.
OBSERVER = """
(() => {
  let create;
  Object.defineProperty(window,'createCityWorld',{
    set(fn){create=fn},
    get(){return canvas=>{
      const world=create(canvas);
      return {
        drive(...args){
          // Seed a manual parking position once, then use normal physics.
          if(window.parkHere){
            const parked=window.parkHere;
            delete window.parkHere;
            return parked;
          }
          return world.drive(...args);
        },
        render(state){
          window.lastPose={...state};
          if (!window.advanceCity) return world.render(state);
        }
      };
    }}
  });
})();
"""
CLOCK = """
let nextFrame, now=1000;
window.requestAnimationFrame=fn=>{nextFrame=fn;return 1};
window.advanceCity=count=>{
  for (let k=0;k<count;k++){
    now+=100;
    nextFrame(now);
    const {x,z,speed,yaw}=window.lastPose;
    if(![x,z,speed,yaw].every(Number.isFinite))throw Error('non-finite pose');
    const offset=v=>Math.abs(v-Math.round(v/120)*120);
    if(Math.max(Math.abs(x),Math.abs(z))>369||Math.min(offset(x),offset(z))>10)
      throw Error('off street at '+x+','+z);
  }
};
"""
TRAFFIC = """
() => {
  advanceCity(1);
  document.querySelector('#welcome .openMap').click();
  document.querySelector('[data-id=spire]').click();
  document.querySelector('#ride').click();
  let junction=false,straight=false,previous;
  let blind=false,reveal=false,wait=false,resume=false,miss=false;
  const yields=new Set(), kinds=new Set();
  for(let i=0;i<1100;i++){
    advanceCity(1);
    const {cars,cue,time,walkers}=lastPose;
    if(new Set(walkers.map(w=>w.id)).size!==walkers.length)throw Error('duplicate walker');
    for(const w of walkers)kinds.add(w.kind);
    if(cue?.blind){
      if(cue.pedestrian||cue.prediction)throw Error('hidden pedestrian exposed');
      blind=true;
    }
    if(blind&&cue?.pedestrian)reveal=true;
    if(reveal&&cue?.pedestrian&&lastPose.speed<.1)wait=true;
    if(wait&&lastPose.speed>5)resume=true;
    if(cue?.pedestrian&&cue.text.includes('forecast missed'))miss=true;
    if(!cars.length||cars.some(a=>!Number.isFinite(a.x+a.z+a.yaw)))throw Error('invalid traffic');
    for(const a of cars){
      const b=previous?.find(c=>a.id===c.id);
      if(a.braking&&b&&a.speed<b.speed)yields.add(a.yieldTo);
      if(b&&Math.hypot(a.x-b.x,a.z-b.z)>1.01)throw Error('traffic jumped');
    }
    previous=cars;
    if(cue?.junction)junction=true;
    if(!cue?.origin)continue;
    if(cue.result&&time-cue.origin.t<2)throw Error('early reveal');
    if(cue.result?.includes('continued · 0 m'))straight=true;
  }
  if(!(blind&&reveal&&wait&&resume&&miss))throw Error('incomplete pedestrian crossing');
  if(!yields.has('signal')||!yields.has('walker'))throw Error('missing yield response, observed '+[...yields]);
  if(kinds.size<5||!kinds.has("jogger"))throw Error("missing walker variety "+[...kinds]);
  return junction&&straight;
}
"""
SWEEP = """
() => {
  const $=s=>document.querySelector(s);
  advanceCity(1);
  let count=0,turn=false,driver=false;
  const cells=[];
  for(let z=-360;z<=360;z+=120)for(let x=-360;x<=360;x+=120)cells.push({x,z});
  // A co-prime stride samples long routes, corners and u-turns.
  for(let i=0;i<cells.length;i++){
    const {x,z}=cells[(i*19)%cells.length];
    $('#welcome .openMap').click();
    const map=$('#map'), r=map.getBoundingClientRect();
    map.dispatchEvent(new MouseEvent('click',{clientX:r.left+(450+x)*r.width/900,clientY:r.top+(450+z)*r.height/900}));
    $('#ride').click();
    advanceCity(1);
    for(let t=0;t<280 && $('#auto').textContent!=='Next stop';t++){
      advanceCity(10);
      if(lastPose.cars.some(a=>a.braking&&a.yieldTo==='driver'))driver=true;
      if(lastPose.cue?.result?.includes('turned')&&!lastPose.cue.result.includes('· 0 m'))turn=true;
    }
    const p=window.lastPose;
    const offsets=[Math.abs(p.x-x),Math.abs(p.z-z)].sort((a,b)=>a-b);
    if(offsets[0]<6.5||offsets[0]>9||offsets[1]<19||offsets[1]>40||p.speed!==0 || $('#auto').textContent!=='Next stop')
      throw Error('missed '+JSON.stringify({x,z,actual:[p.x,p.z]}));
    count++;
  }
  if(!driver||!turn)throw Error('missing driver or turning forecast across 49 routes '+[driver,turn]);
  return count;
}
"""


PIER_ST = """
() => {
  const click=id=>document.querySelector(id).click();
  advanceCity(1);
  click('#start');
  window.parkHere={x:-180,z:117.5,yaw:Math.PI/2,speed:0};
  advanceCity(1);
  if(lastPose.field?.edge.length!==361)throw Error('missing street scan');
  click('#field');advanceCity(1);
  if(lastPose.field)throw Error('sensor toggle');
  click('#field');click('#depthView');advanceCity(1);
  if(lastPose.field)throw Error('scan leaked into depth view');
  click('#depthView');
  click('#radar');click('[data-id=observatory]');click('#ride');
  let rear=false,merged=false;
  for(let i=0;i<2100;i++){
    const prev=lastPose;
    advanceCity(1);
    const p=lastPose;
    if(p.cars.some(a=>cityContact.overlap(p,a)))throw Error('traffic entered car at '+i);
    if(Math.hypot(p.x-prev.x,p.z-prev.z)>2.21)throw Error('teleport');
    if(p.speed<0&&p.field?.rear)rear=true;
    if(p.x<-140&&p.z>122&&p.speed>0)merged=true;
    if(document.querySelector('#auto').textContent==='Next stop')return rear&&merged&&p.destination.id==='observatory';
  }
  throw Error('stuck '+JSON.stringify([lastPose.x,lastPose.z,lastPose.decision]));
}
"""


def open_city(browser, width, clock=False):
    page = browser.new_page(viewport={"width":width,"height":844 if width == 390 else 800},
                            has_touch=width == 390, reduced_motion="reduce" if clock else "no-preference")
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("request", lambda req: errors.append(req.url[:90]) if req.url.startswith(("http:", "https:")) and not (URL and (req.url.startswith(URL) or req.url.startswith(URL.split("/roadlens")[0] + "/roadlens/"))) else None)
    page.add_init_script(OBSERVER + (CLOCK if clock else ""))
    page.goto(URL or CITY.as_uri())
    page.set_default_timeout(15000)
    return page, errors


def live(browser, width):
    page, errors = open_city(browser,width)
    page.wait_for_function("!!window.lastPose")
    touch = width == 390
    press = page.tap if touch else page.click
    page.wait_for_function("lastPose.z<349")
    press("#explore")
    paused=page.evaluate("lastPose.z")
    page.wait_for_timeout(220)
    assert page.evaluate("lastPose.z")==paused
    for weather in ("fog","rain","clear"):
        page.select_option("#weather",weather)
        page.wait_for_function("v=>lastPose.weather===v",arg=weather)
        assert page.evaluate("lastPose.z")==paused
    press("#depthView")
    page.wait_for_function("lastPose.depthView===true")
    assert page.evaluate("lastPose.z")==paused
    press("#depthView")
    press("#explore")
    page.wait_for_function("lastPose.study?.layer===0",timeout=60000)
    assert page.evaluate("lastPose.z")==278
    press("#compare")
    page.wait_for_function("lastPose.study.depth")
    press("#next")
    page.wait_for_function("lastPose.study?.lift===1")
    press("#compare")
    page.wait_for_function("lastPose.study.shift")
    press("#next")
    page.wait_for_function("lastPose.study.layer===2 && !lastPose.study.reveal")
    assert page.get_attribute("#study a","href")=="scene/RoadLens.html?study=junction"
    press("#compare")
    page.wait_for_function("lastPose.study.brake && lastPose.study.seconds===4")
    assert abs(page.evaluate("lastPose.study.z-lastPose.z")-100/6)<1e-6
    press("#next")
    page.wait_for_function("lastPose.study.reveal && lastPose.study.seconds>0 && lastPose.study.seconds<4")
    press("#replayScene")
    frozen=page.evaluate("lastPose.study.seconds")
    page.wait_for_timeout(200)
    assert page.evaluate("lastPose.study.seconds")==frozen
    press("#replayScene")
    page.wait_for_function("lastPose.study.seconds===4", timeout=45000)
    press("#cameraProof")
    page.wait_for_function("lastPose.study.proof && lastPose.study.lift===0 && lastPose.study.seconds===0",timeout=30000)
    assert page.inner_text("#marker")=="Cross traffic"
    assert "keeps 10 m/s" in page.inner_text("#explain")
    fixed_pose=page.evaluate("[lastPose.x,lastPose.z,lastPose.yaw,lastPose.study.seconds]")
    press("#compare")
    page.wait_for_function("!lastPose.study.shift")
    assert page.inner_text("#marker")=="View blocked"
    assert "slows for a blind corner" in page.inner_text("#explain")
    assert page.evaluate("[lastPose.x,lastPose.z,lastPose.yaw,lastPose.study.seconds]")==fixed_pose
    press("#cameraProof")
    page.wait_for_function("lastPose.study.lift===1 && lastPose.study.seconds===4",timeout=30000)
    press("#compare")
    page.wait_for_function("!lastPose.study.brake && lastPose.study.z-lastPose.z===40")
    page.locator("#scrub input").press("Home")
    page.wait_for_function("lastPose.study.seconds===0")
    press("#next")
    page.wait_for_function("lastPose.turn?.seconds===0",timeout=30000)
    assert page.evaluate("!lastPose.turn.projected.length && !lastPose.turn.outcome.length")
    press("#next")
    page.wait_for_function("lastPose.turn.projected.length===2")
    forecast=page.evaluate("lastPose.turn.projected")
    assert page.evaluate("lastPose.turn.linked")
    assert forecast[1]["x"]-forecast[0]["x"]==-24
    assert forecast[0]["x"]==-231.5 and forecast[0]["z"]==237.5
    assert page.evaluate("lastPose.turn.outcome.length===0")
    page.select_option("#weather","fog")
    page.wait_for_function("lastPose.weather==='fog'")
    assert page.evaluate("lastPose.turn.projected")==forecast
    press("#next")
    page.wait_for_function("lastPose.turn.seconds===4 && lastPose.turn.outcome.length>0",timeout=45000)
    assert page.evaluate("lastPose.turn.projected")==forecast
    assert page.evaluate("lastPose.turn.actor.z<lastPose.turn.projected[1].z-15")
    assert "apart" in page.inner_text("#question")
    page.locator("#scrub input").press("Home")
    page.wait_for_function("lastPose.turn.seconds===-2")
    assert page.evaluate("lastPose.turn.outcome.length===0")
    press("#next")
    page.wait_for_function("!lastPose.study && !lastPose.turn")
    assert 240 <= page.evaluate("lastPose.z") <= 278
    assert page.evaluate("lastPose.destination.id")== "terminal"
    press("#radar")
    assert page.is_visible("#atlas") and page.locator("#places button").count()==7
    press('[data-id="terminal"]')
    press("#ride")
    page.wait_for_function("window.lastPose.speed > 1")
    assert page.get_attribute("#auto","aria-pressed")=="true"
    if touch:
        button = page.locator('[data-key="w"]').bounding_box()
        cdp=page.context.new_cdp_session(page)
        cdp.send("Input.dispatchTouchEvent",{"type":"touchStart","touchPoints":[
            {"x":button["x"]+18,"y":button["y"]+15}]})
        page.wait_for_function("document.querySelector('#auto').ariaPressed==='false'")
        cdp.send("Input.dispatchTouchEvent",{"type":"touchCancel","touchPoints":[]})
        assert page.locator("#pedals .active").count()==0
    else:
        page.keyboard.down("w")
        page.wait_for_function("window.lastPose.speed > 4")
        page.keyboard.down("d")
        page.wait_for_function("Math.abs(window.lastPose.yaw)>.12")
        page.keyboard.up("d")
        page.keyboard.up("w")
        page.keyboard.down("Space")
        page.wait_for_function("window.lastPose.speed===0")
        page.keyboard.up("Space")
    assert page.get_attribute("#auto","aria-pressed")=="false"
    press("#view")
    page.wait_for_function("window.lastPose.camera==='driver'")
    for direction in (-90,180,90,0):
        press(f'#angles button[value="{direction}"]')
        page.wait_for_function("d=>Math.abs(lastPose.look-d*Math.PI/180)<.01",arg=direction)
    press("#surround")
    page.wait_for_function("lastPose.camera==='surround' && lastPose.field.edge.length===361")
    press("#view")
    page.wait_for_function("lastPose.camera==='chase'")
    press("#radar")
    press('[data-id="wharf"]')
    press("#navigate")
    page.wait_for_function("window.lastPose.destination?.id==='wharf'")
    assert page.is_visible("#guide")
    press("#clear")
    assert not page.is_visible("#guide")
    assert not errors, errors
    page.close()
    print("Passed live city",width,flush=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--executable-path")
    options=parser.parse_args()
    launch=({"executable_path":options.executable_path,"args":["--use-gl=angle","--use-angle=swiftshader","--disable-accelerated-2d-canvas"]}
            if options.executable_path else {"channel":"chrome","headless":False})
    with sync_playwright() as pw:
        browser=pw.chromium.launch(**launch)
        page, errors=open_city(browser,1280,True)
        page.evaluate("advanceCity(6)")
        assert page.evaluate("lastPose.z")==350  # Reduced motion waits for Play.
        assert abs(page.evaluate("lastPose.hour")-6.6)<.01
        assert " ".join(page.inner_text("#welcome h1").split())=="What can a self-driving car see?"
        for mode in ("6","12","18","23"):
            page.select_option("#sunMode",mode)
            page.evaluate("advanceCity(1)")
            assert page.evaluate("lastPose.hour")==int(mode)
        page.select_option("#sunMode","cycle")
        page.click("#explore")
        page.evaluate("advanceCity(40)")
        assert 310<page.evaluate("lastPose.z")<330
        assert 23.5<page.evaluate("lastPose.hour")<23.6
        before=page.evaluate("lastPose.z")
        page.click("#start")
        page.evaluate("advanceCity(1)")
        assert 0<before-page.evaluate("lastPose.z")<2
        assert page.evaluate("lastPose.braking>0 && lastPose.destination.id==='terminal'")
        page.keyboard.press("l")
        page.evaluate("advanceCity(1)")
        assert page.evaluate("lastPose.braking")==0
        page.evaluate("document.querySelector('#inspect').click();advanceCity(1);document.querySelector('#commitBrake').click();advanceCity(1)")
        assert page.evaluate("lastPose.study.layer===1 && lastPose.study.brake")
        page.evaluate("document.querySelector('#next').click();advanceCity(1)")
        assert page.evaluate("lastPose.study.layer===2 && lastPose.study.seconds===4 && lastPose.study.brake")
        assert not errors, errors
        page.close()
        page,errors=open_city(browser,1280,True)
        page.evaluate("""advanceCity(1);document.querySelector('#predict').click();advanceCity(1);
          document.querySelector('#next').click();advanceCity(1)""")
        assert page.evaluate("lastPose.turn.projected[1].x-lastPose.turn.projected[0].x")==32
        page.evaluate("document.querySelector('#next').click();advanceCity(1)")
        assert "26.0 m" in page.inner_text("#question")
        assert not errors, errors
        page.close()
        page,errors=open_city(browser,1280,True)
        page.evaluate("""advanceCity(1);document.querySelector('#explore').click();advanceCity(92);
          document.querySelector('#resume').click();advanceCity(430)""")
        assert page.is_visible("#onward")
        assert page.evaluate("lastPose.speed===0 && Math.abs(lastPose.z-240)>=7")
        page.evaluate("document.querySelector('#onward').click();advanceCity(6)")
        assert page.evaluate("lastPose.guided && lastPose.destination.id==='spire' && lastPose.speed>0")
        assert not errors, errors
        page.close()
        page,errors=open_city(browser,1280,True)
        page.evaluate("advanceCity(1);document.querySelector('#start').click();advanceCity(14400)")
        assert abs(page.evaluate("lastPose.hour")-6.6)<.01
        page.select_option("#sunMode","real")
        page.evaluate("advanceCity(600)")
        assert abs(page.evaluate("lastPose.hour")-6.6-1/60)<.0001
        assert not errors, errors
        page.close()
        page,errors=open_city(browser,1280,True)
        assert page.evaluate(PIER_ST)
        assert not errors, errors
        print("Passed Pier St wrong-lane recovery and sensor modes",flush=True)
        page.close()
        page,errors=open_city(browser,1280,True)
        assert page.evaluate(TRAFFIC)
        assert not errors, errors
        print("Passed moving traffic and live forecasts",flush=True)
        page.close()
        page,errors=open_city(browser,1280,True)
        assert page.evaluate(SWEEP)==49
        assert not errors, errors
        print("Passed 49 junctions",flush=True)
        page.close()
        for width in (1280,390):
            live(browser,width)
        browser.close()


if __name__=="__main__":
    main()
