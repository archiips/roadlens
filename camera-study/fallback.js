// Descriptive replay for browsers without WebGL 2. Replaces only the contents
// of <main>; the #simulation dialog and its controls stay untouched. Uses the
// packaged recording only: recorded photographs, annotations and the junction
// forecast. No synthetic object is drawn over a recorded photograph.
function startFallback(recording, openSimulation){
  const main=document.querySelector("main");
  const frames=recording?.frames ?? [];
  const alt=main.querySelector("#plate")?.alt || "Recorded front-camera photograph of the street.";
  const make=(tag,props={},...children)=>{
    const el=document.createElement(tag);
    for(const [k,v] of Object.entries(props)){
      if(k==="class")el.className=v;
      else if(k==="text")el.textContent=v;
      else el.setAttribute(k,v);
    }
    el.append(...children);
    return el;
  };
  const svg=(tag,attrs={})=>{
    const el=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
    return el;
  };
  const seconds=ms=>(ms/1000).toFixed(2)+" s";

  const style=make("style",{text:`
main.fallback{position:static;height:auto;min-height:100svh;overflow:visible;
  padding:clamp(20px,4vh,40px) clamp(20px,5vw,90px) 24px;box-sizing:border-box}
main.fallback *{box-sizing:border-box}
main.fallback .fb-head{position:static;display:flex;justify-content:space-between;align-items:center}
main.fallback .fb-head strong{font-size:18px;letter-spacing:-.035em}
main.fallback .fb-label{font:11px "SF Mono",Menlo,monospace;letter-spacing:.10em;text-transform:uppercase;color:#d2dce4;margin:0}
main.fallback .fb-source{color:#ffce8b}
main.fallback h1{font-size:clamp(34px,4.2vw,64px);margin:18px 0 6px}
main.fallback h2{font:400 clamp(24px,2.4vw,34px)/1.1 "Baskerville",Georgia,serif;letter-spacing:-.03em;margin:0 0 8px}
main.fallback p{line-height:1.45;margin:0 0 10px}
main.fallback .fb-intro{max-width:62ch;color:#d9e3ea}
main.fallback .fb-grid{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:clamp(20px,3vw,48px);margin-top:20px;align-items:start}
main.fallback .fb-grid>section:last-child{grid-column:1/-1}
main.fallback figure{margin:0}
main.fallback .fb-photo{display:block;width:auto;max-width:100%;height:auto;max-height:66svh;margin:0 auto;border:1px solid #aec8da33}
main.fallback .fb-source{margin-bottom:8px}
main.fallback figcaption.fb-label{margin-top:8px}
main.fallback .fb-seek{display:grid;grid-template-columns:auto 1fr auto auto;align-items:center;gap:10px;margin:10px 0 16px;font-size:14px}
main.fallback .fb-seek input{width:100%;accent-color:#ffce8b;min-width:0}
main.fallback .fb-seek output{font:13px Menlo,monospace;min-width:6ch}
main.fallback button{color:#ffce8b;padding:8px 0}
main.fallback button:hover{color:#fff1d6}
main.fallback dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;margin:0 0 12px;font-size:15px;line-height:1.4}
main.fallback dt{font:11px Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;color:#ffce8b;padding-top:3px}
main.fallback dd{margin:0}
main.fallback section{border-top:1px solid #aec8da33;padding-top:16px;margin-bottom:22px}
main.fallback .fb-plan{display:block;width:100%;max-width:520px;height:auto;max-height:34svh;margin:6px 0 8px}
main.fallback .fb-plan text{fill:#c3cdd9;font:11px Menlo,monospace}
main.fallback .fb-key{font-size:13px;color:#c3cdd9}
main.fallback .fb-key i{display:inline-block;width:18px;height:0;border-top:2px solid;vertical-align:middle;margin:0 6px 0 12px}
main.fallback .fb-key i:first-child{margin-left:0}
@media(min-width:1200px){main.fallback .fb-grid{grid-template-columns:minmax(0,4fr) minmax(0,4fr) minmax(0,5fr)}
  main.fallback .fb-grid>section:last-child{grid-column:auto}
  main.fallback .fb-grid>section{border-top:0;padding-top:0}}
@media(max-width:800px){main.fallback .fb-grid{grid-template-columns:1fr}
  main.fallback .fb-photo{max-height:55svh}}
@media(prefers-reduced-motion:reduce){main.fallback *{transition:none!important;animation:none!important;scroll-behavior:auto!important}}
`});

  main.className="fallback";
  main.setAttribute("aria-label","Descriptive replay of the work-zone crossing");
  const head=make("div",{class:"fb-head"},make("strong",{text:"RoadLens"}),make("span",{class:"fb-label",text:"Washington, DC"}));
  const title=make("h1",{text:"The crossing"});
  const intro=make("p",{class:"fb-intro",text:"3D is unavailable. Step through the photographs, move the truck in a simulation or compare a forecast with the recorded path."});
  if(recording?.version!==1 || !frames.length){
    main.replaceChildren(style,head,title,make("p",{class:"fb-intro",role:"alert",
      text:"The recording is unavailable. Open the packaged RoadLens.html file."}));
    return;
  }

  // Recorded photographs.
  const last=frames.length-1;
  let index=Math.max(0,Math.min(last,Number.isInteger(recording.start)?recording.start:0));
  const source=make("p",{class:"fb-label fb-source"});
  const photo=make("img",{class:"fb-photo",width:String(frames[0].intrinsics?.width_px||1550),
    height:String(frames[0].intrinsics?.height_px||2048)});
  const figcaption=make("figcaption",{class:"fb-label"});
  const slider=make("input",{type:"range",id:"fbFrame",min:"0",max:String(last),step:"1",
    "aria-label":"Recorded frame"});
  const clock=make("output",{for:"fbFrame"});
  const prev=make("button",{type:"button",text:"← Previous"});
  const next=make("button",{type:"button",text:"Next →"});
  const seek=make("div",{class:"fb-seek"},prev,slider,clock,next);
  const figure=make("figure",{},photo,figcaption);

  const truckText=make("dd"), hiddenText=make("dd");
  const simButton=make("button",{type:"button","aria-haspopup":"dialog",text:"Move the truck ↗"});
  const simNote=make("p",{class:"fb-key"});
  const frameInfo=make("section",{"aria-labelledby":"fbFrameTitle"},
    make("h2",{id:"fbFrameTitle",text:"What this frame records"}),
    make("dl",{},
      make("dt",{text:"Recorded"}),make("dd",{text:"The photograph from the vehicle’s front camera at this moment. "+
        "It shows only what that camera saw."}),
      make("dt",{text:"Annotated"}),truckText,
      make("dt",{text:"Hidden"}),hiddenText,
      make("dt",{text:"Unknown"}),make("dd",{text:"Whether anyone is in the area behind the truck. "+
        "No person is assumed, and the photograph cannot show what the truck covers."})),
    simButton,simNote);

  function show(i){
    index=Math.max(0,Math.min(last,i));
    const frame=frames[index], t=seconds(frame.ms), total=seconds(frames[last].ms);
    photo.src="data:image/jpeg;base64,"+frame.photo;
    photo.alt=alt+" Recorded frame "+(index+1)+" of "+frames.length+" at "+t+".";
    const sensor=frame.intrinsics?.sensor_name;
    source.textContent="AV2 · Recorded front camera";
    if(sensor)source.title=sensor;
    figcaption.textContent="Frame "+(index+1)+" of "+frames.length+" · "+t+" of "+total;
    slider.value=String(index);
    slider.setAttribute("aria-valuetext",t+", frame "+(index+1)+" of "+frames.length);
    clock.textContent=t;
    prev.disabled=index===0;next.disabled=index===last;
    const truck=!!frame.truck;
    truckText.textContent=truck?"The dataset supplies the truck’s 3D box. The street map supplies the crossing. Both appear in the simulation.":
      "The truck has no box annotation in this frame. The map locates the crossing.";
    hiddenText.textContent=truck?"From the fixed front camera, the truck box can block sightlines to part of "+
      "the crossing. The simulation counts which sampled sightlines it blocks.":
      "Without a truck annotation, what the truck hides here is unknown.";
    simButton.disabled=!truck || typeof openSimulation!=="function";
    simNote.textContent=simButton.disabled?(truck?"The visibility simulation is unavailable.":
      "No truck annotation in this frame, so the simulation is unavailable."):
      "Opens a synthetic, visibility-only plan frozen at "+t+".";
  }
  slider.addEventListener("input",()=>show(Number(slider.value)));
  prev.onclick=()=>show(index-1);
  next.onclick=()=>show(index+1);
  simButton.onclick=()=>{if(!simButton.disabled)openSimulation(frames[index]);};
  const dialog=document.querySelector("#simulation");
  dialog?.addEventListener("close",()=>{
    if(main.contains(simButton) && (!document.activeElement || document.activeElement===document.body ||
       dialog.contains(document.activeElement)))simButton.focus();
  });

  // Junction forecast against the recorded outcome (annotated positions only).
  const junction=recording.futures?.junction;
  const forecastSection=make("section",{"aria-labelledby":"fbForecastTitle"},
    make("h2",{id:"fbForecastTitle",text:"Where will the junction car go?"}));
  if(junction?.forecast?.view?.length>1 && junction.observed?.length){
    const {forecast,observed,history}=junction;
    const horizon=forecast.horizon;
    const outcome=observed.filter(r=>r.seconds<=horizon+1e-6);
    const end=outcome.at(-1);
    const past=(history??[]).filter(r=>r.seconds>=-1.05 && r.seconds<=0).map(r=>r.point);
    const kmh=Math.hypot(forecast.velocity[0],forecast.velocity[1])*3.6;
    const plan=([x,,z])=>[x,-z];
    // Keep the plot framing independent of the held-out path. Leave a full
    // forecast distance on either side of the car for a possible turn.
    const [cx,cy]=plan(forecast.view[0]);
    const [tx,ty]=plan(forecast.view.at(-1));
    const reach=Math.hypot(tx-cx,ty-cy);
    const all=[...past,...forecast.view].map(plan);
    all.push([cx-reach,cy-reach],[cx+reach,cy+reach]);
    const xs=all.map(p=>p[0]), ys=all.map(p=>p[1]);
    const pad=4, minX=Math.min(...xs)-pad, minY=Math.min(...ys)-pad;
    const w=Math.max(...xs)+pad-minX, h=Math.max(...ys)+pad-minY;
    const scale=Math.min(480/w,300/h);
    const at=p=>{const [x,y]=plan(p);return [(x-minX)*scale+20,(y-minY)*scale+10];};
    const line=points=>points.map((p,i)=>(i?"L":"M")+at(p).map(n=>n.toFixed(1)).join(",")).join("");
    const width=Math.ceil(w*scale+40), height=Math.ceil(h*scale+40);
    const figureSvg=svg("svg",{class:"fb-plan",viewBox:`0 0 ${width} ${height}`,role:"img"});
    const pastPath=svg("path",{d:line(past.length?past:[forecast.view[0]]),fill:"none",stroke:"#d1ecfa","stroke-width":"2.5"});
    const forecastPath=svg("path",{d:line(forecast.view),fill:"none",stroke:"#ffc47d","stroke-width":"2.5","stroke-dasharray":"6 5"});
    const observedGroup=svg("g",{});
    observedGroup.append(svg("path",{d:line(outcome.map(r=>r.view)),fill:"none",stroke:"#fffaf1","stroke-width":"2.5"}));
    const [ex,ey]=at(end.view);
    observedGroup.append(svg("circle",{cx:ex.toFixed(1),cy:ey.toFixed(1),r:"5",fill:"#fffaf1"}));
    observedGroup.setAttribute("visibility","hidden");
    const [sx,sy]=at(forecast.view[0]);
    const startDot=svg("circle",{cx:sx.toFixed(1),cy:sy.toFixed(1),r:"6",fill:"none",stroke:"#8be8fa","stroke-width":"2"});
    const bar=10*scale, barY=height-12;
    const scaleBar=svg("path",{d:`M20 ${barY}h${bar.toFixed(1)}`,stroke:"#c3cdd9","stroke-width":"2"});
    const scaleText=svg("text",{x:(26+bar).toFixed(1),y:String(barY+4)});
    scaleText.textContent="10 m";
    figureSvg.append(pastPath,forecastPath,observedGroup,startDot,scaleBar,scaleText);

    // Side of the straight forecast where the recorded car ends (view x is right, z forward).
    const a=forecast.view[0], b=forecast.view.at(-1);
    const dir=[b[0]-a[0],b[2]-a[2]], off=[end.view[0]-b[0],end.view[2]-b[2]];
    const lateral=(dir[0]*off[1]-dir[1]*off[0])/(Math.hypot(...dir)||1);
    const turn=Math.abs(lateral)<2?"stays close to the straight path":lateral<0?"turns right":"turns left";
    const label=()=>figureSvg.setAttribute("aria-label",
      "Top-down plan from track annotations. A solid blue line shows the last second of recorded track. "+
      "A dashed amber line shows the forecast for "+horizon+" s."+
      (revealed?" The white line follows the recorded car, which "+turn+".":" The recorded path is hidden until revealed."));
    let revealed=false;
    const reveal=make("button",{type:"button","aria-expanded":"false",text:"Reveal recording"});
    const result=make("p",{role:"status"});
    const key=make("p",{class:"fb-key"});
    function update(){
      observedGroup.setAttribute("visibility",revealed?"visible":"hidden");
      reveal.setAttribute("aria-expanded",String(revealed));
      reveal.textContent=revealed?"Hide recording":"Reveal recording";
      result.textContent=revealed?"Recorded outcome — the car "+turn+". After "+end.seconds.toFixed(2)+
        " s the straight forecast is "+end.error.toFixed(2)+" m from the recorded position.":"";
      key.replaceChildren(make("i",{style:"color:#d1ecfa"}),"Recorded track, last second",
        make("i",{style:"color:#ffc47d;border-top-style:dashed"}),"Forecast",
        ...(revealed?[make("i",{style:"color:#fffaf1"}),"Recorded path"]:[]));
      label();
    }
    reveal.onclick=()=>{revealed=!revealed;update();};
    forecastSection.append(
      make("p",{text:"A car nears the junction at "+kmh.toFixed(1)+" km/h. A constant-velocity forecast holds "+
        "the velocity from one second of track history and extends it straight ahead for "+horizon+" s. "+
        "Will the car keep going straight?"}),
      figureSvg,key,reveal,result);
    update();
  }else forecastSection.append(make("p",{text:"The junction forecast is not in this recording."}));

  const left=make("div",{},source,figure,seek);
  main.replaceChildren(style,head,title,intro,make("div",{class:"fb-grid"},left,frameInfo,forecastSection),
    make("p",{class:"fb-label",text:"Paths use AV2 track annotations. The forecast assumes constant velocity."}));
  show(index);
}
export {startFallback};
