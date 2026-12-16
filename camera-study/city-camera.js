"use strict";
(() => {
  if (location.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(location.hostname)) return;
  const button = document.querySelector("#cameraDetections");
  const panel = document.querySelector("#cameraSample");
  const status = panel.querySelector("output");
  const preview = panel.querySelector("canvas");
  const brakeReadout = panel.querySelector("#cameraBrake");
  const sample = document.createElement("canvas");
  const pixels = sample.getContext("2d", {willReadFrequently:true});
  const city = document.querySelector("#city");
  const world = document.querySelector("#world");
  const truth = window.cityCameraTruth;
  const cameraView = truth.observe(world);
  const colors = {match:"#5eead4",miss:"#ffd479",extra:"#ff8f90",unscored:"#c4cdd2"};
  const labels = ("person,bicycle,car,motorcycle,airplane,bus,train,truck,boat,traffic light,fire hydrant,"+
    "stop sign,parking meter,bench,bird,cat,dog,horse,sheep,cow,elephant,bear,zebra,giraffe,backpack,"+
    "umbrella,handbag,tie,suitcase,frisbee,skis,snowboard,sports ball,kite,baseball bat,baseball glove,"+
    "skateboard,surfboard,tennis racket,bottle,wine glass,cup,fork,knife,spoon,bowl,banana,apple,"+
    "sandwich,orange,broccoli,carrot,hot dog,pizza,donut,cake,chair,couch,potted plant,bed,dining table,"+
    "toilet,tv,laptop,mouse,remote,keyboard,cell phone,microwave,oven,toaster,sink,refrigerator,book,"+
    "clock,vase,scissors,teddy bear,hair drier,toothbrush").split(",");
  let enabled = false, pending = null, next = 0, generation = 0;
  const braking = window.cityBraking;
  const findClearance = window.cityContact.clearance;
  const cameraTracker = window.cityCameraTracking.create(window.cityTracking,braking,window.cityPerception.plan,findClearance);
  const review = window.createCityCameraReview({paint,score,prepare,infer,showBrakes});

  function active(){
    return enabled && city.dataset.camera === "driver" && !document.hidden &&
      !city.matches(".studying, .intro") && !city.querySelector("dialog[open]") &&
      document.querySelector("#depthView").getAttribute("aria-pressed") !== "true";
  }

  window.cityCameraMonitoring = active;

  function refresh(){
    const visible = active();
    if (panel.hidden === !visible) return;
    panel.hidden = !visible;
    generation++;
    if (!visible) {
      preview.hidden = true;
      if (!document.querySelector("#cameraReview").open) cameraTracker.reset();
    } else {
      setStatus("Waiting for camera frame");
      brakeReadout.replaceChildren();
      next = 0;
    }
  }

  function setStatus(message){
    if (status.textContent !== message) status.textContent = message;
  }

  button.hidden = false;
  button.onclick = () => {
    enabled = !enabled;
    button.setAttribute("aria-pressed", String(enabled));
    refresh();
  };
  document.addEventListener("visibilitychange", refresh);
  const state = new MutationObserver(refresh);
  state.observe(city, {attributes:true, attributeFilter:["class","data-camera"]});
  for (const dialog of city.querySelectorAll("dialog")) state.observe(dialog, {attributes:true, attributeFilter:["open"]});
  state.observe(document.querySelector("#depthView"), {attributes:true, attributeFilter:["aria-pressed"]});

  function showBrakes(container,comparison){
    container.replaceChildren();
    container.hidden=!comparison;
    if(!comparison)return;
    if(!comparison.camera){
      container.textContent="Face forward to compare brake requests.";
      return;
    }
    const {sim,camera,speed}=comparison;
    const disagreement=sim.recommendation.wouldBrake!==camera.recommendation.wouldBrake;
    const title=document.createElement("div");
    title.className="camera-brake-title";
    title.textContent=(disagreement?"Brake requests differ":"Brake requests agree")+" · Sample at "+Math.round(speed*3.6)+" km/h";
    container.append(title);
    for(const [source,entry] of [["Sim 360°",sim],["NanoDet",camera]]){
      const row=document.createElement("div"), name=document.createElement("strong");
      const {wouldBrake,limit,reason}=entry.recommendation;
      name.textContent=source;
      const line=wouldBrake?"Brake to "+Math.round(limit*3.6)+" km/h · "+reason:"No brake request";
      row.className=wouldBrake?"brake-requested":"";
      row.append(name," "+line+" · "+entry.count+" tracked"+(entry.coasting?", "+entry.coasting+" last seen":""));
      container.append(row);
    }
  }

  function score(detections, reference){
    const {results,misses} = reference ? truth.compare(detections,reference) :
      {results:detections.map(detection=>({detection,status:"unscored"})),misses:[]};
    const count=type=>results.filter(r=>r.status===type).length;
    const extra=count("extra");
    const text=reference ? count("match")+" matched · "+misses.length+" missed · "+extra+
      " extra · "+count("unscored")+" unscored" : "Simulation boxes unavailable";
    return {results,misses,text,hasError:misses.length>0||extra>0};
  }

  function paint(canvas,entry,scale){
    const {image,score:{results,misses}}=entry;
    canvas.width=image.width;
    canvas.height=image.height;
    const display=canvas.getContext("2d");
    display.putImageData(image,0,0);
    const unit=1/scale;
    display.lineWidth=1.5*unit;
    display.font="bold "+11*unit+"px system-ui";

    function box([x1,y1,x2,y2],label,type){
      display.strokeStyle = colors[type];
      display.setLineDash(type==="miss" ? [4*unit,3*unit] : []);
      display.strokeRect(x1, y1, x2-x1, y2-y1);
      if (!label) return;
      const width = display.measureText(label).width+8*unit;
      const left = Math.max(0, Math.min(x1, canvas.width-width));
      const top = Math.max(0, y1-16*unit);
      display.fillStyle = "#102527";
      display.fillRect(left, top, width, 16*unit);
      display.fillStyle = colors[type];
      display.fillText(label, left+4*unit, top+12*unit);
    }
    for (const missed of misses) box(missed.box,"","miss");
    for (const {detection,status:type} of results){
      const [id,confidence,...bounds]=detection;
      const track=entry.trackLabels?.get(detection);
      const tag=track?" · C"+track.id+(track.speed===null?"":" "+Math.round(track.speed*3.6)+" km/h"):"";
      const label = (labels[id] || "Class "+id)+" "+Math.round(confidence*100)+"%"+tag;
      box(bounds,type==="extra"?"Extra "+label:label,type);
    }
  }

  function prepare(image){
    const {width,height,data}=image;
    const frame=new Uint8Array(4+data.length);
    const header=new DataView(frame.buffer);
    header.setUint16(0,width);
    header.setUint16(2,height);
    frame.set(data,4);
    return frame;
  }

  async function infer(frame,wanted){
    while (pending) await pending.catch(()=>{});
    if (!wanted()) throw Error("Sample superseded");
    const request=new AbortController();
    const timeout=setTimeout(()=>request.abort(),12000);
    pending=fetch("/api/nanodet",{method:"POST",headers:{"Content-Type":"application/octet-stream"},
      body:frame,signal:request.signal}).then(response=>{
      if (!response.ok) throw Error("Detector unavailable");
      return response.json();
    });
    try {
      return await pending;
    } finally {
      pending=null;
      clearTimeout(timeout);
    }
  }

  window.cityCameraSample = function capture(state,parked,grid){
    if (!active() || pending || performance.now() < next || world.classList.contains("pending")) return;
    // The beauty canvas is the clean scene. The upper canvas in that mode
    // contains the fictional sensor field and driving aids.
    const source = world.classList.contains("overlay") ? document.querySelector("#worldBeauty") : world;
    if (!source?.width || !source.height) return;
    const scale = Math.min(1, 640/Math.max(source.width, source.height));
    const width = Math.round(source.width*scale), height = Math.round(source.height*scale);
    if (width < 16 || height < 16) return;
    const started = performance.now();
    next = started+420;
    if (sample.width !== width) sample.width = width;
    if (sample.height !== height) sample.height = height;
    // Copy synchronously after rendering, before WebGL can discard its buffer.
    let image;
    try {
      pixels.drawImage(source, 0, 0, width, height);
      image = pixels.getImageData(0, 0, width, height);
    } catch {
      preview.hidden = true;
      setStatus("Camera pixels unavailable");
      next = started+2500;
      return;
    }
    // Capture both the image and its reference before starting the asynchronous request.
    const view=cameraView();
    const matrix=view&&Array.from(view.matrix);
    const reference=truth.snapshot(view,state,parked,width,height,window.cityPerception.scan);
    const {x,z,yaw,speed,time,hour,weather,look,pitch,still,cars,walkers,vans,signals}=state;
    const scene={x,z,yaw,speed,time,hour,weather,look,pitch,still,cars,walkers,vans,signals,camera:"driver",station:true};
    const ego={x,z,yaw,speed,time};
    const sim=state.sensorPlanning;
    const forwardView=matrix&&sim&&Math.abs(look||0)<.28&&Math.abs(pitch||0)<.25&&speed>=0;
    const simSample=forwardView?{count:sim.count,coasting:sim.coasting,
      recommendation:braking.recommendation(ego,sim.policy,sim.forward,findClearance)}:null;
    const revision=generation;
    const wanted=()=>active()&&revision===generation;
    infer(prepare(image),wanted).then(detections=>{
      if (!wanted()) return;
      const camera=forwardView?cameraTracker.sample(detections,matrix,image,ego,grid):null;
      if(!camera)cameraTracker.reset();
      const trackLabels=new Map();
      if(camera) for(const [index,track] of camera.byDetection)trackLabels.set(detections[index],track);
      const comparison={sim:simSample,camera,speed};
      const scored=score(detections,reference);
      if(camera&&simSample.recommendation.wouldBrake!==camera.recommendation.wouldBrake)scored.brakesDiffer=true;
      const entry={image,score:scored,scene,parked,trackLabels,comparison};
      review.push(entry);
      paint(preview,entry,Math.min(panel.clientWidth/width,innerHeight*.26/height));
      setStatus(entry.score.text);
      showBrakes(brakeReadout,comparison);
      status.title="Local inference round trip "+Math.round(performance.now()-started)+" ms";
      preview.hidden=false;
    }).catch(()=>{
      if (!wanted()) return;
      preview.hidden=true;
      brakeReadout.replaceChildren();
      setStatus("NanoDet unavailable · check the local camera server");
      next=performance.now()+2500;
    });
  };
})();
