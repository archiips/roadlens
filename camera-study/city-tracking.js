"use strict";
(() => {
  const gap = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
  const clamp = (v,min,max) => Math.max(min,Math.min(max,v));
  const horizon = 2;
  const lifetime = 1.4;
  const kinds = body => body.walker ? "pedestrian" : body.van ? "van" : "vehicle";

  // Synthetic centroid measurements. The scanner decides which bodies have
  // returns. Simulator IDs, velocities, routes and gait stay on its side.
  function measure(body){
    return {x:body.x,z:body.z,yaw:body.yaw,kind:kinds(body),
      halfWidth:body.halfWidth??1,halfLength:body.halfLength??2.4};
  }

  function createTracker(){
    let tracks=[],nextId=1,last=-Infinity;
    function update(time,measurements){
      if(time<=last)return tracks;
      last=time;
      tracks=tracks.filter(t=>time-t.t<=lifetime);
      const pairs=[];
      for(const track of tracks){
        const dt=time-track.t;
        const predicted={x:track.x+track.vx*dt,z:track.z+track.vz*dt};
        const gate=(track.kind==="pedestrian"?.55:1.35)+dt*(track.kind==="pedestrian"?1.8:4)+
          Math.min(1.5,.4*(track.positionUncertainty??0));
        measurements.forEach((m,index)=>{
          if(m.kind!==track.kind)return;
          const error=gap(predicted,m);
          if(error<=gate)pairs.push({track,index,cost:error/gate});
        });
      }
      pairs.sort((a,b)=>a.cost-b.cost);
      const matched=new Map(),assigned=new Set();
      for(const {track,index} of pairs){
        if(matched.has(track.id)||assigned.has(index))continue;
        matched.set(track.id,index);
        assigned.add(index);
      }
      tracks=tracks.map(track=>{
        const index=matched.get(track.id);
        const dt=time-track.t;
        if(index===undefined)return {...track,measurement:null,occluded:true,
          position:{x:track.x+track.vx*dt,z:track.z+track.vz*dt},
          uncertainty:track.baseUncertainty+dt*(track.kind==="pedestrian"?1.4:3)};
        const m=measurements[index];
        const alpha=track.hits===1?1:1-Math.exp(-dt/(m.positionUncertainty ? .5 : .22));
        const vx=track.vx+alpha*((m.x-track.x)/dt-track.vx);
        const vz=track.vz+alpha*((m.z-track.z)/dt-track.vz);
        const speed=Math.hypot(vx,vz);
        const baseUncertainty=m.positionUncertainty??track.baseUncertainty;
        return {...track,...m,t:time,vx,vz,speed,position:{x:m.x,z:m.z},
          heading:speed>.3?Math.atan2(vx,-vz):m.yaw,
          acceleration:track.hits>1?clamp((speed-track.speed)/dt,-8,5):0,
          hits:track.hits+1,measurement:index,occluded:false,baseUncertainty,uncertainty:baseUncertainty};
      });
      measurements.forEach((m,index)=>{
        if(assigned.has(index))return;
        const baseUncertainty=m.positionUncertainty??(m.kind==="pedestrian"?.35:.65);
        tracks.push({...m,id:nextId++,first:time,t:time,vx:0,vz:0,speed:0,heading:m.yaw,
          acceleration:0,hits:1,position:{x:m.x,z:m.z},measurement:index,occluded:false,
          baseUncertainty,uncertainty:baseUncertainty});
      });
      return tracks;
    }
    return {update,reset(){tracks=[];last=-Infinity;}};
  }

  function hypotheses(track,grid,nearby=[]){
    if(track.hits<3||track.speed<.35)return [];
    const a=track.position, speed=track.speed;
    const point=(yaw,d)=>({x:a.x+Math.sin(yaw)*d,z:a.z-Math.cos(yaw)*d});
    const path=(name,at)=>({name,points:Array.from({length:9},(_,i)=>at(horizon*i/8))});
    const paths=[path("continue",t=>point(track.heading,speed*t))];
    const front=nearby.some(b=>{
      if(b.id===track.id||b.kind==="pedestrian")return false;
      const x=b.position.x-a.x,z=b.position.z-a.z;
      const s=Math.sin(track.heading),c=Math.cos(track.heading);
      const ahead=x*s-z*c;
      return ahead>0&&ahead<speed*horizon+5&&Math.abs(x*c+z*s)<2.7;
    });
    const brake=Math.max(track.kind==="pedestrian"?1.8:3,front?4:0,-track.acceleration);
    paths.push(path(track.kind==="pedestrian"?"pause":"brake",t=>{
      const until=Math.min(t,speed/brake);
      return point(track.heading,speed*until-.5*brake*until**2);
    }));
    if(track.kind!=="vehicle")return paths;

    const yaw=Math.round(track.heading/(Math.PI/2))*(Math.PI/2);
    if(Math.cos(yaw-track.heading)<.94)return paths;
    const s=Math.round(Math.sin(yaw)),c=Math.round(Math.cos(yaw));
    const across=s?a.z:a.x,along=s?a.x:a.z;
    const nearest=grid.reduce((best,n)=>Math.abs(n-across)<Math.abs(best-across)?n:best);
    const junction=grid.find(n=>{
      const ahead=(n-along)*(s||-c);
      return ahead>=-2&&ahead<=speed*horizon+4;
    });
    if(junction!==undefined&&Math.abs(across-nearest)<5){
      const approach=Math.max(0,(junction-along)*(s||-c)-5);
      for(const sign of [-1,1]){
        const outgoing=nearest+sign*(s||c)*120;
        if(!grid.includes(outgoing))continue;
        paths.push(path(sign>0?"turn right":"turn left",t=>{
          const travelled=speed*t;
          if(travelled<=approach)return point(yaw,travelled);
          const radius=6,d=(travelled-approach)*.72;
          const theta=Math.min(Math.PI/2,d/radius);
          const exit=Math.max(0,d-radius*Math.PI/2);
          const forward=approach+radius*Math.sin(theta);
          const lateral=sign*(radius*(1-Math.cos(theta))+exit);
          return {x:a.x+s*forward+c*lateral,z:a.z-c*forward+s*lateral};
        }));
      }
    }
    // This map has one through lane each way. Near a curb, a moving
    // vehicle can merge into the adjacent travel lane on its own side.
    const lateral=(across-nearest)*(s||c);
    if(Math.abs(lateral)>=4&&Math.abs(lateral)<=9){
      const intoLane=Math.sign(lateral)*2.5-lateral;
      paths.push(path("merge into lane",t=>{
        const p=point(yaw,speed*t);
        const f=t/horizon;
        const offset=intoLane*f*f*(3-2*f);
        return {x:p.x+c*offset,z:p.z+s*offset};
      }));
    }
    return paths;
  }

  function score(paths,actual){
    return paths.map(p=>({name:p.name,error:gap(p.points.at(-1),actual)}));
  }

  function forecastLimit(ego,tracks,grid){
    if(ego.speed<.3)return {limit:Infinity};
    const s=Math.sin(ego.yaw),c=Math.cos(ego.yaw);
    let choice={limit:Infinity};
    for(const t of tracks){
      const dx=t.position.x-ego.x,dz=t.position.z-ego.z;
      if(Math.hypot(dx,dz)>ego.speed*horizon+12||dx*s-dz*c<1)continue;
      // Test sampled positions against the ego's current swept corridor.
      // Speculative turn/merge branches alone cannot demand a stop.
      for(const p of hypotheses(t,grid,tracks).slice(0,2)){
        for(let i=1;i<p.points.length;i++){
          const x=p.points[i].x-ego.x,z=p.points[i].z-ego.z;
          const ahead=x*s-z*c, side=x*c+z*s;
          if(ahead<2||ahead>ego.speed*i/4+5||Math.abs(side)>1.3+t.halfWidth+t.uncertainty*.45)continue;
          const limit=Math.sqrt(7*Math.max(0,ahead-5));
          if(limit<choice.limit)choice={limit,track:t,path:p.name,
            reason:t.occluded?"a recently hidden track":t.kind==="pedestrian"?"a possible crossing":"traffic ahead"};
        }
      }
    }
    return choice;
  }

  const api={measure,createTracker,hypotheses,score,forecastLimit,horizon};
  if(typeof module!=="undefined")module.exports=api;
  else window.cityTracking=api;
})();
