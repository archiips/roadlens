import {sightlines} from "./visibility.mjs";
import {setupSimulation} from "./simulation.mjs";
import {startFallback} from "./fallback.js";
const $ = selector => document.querySelector(selector);
// Per-frame overlay updates write only changed values; rewriting identical
// text still forces layout and repaint of the shadowed labels.
const put=(el,text)=>{if(el.textContent!==text)el.textContent=text;};
const mark=(el,name,value)=>{if(el.getAttribute(name)!==value)el.setAttribute(name,value);};
const canvas = $("canvas"), slider = $("#position");
const main=$("main");
const guided=()=>main.classList.contains("guided");
let comparing=false, guess="", revealed=false, savedFrame;
let lead=null, openingSeconds;
const scenario=()=>$("#case").value==="junction"?window.recording.futures.junction:window.recording.futures;
let plate = $("#plate");
const stages = [
  ["Mapped street · LiDAR", "The crossing", "Can the vehicle see past the truck?"],
  ["Front camera · 1.2 s recording", "At street level", "Play the short approach or drag the timeline to freeze a frame."],
  ["Blindspot · truck box estimate", "What’s hidden?", "You moved. The vehicle’s camera stayed put."],
];
const mix = (a, b, t) => a + (b - a) * t;
const clamp = n => Math.max(0, Math.min(1, n));
const smooth = t => clamp(t) ** 2 * (3 - 2 * clamp(t));
const subtract = (a,b) => a.map((v,i) => v-b[i]);
const dot = (a,b) => a.reduce((sum,v,i) => sum+v*b[i],0);
const unit = a => a.map(v => v/Math.hypot(...a));
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const lerp = (a,b,t) => a.map((v,i)=>mix(v,b[i],t));
let render, motion, tick, position=0, ready=false;
// Guided film state: `dawn` dissolves the photograph into the measured street at
// the calibrated pose (0 photo, 1 measured); `accent` is a one-off arrival pulse.
const FILM_MS=6400, HOLD=.31;
let dawn=0, accent=0, accentTick;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

// Motion detail. Every cloud retains its original blend order. Motion uses 64 index buckets
// (see decodePoints), so any bucket prefix is an evenly spread, stable subset
// and a redraw only changes the draw count, never a GPU buffer. Busy movement
// uses a subset only after full-detail motion frames are measured slow, and
// full detail returns as soon as movement settles. Photos, overlays, the
// context toggle, ray math and forecasts are unaffected.
// ?motion-detail=low forces the subset (tests); ?motion-detail=full disables it.
// Each cloud keeps at least MIN_POINTS so the small camera sweep stays readable
// while the 343k-point street context thins further.
const BUCKETS=64, MIN_POINTS=4000, SLOW_MS=34, TARGET_MS=22, SETTLE_MS=180;
const REVERSED=Array.from({length:BUCKETS},(_,i)=>parseInt(i.toString(2).padStart(6,"0").split("").reverse().join(""),2));
const detailMode=new URLSearchParams(location.search).get("motion-detail");
let detail=1, drawnDetail=1, motionFraction=detailMode==="low"?1/12:1;
let probe=0, probeTime=0, frameCount=0, busyFrame=0, busyAt=0;
const frameSamples={full:[],low:[]};
const median=list=>[...list].sort((a,b)=>a-b)[list.length>>1];
function watchFrames(now){
  frameCount++;
  if(probeTime && now-probeTime<1000){
    const list=frameSamples[drawnDetail<1?"low":"full"];
    list.push(now-probeTime);
    if(list.length>5)list.shift();
  }
  probeTime=now;
  // Two rAF callbacks without movement, and a short pause, end the busy state
  // (a time-only check would fire between slow frames).
  if(frameCount-busyFrame>=2 && now-busyAt>=SETTLE_MS){probe=0;settle();return;}
  probe=requestAnimationFrame(watchFrames);
}
function busy(){
  const floor=1/BUCKETS;
  if(detailMode!=="full" && detailMode!=="low"){
    const full=frameSamples.full, low=frameSamples.low;
    // Three samples normally; two suffice when both are clearly slow, so a
    // fresh page spends fewer full-cost frames before adapting.
    const slow=list=>list.length>=3 && median(list)>SLOW_MS ||
      list.length>=2 && Math.min(list.at(-1),list.at(-2))>2*SLOW_MS;
    if(motionFraction===1 && slow(full)){
      motionFraction=Math.max(floor,Math.min(.5,TARGET_MS/median(full)));
      low.length=0;
    }else if(motionFraction<1 && motionFraction>floor && slow(low)){
      motionFraction=Math.max(floor,motionFraction*TARGET_MS/median(low));
      low.length=0;
    }
  }
  detail=motionFraction;
  busyAt=performance.now();busyFrame=frameCount;
  if(!probe){probeTime=0;probe=requestAnimationFrame(watchFrames);}
}
function visibleCount(m){
  if(!m.ends || detail>=1)return m.count;
  let k=Math.max(1,Math.ceil(detail*BUCKETS));
  while(k<BUCKETS && m.ends[k]<MIN_POINTS)k++;
  return m.ends[k];
}
function settle(){
  const was=detail;
  detail=1;
  if(was<1 && ready)display(position);
}

