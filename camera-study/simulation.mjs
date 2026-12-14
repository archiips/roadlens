import {experiment} from "./experiment.mjs";

// A fixed, laterally enlarged plan. Ray tests use the original 3D coordinates.
function setupSimulation(){
  const dialog=document.querySelector("#simulation");
  const get=id=>dialog.querySelector("#"+id);
  const plan=get("plan"), slider=get("shift"), box=get("movingBox");
  const px=24;
  const xy=([x,,z])=>[340+px*x,480-5.8*z];
  const line=points=>"M"+points.map(xy).join("L");
  const face=(truck,ids)=>line(ids.map(i=>truck[i]))+"Z";
  const footprint=truck=>face(truck,[0,2,6,4]);
  const path=(id,d)=>get(id).setAttribute("d",d);
  const colors={miss:"#80d8e9",blocked:"#ffb764",unknown:"#c2bed7",outside:"#c2bed7"};
  let scene, baseline, drag;
  const marks=[];

  // Unroll the 17 x 33 crossing samples with the near edge on the left.
  function mask(name,samples){
    const ctx=get(name+"Mask").getContext("2d");
    let blocked=0, uncertain=0;
    samples.forEach(({state},i)=>{
      const x=(i%33)*10,y=Math.floor(i/33)*10;
      ctx.fillStyle=colors[state];
      ctx.fillRect(x,y,10,10);
      if(state==="blocked"){
        blocked++;
        ctx.fillStyle="#724523";
        for(let n=0;n<10;n++)ctx.fillRect(x+n,y+9-n,1,2);
      }else if(state!=="miss"){
        uncertain++;
        ctx.fillStyle="#302941";
        ctx.fillRect(x+3,y+3,4,4);
      }
    });
    get(name+"Count").textContent=blocked+" / "+samples.length+" blocked";
    return {blocked,uncertain};
  }
  function draw(){
    const offset=Number(slider.value);
    const {truck,samples}=experiment(scene,offset);
    const {blocked,uncertain}=mask("after",samples);
    const distance=offset.toFixed(2)+" m";
    slider.setAttribute("aria-valuetext",distance+" away from the camera axis");
    get("metres").textContent=distance;
    const change=offset===0?"Starting position":(baseline-blocked)+" fewer rays blocked";
    get("impact").textContent=change+" · "+uncertain+
      " uncertain. A ray can miss this truck and still hit something else.";
    path("bodyBox",footprint(truck));
    const front=i=>truck[i+4].map((n,k)=>n+.22*(truck[i][k]-n));
    path("cab",line([truck[4],truck[6],front(2),front(0)])+"Z");
    const center=xy(truck[0]).map((v,i)=>(v+xy(truck[6])[i])/2);
    get("grip").setAttribute("transform","translate("+center+")");

    let rays="",shadow="";

    samples.forEach(({point,state,near,far},i)=>{
      const [x,y]=xy(point);
      if(!marks[i]){
        const dot=document.createElementNS(plan.namespaceURI,"circle");
        dot.setAttribute("cx",x);dot.setAttribute("cy",y);
        dot.setAttribute("r",1.3);
        marks.push(dot);
        get("boundary").append(dot);
      }
      marks[i].setAttribute("fill",colors[state]);
      if(i%33!==16)return;
      if(state==="blocked"){
        rays+=line([[0,0,0],point.map(n=>n*near)]);
        shadow+=line([point.map(n=>n*far),point]);
      }else if(state==="miss")rays+=line([[0,0,0],point]);
    });
    path("sight",rays);path("shadeRay",shadow);
  }
  function localX(e){
    return new DOMPoint(e.clientX,e.clientY).matrixTransform(plan.getScreenCTM().inverse()).x;
  }
  box.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0)return;
    box.setPointerCapture(e.pointerId);
    drag={x:localX(e),offset:+slider.value,id:e.pointerId};
  };
  box.onlostpointercapture=()=>{drag=null;};
  box.onpointermove=e=>{
    if(e.pointerId!==drag?.id)return;
    const next=Math.round((drag.offset+(drag.x-localX(e))/px)*4)/4;
    const old=slider.value;
    slider.value=next;
    if(slider.value!==old)draw();
  };
  slider.oninput=draw;
  get("resetShift").onclick=()=>{slider.value=0;draw();slider.focus();};
  get("return").onclick=()=>dialog.close();
  return frame=>{
    marks.length=0;
    get("boundary").replaceChildren();
    scene=frame;
    slider.value=0;
    baseline=mask("before",experiment(scene,0).samples).blocked;
    get("frozen").textContent="Frozen at "+(scene.ms/1000).toFixed(2)+" s · Front camera fixed. Only the truck box moves. Sideways distances are enlarged.";
    const [a,b,c,d]=scene.crossing;
    path("strip",line([a,b,c,d])+"Z");
    path("cone",line([[0,0,0],a,c])+"Z");
    get("stripLabel").setAttribute("x",xy(c)[0]+16);
    get("stripLabel").setAttribute("y",xy(c)[1]+25);
    path("startBox",footprint(scene.truck));
    path("mapLines",scene.lanes.filter(l=>l.length>1).map(line).join(""));
    draw();
    dialog.showModal();
  };
}
export {setupSimulation};
