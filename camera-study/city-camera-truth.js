"use strict";
(() => {
  const area = b => (b[2]-b[0])*(b[3]-b[1]);
  const intersection = (a,b) => Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))*
    Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));
  const iou = (a,b) => intersection(a,b)/(area(a)+area(b)-intersection(a,b));
  const kindFor = id => id===0?"person":[2,5,7].includes(id)?"vehicle":null;

  // Observe only the uniforms of the existing world canvas. The realistic scene
  // receives the same view/projection, and this also works in classic mode.
  function observe(canvas){
    const getContext = canvas.getContext;
    const matrices = new WeakSet(), eyes = new WeakSet();
    let matrix, eye;
    canvas.getContext = function(...args){
      const gl = getContext.apply(this,args);
      if (!gl || args[0]!=="webgl2") return gl;
      canvas.getContext = getContext;
      const locate = gl.getUniformLocation, setMatrix = gl.uniformMatrix4fv, setEye = gl.uniform3fv;
      gl.getUniformLocation = function(program,name){
        const location = locate.call(this,program,name);
        if (location && name==="uVP") matrices.add(location);
        if (location && name==="uCam") eyes.add(location);
        return location;
      };
      gl.uniformMatrix4fv = function(location,transpose,value,...rest){
        if (matrices.has(location)) matrix = value;
        return setMatrix.call(this,location,transpose,value,...rest);
      };
      gl.uniform3fv = function(location,value,...rest){
        if (eyes.has(location)) eye = value;
        return setEye.call(this,location,value,...rest);
      };
      return gl;
    };
    return () => matrix&&eye ? {matrix,eye} : null;
  }

  function project(m,actor,width,height){
    const c=Math.cos(actor.yaw),s=Math.sin(actor.yaw), xs=[],ys=[];
    let behind=0;
    for (const u of [-actor.halfWidth,actor.halfWidth]){
      for (const v of [-actor.halfLength,actor.halfLength]){
        const x=actor.x+c*u+s*v, z=actor.z+s*u-c*v;
        for (const y of [0,actor.height]){
          const w=m[3]*x+m[7]*y+m[11]*z+m[15];
          if (w<.12){behind++;continue;}
          xs.push(width*(1+(m[0]*x+m[4]*y+m[8]*z+m[12])/w)/2);
          ys.push(height*(1-(m[1]*x+m[5]*y+m[9]*z+m[13])/w)/2);
        }
      }
    }
    if (!xs.length) return null;
    const raw=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
    const box=[Math.max(0,raw[0]),Math.max(0,raw[1]),Math.min(width,raw[2]),Math.min(height,raw[3])];
    if (box[0]>=box[2]||box[1]>=box[3]) return null;
    return {box,clear:!behind&&area(box)>=.65*area(raw)&&box[2]-box[0]>=8&&box[3]-box[1]>=12};
  }

  function snapshot(view,state,parked,width,height,scan){
    if (!view) return null;
    const car = a => ({...a,kind:"vehicle",halfWidth:1,halfLength:2.4,height:1.5});
    const truck = (a,w,l,h) => ({...a,kind:"vehicle",halfWidth:w,halfLength:l,height:h});
    const actors = (state.cars||[]).map(car).concat(
      parked.map(a=>a.halfLength?truck(a,1.38,4.16,3.73):car(a)),
      (state.vans||[]).map(a=>truck(a,1.38,3,3)),
      (state.walkers||[]).map(a=>({...a,kind:a.kind==="dog"?"dog":"person",
        walker:true,halfWidth:.34,halfLength:.3,height:a.kind==="child"?1.28:a.kind==="dog"?.6:1.8})));
    const [x,,z]=view.eye;
    const {seen}=scan({x,z,yaw:0},actors);
    const projected = actors.flatMap(actor=>{
      const bounds=project(view.matrix,actor,width,height);
      return bounds?[{...bounds,kind:actor.kind,distance:Math.hypot(actor.x-x,actor.z-z),visible:seen.has(actor)}]:[];
    }).sort((a,b)=>a.distance-b.distance);
    const eligible=[], excluded=[];
    projected.forEach((target,index)=>{
      const obstructed=projected.slice(0,index).some(near=>near.visible&&target.distance-near.distance>2&&
        intersection(near.box,target.box)>.35*area(target.box));
      (target.clear&&target.visible&&target.kind!=="dog"&&!obstructed?eligible:excluded).push(target);
    });
    return {eligible,excluded};
  }

  function compare(detections,truth){
    const unmatched=new Set(truth.eligible);
    const results=[...detections].sort((a,b)=>b[1]-a[1]).map(detection=>{
      const box=detection.slice(2), kind=kindFor(detection[0]);
      if (!kind) return {detection,status:"unscored"};
      let match=null,best=.5;
      for (const target of unmatched){
        const overlap=iou(box,target.box);
        if (target.kind===kind&&overlap>=best){match=target;best=overlap;}
      }
      if (match){
        unmatched.delete(match);
        return {detection,status:"match"};
      }
      const excluded=truth.excluded.some(t=>t.kind===kind&&intersection(box,t.box)>=.35*area(box));
      const nearby=truth.eligible.some(t=>iou(box,t.box)>=.5);
      return {detection,status:excluded&&!nearby?"unscored":"extra"};
    });
    return {results,misses:[...unmatched]};
  }

  const api={observe,project,snapshot,compare};
  if (typeof module!=="undefined") module.exports=api;
  else window.cityCameraTruth=api;
})();
