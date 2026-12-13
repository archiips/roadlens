const $ = selector => document.querySelector(selector);
const canvas = $("canvas"), slider = $("#position");
let plate = $("#plate");
const stages = [
  ["Mapped street · LiDAR", "The crossing", "Can the vehicle see past the truck?"],
  ["Recorded photograph", "At street level", "Find the crossing beyond the white truck."],
  ["Measured geometry · inspection view", "Three metres right", "Look back at the truck’s edge. The sensor stayed behind."],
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
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

function shaderProgram(gl) {
  const program = gl.createProgram();
  for (const [kind,src] of [
    [gl.VERTEX_SHADER,`#version 300 es
      in vec3 point, color; uniform vec3 eye; uniform mat3 basis;
      uniform vec2 focal, offset; uniform float scale, radius;
      uniform float curtain;
      out vec3 tint; out float exposure;
      void main() {
        vec3 q=basis*(point*scale-eye);
        gl_Position=vec4(q.xy*focal+offset*q.z, 1.0004*q.z-0.10002,q.z);
        gl_PointSize=clamp(radius*13.0/max(q.z,0.2),radius*.40,radius);
        float reflectance=dot(color,vec3(.21,.72,.07));
        float height=1.0-smoothstep(-3.,1.6,point.y*scale);
        tint=mix(vec3(.24,.57,.75),vec3(.70,.87,.98),height)*(.55+reflectance);
        tint=mix(tint,vec3(1.,.81,.51),smoothstep(.69,.91,reflectance));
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

function makeRenderer(gl, scene, cloud, p) {
  gl.useProgram(p);
  const uniform = Object.fromEntries(["eye","basis","focal","offset","scale","radius","ink","colored","curtain"]
    .map(name=>[name,gl.getUniformLocation(p,name)]));
  const point=gl.getAttribLocation(p,"point"), color=gl.getAttribLocation(p,"color");
  function mesh(data, packed=false) {
    const vao=gl.createVertexArray(); gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
    gl.enableVertexAttribArray(point);
    gl.vertexAttribPointer(point,3,packed?gl.SHORT:gl.FLOAT,false,packed?10:0,0);
    if(packed) {
      gl.enableVertexAttribArray(color);
      gl.vertexAttribPointer(color,3,gl.UNSIGNED_BYTE,true,10,6);
    }
    return {vao,count:packed?data.byteLength/10:data.length/3};
  }
  const floats=vertices=>mesh(new Float32Array(vertices.flat()));
  const segments=line=>line.slice(1).flatMap((v,i)=>[line[i],v]);
  const points=mesh(cloud,true);
  const lanes=floats(scene.lanes.flatMap(segments));
  const crossing=floats(segments([...scene.crossing,scene.crossing[0]]));
  const corners=scene.truck ?? [];
  const edges=floats(corners.flatMap((v,i)=>[1,2,4].filter(bit=>i<(i^bit)).flatMap(bit=>[v,corners[i^bit]])));
  const faces=floats(!scene.truck?[]:[[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]]
    .flatMap(([a,b,c,d])=>[a,b,c,a,c,d].map(i=>corners[i])));
  const sensorMark=floats([[-.35,0,0],[.35,0,0],[0,-.35,0],[0,.35,0],[0,0,0],[0,0,1.5]]);
  const anchor=scene.crossing.reduce((a,v)=>a.map((n,i)=>n+v[i]/4),[0,0,0]);
  const k=scene.intrinsics;
  gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  function draw(m, mode, rgba, packed=false) {
    gl.bindVertexArray(m.vao);
    gl.uniform1i(uniform.colored,packed?1:0);
    gl.uniform1f(uniform.scale,packed ? .01 : 1);
    gl.uniform4fv(uniform.ink,rgba);
    gl.drawArrays(mode,0,m.count);
  }
  return pos=>{
    const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio,1.25);
    const pw=Math.round(w*dpr),ph=Math.round(h*dpr);
    if(canvas.width!==pw || canvas.height!==ph){canvas.width=pw;canvas.height=ph;}
    gl.viewport(0,0,pw,ph);
    const cover=Math.max(w/k.width_px,h/k.height_px);
    const focal=[2*k.fx_px*cover/w,-2*k.fy_px*cover/h];
    const principal=[(2*k.cx_px-k.width_px)*cover/w,(k.height_px-2*k.cy_px)*cover/h];
    const crop = Math.max(0,k.width_px*cover-w);
    const shift = Math.min(crop/2, Math.max(0, -.21*w - (k.cx_px-k.width_px/2+k.fx_px*anchor[0]/anchor[2])*cover));
    plate.style.objectPosition = (crop ? 50-100*shift/crop : 50)+"% 50%";
    overlay(scene, cover, shift-crop/2, (h-k.height_px*cover)/2);
    principal[0] += 2*shift/w;
    const target=principal.map((n,i)=>n+focal[i]*anchor[i]/anchor[2]);
    target[1] += .23*(1-smooth(pos));
    target[0] += (w>700 ? .44 : .26)*(1-smooth(pos));
    // Hold the landmark in frame while allowing a wider field of view high above the street.
    const approach=smooth(pos), outside=smooth(pos-1);
    const eye=pos<=1?lerp([-34,-36,-4],[0,0,0],approach):lerp([0,0,0],scene.step,outside);
    const look=unit(subtract(anchor,eye));
    const forward=unit(lerp(look,[0,0,1],approach));
    const right=unit(cross([0,1,0],forward)),down=cross(forward,right);
    const basis=right.flatMap((n,i)=>[n,down[i],forward[i]]);
    const rel=subtract(anchor,eye), z=dot(forward,rel);
    const zoom=mix(.54,1,approach);
    const f=focal.map(n=>n*zoom);
    const offset=[target[0]-f[0]*dot(right,rel)/z,target[1]-f[1]*dot(down,rel)/z];
    gl.uniformMatrix3fv(uniform.basis,false,basis); gl.uniform3fv(uniform.eye,eye);
    gl.uniform2fv(uniform.focal,f); gl.uniform2fv(uniform.offset,offset);
    gl.uniform1f(uniform.radius,dpr*(8.8-2.5*approach));
    // Fade the photograph only while exactly at its calibrated pose.
    gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const imageAlpha=plateOpacity*(1-.78*reveal);
    plate.style.opacity=imageAlpha;
    const world=1-imageAlpha;
    gl.uniform1f(uniform.curtain, mix(8.5, 1+7.5*reveal, plateOpacity));
    gl.depthMask(false);
    if(world>.001) draw(lanes,gl.LINES,[.38,.70,.84,.39*world]);
    gl.depthMask(true);
    const strength=Math.max(world,plateOpacity*smooth(reveal*4));
    if(strength>.001) draw(points,gl.POINTS,[1,1,1,strength],true);

    if(scene.truck && $("#truck").checked){
      gl.colorMask(false,false,false,false); gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1,1);draw(faces,gl.TRIANGLES,[0,0,0,1]);gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.colorMask(true,true,true,true);draw(edges,gl.LINES,[1,.71,.38,.95]);
    }
    draw(crossing,gl.LINES,[.98,.84,.62,.85]);
    if(outside>.1)draw(sensorMark,gl.LINES,[.65,.9,.9,1]);
    const label=$("#landmark");label.hidden=false;
    label.classList.toggle("on-photo",imageAlpha>.35);
    label.style.left=(target[0]+1)*50+"%";label.style.top=(1-target[1])*50+"%";
  };
}

// Leave a short stationary interval on both sides of the photo blend.
let plateOpacity=0;
let lastUi;
function display(value) {
  position=Math.max(0,Math.min(2,value));slider.value=position;
  plateOpacity=smooth(1-Math.abs(position-1)/.10);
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
    $("h1").textContent="Between the points";
    $("#caption").textContent="Each point is a measured return. A gap can hide something.";
  }
  render?.(path);
}
function stop() { cancelAnimationFrame(tick);motion=null;display(position); }
function travel(to) {
  if(!ready)return;
  pause();stop();
  if(reduced.matches||position===to){display(to);$("#status").textContent=stages[to][1];return;}
  motion={from:position,to,start:performance.now(),duration:2400*Math.abs(to-position)};
  function frame(now){
    const elapsed=clamp((now-motion.start)/motion.duration);
    const value=elapsed===1 ? motion.to : mix(motion.from,motion.to,elapsed);
    if(elapsed===1){motion=null;$("#status").textContent=stages[to][1];}
    display(value);
    if(motion)tick=requestAnimationFrame(frame);
  }
  tick=requestAnimationFrame(frame);
}
$("#go").onclick=()=>motion?stop():travel(position<1?1:position<2?2:1);
$("#skip").onclick=()=>{if(motion){const {to}=motion;stop();display(to);$("#status").textContent=stages[to][1];}};
document.querySelectorAll("[data-position]").forEach(b=>b.onclick=()=>travel(+b.dataset.position));
slider.oninput=()=>{if(ready){pause();const value=Number(slider.value);stop();display(value);}};
$("#truck").oninput=()=>display(position);
window.addEventListener("resize",()=>{if(ready)display(position);});

const boxes=$("#boxes"), predict=$("#predict"), laser=$("#laser");
const time=$("#time"), play=$("#play");
const names={0:"Person",2:"Car",7:"Truck",9:"Traffic light",60:"Dining table"};
let views=[], playback, current, reveal=0, revealTick;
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
  for(const [id,score,x,y,x2,y2] of results){
    if(x2*scale+left<=0 || y2*scale+top<=0 ||
       x*scale+left>=innerWidth || y*scale+top>=canvas.clientHeight)continue;
    const b=document.createElement("button");
    const label=(names[id]??"Class "+id)+" · score "+score.toFixed(2);
    b.setAttribute("aria-label",label);
    b.setAttribute("aria-pressed","false");
    Object.assign(b.style,{left:left+x*scale+"px",top:top+y*scale+"px",
      width:(x2-x)*scale+"px",height:(y2-y)*scale+"px"});
    b.onclick=()=>{
      pause();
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
laser.oninput=()=>{
  cancelAnimationFrame(revealTick);
  pause();
  const from=reveal, to=Number(laser.checked), start=performance.now();
  function blend(now){
    const progress=reduced.matches?1:clamp((now-start)/1550);
    reveal=mix(from,to,smooth(progress));
    display(position);
    if(progress<1)revealTick=requestAnimationFrame(blend);
  }
  refresh();
  blend(start);
};
function seek(i){
  const {image,draw,scene}=views[i];
  current=i;
  $("#truck").disabled=!scene.truck;
  $("#truckLabel").textContent=scene.truck?"AV2 truck annotation":"Truck unannotated";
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
function pause(){
  cancelAnimationFrame(playback);
  playback=null;
  play.textContent="Play";
}
time.oninput=()=>{pause();stop();seek(+time.value);};
const speed=$("#speed");
speed.onchange=()=>{
  if(playback){pause();play.click();}
};
play.onclick=()=>{
  if(playback){pause();return;}
  stop();
  if(current===views.length-1)seek(0);
  const rate=Number(speed.value);
  const start=performance.now(), offset=views[current].scene.ms;
  play.textContent="Pause";
  function advance(now){
    const elapsed=offset+(now-start)*rate;
    let i=current;
    while(i+1<views.length && views[i+1].scene.ms<=elapsed)i++;
    if(i!==current)seek(i);
    if(i===views.length-1)pause();
    else playback=requestAnimationFrame(advance);
  }
  playback=requestAnimationFrame(advance);
};

async function start(){
  const gl=canvas.getContext("webgl2",{alpha:true,antialias:false});
  if(!gl)throw Error("This camera study requires WebGL 2.");
  if(window.recording?.version!==1)throw Error("Open the packaged RoadLens.html file.");
  const program=shaderProgram(gl);
  const {frames,start}=window.recording;
  views=await Promise.all(frames.map(async scene=>{
    const image=new Image();
    image.id="plate";image.alt=plate.alt;
    image.src="data:image/jpeg;base64,"+scene.photo;
    await image.decode();
    const bytes=atob(scene.points), cloud=new Uint8Array(bytes.length);
    if(bytes.length!==scene.count*10)throw Error("Incomplete point sweep");
    for(let i=0;i<bytes.length;i++)cloud[i]=bytes.charCodeAt(i);
    return {scene,image,draw:makeRenderer(gl,scene,cloud,program)};
  }));
  time.max=views.length-1;
  seek(start);
  ready=true;
  play.disabled=time.disabled=$("#go").disabled=false;
}
start().catch(err=>{
  $("h1").textContent="Scene unavailable";$("#caption").textContent=err.message+" · See the local setup in the repository.";
  document.querySelectorAll("button,input").forEach(el=>el.disabled=true);
});
