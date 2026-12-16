"use strict";
(() => {
  const $ = selector => document.querySelector(selector);
  const city = $("#city"), map = $("#map"), atlas = $("#atlas"), help = $("#instructions");
  const cameraReview = $("#cameraReview");
  const places = [
    ["terminal", "Union Terminal", -240, 240],
    ["park", "Meridian Park", 0, 0],
    ["spire", "Skyline Spire", 240, -240],
    ["wharf", "East Wharf", 360, 120],
    ["stadium", "West Stadium", -240, -240],
    ["observatory", "Observatory", 0, -360],
    ["market", "South Market", 120, 240]
  ].map(([id,name,x,z],i)=>({id,name,x,z,number:i+1}));
  const avenues = ["West End","Station","Cedar","Meridian","Market","Skyline","Harbor"];
  const streets = ["Summit","Arena","North","Garden","Pier","South","Bay"];
  const grid = [-360,-240,-120,0,120,240,360];
  const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
  const nearest = n => clamp(Math.round(n/120),-3,3)*120;
  const distance = (a,b)=>Math.hypot(b.x-a.x,b.z-a.z);
  const heading = (a,b)=>Math.atan2(b.x-a.x,a.z-b.z);
  const wrap = a=>Math.atan2(Math.sin(a),Math.cos(a));
  const mix = (a,b,t)=>({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t});
  const length = points=>points.slice(1).reduce((s,p,i)=>s+distance(points[i],p),0);
  const nameX = x=>avenues[grid.indexOf(nearest(x))]+" Ave";
  const nameZ = z=>streets[grid.indexOf(nearest(z))]+" St";
  const street = p=>Math.abs(p.x-nearest(p.x))<Math.abs(p.z-nearest(p.z))?nameX(p.x):nameZ(p.z);
  let pose = {x:-237.5,z:278,yaw:0,speed:0}, camera="chase", world;
  let selected = places[3], destination=null, auto=false, arrived=false, intro=true;
  let route=[], guide=[], lastGuide=-1, lastTime=0, toastTimer, time=0;
  const held = new Set(), fingers = new Map();
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  let introBlend=1, look=0, pitch=0, drag=null, arrivalTime=0,showLandmark=false;

  const plan=(from,to)=>window.cityRoute(from,to);
  const parked=[291,297.5,311,317.5,331,344].map(z=>({x:-248.4,z,yaw:0}))
    .concat([347,197,204,211].map(z=>({x:-231.6,z,yaw:0})),
      {x:-232.5,z:267,yaw:0,halfLength:4,halfWidth:1.25});
  let bodies=parked, observed=[], forward=[];

  // Round turns inside the junction. Autopilot advances by metres travelled
  // along this polyline, independent of the display frame rate.
  function rounded(points){
    const path=[points[0]];
    for(let i=1;i<points.length-1;i++){
      const a=points[i-1],b=points[i],c=points[i+1];
      const turn=Math.min(11,distance(a,b)*.4,distance(b,c)*.4);
      const start=mix(b,a,turn/distance(a,b)),end=mix(b,c,turn/distance(b,c));
      for(let k=0;k<=10;k++){
        const t=k/10;
        path.push(mix(mix(start,b,t),mix(b,end,t),t));
      }
    }
    if(points.length>1)path.push(points.at(-1));
    return path;
  }
  function notice(message){
    clearTimeout(toastTimer);
    $("#notice").textContent=message;
    toastTimer=setTimeout(()=>$("#notice").textContent="",3000);
  }
  function release(){
    held.clear();
    fingers.clear();
    document.querySelectorAll("#pedals button").forEach(b=>b.classList.remove("active"));
  }
  cameraReview.addEventListener("toggle",()=>{if(cameraReview.open)release();});
  // Nine seconds of constant acceleration, 72 m to a fixed decision point.
  // The terminal ride and manual controls use the same pose and street grid.
  // Default pace is one simulated minute per driving second. The approach, replay
  // and forecast use the same clock, held while the visitor compares paths.
  let solarRate=1/60,solarStart=5.5,solarEpoch=0,weather=$("#weather").value;
  function solarHour(){
    return (solarStart+(time-solarEpoch)*solarRate)%24;
  }
  $("#sunMode").onchange=e=>{
    const mode=e.target.value;
    const rate=({day:1/60,cycle:1/7.5,real:1/3600})[mode]||0;
    solarStart=rate?solarHour():Number(mode);
    solarRate=rate;
    solarEpoch=time;
    repaint=true;
    if(intro)approach(0);
    else if(study)crossing(0);
  };
  $("#weather").onchange=e=>{
    weather=e.target.value;repaint=true;
    if(!e.target.matches(":focus-visible"))e.target.blur();
    if(intro)approach(0);
    else if(study)crossing(0);
  };
  // Each block owns its four right-hand lanes. Two cars half a lap apart
  // follow a continuous rounded rectangle, including at the clock wrap.
  const blocks=[];
  for(let i=0;i<6;i++)for(let j=0;j<6;j++){
    const x=grid[i]+2.5,z=grid[j]+2.5;
    const mid={x:x+57.5,z};
    const path=rounded([mid,{x:x+115,z},{x:x+115,z:z+115},{x,z:z+115},{x,z},mid]);
    let lap=0;
    const segments=path.slice(1).map((b,k)=>{
      const a=path[k],start=lap;
      lap+=distance(a,b);
      return {a,b,start,end:lap,yaw:heading(a,b)};
    });
    const id=i*6+j;
    blocks.push({id,x,z,lap,segments,speed:7+id%4,phase:id===5?110:(id*73)%lap});
  }
  function position(block,t,n){
    const d=(block.phase+block.speed*t+n*block.lap/2+block.lap)%block.lap;
    const s=block.segments.find(v=>d<v.end);
    return {...mix(s.a,s.b,(d-s.start)/(s.end-s.start)),yaw:s.yaw,t,id:block.id*2+n};
  }
  // Local coordinates along the approach (positive upstream) and across it
  // (positive to the driver's right). Vans sit entirely outside travel lanes.
  const crossings=[];
  for(let i=0;i<7;i++)for(let j=0;j<7;j++){
    const id=i*7+j,axis=(i+2*j+3)%4;
    const yaw=axis*Math.PI/2,c=Math.round(Math.cos(yaw)),s=Math.round(Math.sin(yaw));
    const point=(back,right)=>({x:grid[i]-s*back+c*right,z:grid[j]+c*back+s*right});
    const van={...point(21,8),yaw};
    if(Math.max(Math.abs(van.x),Math.abs(van.z))>370||distance(van,{x:-232.5,z:267})<30)continue;
    crossings.push({gx:grid[i],gz:grid[j],id,yaw,c,s,point,van,center:point(13,0),start:-Infinity});
  }
  // All approaches read the same clock, including the lamps in the renderer.
  // The pedestrian phase holds both streets until the last walker clears.
  function signalAt(x,z,horizontal){
    const site=crossings.find(p=>p.gx===x&&p.gz===z);
    const age=site?time-site.start:Infinity;
    if(age<15)return "red";
    const phase=(time+120+(x+z)/120*3+(horizontal?12:0))%24;
    return phase<9?"green":phase<11?"amber":"red";
  }
  function approachLight(p,speed){
    const horizontal=Math.abs(Math.sin(p.yaw))>.98;
    if(!horizontal&&Math.abs(Math.cos(p.yaw))<.98)return;
    const dx=horizontal?Math.sign(Math.sin(p.yaw)):0;
    const dz=horizontal?0:-Math.sign(Math.cos(p.yaw));
    const x=nearest(p.x+dx*46),z=nearest(p.z+dz*46);
    const d=(x-p.x)*dx+(z-p.z)*dz;
    if(d<16||d>78||Math.abs((x-p.x)*dz-(z-p.z)*dx)>6)return;
    const color=signalAt(x,z,horizontal);
    if(color==="green"||d-18<speed*speed/15-1)return;
    const pedestrian=crossings.some(p=>p.gx===x&&p.gz===z&&time-p.start<15);
    return {color,x,z,d,pedestrian,limit:Math.sqrt(10*Math.max(0,d-18))};
  }
  let crossingLimit=Infinity,limitReason="",decision="";
  function speedLimit(value,reason){
    if(value<crossingLimit){crossingLimit=value;limitReason=reason;}
  }
  // Stable per-walker build and gait. Cadence is stride radians per metre.
  function walkerProfile(id){
    const h=Math.abs(Math.sin(id*12.9898)*43758.5453)%1;
    const kinds=[["adult",1.35,7.6],["jogger",3.1,4.6],["elder",.85,9.5],["bags",1.15,8],
      ["phone",1.05,8.2],["adult",1.5,7.2],["adult",1.25,7.8],["adult",1.4,7.4]];
    const [kind,pace,cadence]=kinds[Math.floor(h*kinds.length)];
    const g=(h*13)%1;
    const group=kind!=="adult"?null:g<.3?"pair":g<.5?"child":g<.65?"dog":null;
    return {kind,pace:pace*(.92+((h*7)%1)*.16),cadence,browse:(kind==="adult"||kind==="bags")&&((h*29)%1)<.45,group};
  }
  function streetLife(state){
    const vans=[],walkers=[];
    crossingLimit=Infinity;limitReason="";
    for(const site of crossings){
      const {id,yaw,c,s,point,van,center}=site;
      if(distance(state,center)>125){
        if(time-site.start>18)site.start=-Infinity;
        continue;
      }
      vans.push(van);
      const ahead=(state.z-center.z)*c-(state.x-center.x)*s;
      const side=(state.x-center.x)*c+(state.z-center.z)*s;
      const facing=state.station&&Math.abs(wrap(state.yaw-yaw))<.35&&Math.abs(side)<6;
      if(facing&&ahead>40&&ahead<62&&site.start===-Infinity&&state.speed>1){site.start=time;}
      const age=time-site.start;
      // A short hesitation at the lane edge breaks the constant-speed forecast.
      const pause=id%3===1?0:1.2+(id%3)*.5;
      const pace=id%3===1?1.65:1.8;
      const wait=id%3===2?.6:0;
      const travel=t=>Math.min(Math.max(0,t-wait),3.4)+Math.max(0,t-wait-3.4-pause);
      const elapsed=travel(age);
      const right=!Number.isFinite(age)?10.4:Math.max(-10.4,10.4-pace*elapsed);
      const walker={...point(13,right),id,kind:["adult","bags","phone","adult"][id%4],yaw:yaw-Math.PI/2,
        walking:Number.isFinite(age)&&right> -10.4&&age>=wait&&(age<3.4+wait||age>=3.4+wait+pause),stride:Number.isFinite(age)?elapsed*7.6:0};
      walkers.push(walker);
      // Neighbours stay on the pavements, walking between adjacent corners.
      // Each has its own build, pace and rhythm: joggers, slow elders, browsers
      // who pause at shop windows, couples, a parent with a child, a dog walker.
      for(const sign of [-1,1]){
        const wid=100+id*2+(sign>0?1:0),profile=walkerProfile(wid);
        const t=time*profile.pace+id*11+sign*33+90;
        const cycle=profile.browse?22:1e9,stopFor=profile.browse?4.5:0;
        const lap=Math.floor(t/cycle),inCycle=t-lap*cycle;
        const moving=inCycle<cycle-stopFor;
        const travelled=lap*(cycle-stopFor)+Math.min(inCycle,cycle-stopFor);
        const phase=travelled%160;
        const back=18+Math.min(phase,160-phase);
        const heading=yaw+(phase<80?Math.PI:0);
        const p=point(back,sign*12);
        if(Math.max(Math.abs(p.x),Math.abs(p.z))<371&&distance(state,p)<75){
          const stride=travelled*profile.cadence;
          walkers.push({...p,id:wid,kind:profile.kind,yaw:heading,walking:moving,stride});
          // Companions walk alongside on the building side, in step with the leader.
          const fx=Math.sin(heading),fz=-Math.cos(heading),side=sign*.8;
          const beside=(dx,lead)=>({x:p.x+c*dx+fx*lead,z:p.z+s*dx+fz*lead});
          if(profile.group==="pair")walkers.push({...beside(side,.1),id:wid+1000,kind:"adult",yaw:heading,walking:moving,stride:stride+2.4});
          if(profile.group==="child")walkers.push({...beside(side*.85,.15),id:wid+1000,kind:"child",yaw:heading,walking:moving,stride:stride*1.45+1});
          if(profile.group==="dog")walkers.push({...beside(-side*.4,1.5),id:wid+1000,kind:"dog",yaw:heading,walking:moving,stride:stride*1.8});
        }
      }
      // A few neighbours stand and talk outside the shops, facing one another.
      if(id%4===1){
        const g=point(32+(id%3)*9,(id%2?1:-1)*13.2);
        if(distance(state,g)<70)for(let k=0;k<3;k++){
          const a=k*2.1+id;
          walkers.push({x:g.x+Math.cos(a)*.7,z:g.z+Math.sin(a)*.7,id:2000+id*3+k,
            kind:k===2&&id%3===0?"phone":"adult",yaw:Math.atan2(-Math.cos(a),Math.sin(a)),walking:false,stride:0});
        }
      }
    }
    return {walkers,vans};
  }

  // Advance each lap independently. Keep the elapsed path time separate
  // from wall time so a yielding vehicle never jumps ahead to catch up.
  const fleet=blocks.flatMap(b=>[0,1].map(n=>({b,n,t:0,speed:b.speed})));
  let lastTraffic=0,guidedHold=0,yieldingId=null,yieldingTrack=null;
  let visibleFleetSources=new Map();
  function moveFleet(state,walkers){
    const dt=Math.max(0,time-lastTraffic);
    lastTraffic=time;
    const cars=[];
    for(const car of fleet){
      const {b,n}=car;
      const old=position(b,car.t,n);
      const light=approachLight(old,car.speed);
      let limit=Math.min(light?.limit??Infinity,b.speed),reason=limit<b.speed?(light.pedestrian?"walker":"signal"):"";
      if(Math.abs(Math.sin(2*old.yaw))>.2&&limit>5.5){limit=5.5;reason="bend";}
      if(distance(old,state)<115){
        const sx=Math.sin(old.yaw),cz=Math.cos(old.yaw);
        function yieldTo(p,clear,width,why){
          const dx=p.x-old.x,dz=p.z-old.z;
          const gap=dx*sx-dz*cz;
          if(gap<=0||gap>24||Math.abs(dx*cz+dz*sx)>width)return;
          const safe=Math.sqrt(10*Math.max(0,gap-clear));
          if(safe<limit){limit=safe;reason=why;}
        }
        // A fleet car that is itself holding up the guided car stops yielding
        // to it after a short wait, so neither waits on the other forever.
        if(!(state.guided&&window.cityContact.releases(old,state,guidedHold)))yieldTo(state,7,2.7,"driver");
        const cross=Math.abs(Math.sin(state.yaw-old.yaw));
        if(cross>.6&&state.speed>1){
          for(const t of [.5,1,1.5])yieldTo({x:state.x+Math.sin(state.yaw)*state.speed*t,
            z:state.z-Math.cos(state.yaw)*state.speed*t},7,3.5,"driver");
        }
        for(const w of walkers)if(w.id<100)
          yieldTo(w,5,3.1,"walker");
        const other=fleet[b.id*2+1-n];
        yieldTo(position(b,other.t,other.n),7,2.6,"queue");
      }
      car.speed+=clamp(limit-car.speed,-7*dt,3*dt);
      // Priority may change, but a car never earns permission to pass
      // through the driver. Sweep the proposed motion before advancing its lap.
      if(car.b.id*2+n===yieldingId){car.speed=0;reason="driver";limit=0;}
      if(window.cityImpact?.fleet(car,dt)){car.speed=0;reason="collision";limit=0;}
      const nextTime=car.t+dt*car.speed/b.speed;
      let a=position(b,nextTime,n);
      if(distance(old,state)<8+dt*car.speed&&window.cityContact(old,a,[state],dt).contact){
        car.speed=0;reason="driver";limit=0;a=old;
      }else car.t=nextTime;
      Object.assign(a,{t:time,speed:car.speed,braking:limit<b.speed,yieldTo:reason});
      window.cityImpact?.offset(a,car);
      cars.push(a);
    }
    return cars;
  }
  let track=null,nextCue=0,nextCorner=0,corner=null;
  const tracking=window.cityTracking, tracker=tracking.createTracker(), braking=window.cityBraking;
  let perceptionEvidence;
  function perceptionPolicy(ego,visibility,tracks){
    return braking.policy(ego,visibility,tracks,grid,tracking.forecastLimit);
  }
  function traffic(state){
    const {walkers,vans}=streetLife(state);
    const light=state.station&&approachLight(state,state.speed);
    if(light&&state.guided)speedLimit(light.limit,"the traffic light");
    const signals=[];
    for(const x of grid)for(const z of grid)if(Math.hypot(x-state.x,z-state.z)<190)
      signals.push({x,z,ns:signalAt(x,z,false),ew:signalAt(x,z,true)});
    const actors=moveFleet(state,walkers);
    const obstacles=parked.concat(actors,vans.map(v=>({...v,van:true,halfWidth:1.3,halfLength:3})),
      walkers.map(w=>({...w,walker:true,halfWidth:.4,halfLength:.4})));
    const sensor=state.station?window.cityPerception.scan(state,obstacles):null;
    const returns=sensor?[...sensor.seen]:[];
    const tracks=sensor?tracker.update(time,returns.map(tracking.measure)):[];
    const visible=tracks.filter(t=>!t.occluded);
    observed=braking.observations(tracks);
    // The simulator can hold the currently observed fleet car during a
    // courtesy merge. Its actor ID never enters the tracker or policy.
    visibleFleetSources=new Map(visible.filter(t=>t.kind==="vehicle"&&returns[t.measurement]?.id!=null)
      .map(t=>[t.id,returns[t.measurement].id]));
    const reversing=state.station&&(state.guided?guide[0]?.reverse:state.speed<-.05);
    forward=braking.ahead(state,observed);
    const visibility=window.cityPerception.plan(state,observed);
    const monitor=state.station&&window.cityCameraMonitoring?.();
    const policy=state.guided||monitor?perceptionPolicy(state,visibility,tracks):visibility;
    perceptionEvidence=null;
    if(state.guided&&sensor&&policy.limit<crossingLimit){
      speedLimit(policy.limit,policy.reason);
      perceptionEvidence=policy;
    }

    // Only the scorer resolves the source index to a simulator identity.
    // It reports a held-out error once the prediction horizon has elapsed.
    const cars=actors.filter(a=>{
      const block=blocks[Math.floor(a.id/2)];
      return Math.abs(state.x-block.x-57.5)<=210&&Math.abs(state.z-block.z-57.5)<=210&&distance(state,a)<=145;
    });
    const visibleCue=state.station&&!state.depthView&&!arrived&&!(Math.abs(state.look)>.3);
    const inFront=t=>Math.abs(wrap(heading(state,t.position)-state.yaw))<.38;
    const pedestrians=tracks.filter(t=>t.kind==="pedestrian"&&!t.occluded&&inFront(t)&&
      distance(state,t.position)<47&&Math.abs(Math.sin(t.heading-state.yaw))>.8&&t.speed>.45);
    if(pedestrians.length&&track?.kind!=="pedestrian"){track=null;nextCue=time;}
    if(visibleCue&&!track&&time>=nextCue){
      const subject=(pedestrians.length?pedestrians:tracks.filter(t=>t.kind==="vehicle")).filter(t=>
        !t.occluded&&time-t.first>=.45&&inFront(t)&&distance(state,t.position)<56&&
        (t.kind==="pedestrian"||distance(state,t.position)>18))
        .sort((a,b)=>distance(state,a.position)-distance(state,b.position))
        .find(t=>t.speed>.6);
      if(subject){
        const paths=tracking.hypotheses(subject,grid,tracks);
        const truth=returns[subject.measurement];
        if(paths.length&&truth?.id!=null){
          track={id:subject.id,kind:subject.kind,sourceId:truth.id,referenceHeading:truth.yaw,origin:{...subject.position,t:time},
            paths,last:{...truth,t:time}};
          corner=null;
        }
      }
    }
    let cue=null;
    if(track&&state.station){
      const {kind,sourceId,origin,paths}=track,age=time-origin.t;
      const walker=kind==="pedestrian";
      const actual=walker?walkers.find(w=>w.id===sourceId):actors[sourceId];
      if(age>=tracking.horizon&&!track.result&&!track.unscored){
        if(actual&&track.last&&time>track.last.t){
          const truth=mix(track.last,actual,clamp((origin.t+tracking.horizon-track.last.t)/(time-track.last.t),0,1));
          const errors=tracking.score(paths,truth);
          const best=[...errors].sort((a,b)=>a.error-b.error)[0];
          const outcome=!walker&&Math.abs(wrap(actual.yaw-track.referenceHeading))>.3?"It turned":
            walker?(errors[0].error>=.5?"The pace changed":"They kept their pace"):
            actual.braking?"It slowed":"It continued";
          track.result=outcome+" · "+(walker?"continuation forecast missed by ":"")+
            Math.round(errors[0].error)+" m"+(best!==errors[0]?" · "+best.name+" was closest ("+best.error.toFixed(1)+" m)":"");
        }else track.unscored=true;
      }
      track.last=actual?{...actual,t:time}:null;
      if(age>5){track=null;nextCue=time+(walker?1:2);}
      else if(visibleCue){
        const estimate=tracks.find(t=>t.id===track.id);
        const subject=estimate&&!estimate.occluded?estimate.position:null;
        const status=estimate?.occluded?"Last seen · ±"+estimate.uncertainty.toFixed(1)+" m · ":
          estimate?estimate.speed.toFixed(1)+" m/s · ":"";
        cue={subject:walker?null:subject,pedestrian:walker?subject:null,
          prediction:paths[0].points.at(-1),origin,result:track.result,hypotheses:paths.map(p=>p.name),
          text:track.result||(track.unscored?"Outcome unavailable":status+
            "Possible over 2 s · "+paths.map(p=>p.name).join(", "))};
      }
    }
    const lesson=visibleCue&&visibility.reason==="a blind corner"&&!pedestrians.length&&!cue?.pedestrian?
      {blind:true,text:"The van hides the kerb. A pedestrian could step out."}:null;
    if(lesson&&track?.kind==="vehicle"){track=null;cue=null;nextCue=time+.5;}
    // A second cue compares the straight braking model to the next
    // junction on the current heading. Never present it as driving advice.
    if(state.station&&track?.kind!=="pedestrian"&&!state.depthView&&state.braking>0&&!arrived){
      const dx=Math.sin(state.yaw),dz=-Math.cos(state.yaw);
      const x=nearest(state.x+dx*40),z=nearest(state.z+dz*40);
      const ahead=(x-state.x)*dx+(z-state.z)*dz;
      const side=(x-state.x)*dz-(z-state.z)*dx;
      if(time>=nextCorner&&ahead>32&&ahead<54&&Math.abs(side)<5&&state.speed>9){
        corner={x,z,until:time+3};
        nextCorner=time+16;
      }
      if(!cue?.result&&corner&&time<corner.until&&corner.x===x&&corner.z===z&&Math.abs(side)<6&&ahead>4){
        const remaining=Math.round(ahead-2.37-state.braking);
        cue={junction:{x,z},text:"At this speed, you’d stop "+
          (remaining>=0?"before":"past")+" the junction centre"};
      }
    }
    bodies=obstacles.filter(b=>distance(state,b)<100);
    if(light&&!lesson&&!track&&!state.depthView&&light.d<35&&!arrived){
      cue={junction:{x:light.x,z:light.z},text:state.speed<.5?
        "The light is red. Watch for movement across the junction.":
        "Watch the stop line. How much room is left?"};
    }
    const scan=sensor;
    const field=scan&&showField&&!state.depthView&&!arrived?{edge:scan.edge,rear:!!reversing}:null;
    // Keep the forecast and display controls independent from perception.
    const current=reversing?{text:"Reversing · Checking clearance behind"}:lesson||cue;
    if(scan&&(time-lastScan>=.1||!!reversing!==lastRear)){
      window.cityPerception.draw($("#mini"),state,scan,grid,reversing?null:current);
      lastScan=time;lastRear=!!reversing;
    }
    return {cars,walkers,vans,signals,light,field,cue:current,
      sensorPlanning:sensor&&monitor?{policy,forward,count:tracks.length,coasting:tracks.length-visible.length}:null};
  }

  let lastScan=-1,lastRear=false,showField=true,fieldHintUntil=0;
  function render(state){
    if(state.station||Number.isFinite(state.approach))Object.assign(state,traffic(state));
    if(state.station&&state.contact)state.cue={text:"Contact · reverse or steer clear"};
    if(state.guided){
      state.decision=decision;
      if(decision)$("#estimate").textContent=decision;
    }
    const caption=$("#insight");
    let message=state.cue?.text||"";
    if(state.field&&!state.contact&&!state.field.rear){
      if(state.cue?.blind)message="The van blocks the scan. Someone could be behind it.";
      else if(!message&&state.decision==="Slowing for a blind corner")
        message="The car slows before it can see past the van.";
      else if(!message&&time<fieldHintUntil)message="The car scans all around you. The inner ring marks 5 metres.";
    }
    // Describe what is in the selected view instead of narrating
    // a car that may be outside the camera frame.
    if(state.station&&!state.depthView&&!state.contact&&!arrived&&
       (camera==="surround"||(camera==="driver"&&fixedAngle))){
      const overhead=camera==="surround";
      const label=overhead?"Surround":fixedAngle===Math.PI?"Rear":fixedAngle<0?"Left":"Right";
      let nearestBody=null,range=overhead?14:60;
      for(const body of observed){
        const d=distance(body,state);
        if(d>=range||(!overhead&&Math.abs(wrap(heading(state,body)-state.yaw-state.look))>.5))continue;
        range=d;nearestBody=body;
      }
      if(nearestBody){
        const kind=nearestBody.walker?"Pedestrian":nearestBody.van?"Van":"Vehicle";
        const bearing=wrap(heading(state,nearestBody)-state.yaw);
        const side=Math.abs(bearing)<.78?"ahead":Math.abs(bearing)>2.36?"behind":bearing<0?"to the left":"to the right";
        message=kind+" "+Math.round(range)+" m "+side;
      }else message=overhead?(state.field?"The inner ring marks 5 metres.":"360° overhead view"):label+" camera";
    }
    if(caption.textContent!==message)caption.textContent=message;
    const hour=solarHour(), minutes=Math.floor(hour*60);
    const display=[Math.floor(minutes/60),minutes%60].map(n=>String(n).padStart(2,"0")).join(":");
    const clock=$("#sunClock time");
    if(clock.textContent!==display)clock.textContent=display;
    const rendered={...state,hour,weather,still:reduced.matches};
    const tag=world.render(rendered);
    window.cityCameraSample?.(rendered,parked,grid);
    const marker=$("#marker");
    marker.hidden=!tag||state.depthView||state.study?.depth||!!(state.station&&camera==="driver"&&fixedAngle);
    if(!marker.hidden){
      marker.style.transform="translate3d("+tag.x+"px,"+tag.y+"px,0)";
      marker.classList.toggle("left",tag.x>innerWidth*.58);
      marker.classList.toggle("warm",tag.warm);
      if(marker.firstChild.textContent!==tag.text)marker.firstChild.textContent=tag.text;
    }
  }
  let depthView=false;
  function toggleDepth(){
    depthView=!depthView;
    $("#field").disabled=depthView;repaint=true;beat=-1;
    $("#depthView").setAttribute("aria-pressed",String(depthView));
    $("#depthView").textContent=depthView?"Street view":"Show depth";
    if(!intro&&depthView)notice("Near is warm. Far is blue.");
  }
  $("#depthView").onclick=toggleDepth;
  let rideTime=0, paused=reduced.matches, lens=true, beat=-1;
  pose.z=350;pose.speed=6;
  function pauseLabel(){
    $("#explore").classList.toggle("paused",paused);
    $("#explore").textContent=paused?"Play ride":"Pause ride";
  }
  pauseLabel();
  $("#explore").onclick=()=>{paused=!paused;pauseLabel();repaint=true;};
  $("#field").onclick=()=>{
    showField=!showField;
    $("#field").setAttribute("aria-pressed",String(showField));
    fieldHintUntil=time+4;
  };
  $("#lens").onclick=()=>{
    lens=!lens;$("#lens").setAttribute("aria-pressed",String(lens));
    $("#estimate").hidden=!lens;
  };
  function approach(dt){
    if(!paused)rideTime=Math.min(9,rideTime+dt);
    const t=rideTime;
    pose.z=350-6*t-2*t*t/9;pose.speed=6+4*t/9;
    if(t>=9){
      start();setAuto(true);inspect();study.entry=0;study.depth=depthView;describe();
      $("#resume").textContent="Continue to Union Terminal";
      crossing(0);return;
    }
    const phase=t<3.6?0:t<6.5?1:2;
    $("#reel").children[phase].style.setProperty("--played",((t-[0,3.6,6.5][phase])/[3.6,2.9,2.5][phase]*100)+"%");
    if(beat!==phase){
      for(let i=0;i<phase;i++)$("#reel").children[i].style.setProperty("--played","100%");
      if(!reduced.matches)$("#welcome h1").animate([{opacity:.3,transform:"translateY(6px)"},{opacity:1,transform:"none"}],{duration:350});
      beat=phase;
      $("#welcome h1").replaceChildren(...(phase===0?
        ["What can a ",Object.assign(document.createElement("span"),{textContent:"self-driving"})," car see?"]:
        [phase===1?"Look past the truck.":"Is the road clear?"]));
      $("#welcome p").textContent=depthView?"Only visible surfaces have depth. Warm is close, blue is far. Each contour marks five metres.":[
        "A truck blocks the view. Watch what the camera misses, then choose whether to brake.",
        "The amber stripes mark a lane the camera can’t see. There could be a car there.",
        "An empty picture can hide a busy road. We’ll pause here so you can choose."
      ][phase];
    }
    const f=clamp((t-3)/5,0,1);
    render({...pose,time,depthView,camera:"driver",approach:1-f*f*(3-2*f),braking:pose.speed**2/6});
  }
  function start(){
    if(intro){
      fieldHintUntil=time+4;
      destination=places[0];$("#guide").hidden=false;
      introBlend=0;setAuto(false);updateRoute();
    }
    city.classList.remove("intro");intro=false;
  }
  function setAuto(value){
    city.classList.remove("parked");
    $("#onward").hidden=true;
    auto=value;yieldingId=yieldingTrack=null;guidedHold=0;
    $("#auto").textContent=auto?"Take wheel":"Drive me";
    $("#auto").setAttribute("aria-pressed",String(auto));
    if(auto){
      guide=plan(pose,destination).slice(1);
      if(!guide.length){setAuto(false);notice("Steer onto the road to start this route");return;}
      pose.speed=Math.max(0,pose.speed);
    }else guide=[];
    lastGuide=-1;
  }
  function arrive(){
    if(arrived)return;
    arrived=true;pose.speed=0;arrivalTime=time;showLandmark=true;
    setAuto(false);
    $("#auto").textContent="Next stop";
    $("#destination").textContent="Parked by the kerb";
    $("#direction").textContent=destination.name;
    city.classList.add("parked");
    $("#onward").hidden=destination.id!=="terminal";
    $("#notice").textContent="";
    route=[];
  }
  // Two stopped cars facing each other need space before either can
  // proceed. Back along the road, then take a smooth merge into our lane.
  function recoverLane(){
    const yaw=Math.round(pose.yaw/(Math.PI/2))*Math.PI/2;
    const s=Math.sin(yaw),c=Math.cos(yaw);
    const side=(pose.x-nearest(pose.x))*c+(pose.z-nearest(pose.z))*s;
    if(side>=0||Math.abs(wrap(pose.yaw-yaw))>.32)return;
    const other=forward.find(a=>Number.isFinite(a.speed)&&a.speed<.5&&
      Math.cos(a.yaw-yaw)<-.9&&distance(pose,a)<11&&
      Math.abs((a.x-pose.x)*c+(a.z-pose.z)*s)<2.6);
    if(!other)return;
    const merge=[];
    for(let i=0;i<=16;i++){
      const t=i/16,offset=(2.5-side)*t*t*(3-2*t),back=16-i;
      const x=pose.x-back*s+c*offset,z=pose.z+back*c+s*offset;
      if(Math.max(Math.abs(x),Math.abs(z))>367)return;
      merge.push({x,z,yaw,reverse:i===0});
    }
    const exit=plan(merge.at(-1),destination);
    if(exit.length<2)return;
    guide=[...merge,...exit.slice(1)];
    yieldingTrack=other.id;
    yieldingId=visibleFleetSources.get(yieldingTrack)??null;
    guidedHold=0;
  }
  function advance(dt){
    decision="";
    if(!guide.length){arrive();return;}
    if(yieldingTrack===null&&guidedHold>1.5&&!guide[0].reverse)recoverLane();
    if(yieldingTrack!==null&&!guide[0].reverse){
      const other=observed.find(a=>a.id===yieldingTrack);
      if(!other||Math.abs((pose.x-other.x)*Math.cos(other.yaw)+(pose.z-other.z)*Math.sin(other.yaw))>3.6)
        yieldingId=yieldingTrack=null;
    }
    const goal=guide[0],d=distance(pose,goal);
    if(goal.reverse){
      if(!lastRear){pose.speed=0;decision="Checking behind";return;}
      decision="Backing up to merge";
      const blocked=observed.some(b=>{
        const dx=b.x-pose.x,dz=b.z-pose.z;
        const rear=dz*Math.cos(pose.yaw)-dx*Math.sin(pose.yaw);
        return rear>0&&rear<6&&Math.abs(dx*Math.cos(pose.yaw)+dz*Math.sin(pose.yaw))<2.5;
      });
      if(blocked){pose.speed=0;decision="Waiting for space behind";return;}
      pose.speed=Math.max(-1.6,pose.speed-3*dt);
      const step=Math.min(d,Math.max(0,-pose.speed*dt));
      Object.assign(pose,mix(pose,goal,step/d));
      if(step>=d){guide.shift();pose.speed=0;}
      return;
    }
    const turn=wrap(heading(pose,goal)-pose.yaw);
    const left=length([pose,...guide]);
    // Slow for anything standing in the swept lane ahead, parked or moving.
    const clearance=braking.clearance(pose,forward,window.cityContact.clearance).limit;
    const speed=Math.min(crossingLimit,22,Math.sqrt(8*left),Math.sqrt(10*d+36),clearance);
    if(speed<pose.speed-.1||speed<.2){
      const reason=speed===crossingLimit?limitReason:speed===clearance?"space ahead":"";
      if(reason){
        decision=(pose.speed<.3?"Waiting for ":"Slowing for ")+reason;
        const evidence=speed===crossingLimit?perceptionEvidence:null;
        if(evidence?.track){
          const t=evidence.track;
          decision+=" · "+(t.occluded?"last seen, ±"+t.uncertainty.toFixed(1)+" m":t.kind+" motion")+
            " · "+evidence.path+" path";
        }
      }
    }
    pose.yaw+=clamp(turn,-dt*2.15,dt*2.15);
    if(Math.abs(turn)>1.1){pose.speed=Math.max(0,pose.speed-7*dt);return;}
    pose.speed+=clamp(speed-pose.speed,-7*dt,5*dt);
    const step=pose.speed*dt;
    if(step>=d || d<.035){
      pose.x=goal.x;pose.z=goal.z;guide.shift();
      if(!guide.length)arrive();
    }else{
      const next=mix(pose,goal,step/d);
      pose.x=next.x;pose.z=next.z;
    }
  }
  function updateRoute(){
    if(!destination || arrived){route=[];return;}
    if(!auto&&distance(pose,destination)<12){
      notice("Passing "+destination.name);clearRoute();return;
    }
    const directions=auto?[pose,...guide]:plan(pose,destination);
    route=directions;
    const first=directions[1]||destination;
    const d=Math.round(distance(pose,first));
    const diff=wrap(heading(pose,first)-pose.yaw);
    const bend=directions[2]?wrap(heading(first,directions[2])-heading(pose,first)):0;
    let line="Ahead · "+d+" m";
    if(first.reverse)line="Backing out";
    else if(length(route)<40)line=auto?"Pulling in":"Kerb ahead";
    else if(Math.abs(diff)>2.4)line="Rejoining the lane";
    else if(Math.abs(diff)>.72)line=diff<0?"← Turn left":"Turn right →";
    else if(Math.abs(bend)>.7)line=(bend<0?"← Left":"Right →")+" in "+d+" m";
    $("#direction").textContent=line;
    $("#destination").textContent=destination.name+" · "+Math.round(length(route))+" m";
  }

  // North stays up on both maps. Pick any of the 49 intersections.
  const px=v=>450+v;
  function drawMap(canvas,large){
    const ctx=canvas.getContext("2d");
    const w=canvas.width;
    ctx.setTransform(1,0,0,1,0,0);
    ctx.fillStyle="#10232a";ctx.fillRect(0,0,w,w);
    if(large)ctx.setTransform(1,0,0,1,450,450);
    else ctx.setTransform(1.15,0,0,1.15,w/2-pose.x*1.15,w/2-pose.z*1.15);
    ctx.fillStyle="#174b61";ctx.fillRect(394,-900,600,1800);
    ctx.fillStyle="#285349";ctx.fillRect(15,-105,90,90);
    ctx.lineCap="round";ctx.lineJoin="round";
    for(const n of grid){
      ctx.strokeStyle=n===0?"#64777b":"#435962";ctx.lineWidth=n===0?16:10;
      ctx.beginPath();ctx.moveTo(-360,n);ctx.lineTo(360,n);ctx.moveTo(n,-360);ctx.lineTo(n,360);ctx.stroke();
    }
    const target=large?selected:destination;
    const points=large?plan(pose,selected):route;
    if(points.length){
      ctx.beginPath();ctx.strokeStyle="#ffcc83";ctx.lineWidth=large?10:6;
      points.forEach((p,i)=>i?ctx.lineTo(p.x,p.z):ctx.moveTo(p.x,p.z));
      ctx.stroke();
    }
    for(const p of [...places,...(target?.id==="pin"?[target]:[])]){
      const active=target?.id===p.id;
      if(!large&&!active)continue;
      ctx.fillStyle=active?"#ffda99":"#26424b";
      ctx.beginPath();ctx.arc(p.x,p.z,large?27:10,0,Math.PI*2);ctx.fill();
      ctx.strokeStyle=active?"#fff5d4":"#85a2a9";ctx.lineWidth=2;ctx.stroke();
      if(large){
        ctx.fillStyle=active?"#17242a":"#fff";ctx.font="bold 26px system-ui";
        ctx.textAlign="center";ctx.fillText(p.number||"•",p.x,p.z+9);
      }
    }
    ctx.save();ctx.translate(pose.x,pose.z);ctx.rotate(pose.yaw);
    ctx.beginPath();ctx.moveTo(0,-23);ctx.lineTo(15,16);ctx.lineTo(0,10);ctx.lineTo(-15,16);ctx.closePath();
    ctx.fillStyle="#f7ffff";ctx.strokeStyle="#13242c";ctx.lineWidth=4;ctx.stroke();ctx.fill();ctx.restore();
    ctx.resetTransform();ctx.fillStyle="#e7eee8";ctx.textAlign="center";
    ctx.font=large?"bold 22px monospace":"bold 23px monospace";ctx.fillText("N",w/2,large?36:31);
  }
  function select(p){
    selected=p;
    for(const b of $("#places").children)b.setAttribute("aria-pressed",String(b.dataset.id===p.id));
    $("#distance").textContent=p.name+" · "+Math.round(length(plan(pose,p)))+" m";
    drawMap(map,true);
  }
  function openMap(){
    release();
    if(!atlas.open)atlas.showModal();
    select(destination&&!arrived?destination:selected);
  }
  function choose(drive){
    clearTimeout(toastTimer);
    $("#notice").textContent="";
    start();atlas.close();document.activeElement.blur();destination=selected;arrived=false;look=pitch=0;
    $("#guide").hidden=false;
    setAuto(drive);updateRoute();

  }
  for(const p of places){
    const button=document.createElement("button");
    button.dataset.id=p.id;
    button.innerHTML="<span>0"+p.number+"</span>"+p.name;
    button.onclick=()=>select(p);
    $("#places").append(button);
  }
  map.onclick=e=>{
    const r=map.getBoundingClientRect();
    const x=nearest((e.clientX-r.left)*900/r.width-px(0));
    const z=nearest((e.clientY-r.top)*900/r.height-px(0));
    select(places.find(p=>p.x===x&&p.z===z)||{id:"pin",name:nameX(x)+" & "+nameZ(z),x,z});
  };
  function clearRoute(){
    destination=null;arrived=false;route=[];setAuto(false);$("#guide").hidden=true;
  }
  $("#onward").onclick=()=>{
    selected=places.find(p=>p.id==="spire");
    choose(true);
  };
  $("#clear").onclick=clearRoute;
  $("#auto").onclick=()=>arrived?openMap():setAuto(!auto);
  $("#start").onclick=start;
  $("#navigate").onclick=()=>choose(false);
  $("#ride").onclick=()=>choose(true);
  function setCamera(mode){
    if(intro)start();
    showLandmark=false;look=pitch=0;introBlend=0;
    camera=mode;
    if(mode==="driver")$("#angles button:first-child").click();
    const label={chase:"Chase",driver:"Driver",surround:"Surround"}[mode];
    $("#view span").textContent=label;
    $("#view").dataset.camera=mode;
    $("#surround").setAttribute("aria-pressed",String(mode==="surround"));
    $("#angles").hidden=mode!=="driver";
    city.dataset.camera=mode;
    $("#notice").textContent="";
    $("#view").setAttribute("aria-label",label+" view. Switch camera");
  }
  $("#view").onclick=()=>setCamera({chase:"driver",driver:"surround",surround:"chase"}[camera]);
  $("#surround").onclick=()=>setCamera(camera==="surround"?"chase":"surround");
  let fixedAngle=0;
  for(const button of $("#angles").querySelectorAll("button")){
    button.onclick=()=>{
      fixedAngle=Number(button.value)*Math.PI/180;
      look=pitch=0;
      for(const other of button.parentElement.children)other.setAttribute("aria-pressed",String(other===button));
    };
  }
  $("#help").onclick=()=>{release();help.showModal();};
  document.querySelectorAll(".openMap").forEach(b=>b.onclick=openMap);
  document.querySelectorAll(".close").forEach(b=>b.onclick=()=>b.closest("dialog").close());
  function recover(){
    release();setAuto(false);if(arrived)clearRoute();look=pitch=0;
    tracker.reset();track=null;
    pose={x:nearest(pose.x),z:nearest(pose.z),yaw:Math.round(pose.yaw/(Math.PI/2))*Math.PI/2,speed:0};
    if(Math.abs(pose.x)===360||Math.abs(pose.z)===360)
      pose.yaw=Math.abs(pose.z)===360?(pose.z>0?0:Math.PI):(pose.x>0?-Math.PI/2:Math.PI/2);
    notice("Car recentered");
  }
  $("#recover").onclick=()=>{help.close();recover();};
  function manual(){
    // Driving keys return focus to the road so Space brakes after map selection.
    if(document.activeElement.tagName==="BUTTON")document.activeElement.blur();
    start();
    if(arrived)clearRoute();
    if(auto){setAuto(false);notice("You’re driving");}
  }
  function tourAngle(){
    if(!arrived||!showLandmark||destination.id==="pin"||reduced.matches)return 0;
    const t=clamp((time-arrivalTime)/2.5,0,1);
    return t*t*(3-2*t);
  }
  function focusAngle(){
    return look+.87*tourAngle();
  }
  const surface=$("#world");
  // Orbit with a right-drag on a mouse (left-drag on touch and pen), or press
  // Shift for shift lock: the pointer is captured and steers the camera freely.
  let locked=false;
  surface.addEventListener("contextmenu",e=>e.preventDefault());
  surface.onpointerdown=e=>{
    if(study||!e.isPrimary||locked)return;
    if(e.pointerType==="mouse"?e.button!==2:e.button!==0)return;
    start();
    look=focusAngle();showLandmark=false;
    surface.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,look,pitch};
  };
  surface.onpointermove=e=>{
    if(!drag || !surface.hasPointerCapture(e.pointerId))return;
    look=drag.look-(e.clientX-drag.x)*5/innerWidth;
    pitch=clamp(drag.pitch+(e.clientY-drag.y)*1.8/innerHeight,-.16,.56);
  };
  surface.onlostpointercapture=()=>{drag=null;};
  document.addEventListener("pointerlockchange",()=>{
    const now=document.pointerLockElement===surface;
    if(now!==locked){locked=now;notice(locked?"Shift lock on · press Shift to release":"Shift lock off");}
  });
  document.addEventListener("mousemove",e=>{
    if(!locked||study)return;
    look-=e.movementX*.0042;
    pitch=clamp(pitch+e.movementY*.0022,-.16,.56);
  });
  function toggleShiftLock(){
    if(locked){document.exitPointerLock();return;}
    if(study||!surface.requestPointerLock)return;
    start();look=focusAngle();showLandmark=false;
    try{const p=surface.requestPointerLock();p&&p.catch&&p.catch(()=>{});}catch{}
  }
  const key=e=>({ArrowUp:"w",ArrowDown:"s",ArrowLeft:"a",ArrowRight:"d"})[e.key]||e.key.toLowerCase();
  window.addEventListener("keydown",e=>{
    if(cameraReview.open)return;
    if(e.target.tagName==="SELECT"){
      if(!/^[wasd]$/i.test(e.key)||study)return;
      e.target.blur();
    }
    if(e.metaKey||e.ctrlKey||e.altKey||atlas.open||help.open)return;
    if(study){
      if(e.key==="Escape")$("#resume").click();
      return;
    }
    const k=key(e);
    if(k===" " && document.activeElement.tagName==="BUTTON" && document.activeElement.matches(":focus-visible"))return;
    if(["w","s","a","d"," "].includes(k)){
      e.preventDefault();manual();held.add(k);
    }else if(!e.repeat){
      if(k==="v")toggleDepth();
      if(k==="p"&&!intro)$("#field").click();
      if(k==="l"&&!intro)$("#lens").click();
      if(k==="m")openMap();
      if(k==="c")$("#view").click();
      if(k==="b"&&!intro)$("#surround").click();
      if(k==="r")recover();
      if(e.key==="Shift")toggleShiftLock();
    }
  });
  window.addEventListener("keyup",e=>held.delete(key(e)));
  window.addEventListener("blur",release);
  document.addEventListener("visibilitychange",()=>{release();lastTime=0;});
  for(const b of document.querySelectorAll("[data-key]")){
    b.onpointerdown=e=>{
      e.preventDefault();b.setPointerCapture(e.pointerId);manual();
      fingers.set(e.pointerId,b.dataset.key);b.classList.add("active");
    };
    b.onlostpointercapture=b.onpointercancel=b.onpointerup=e=>{
      fingers.delete(e.pointerId);b.classList.remove("active");
    };
  }
  // Keep navigation, the selected route and its clock intact while inspecting
  // a synthetic approach to a nearby junction. All three layers share one rig.
  let study=null, repaint=true;
  window.addEventListener("resize",()=>{repaint=true;});
  function describe(){
    repaint=true;
    const {layer,shift,reveal,seconds}=study;
    const names=["What the camera sees","What’s hidden","Your decision"];
    $("#chapter").textContent=names[layer]+"  ·  "+study.street+"  ·  Synthetic";
    $("#question").textContent=[
      "Brake or keep going?",
      shift?"The truck moved. The camera stayed put.":"How much road disappears?",
      reveal?(shift?"You could see it coming.":"Cross traffic was out of sight."):"Keep going or slow down?"
    ][layer];
    $("#explain").textContent=[
      study.depth?"Distance to visible surfaces. Warm is near, blue is far. Each line marks five metres.":"You’re moving at 10 metres per second. The camera can’t see past the truck. What should the car do?",
      "Amber stripes mark road hidden by the truck. They tell us nothing about who is there.",
      reveal?"The other car crosses at +3 s. At steady speed you reach its lane a second later. Scrub back to see where it started.":"At 10 m/s the car follows the dashed line. Braking at 3 m/s² stops it before the crossing."
    ][layer];
    $("#commitBrake").hidden=layer!==0;
    $("#cameraProof").hidden=!reveal;
    $("#cameraProof").textContent=study.proof?"From above":"From the car";
    if(layer===1 && study.choice){
      $("#explain").textContent="You chose to "+study.choice+". The line from your car hits the truck. The stripes show what it hides.";
      if(shift)$("#explain").textContent="The same sightline now reaches the far lane. Nothing about the road changed.";
    }
    if(layer===2&&!reveal){
      $("#explain").textContent=study.brake?
        "With steady braking, you stop before the crossing. The dashed path shows where you’d go at the same speed.":
        "The blue path takes you into the crossing in four seconds. Try braking or reveal what’s approaching.";
    }
    if(layer===2&&reveal){
      $("#question").textContent=study.brake?"Braking makes room.":"A second separates the cars.";
      $("#explain").textContent=study.brake?
        "The other car crosses your path after three seconds. Braking leaves your car about 24 metres short of that line.":
        "The other car crosses your path at three seconds. At this speed you reach that line a second later. Try braking to see what changes.";
    }
    $("#replayScene").hidden=layer!==2||study.proof;
    $("#replayScene").textContent=study.motion?"Pause":seconds>0&&seconds<4?"Play":"Replay";
    if(study.proof){
      $("#question").textContent=shift?"Now you can see the other car.":"The truck hides the other car.";
      const comparison=crossingDecision(study);
      const action=comparison.limit<10?
        "The planner slows for "+comparison.reason+" (target "+comparison.limit.toFixed(1)+" m/s).":
        "The planner keeps 10 m/s at this instant.";
      $("#explain").textContent="Same seat at +0.0 s. "+action+
        (shift?" With the truck removed from the scan, cross traffic is visible. It stays clear over the next two seconds.":
          " The truck blocks the scan. What’s behind it is unknown.");
    }
    $("#next").textContent=["Keep going","Play my choice",reveal?"Follow the other car":"Show the hidden car"][layer];
    $("#compare").textContent=[study.depth?"Street view":"Show depth",shift?"Reset truck":"Move truck",study.brake?"Keep speed":"Brake"][layer];
    if(study.proof)$("#compare").textContent=shift?"Reset truck":"Move truck";
    const recorded=$("#study a");
    recorded.href="scene/RoadLens.html"+(layer===2?"?study=junction":"");
    recorded.textContent=layer===2?"Guess the real DC car’s next four seconds ↗":"Compare with the recorded DC crossing ↗";
    $("#scrub").hidden=layer!==2||study.proof;
    sceneClock();
  }
  function crossingDecision({x,z,shift}){
    const ego={x,z,yaw:0,speed:10};
    const truck={x:x+5,z:z-11,yaw:0,halfWidth:1.23,halfLength:4.16,van:true};
    const local=tracking.createTracker();
    let seen,tracks;
    for(let frame=0;frame<=6;frame++){
      const t=(frame-6)/10;
      // The replay moves the artwork aside to represent removing the
      // obstacle from this experiment. All other inputs are held fixed.
      const traffic={x:x+18-6*t,z:z-40.5,yaw:-Math.PI/2};
      seen=[...window.cityPerception.scan(ego,shift?[traffic]:[truck,traffic]).seen];
      tracks=local.update(t,seen.map(tracking.measure));
    }
    const visibility=window.cityPerception.plan(ego,seen.map(tracking.measure)
      .map(m=>({...m,van:m.kind==="van"})));
    return perceptionPolicy(ego,visibility,tracks);
  }
  function sceneClock(){
    const seconds=study.seconds;
    if(study.layer===2&&study.reveal&&!study.proof&&seconds<4){
      const line=seconds<3?"Watch the car on the right.":"It crosses your path.";
      if($("#question").textContent!==line)$("#question").textContent=line;
      $("#explain").textContent=study.brake?"You chose to brake. Watch the gap between your car and the crossing.":"You kept your speed. Watch where the two paths meet.";
    }
    $("#scrub input").value=seconds;
    $("#scrub span").textContent=(study.brake?"Braking":"Steady speed")+"  +"+seconds.toFixed(1)+" s";
  }
  function inspect(){
    release();start();$("#resume").textContent="Return to drive";
    const x=clamp(nearest(pose.x),-360,240),z=clamp(nearest(pose.z-38),-360,240);
    study={depth:false,x:x+2.5,z:z+38,street:nameX(x)+" × "+nameZ(z),layer:0,shift:false,
      brake:false,reveal:false,seconds:0,lift:0,entry:reduced.matches?0:1};
    city.classList.add("studying");$("#study").hidden=false;
    describe();$("#next").focus();
  }
  $("#inspect").onclick=inspect;
  $("#commitBrake").onclick=()=>{
    study.choice="brake";study.brake=true;study.layer=1;study.depth=false;
    describe();$("#next").focus();
  };
  function playChoice(){
    study.pausedMotion=null;
    if(reduced.matches){study.seconds=4;study.motion=null;return;}
    study.motion=study.seconds>0?"rewind":"play";
  }
  $("#replayScene").onclick=()=>{
    if(study.motion){study.pausedMotion=study.motion;study.motion=null;}
    else if(study.pausedMotion){study.motion=study.pausedMotion;study.pausedMotion=null;}
    else if(study.seconds===4&&!reduced.matches)study.motion="rewind";
    else {if(study.seconds===4)study.seconds=0;study.motion="play";}
    describe();
  };
  $("#cameraProof").onclick=()=>{
    study.pausedMotion=study.motion=null;
    if(!study.proof){
      study.savedTime=study.seconds;
      if(study.seconds>0&&!reduced.matches)study.motion="proof";
      else {study.seconds=0;study.proof=true;}
    }else{
      study.proof=false;
      if(reduced.matches)study.seconds=study.savedTime;
      else if(study.savedTime>0)study.motion="restore";
    }
    describe();
  };
  $("#resume").onclick=()=>{
    if(study.turn||study.reveal)notice(auto?"Back on route · "+destination.name:"Back at the wheel");
    const keyboard=document.activeElement.matches(":focus-visible");
    const focus=study.turn?"#predict":"#inspect";
    $("#resume").hidden=false;
    study=null;introBlend=0;city.classList.remove("studying");
    $("#study").classList.remove("turn");$("#study").hidden=true;
    $("#scrub input").min=0;$("#scrub input").max=4;
    if(keyboard)$(focus).focus();
    else document.activeElement.blur();
  };
  $("#next").onclick=()=>{
    if(study.turn){turnAction(true);return;}
    if(study.reveal){
      if(!reduced.matches&&(study.seconds>0||study.lift<1)){
        study.motion="follow";study.proof=false;repaint=true;
      }else beginTurn(true);
      return;
    }
    if(study.layer<2){
      if(study.layer===0)study.choice="keep going";
      study.layer++;study.depth=false;
      if(study.layer===2)playChoice();
    }
    else {
      // Rewind before revealing the second actor so it enters from the
      // original position, even if the first playback was interrupted.
      if(reduced.matches||study.seconds===0)study.reveal=true;
      else study.pendingReveal=true;
      playChoice();
    }
    describe();
  };
  $("#compare").onclick=()=>{
    if(study.turn){turnAction(false);return;}
    if(!study.layer)study.depth=!study.depth;
    else if(study.layer===1||study.proof)study.shift=!study.shift;
    else {study.brake=!study.brake;playChoice();}
    describe();
  };
  $("#scrub input").oninput=e=>{
    study.motion=study.pausedMotion=null;study.pendingReveal=false;
    study.seconds=+e.target.value;
    if(study.turn){study.play=false;describeTurn();}
    else describe();
  };

  // The prediction receives only the two seconds up to the decision.
  function forecast(history){
    const a=history[0], b=history.at(-1);
    const vx=(b.x-a.x)/(b.t-a.t), vz=(b.z-a.z)/(b.t-a.t);
    return t=>({x:b.x+vx*t,z:b.z+vz*t,yaw:Math.atan2(vx,-vz)});
  }
  function beginTurn(linked=false){
    release();start();
    const cx=linked?study.cx??study.x-2.5:clamp(nearest(pose.x),-240,240);
    const cz=linked?study.cz??study.z-38:clamp(nearest(pose.z-38),-240,240);
    const history=[-2,-1,0].map(t=>linked?{t,x:cx+8.5-6*t,z:cz-2.5}:{t,x:cx-13+8*t,z:cz+2.5});
    study={turn:true,transition:linked&&!reduced.matches?0:1,linked,cx,cz,history,predict:forecast(history),seconds:reduced.matches?0:-2,
      play:!reduced.matches,guess:null,reveal:false};
    $("#commitBrake").hidden=true;$("#cameraProof").hidden=true;$("#replayScene").hidden=true;
    city.classList.add("studying");$("#study").classList.add("turn");$("#study").hidden=false;
    $("#resume").textContent="Return to drive";
    $("#study a").href="scene/RoadLens.html?study=junction";
    $("#study a").textContent="Try a real forecast in Washington, DC ↗";
    describeTurn();$("#next").focus();
  }
  $("#predict").onclick=()=>beginTurn();
  function describeTurn(){
    repaint=true;
    const {guess,reveal,cx,cz,seconds}=study;
    $("#chapter").textContent=(study.linked?"The hidden car":"A new crossing")+" · "+nameX(cx)+" × "+nameZ(cz);
    const side=study.linked?"right":"left";
    $("#question").textContent=reveal?"Watch where the paths split.":guess?"What would the car predict?":"Straight across or turning?";
    $("#explain").textContent=reveal?
      "Blue dashes keep the old speed and direction. Gold shows "+(study.linked?"an alternate turn at this crossing.":"the driver’s actual turn."):
      guess?"You chose "+guess+". The blue dashes simply extend the white trail by four seconds. They can’t tell us the driver’s intent.":
      study.linked?"Rewind to the car behind the truck. It came from the right. With only the white trail to go on, would you have expected a turn?":
      "Follow the car entering from the left. White shows its last two seconds. Where will it be four seconds from now?";
    $("#next").textContent=reveal?"Back to the drive":guess?(study.linked?"What if it turned?":"Watch the driver"):"Straight across";
    $("#compare").textContent=reveal?"Replay both":guess?"Change guess":"Turn "+side;
    $("#resume").hidden=reveal;
    $("#resume").textContent=auto?"Continue to "+destination.name:"Return to drive";
    $("#scrub").hidden=false;
    $("#scrub input").min=-2;
    $("#scrub input").max=guess?4:0;
    turnClock(seconds);
  }
  function turnClock(t){
    $("#scrub span").textContent=(t>0?"+":"")+t.toFixed(1)+" s";
    $("#scrub input").value=t;
  }
  function turnAction(primary){
    if(study.reveal&&primary){$("#resume").click();return;}
    if(!study.guess)study.guess=primary?"straight":study.linked?"right":"left";
    else if(primary)study.reveal=true;
    else if(!study.reveal)study.guess=null;
    study.seconds=study.reveal&& !reduced.matches?0:study.guess?4:0;
    study.play=study.reveal&&!reduced.matches;
    describeTurn();
  }
  function renderTurn(dt){
    if(study.transition<1){
      study.transition=Math.min(1,study.transition+dt/1.55);
      repaint=true;dt=0;
    }
    if(!study.play&&!repaint)return;
    repaint=false;
    const end=study.reveal?4:0;
    if(study.play){
      study.seconds=Math.min(end,study.seconds+dt);
      if(study.seconds>=end)study.play=false;
    }
    const {cx,cz,seconds:t,predict,guess,reveal}=study;
    turnClock(t);
    // Authored continuation, never used by the forecast.
    function actual(sec){
      if(study.linked){
        if(sec<=0)return predict(sec);
        const angle=Math.min(Math.PI/2,sec);
        return {x:cx+8.5-6*Math.sin(angle),z:cz-8.5+6*Math.cos(angle)-6*Math.max(0,sec-Math.PI/2),yaw:-Math.PI/2+angle};
      }
      if(sec<=.875)return predict(sec);
      const arc=Math.min(Math.PI/2,(sec-.875)*8/8.5);
      const after=Math.max(0,(sec-.875)*8-8.5*Math.PI/2);
      return {x:cx-6+8.5*Math.sin(arc),z:cz-6+8.5*Math.cos(arc)-after,yaw:Math.PI/2-arc};
    }
    const actor=reveal?actual(t):predict(Math.min(t,0));
    if(reveal){
      const gap=distance(actor,predict(t));
      if(t===4&&study.linked)$("#explain").textContent="Both paths start with the same two seconds. The blue forecast assumes steady motion. It can’t know the driver intends to turn.";
      const heading=t<1?"Watch the two paths.":t<4?(study.linked?"The same car could turn right.":"The car turns left."):(study.linked?"Two paths, "+gap.toFixed(1)+" m apart.":"The forecast missed by "+gap.toFixed(1)+" m.");
      if($("#question").textContent!==heading)$("#question").textContent=heading;
    }
    const trail=[];
    for(let i=0;i<=40;i++)trail.push(predict(-2+(2+Math.min(t,0))*i/40));
    const projected=guess&&t>0?[predict(0),predict(t)]:[];
    const outcome=[];
    if(reveal&&t>0)for(let i=0;i<=48;i++)outcome.push(actual(t*i/48));
    render({x:cx+2.5,z:cz+33,yaw:0,speed:0,camera:"driver",time:time+t+2,
      turn:{cx,cz,transition:study.transition**2*(3-2*study.transition),linked:study.linked,actor,trail,projected,outcome,seconds:t}});
  }
  function crossing(dt){
    if(study.turn){renderTurn(dt);return;}
    const goal=study.layer&&!study.proof?1:0;
    if(study.motion&&study.lift===goal){
      if(study.motion==="play"||study.motion==="restore"){
        const target=study.motion==="restore"?study.savedTime:4;
        study.seconds=Math.min(target,study.seconds+dt);
        if(study.seconds===target){study.motion=null;describe();}
      }else{
        study.seconds=Math.max(0,study.seconds-dt*3.2);
        if(study.seconds===0){
          if(study.motion==="proof"){study.proof=true;study.motion=null;describe();return;}
          if(study.motion==="follow"){beginTurn(true);renderTurn(0);return;}
          study.motion="play";
          if(study.pendingReveal){study.reveal=true;study.pendingReveal=false;describe();}
        }
      }
      sceneClock();repaint=true;
    }
    // Keep the frozen frame sharp. Repaint only while the rig is moving,
    // or after a control or viewport change.
    if(!repaint && study.entry===0 && study.lift===goal)return;
    repaint=false;
    study.lift=reduced.matches?goal:study.entry>0?0:clamp(study.lift+dt*(goal?1:-1)/1.45,0,1);
    study.entry=Math.max(0,study.entry-dt/1.6);
    const smooth=v=>v*v*(3-2*v);
    const t=study.seconds, elapsed=study.brake?Math.min(t,10/3):t;
    const travel=10*elapsed-(study.brake?1.5*elapsed*elapsed:0);
    render({x:study.x,z:study.z-travel,yaw:0,speed:0,time,camera:"driver",study:{...study,entry:smooth(study.entry),lift:smooth(study.lift)}});
  }
  function frame(now){
    let dt=lastTime?Math.min(.12,(now-lastTime)/1000):0;
    lastTime=now;
    if(cameraReview.open){requestAnimationFrame(frame);return;}
    if(study){
      crossing(dt);requestAnimationFrame(frame);return;
    }
    if(intro){
      if(!atlas.open&&!help.open&&(!paused||repaint)){
        if(!paused)time+=dt;
        repaint=false;approach(dt);
      }
      requestAnimationFrame(frame);return;
    }
    if(!atlas.open&&!help.open){
      repaint=false;
      time+=dt;
      if(!intro)introBlend=reduced.matches?0:Math.max(0,introBlend-dt/1.85);
      if(!drag && !locked && Math.abs(pose.speed)>1){
        look=wrap(look)*Math.exp(-4*dt);pitch*=Math.exp(-4*dt);
      }
      const down=k=>Number(held.has(k)||[...fingers.values()].includes(k));
      const input={throttle:down("w")-down("s"),steer:down("d")-down("a"),brake:!!down(" ")};
      while(dt>0){
        const step=Math.min(1/30,dt);
        if(auto){
          // Guided driving shares the contact model with manual driving.
          const before={...pose};
          advance(step);
          const after=window.cityContact(before,pose,bodies,step);
          if(after.contact){Object.assign(pose,{x:after.x,z:after.z,yaw:after.yaw,speed:0});}
          guidedHold=pose.speed<.3&&guide.length?guidedHold+step:0;
        }else{
          guidedHold=0;
          if(!intro&&!arrived)pose=(window.cityImpact?.resolve||window.cityContact)(pose,world.drive(pose,input,step),bodies,step);
        }
        dt-=step;
      }
      if(time-lastGuide>.12){
        lastGuide=time;updateRoute();
        $("#estimate").textContent=pose.speed>0?Math.round(pose.speed**2/6)+" m to stop at 3 m/s²":auto?"Waiting for the lane to clear":"Car stopped";
        $("#speed").textContent=Math.round(Math.abs(pose.speed)*3.6);
        $("#street").textContent=street(pose);

      }
      render({...pose,time,depthView,braking:lens&&pose.speed>0?pose.speed**2/6:0,station:true,guided:auto,camera,route,destination,introBlend,look:camera==="surround"?0:focusAngle()+(camera==="driver"?fixedAngle:0),pitch:camera==="surround"?0:pitch,tour:camera==="surround"?0:tourAngle()});
    }
    requestAnimationFrame(frame);
  }
  try{
    world=window.createCityWorld($("#world"));requestAnimationFrame(frame);
  }catch(error){
    $("#notice").textContent="3D unavailable. Try Chrome with graphics acceleration.";
    console.error(error);
  }
})();