function shaderProgram(gl) {
  const program = gl.createProgram();
  for (const [kind,src] of [
    [gl.VERTEX_SHADER,`#version 300 es
      in vec3 point, color; uniform vec3 eye; uniform mat3 basis;
      uniform vec2 focal, offset; uniform float scale, radius, coverage;
      uniform float curtain, lift, depthColor;
      uniform bool scenery;
      uniform mat4 contextToView;
      out vec3 tint; out float exposure;
      void main() {
        vec3 world=point*scale;
        if(scenery)world=(contextToView*vec4(world,1.)).xyz;
        vec3 q=basis*(world-eye);
        gl_Position=vec4(q.xy*focal+offset*q.z, 1.0004*q.z-0.10002,q.z);
        gl_PointSize=clamp(radius*13.0/max(q.z,0.2),radius*.40,radius)*coverage;
        float reflectance=dot(color,vec3(.21,.72,.07));
        float height=1.0-smoothstep(-3.,1.6,point.y*scale);
        tint=mix(vec3(.24,.57,.75),vec3(.70,.87,.98),height)*(.55+reflectance);
        tint=mix(tint,vec3(1.,.81,.51),smoothstep(.69,.91,reflectance));
        if(scenery){
          float wall=1.-smoothstep(-4.,1.,world.y);
          float light=smoothstep(.04,.46,reflectance);
          vec3 slate=mix(vec3(.10,.23,.31),vec3(.30,.54,.63),wall);
          tint=mix(slate,vec3(1.,.74,.39),light);
          gl_PointSize=clamp(225./max(q.z,1.),2.,5.)*coverage;
        }else{
          tint*=1.-.28*lift;
        }
        vec3 depthTint=mix(vec3(1.,.67,.23),vec3(.20,.85,1.),smoothstep(12.,42.,length(world)));
        tint=mix(tint,depthTint,depthColor);
        // Editorial near-to-far reveal. Depth is metric, timing is artistic.
        float range=length(point*scale);
        float edge=curtain-log2(1.+range);
        exposure=smoothstep(-.42,.42,edge);
        float rim=1.-smoothstep(.0,.45,abs(edge));
        tint=mix(tint,vec3(.94,.83,.62),rim*.8);
        tint*=1.-smoothstep(68.,160.,q.z)*.7;
      }`],
    [gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float; in vec3 tint; in float exposure; uniform vec4 ink; uniform bool colored;
      out vec4 pixel;
      void main(){
        if(!colored){pixel=ink;return;}
        vec2 delta=gl_PointCoord-.5;
        float r=dot(delta,delta);
        if(exposure<=0. || r>.25) discard;
        pixel=vec4(tint*(1.35-2.*r), ink.a*exposure*(1.-smoothstep(.035,.25,r)));
      }`],
  ]) {
    const shader=gl.createShader(kind);
    gl.shaderSource(shader,src); gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  return program;
}

function makeRenderer(gl, scene, cloud, p, context) {
  gl.useProgram(p);
  const uniform = Object.fromEntries(["eye","basis","focal","offset","scale","radius","ink","colored","curtain","contextToView","scenery","lift","depthColor","coverage"]
    .map(name=>[name,gl.getUniformLocation(p,name)]));
  const point=gl.getAttribLocation(p,"point"), color=gl.getAttribLocation(p,"color");
  function mesh(data, packed=false) {
    const vao=gl.createVertexArray(); gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
    gl.enableVertexAttribArray(point);
    gl.vertexAttribPointer(point,3,packed?gl.SHORT:gl.FLOAT,false,packed?10:0,0);
    if(packed) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,data.order,gl.STATIC_DRAW);
      gl.enableVertexAttribArray(color);
      gl.vertexAttribPointer(color,3,gl.UNSIGNED_BYTE,true,10,6);
    }
    return {vao,count:packed?data.byteLength/10:data.length/3,ends:packed?data.ends:null};
  }
  const floats=vertices=>mesh(new Float32Array(vertices.flat()));
  const segments=line=>line.slice(1).flatMap((v,i)=>[line[i],v]);
  const points=mesh(cloud,true);
  if(!context.mesh)context.mesh=mesh(decodePoints(context),true);
  const roads=[];
  // Pair map boundaries by normalized arc length. This schematic fill never
  // participates in the visibility calculation or the depth buffer.
  function resample(edge,n){
    const dist=[0];
    for(let i=1;i<edge.length;i++)dist.push(dist[i-1]+Math.hypot(...subtract(edge[i],edge[i-1])));
    let j=1;
    return Array.from({length:n+1},(_,i)=>{
      const t=i*dist.at(-1)/n;
      while(j<edge.length-1 && dist[j]<t)j++;
      return lerp(edge[j-1],edge[j],(t-dist[j-1])/(dist[j]-dist[j-1]||1));
    });
  }
  for(const pair of scene.roadPairs){
    const [left,right]=pair.map(i=>scene.lanes[i]);
    const n=Math.max(left.length,right.length);
    const a=resample(left,n), b=resample(right,n);
    for(let i=1;i<=n;i++)roads.push(a[i-1],b[i-1],a[i],b[i-1],b[i],a[i]);
  }
  const pavement=floats(roads);
  const lanes=floats(scene.lanes.flatMap(segments));
  const crossing=floats(segments([...scene.crossing,scene.crossing[0]]));
  const corners=scene.truck ?? [];
  const edges=floats(corners.flatMap((v,i)=>[1,2,4].filter(bit=>i<(i^bit)).flatMap(bit=>[v,corners[i^bit]])));
  const faces=floats(!scene.truck?[]:[[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]]
    .flatMap(([a,b,c,d])=>[a,b,c,a,c,d].map(i=>corners[i])));
  const origin=[0,0,0];
  const samples=sightlines(scene);
  const blocked=samples.filter(s=>s.state==="blocked");
  const example=blocked[Math.floor(blocked.length/2)];
  const patches=floats(blocked.flatMap(({point:[x,y,z]})=>{
    const a=[x-.10,y,z-.16],b=[x+.10,y,z-.16],c=[x+.10,y,z+.16],d=[x-.10,y,z+.16];
    return [a,b,c,a,c,d];
  }));
  const pointAt=t=>example.point.map(n=>n*t);
  // Crossed ribbons remain readable from both overhead and oblique angles.
  function ribbon(start,end,width){
    return [[width,0,0],[0,width,0]].flatMap(axis=>{
      const side=(t,sign)=>pointAt(t).map((n,i)=>n+sign*axis[i]);
      const a=side(start,-1), b=side(start,1), c=side(end,1), d=side(end,-1);
      return [a,b,c,a,c,d];
    });
  }
  const beam=floats(example?ribbon(0,example.near,.095):[]);
  const halo=floats(example?ribbon(0,example.near,.38):[]);
  const shadow=floats(example?Array.from({length:14},(_,i)=>
    ribbon(mix(example.far,1,i/14),mix(example.far,1,(i+.6)/14),.11)).flat():[]);
  const fan=floats(blocked.length?[origin,blocked[0].point,blocked.at(-1).point]:[]);
  const sensorMark=floats([.8,1.1].flatMap(radius=>segments(Array.from({length:49},(_,i)=>
    [radius*Math.cos(i*Math.PI/24),0,radius*Math.sin(i*Math.PI/24)]))));
  const beacon=floats([[-.63,0,-.52],[.63,0,-.52],[0,0,1.1]]);
  const anchor=scene.crossing.reduce((a,v)=>a.map((n,i)=>n+v[i]/4),[0,0,0]);
  const k=scene.intrinsics;
  gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  function draw(m, mode, rgba, packed=false, grow=1) {
    gl.bindVertexArray(m.vao);
    gl.uniform1i(uniform.colored,packed?1:0);
    gl.uniform1f(uniform.scale,packed ? .01 : grow);
    gl.uniform4fv(uniform.ink,rgba);
    const count=visibleCount(m);
    if(count<m.count)gl.drawElements(mode,count,gl.UNSIGNED_INT,0);
    else gl.drawArrays(mode,0,count);
  }
  const truckCentre=scene.truck?corners.reduce((c,v)=>c.map((n,i)=>n+v[i]/8),[0,0,0]):anchor;
  // Viewpoint for a path position (0 overview, 1 calibrated photo, 2 exterior).
  // The guided film eases every part of the move with one parameter, rising
  // straight from the car's camera instead of side-stepping first.
  function pose(pos,w,h,film){
    const cover=Math.max(w/k.width_px,h/k.height_px);
    const focal=[2*k.fx_px*cover/w,-2*k.fy_px*cover/h];
    const principal=[(2*k.cx_px-k.width_px)*cover/w,(k.height_px-2*k.cy_px)*cover/h];
    const crop = Math.max(0,k.width_px*cover-w);
    const shift = Math.min(crop/2, Math.max(0, -.21*w - (k.cx_px-k.width_px/2+k.fx_px*anchor[0]/anchor[2])*cover));
    principal[0] += 2*shift/w;
    const target=principal.map((n,i)=>n+focal[i]*anchor[i]/anchor[2]);
    target[1] += .23*(1-smooth(pos));
    target[0] += (w>700 ? .44 : .26)*(1-smooth(pos));
    // Hold the landmark in frame while allowing a wider field of view high above the street.
    const approach=smooth(pos);
    // Ease through the original side-step and rise to frame both ray endpoints.
    const lift=film?clamp(pos-1):smooth((pos-1.18)/.82);
    const portrait=w<h;
    const theta=(portrait?18:62)*Math.PI/180+Number($("#angle").value)*Math.PI/180;
    const pivot=anchor.map(n=>n*.5);
    const orbit=[pivot[0]+52*Math.sin(theta),-41,pivot[2]-52*Math.cos(theta)];
    // Film: a crane that gains height early, so the hidden side opens up sooner.
    const crane=film?lerp(origin,orbit,lift).map((n,i)=>i===1?orbit[1]*(1-(1-lift)**1.6):n):null;
    const eye=pos<=1?lerp([-34,-36,-4],origin,approach):
      crane ?? lerp(lerp(origin,scene.step,smooth((pos-1)/.32)),orbit,lift);
    const aim=lerp(anchor,pivot,lift);
    target[0]=mix(target[0],portrait?0:.12,lift);
    target[1]=mix(target[1],portrait?.04:.12,lift);
    const zoom=mix(.54,1,approach);
    const lens=Math.min(w*.78,h*1.05);
    // Keep the camera marker above the transport even at the closest orbit.
    const toCamera=subtract(origin,orbit), orbitForward=unit(subtract(pivot,orbit));
    const orbitDown=cross(orbitForward,unit(cross([0,1,0],orbitForward)));
    const slope=dot(orbitDown,toCamera)/dot(orbitForward,toCamera);
    // Reserve a fixed lower margin so controls appearing at arrival cannot
    // move the shot. Keep the same composition on the reverse journey.
    const clearance=Math.max(h*.10,h*(portrait?.52:.56)-Math.min(218,h*.33));
    const fit=slope>0?Math.min(lens,clearance/slope):lens;
    const f=focal.map((n,i)=>mix(n*zoom,i?-2*fit/h:2*fit/w,lift));
    return {cover,crop,shift,target,approach,lift,portrait,eye,aim,f};
  }
  // Orientation and principal-point offset that put `aim` at screen `target`.
  function camera(eye,aim,target,f,approach,lift,w,h){
    const look=unit(subtract(aim,eye));
    const forward=unit(lerp(look,[0,0,1],approach*(1-lift)));
    const right=unit(cross([0,1,0],forward)),down=cross(forward,right);
    const rel=subtract(aim,eye), z=dot(forward,rel);
    const offset=[target[0]-f[0]*dot(right,rel)/z,target[1]-f[1]*dot(down,rel)/z];
    const project=point=>{
      const r=subtract(point,eye), depth=dot(forward,r);
      return [(1+offset[0]+f[0]*dot(right,r)/depth)*w/2,(1-offset[1]-f[1]*dot(down,r)/depth)*h/2];
    };
    return {forward,right,down,offset,project};
  }
  return pos=>{
    drawnDetail=detail;
    const level=detail<1?detail.toFixed(3):"1";
    if(canvas.dataset.detail!==level)canvas.dataset.detail=level;
    const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio,1.25);
    const pw=Math.round(w*dpr),ph=Math.round(h*dpr);
    if(canvas.width!==pw || canvas.height!==ph){canvas.width=pw;canvas.height=ph;}
    gl.viewport(0,0,pw,ph);
    const film=guided() && !comparing && lead===null;
    const {cover,crop,shift,target,approach,lift,portrait,eye,aim,f}=pose(pos,w,h,film);
    plate.style.objectPosition = (crop ? 50-100*shift/crop : 50)+"% 50%";
    overlay(scene, cover, shift-crop/2, (h-k.height_px*cover)/2);
    if(comparing){
      const path=scenario().forecast.view;
      const center=lerp(path[0],path.at(-1),.5);
      aim.splice(0,3,...center);
      if($("#case").value==="junction"){
        center[2]-=3;
        aim.splice(0,3,...center);
        eye.splice(0,3,...subtract(center,[1,20,14]));
      }else eye.splice(0,3,...subtract(center,[23,24,portrait?28:8]));
    }
    if(comparing){
      target[0]=portrait?0:.08;
      target[1]=!portrait && $("#case").value==="junction"?.08:-.06;
    }
    if(lead!==null){
      const progress=reduced.matches?.5:smooth(1+lead/openingSeconds);
      aim.splice(0,3,-8,0,60-15*progress);
      eye.splice(0,3,-46+29*progress,-48-4*progress,26-28*progress);
      target[0]=portrait?0:.21;target[1]=portrait?-.03:.07+.16*progress;
    }
    if(flight){
      eye.splice(0,3,...flight.eye);
      const {yaw,pitch}=flight;
      const dir=[Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)];
      aim.splice(0,3,...eye.map((n,i)=>n+dir[i]*30));
    }
    if(lead!==null){
      const focus=Math.min(w*.83,h*.80);
      f[0]=2*focus/w;f[1]=-2*focus/h;
    }
    if(comparing){
      const focus=Math.min(w*1.1,h*($("#case").value==="junction"?.80:1.22));
      f[0]=2*focus/w; f[1]=-2*focus/h;
    }
    let cam=camera(eye,aim,target,f,approach,lift,w,h);
    // Film: keep the truck on one straight, eased screen path from its place in
    // the photograph to its place in the exterior shot. Only the lens centre
    // shifts; both ends are the unchanged calibrated and exterior views.
    if(film && !flight && lift>0 && lift<1){
      const end=p=>{const v=pose(p,w,h,true);return camera(v.eye,v.aim,v.target,v.f,v.approach,v.lift,w,h).project(truckCentre);};
      const [a,b,now]=[end(1),end(2),cam.project(truckCentre)];
      target[0]+=2*(mix(a[0],b[0],lift)-now[0])/w;
      target[1]-=2*(mix(a[1],b[1],lift)-now[1])/h;
      cam=camera(eye,aim,target,f,approach,lift,w,h);
    }
    const {forward,right,down,offset,project}=cam;
    // Read-only probe for scripts/check_story.py (a JS property, not a DOM write).
    canvas.truckAt=film && scene.truck?project(truckCentre):null;
    if(position===2 && !flight)orbitPose={eye,forward};
    const basis=right.flatMap((n,i)=>[n,down[i],forward[i]]);
    function pin(el,point){
      const [x,y]=project(point);
      const outside=x<86 || x>w-86 || y<40 || y>h-110;
      el.style.visibility=flight && (outside || dot(forward,subtract(point,eye))<.1)?"hidden":"";
      el.style.left=x+"px";el.style.top=y+"px";
    }
    gl.uniformMatrix3fv(uniform.basis,false,basis); gl.uniform3fv(uniform.eye,eye);
    gl.uniform2fv(uniform.focal,f); gl.uniform2fv(uniform.offset,offset);
    gl.uniform1f(uniform.radius,dpr*(8.8-2.5*approach+3.5*lift));
    // Film only: when motion thins the points, enlarge them so the street
    // keeps its density on screen instead of dimming mid-shot.
    gl.uniform1f(uniform.coverage,film?Math.min(3,1/Math.sqrt(drawnDetail)):1);
    // Fade the photograph only while exactly at its calibrated pose.
    gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const density=Number($("#density").value)/100;
    // Film dissolve, camera held at the calibrated pose: the measured street
    // appears over the photograph near-to-far, then the photograph fades.
    const sceneIn=film?smooth(dawn/.7):0, photoOut=film?smooth((dawn-.35)/.65):0;
    const imageAlpha=plateOpacity*(1-density*reveal)*(1-photoOut);
    gl.uniform1f(uniform.depthColor,Math.max(plateOpacity*reveal,.5*sceneIn*(1-lift)));
    plate.style.opacity=imageAlpha;
    const world=1-imageAlpha;
    gl.uniform1f(uniform.curtain, mix(mix(8.5, 1+7.5*reveal, plateOpacity),8.5,sceneIn));
    gl.depthMask(false);
    gl.uniform1f(uniform.lift,lift);
    const scenery=lead!==null?1:Math.max(lift,sceneIn);
    const enhanced=scenery>0 && (lead!==null || $("#context").checked);
    if(comparing || enhanced)draw(pavement,gl.TRIANGLES,[.14,.29,.35,.5*(comparing?1:scenery)]);
    if(world>.001) draw(lanes,gl.LINES,[.38,.70,.84,.39*world]);
    if(enhanced){
      gl.uniform1i(uniform.scenery,1);
      gl.uniformMatrix4fv(uniform.contextToView,false,scene.contextToView);
      draw(context.mesh,gl.POINTS,[1,1,1,.88*scenery],true);
      gl.uniform1i(uniform.scenery,0);
    }
    gl.depthMask(true);
    const strength=Math.max(world,sceneIn,plateOpacity*smooth(reveal*4)*Math.min(1,density*1.65));
    if(lead===null && strength>.001) draw(points,gl.POINTS,[1,1,1,strength],true);

    if(lead===null && !comparing && scene.truck && (pos!==1 || (!guided() && $("#truck").checked) || sceneIn>0)){
      gl.colorMask(false,false,false,false); gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1,1);draw(faces,gl.TRIANGLES,[0,0,0,1]);gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.colorMask(true,true,true,true);draw(edges,gl.LINES,[1,.71,.38,.95*(film && pos===1?sceneIn:1)]);
    }
    if(!comparing && !(position===1 && (laser.checked || guided())))draw(crossing,gl.LINES,[.98,.84,.62,.85]);
    const marker=$("#origin");
    marker.hidden=lift<.92;
    marker.disabled=position!==2;
    $("#hit").hidden=true;
    $("#target").hidden=position!==2 || !example;
    if(lift>.1){
      const fade=smooth((lift-.1)/.9);
      // Film beats over the move; Explore fades everything together.
      const beat=(a,b)=>film?smooth((lift-a)/(b-a)):fade;
      const glow=film?accent:0;
      gl.disable(gl.DEPTH_TEST);
      if(scene.truck){
        draw(faces,gl.TRIANGLES,[1,.58,.17,.09*fade]);
        draw(edges,gl.LINES,[1,.72,.4,.88*fade]);
      }
      draw(beacon,gl.TRIANGLES,[.41,.94,1,.85*beat(.12,.45)]);
      draw(sensorMark,gl.LINES,[.55,.96,1,beat(.12,.45)]);
      draw(fan,gl.TRIANGLES,[.36,.85,1,.14*beat(.3,.65)]);
      draw(patches,gl.TRIANGLES,[1,.59+.25*glow,.21+.35*glow,.94*beat(.78,1)]);
      if(example && $("#trace").getAttribute("aria-pressed")==="true"){
        $("#hit").hidden=position!==2;
        pin($("#hit"),truckCentre);
        const reach=film?smooth((lift-.42)/.36):1;
        draw(halo,gl.TRIANGLES,[.25,.84,1,.22*beat(.42,.6)*(1+glow)],false,reach);
        draw(beam,gl.TRIANGLES,[.67,1,1,beat(.42,.6)],false,reach);
        draw(shadow,gl.TRIANGLES,[1,.75,.38,beat(.75,1)]);
      }
      gl.enable(gl.DEPTH_TEST);
      pin(marker,origin);
    }
    if(position===2){
      put($("#source"),enhanced?"Blindspot · 13 sweeps + map":"Blindspot · single sweep");

      const tracing=$("#trace").getAttribute("aria-pressed")==="true";
      $("#trace").disabled=!example;
      $("#simulate").disabled=!scene.truck;
      mark($("#target"),"aria-pressed",String(tracing));
      put($("#target"),tracing?"Potential blind spot":"Check visibility");
      mark($("#target"),"aria-label",tracing?"Hide the sightline":"Trace the sightline to the crossing");
      pin($("#target"),anchor);
      put($("#note"),scene.truck?"Truck box estimate · "+blocked.length+"/"+samples.length+" rays blocked":"No truck annotation");
      put($("#caption"),flight?"Drag or use arrows on camera buttons to look. WASD moves, E rises, Q descends. Esc resets.":
        !scene.truck?"No truck annotation here. Visibility is unknown.":
        tracing && example?"The blue sightline stops at the truck box. The dashed segment behind it shows what the camera may miss.":
        example?"Could the camera see someone crossing? The truck may hide the orange area. No person is assumed.":"No sampled ray hits the truck box. Visibility is still unknown.");
      put($("h1"),flight?"Free camera":stages[2][1]);
      mark($("#orbit"),"data-blocked",String(blocked.length));
      mark($("#orbit"),"data-unknown",String(samples.filter(s=>s.state==="unknown").length));
    }
    $("#paths").style.display=position===0?"block":"none";
    if(position===0)drawTrack(scene,project);
    const label=$("#landmark");label.hidden=comparing || !$("#target").hidden || (position===1 && laser.checked);
    label.classList.toggle("on-photo",imageAlpha>.35);
    label.classList.toggle("opening",lead!==null);
    pin(label,anchor);
  };
}

// Leave a short stationary interval on both sides of the photo blend.
let plateOpacity=0;
let lastUi;
function display(value) {
  position=Math.max(0,Math.min(2,value));slider.value=position;
  // Move focus only if its current control is about to disappear.
  const enterOrbit=position===2 && document.activeElement.matches("#position,[data-position]");
  if(!motion && document.activeElement===$("#skip"))$("#go").focus();
  plateOpacity=smooth(1-Math.abs(position-1)/.10);
  $("#truck").parentElement.hidden=position!==1;
  // drawTrack labels #note during the opening; writing it here too would flip it every frame.
  if(position!==2 && lead===null)put($("#note"),position>1.18 && $("#context").checked?"13 sweeps + map":"AV2 recording");
  $("#blend").hidden=position!==1 || !laser.checked;
  $("#future").hidden=position!==0 || comparing || !!motion;
  $("#orbit").hidden=position!==2;
  $("main").classList.toggle("exterior",position===2);
  if(enterOrbit)$("#fly").focus();
  const path=position<.90?position/.90:position>1.10?1+(position-1.10)/.90:1;

  const stage=position<.60?0:position<1.35?1:2;
  const [source,title,caption]=stages[stage];
  const uiKey=[stage,position===0||position===1||position===2,plateOpacity>0,!!motion,position<1,position<2].join();
  if(uiKey===lastUi){render?.(path);return;}
  lastUi=uiKey;
  $("#source").textContent=position===0||position===1||position===2?source:
    plateOpacity>0?"Camera photograph + measured geometry":"Measured geometry";
  $("h1").textContent=title;$("#caption").textContent=caption;
  document.querySelectorAll("[data-position]").forEach(b=>{
    if(+b.dataset.position===position)b.setAttribute("aria-current","step");else b.removeAttribute("aria-current");
  });
  $("#go").innerHTML=(motion?"Pause move":position<1?"Enter the vehicle":position<2?"Step outside":"Return to vehicle")+
    ' <span aria-hidden="true">'+(motion?"Ⅱ":"→")+"</span>";
  $("#skip").hidden=!motion;
  if(position===1 && laser.checked){
    $("#source").textContent="LiDAR + recorded image";
    $("h1").textContent="How far away?";
    $("#caption").textContent="Amber points are near (up to 12 m). Blue points are farther away (42 m or more).";
  }
  render?.(path);
}
function stop() { cancelAnimationFrame(tick);motion=null;display(position); }
function travel(to) {
  if(!ready)return;
  if(flight)resetFlight();
  pause();endLead();stop();
  settleAccent();
  if(reduced.matches||position===to){dawn=to>1?1:0;display(to);$("#status").textContent=stages[to][1];return;}
  // Guided film between the photograph (1) and the exterior (2): dissolve at the
  // calibrated pose, then one continuous crane move (reversed on the way back).
  const film=guided() && Math.min(position,to)===1 && Math.max(position,to)===2;
  motion={from:position,to,start:performance.now(),duration:film?FILM_MS:(guided()?5600:to===2||position===2?3400:2400)*Math.abs(to-position)};
  function frame(now){
    busy();
    const elapsed=clamp((now-motion.start)/motion.duration);
    let value=elapsed===1 ? motion.to : mix(motion.from,motion.to,guided()?smooth(elapsed):elapsed);
    if(film){
      const t=to===2?elapsed:1-elapsed;
      dawn=clamp(t/HOLD);
      if(elapsed<1)value=1+smooth((t-HOLD*.85)/(1-HOLD*.85));
    }
    if(elapsed===1){motion=null;$("#status").textContent=stages[to][1];}
    display(value);
    if(guided() && !motion)finishChapter(to);
    if(motion)tick=requestAnimationFrame(frame);
  }
  tick=requestAnimationFrame(frame);
}
$("#go").onclick=()=>motion?stop():travel(position<1?1:position<2?2:1);
$("#skip").onclick=()=>{if(motion){const {to}=motion;stop();display(to);$("#status").textContent=stages[to][1];}};
document.querySelectorAll("[data-position]").forEach(b=>b.onclick=()=>travel(+b.dataset.position));
slider.oninput=()=>{if(ready){pause();const value=Number(slider.value);endLead();stop();busy();display(value);}};
$("#origin").onclick=()=>{$("#go").focus();travel(1);};
$("#target").onclick=()=>$("#trace").click();

// The visit stays on the opening photograph's timestamp throughout the move.
function finishChapter(to){
  const outside=to===2;
  dawn=outside?1:0;
  main.classList.remove("travelling");
  $("#sceneLabel").textContent=outside?"2 / 2　 ·　 An estimate":"1 / 2　 ·　 The car’s camera";
  $("#sceneTitle").textContent=outside?"The blind spot":"Out of sight";
  $("#sceneCopy").textContent=outside?
    "The car’s line of sight stops at the truck. The orange strip is where someone on the crossing could stay hidden from its camera.":
    "A white truck stands beside the crossing. How much can the car see past it?";
  $("#storyNext").textContent=outside?"Back to the car":"Follow the sightline";
  if(outside){
    $("#simulate").focus({preventScroll:true});
    pulse();
  }
}
// One restrained pulse on the hidden strip after arriving (none with reduced motion).
function pulse(){
  settleAccent();
  if(reduced.matches || !guided())return;
  const start=performance.now();
  (function beat(now){
    const k=clamp((now-start)/1400);
    accent=Math.sin(Math.PI*k);
    if(position===2 && guided())display(2);
    accentTick=k<1?requestAnimationFrame(beat):0;
  })(start);
}
function settleAccent(){
  cancelAnimationFrame(accentTick);accentTick=0;
  if(accent){accent=0;if(ready)display(position);}
}
$("#storyNext").onclick=()=>{
  const to=motion?.to ?? (position===1?2:1);
  if(motion){
    dawn=to>1?1:0;stop();display(to);finishChapter(to);return;
  }
  $("#trace").setAttribute("aria-pressed","true");
  $("#trace").textContent="Hide sightline";
  main.classList.add("travelling");
  $("#storyNext").textContent="Skip";
  $("#sceneLabel").textContent="The same moment";
  $("#sceneTitle").textContent=to===2?"Stepping outside":"Back to the car";
  $("#sceneCopy").textContent=to===2?"The photograph gives way to the street as the car’s lasers measured it. The blue ring marks its camera.":
    "Returning to what the car’s camera saw.";
  travel(to);
  if(!motion)finishChapter(to);
};
$("#explore").onclick=()=>{
  if(motion){const {to}=motion;dawn=to>1?1:0;stop();display(to);}
  settleAccent();
  main.classList.remove("guided","travelling");
  lastUi=null;display(position);
  $(position===2?"#fly":"#go").focus();
};
// Inspection camera only. Never move the source camera or change visibility.
let flight=null, orbitPose, flyTick, lastMove;
const held=new Set();
const bounded=(v,min,max)=>Math.max(min,Math.min(max,v));
function moveCamera(keys,stride){
  const input=(a,b)=>Number(keys.has(a))-Number(keys.has(b));
  const along=input("w","s"), across=input("d","a");
  const {yaw,pitch,eye}=flight;
  eye[0]=bounded(eye[0]+stride*(along*Math.sin(yaw)*Math.cos(pitch)+across*Math.cos(yaw)),-60,60);
  eye[1]=bounded(eye[1]+stride*(along*Math.sin(pitch)+input("q","e")),-65,0);
  eye[2]=bounded(eye[2]+stride*(along*Math.cos(yaw)*Math.cos(pitch)-across*Math.sin(yaw)),-30,95);
  busy();
  display(2);
}
function flyStep(now){
  if(!flight || !held.size)return;
  const stride=Math.min(.05,Math.max(0,(now-lastMove)/1000))*16;
  lastMove=now;
  moveCamera(held,stride);
  flyTick=requestAnimationFrame(flyStep);
}
function hold(key){
  if(!flight || held.has(key))return;
  if(!held.size){
    lastMove=performance.now();
    cancelAnimationFrame(flyTick);
    flyTick=requestAnimationFrame(flyStep);
  }
  held.add(key);
}
function resetFlight(){
  held.clear();
  cancelAnimationFrame(flyTick);
  flight=null;
  if(document.activeElement.matches("[data-fly]"))$("#fly").focus();
  $("main").classList.remove("flying");
  $("#fly").setAttribute("aria-pressed","false");
  $("#fly").textContent="Free camera";
}
$("#fly").onclick=()=>{
  pause();
  if(flight)resetFlight();
  else{
    const {eye,forward}=orbitPose;
    flight={eye:eye.slice(),yaw:Math.atan2(forward[0],forward[2]),pitch:Math.asin(forward[1])};
    $("main").classList.add("flying");
    $("#fly").setAttribute("aria-pressed","true");
    $("#fly").textContent="Reset view";
  }
  display(2);
};
window.addEventListener("keydown",e=>{
  if($("#simulation").open || !flight || e.metaKey || e.ctrlKey || e.altKey)return;
  if(e.key==="Escape")$("#fly").click();
  else if(/^[wasdqe]$/i.test(e.key)){e.preventDefault();hold(e.key.toLowerCase());}
  else if(e.target.matches?.("#fly,[data-fly]") && e.key.startsWith("Arrow")){
    e.preventDefault();
    const step=Math.PI/36;
    flight.yaw+=step*((e.key==="ArrowRight")-(e.key==="ArrowLeft"));
    flight.pitch=bounded(flight.pitch+step*((e.key==="ArrowDown")-(e.key==="ArrowUp")),-1.48,1.48);
    busy();
    display(2);
  }
});
window.addEventListener("keyup",e=>held.delete(e.key.toLowerCase()));
window.addEventListener("blur",()=>held.clear());
for(const button of document.querySelectorAll("[data-fly]")){
  button.onpointerdown=e=>{button.setPointerCapture(e.pointerId);hold(button.dataset.fly);};
  button.onlostpointercapture=()=>held.delete(button.dataset.fly);
  // Keyboard and assistive technology activation has no pointer hold.
  button.onclick=e=>{if(flight && e.detail===0)moveCamera(new Set([button.dataset.fly]),1);};
}
let drag=null;
const openSimulation=setupSimulation();
$("#simulate").onclick=()=>{
  if(position!==2 || !views[current].scene.truck)return;
  pause();
  held.clear();
  cancelAnimationFrame(flyTick);
  drag=null;
  // Leave time, camera, trace and layers in place behind the modal.
  openSimulation(views[current].scene);
};
canvas.onpointerdown=e=>{
  if(guided() || position!==2 || !e.isPrimary || e.button!==0)return;
  pause();
  canvas.setPointerCapture(e.pointerId);
  drag={x:e.clientX,y:e.clientY,yaw:flight?.yaw,pitch:flight?.pitch,angle:+$("#angle").value,id:e.pointerId};
};
canvas.onpointermove=e=>{
  if(drag?.id!==e.pointerId || position!==2)return;
  if(flight){
    flight.yaw=drag.yaw-(e.clientX-drag.x)*3/canvas.clientWidth;
    flight.pitch=bounded(drag.pitch-(e.clientY-drag.y)*2/canvas.clientHeight,-1.48,1.48);
  }else $("#angle").value=drag.angle+60*(e.clientX-drag.x)/canvas.clientWidth;
  busy();
  display(position);
};
canvas.onlostpointercapture=()=>{drag=null;};
$("#context").oninput=()=>display(position);
$("#angle").oninput=()=>{busy();display(position);};
$("#trace").onclick=()=>{
  pause();
  const b=$("#trace");
  const active=b.getAttribute("aria-pressed")!=="true";

  b.setAttribute("aria-pressed",String(active));
  b.textContent=active?"Hide sightline":"Show sightline";
  display(position);
};
$("#truck").oninput=()=>display(position);
window.addEventListener("resize",()=>{if(ready)display(position);});

const boxes=$("#boxes"), predict=$("#predict"), laser=$("#laser");
const time=$("#time"), play=$("#play");
const names={0:"Person",2:"Car",7:"Truck",9:"Traffic light",60:"Dining table"};
let views=[], playback, current, reveal=0, revealTick;
let selectedDetection=null;
function overlay(scene,scale,left,top){
  $("#layers").hidden=position!==1;
  const active=position===1 && predict.checked;
  boxes.hidden=!active;
  $("#landmark").style.visibility=active?"hidden":"";
  $("main").classList.toggle("inspecting",active);
  $("main").classList.toggle("street",position===1);
  if(!active){delete boxes.dataset.key;return;}
  const results=window.recording.detector.byFrame[scene.frame];
  const key=[scene.frame,scale,left,top,!!motion].join();
  if(boxes.dataset.key===key)return;
  boxes.dataset.key=key;
  boxes.replaceChildren();
  $("#caption").textContent=results.length?"Blue boxes are predictions. Select one to check it.":"No predictions on this frame.";
  for(const detection of results){
    const [id,score,x,y,x2,y2]=detection;
    if(x2*scale+left<=0 || y2*scale+top<=0 ||
       x*scale+left>=innerWidth || y*scale+top>=canvas.clientHeight)continue;
    const b=document.createElement("button");
    const label=(names[id]??"Class "+id)+" · score "+score.toFixed(2);
    b.setAttribute("aria-label",label);
    b.setAttribute("aria-pressed",String(detection===selectedDetection));
    if(detection===selectedDetection)$("#caption").textContent="NanoDet prediction · "+label;
    Object.assign(b.style,{left:left+x*scale+"px",top:top+y*scale+"px",
      width:(x2-x)*scale+"px",height:(y2-y)*scale+"px"});
    b.onclick=()=>{
      pause();
      selectedDetection=detection;
      for(const other of boxes.children)other.setAttribute("aria-pressed",String(b===other));
      $("#caption").textContent=$("#status").textContent="NanoDet prediction · "+label;
    };
    b.dataset.kind=names[id]??"Unknown";
    boxes.append(b);
  }
  if(results.length && !boxes.childElementCount){
    $("#caption").textContent="Predictions outside this crop.";
  }
}
function refresh(){
  lastUi=null;
  delete boxes.dataset.key;
  display(position);
}
predict.oninput=refresh;
$("#density").oninput=()=>{busy();display(position);};
laser.oninput=()=>{
  cancelAnimationFrame(revealTick);
  pause();
  const from=reveal, to=Number(laser.checked), start=performance.now();
  function blend(now){
    const progress=reduced.matches?1:clamp((now-start)/1550);
    reveal=mix(from,to,smooth(progress));
    if(progress<1)busy();
    display(position);
    if(progress<1)revealTick=requestAnimationFrame(blend);
  }
  refresh();
  blend(start);
};
function seek(i){
  const {image,draw,scene}=views[i];
  // Detector results are frame-local. Preserve a selection across viewpoints
  // and the simulation, never transfer it to another photo by array index.
  if(i!==current)selectedDetection=null;
  current=i;
  $("#truck").disabled=!scene.truck;
  $("#truckLabel").textContent=scene.truck?"Truck box on photo":"Truck unannotated";
  if(plate!==image){
    plate.replaceWith(image);
    plate=image;
  }
  render=draw;
  time.value=i;
  time.style.setProperty("--played",100*scene.ms/views[views.length-1].scene.ms+"%");
  $("#clock").textContent=(scene.ms/1000).toFixed(2)+" s";
  time.setAttribute("aria-valuetext",$("#clock").textContent);
  display(position);
}
// Opening uses annotation seconds. Camera playback uses photographic frame indices.
function showLead(seconds){
  lead=seconds;
  time.max=openingSeconds;
  time.step=".01";
  time.value=openingSeconds+seconds;
  time.setAttribute("aria-label","Overview time");
  time.style.setProperty("--played",100*(1+seconds/openingSeconds)+"%");
  $("#clock").textContent=seconds.toFixed(2)+" s";
  time.setAttribute("aria-valuetext",$("#clock").textContent+" relative to forecast");
  display(0);
}
function endLead(){
  if(lead===null)return;
  lead=null;
  time.max=views.length-1;
  time.step="1";
  time.setAttribute("aria-label","Recording frame");
  seek(current);
}
function pause(){
  cancelAnimationFrame(playback);
  playback=null;
  play.textContent="Play";
}
time.oninput=()=>{
  pause();stop();busy();
  if(lead!==null)showLead(Number(time.value)-openingSeconds);
  else seek(+time.value);
};
const speed=$("#speed");
speed.onchange=()=>{
  if(playback){pause();play.click();}
};
play.onclick=()=>{
  if(playback){pause();return;}
  stop();
  if(position===0){
    if(lead===null || lead===0){seek(window.recording.start);showLead(-openingSeconds);}
    const initial=lead, began=performance.now();
    play.textContent="Pause";
    function tour(now){
      busy();
      showLead(Math.min(0,initial+Math.max(0,now-began)*Number(speed.value)/1000));
      if(lead<0)playback=requestAnimationFrame(tour);
      else pause();
    }
    playback=requestAnimationFrame(tour);
    return;
  }
  if(current===views.length-1)seek(0);

  const rate=Number(speed.value);
  const start=performance.now(), offset=views[current].scene.ms;
  play.textContent="Pause";
  function advance(now){
    busy();
    const elapsed=offset+(now-start)*rate;
    let i=current;
    while(i+1<views.length && views[i+1].scene.ms<=elapsed)i++;
    if(i!==current)seek(i);
    if(i===views.length-1)pause();
    else playback=requestAnimationFrame(advance);
  }
  playback=requestAnimationFrame(advance);
};

// Index points by detail bucket while decoding. Within each run of 64 stored
// points, bucket b holds the point at bit-reversed position b, so the first k
// buckets take every (64/k)th point of every run. A hashed rotation per run
// keeps periodic sensor orderings (such as interleaved lasers) from aliasing.
function decodePoints(layer){
  const bytes=atob(layer.points), n=layer.count, cloud=new Uint8Array(bytes.length);
  if(bytes.length!==n*10)throw Error("Incomplete point sweep");
  const bucket=new Uint8Array(n), ends=new Uint32Array(BUCKETS+1);
  for(let i=0;i<n;i++){
    const spin=Math.imul(i>>>6,0x9E3779B1)>>>26;
    bucket[i]=REVERSED[(i+spin)&63];
    ends[bucket[i]+1]++;
  }
  for(let b=1;b<=BUCKETS;b++)ends[b]+=ends[b-1];
  const next=ends.slice(0,BUCKETS);
  cloud.order=new Uint32Array(n);
  for(let i=0;i<n;i++)cloud.order[next[bucket[i]]++]=i;
  for(let i=0;i<bytes.length;i++)cloud[i]=bytes.charCodeAt(i);
  cloud.ends=ends;
  return cloud;
}
function drawTrack(scene,project){
  const {forecast,observed,history}=scenario();
  const junction=forecast.horizon===4;
  $("#ghost").setAttribute("d","");
  $("#actualBox").setAttribute("d","");
  const line=(points)=>points.map((p,i)=>(i?"L":"M")+project(p).join(",")).join(" ");
  const silhouette=corners=>[[0,2,6,4],[1,3,7,5],[0,1,3,2],[4,5,7,6]]
    .map(face=>line(face.map(i=>corners[i]))+"Z").join(" ");
  const dotAt=(id,p)=>{
    const [x,y]=project(p);
    $(id).setAttribute("cx",x);$(id).setAttribute("cy",y);
  };
  $("#past").setAttribute("d",line(scene.approach));
  $("#prediction").setAttribute("d","");
  $("#outcome").setAttribute("d","");
  $("#observed").style.display="none";
  dotAt("#car",scene.approach.at(-1));
  $("#paths").classList.toggle("opening",lead!==null);
  $("#secondCar").style.display=lead===null?"none":"";
  $("#secondPast").setAttribute("d","");
  if(lead!==null){
    for(const [track,path,dot] of [[window.recording.futures,"#past","#car"],[window.recording.futures.junction,"#secondPast","#secondCar"]]){
      const rows=track.history;
      const i=rows.findIndex(r=>r.seconds>=lead);
      const a=rows[Math.max(0,i-1)], b=rows[Math.max(0,i)];
      const ratio=clamp((lead-a.seconds)/(b.seconds-a.seconds||1));
      const point=lerp(a.point,b.point,ratio);
      const body=a.box.map((v,j)=>lerp(v,b.box[j],ratio));
      $(dot==="#car"?"#ghost":"#actualBox").setAttribute("d",silhouette(body));
      dotAt(dot,point);
      $(path).setAttribute("d",line([...rows.filter(r=>r.seconds<=lead && r.seconds>lead-2).map(r=>r.point),point]));
    }
    put($("#source"),"Mapped car tracks · "+openingSeconds.toFixed(1)+" s before the forecast");
    put($("#note"),"Seconds before forecast");

    put($("#caption"),lead===0?"The blue ring has reached the junction. Where will it go next?":
      "Two cars approach the crossing. Watch the blue ring at the junction.");
    return;
  }
  if(!comparing){
    put($("#source"),stages[0][0]);
    put($("#caption"),"Follow the white ring. It marks an approaching car on the recorded track.");
    return;
  }
  const past=history.filter(r=>r.seconds>=-1.05).map(r=>r.point);
  $("#past").setAttribute("d",line(past));
  dotAt("#car",forecast.view[0]);
  const speedKmh=Math.hypot(...forecast.velocity.slice(0,2))*3.6;
  $("#source").textContent="Futures · AV2 track · frozen at "+(scene.ms/1000).toFixed(2)+" s";
  $("h1").textContent=guess?"Two seconds ahead":"Will it slow down?";
  $("#caption").textContent="The car is approaching at "+speedKmh.toFixed(1)+" km/h. Will it keep that speed for two seconds?";
  if(junction){
    $("h1").textContent=guess?"Four seconds ahead":"Which way next?";
    $("#caption").textContent="The car is nearing the junction at "+speedKmh.toFixed(1)+" km/h. Which way will it go?";
  }
  if(!guess)return;
  const t=Number($("#horizon").value);
  const index=Math.min(forecast.view.length-2,Math.floor(t/forecast.stepSeconds));
  const point=lerp(forecast.view[index],forecast.view[index+1],t/forecast.stepSeconds-index);
  $("#prediction").setAttribute("d",line([...forecast.view.slice(0,index+1),point]));
  dotAt("#car",point);
  // The translucent cuboid translates with the prediction. Its yaw stays fixed.
  const box=forecast.box.map(corner=>corner.map((v,i)=>v+point[i]-forecast.view[0][i]));

  $("#ghost").setAttribute("d",silhouette(box));
  $("#elapsed").textContent="+"+t.toFixed(2)+" s";
  $("#caption").textContent="Your guess · "+guess+". The dashed path holds velocity constant using one second of track history.";
  if(!revealed)return;
  const rows=observed.filter(r=>r.seconds<=t);
  const last=rows.at(-1);
  $("#outcome").setAttribute("d",rows.map((r,i)=>
    (i && r.seconds-rows[i-1].seconds<.11?"L":"M")+project(r.view).join(",")).join(" "));
  $("#observed").style.display="";
  dotAt("#observed",last.view);
  if(junction)$("#actualBox").setAttribute("d",silhouette(last.box));
  const distance=Math.hypot(...subtract(last.city,observed[0].city).slice(0,2));
  const summary=t===forecast.horizon && !junction?" Recorded vs predicted net speed · "+(distance*3.6/last.seconds).toFixed(1)+" vs "+speedKmh.toFixed(1)+" km/h.":"";
  if(junction && t===4){
    $("#caption").textContent="You chose "+guess.toLowerCase()+". The recorded car turns right. The straight forecast misses by "+last.error.toFixed(2)+" m.";
    return;
  }
  $("#caption").textContent="Your guess · "+guess+". Solid white is recorded. The dashed estimate is "+last.error.toFixed(2)+" m away at +"+last.seconds.toFixed(2)+" s."+summary;
}
let animation, savedLead;
function runForecast(){
  cancelAnimationFrame(animation);
  const start=performance.now();
  function step(now){
    const limit=scenario().forecast.horizon;
    const t=reduced.matches?limit:Math.min(limit,(now-start)/1000);
    $("#horizon").value=t;
    if(t<limit)busy();
    display(0);
    if(t<limit)animation=requestAnimationFrame(step);
  }
  step(start);
}
$("#future").onclick=()=>{
  pause();savedLead=lead;endLead();stop();savedFrame=current;
  chooseCase();
  $("#case").focus();
};
$("#case").onchange=chooseCase;
function chooseCase(){
  cancelAnimationFrame(animation);
  const junction=$("#case").value==="junction";
  $("#horizon").max=scenario().forecast.horizon;
  $("#horizon").value=0;
  const labels=junction?["Turn left","Straight","Turn right"]:["Slower","Same speed","Faster"];
  document.querySelectorAll("#guess button").forEach((b,i)=>b.textContent=labels[i]);
  comparing=true;guess="";revealed=false;
  $("main").classList.add("comparing");
  $("#compare").hidden=false;$("#guess").hidden=false;$("#result").hidden=true;
  $("#actual").textContent="Reveal recording";
  seek(window.recording.start);
};
document.querySelectorAll("#guess button").forEach(button=>button.onclick=()=>{
  guess=button.textContent;
  $("#guess").hidden=true;$("#result").hidden=false;
  runForecast();
  $("#horizon").focus();
});
$("#actual").onclick=()=>{
  revealed=true;$("#actual").textContent="Replay both";
  runForecast();
};
$("#horizon").oninput=()=>{cancelAnimationFrame(animation);busy();display(0);};
$("#back").onclick=()=>{
  cancelAnimationFrame(animation);
  comparing=false;revealed=false;guess="";
  $("main").classList.remove("comparing");$("#compare").hidden=true;
  lastUi=null;seek(savedFrame);
  if(savedLead!==null)showLead(savedLead);
  $("#future").focus();
};

async function start(){
  const gl=canvas.getContext("webgl2",{alpha:true,antialias:false});
  if(!gl){
    const previewFocused=document.activeElement===$("#previewToggle");
    startFallback(window.recording,openSimulation);
    if(previewFocused)$("#fbFrame")?.focus();
    return;
  }
  if(window.recording?.version!==1)throw Error("Open the packaged RoadLens.html file.");
  const program=shaderProgram(gl);
  const {frames,start}=window.recording;
  views=await Promise.all(frames.map(async scene=>{
    const image=new Image();
    image.id="plate";image.alt=plate.alt;
    image.src="data:image/jpeg;base64,"+scene.photo;
    await image.decode();
    return {scene,image,draw:makeRenderer(gl,scene,decodePoints(scene),program,window.recording.context)};
  }));
  time.max=views.length-1;
  seek(start);
  openingSeconds=-Number(window.recording.futures.history[0].seconds.toFixed(2));
  const params=new URLSearchParams(location.search);
  const fromCity=params.get("study")==="junction";
  if(fromCity||params.get("explore")==="1")showLead(-openingSeconds);
  else{
    main.classList.add("guided");
    display(1);
    $("#storyNext").disabled=false;
  }
  const previewFocused=document.activeElement===$("#previewToggle");
  $("main").classList.remove("loading");
  ready=true;
  $("#future").disabled=play.disabled=time.disabled=$("#go").disabled=false;
  if(fromCity)$("#future").click();
  else if(previewFocused)$(guided()?"#storyNext":"#go").focus();
}
start().catch(err=>{
  $("h1").textContent="Scene unavailable";$("#caption").textContent=err.message+" · See the local setup in the repository.";
  document.querySelectorAll("button,input").forEach(el=>el.disabled=true);
});
