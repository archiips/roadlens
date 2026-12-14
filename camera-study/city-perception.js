"use strict";
// A synthetic, surround sensor. Map outlines are prior knowledge.
// The illuminated area stops at the first vehicle or city block on each ray.
window.cityPerception=(()=>{
  const range=60;
  const bearings=Array.from({length:360},(_,i)=>{
    const angle=(i-180)*Math.PI/180;
    return [Math.sin(angle),-Math.cos(angle)];
  });
  const blocks=[];
  for(let x=-300;x<=300;x+=120)for(let z=-300;z<=300;z+=120)
    blocks.push({x,z,yaw:0,halfWidth:45,halfLength:45,block:true});

  function scan(ego,bodies){
    const shapes=[];
    for(const body of [...bodies,...blocks]){
      const x=body.x-ego.x,z=body.z-ego.z;
      if(Math.hypot(x,z)>range+(body.block?64:6))continue;
      const c=Math.cos(body.yaw),s=Math.sin(body.yaw);
      shapes.push({body,c,s,x:x*c+z*s,z:z*c-x*s,w:body.halfWidth??1,l:body.halfLength??2.4});
    }
    const seen=new Set(),edge=[];
    const sin=Math.sin(ego.yaw),cos=Math.cos(ego.yaw);
    for(const [u0,v0] of bearings){
      const dx=u0*cos-v0*sin,dz=v0*cos+u0*sin;
      let depth=range,first=null;
      for(const o of shapes){
        if(o.body.walker)continue;
        const u=dx*o.c+dz*o.s||1e-10,v=dz*o.c-dx*o.s||1e-10;
        const a=(o.x-o.w)/u,b=(o.x+o.w)/u,c=(o.z-o.l)/v,d=(o.z+o.l)/v;
        const near=Math.max(0,Math.min(a,b),Math.min(c,d));
        if(near<depth&&near<=Math.min(Math.max(a,b),Math.max(c,d))){
          depth=near;first=o.body;
        }
      }
      if(first&&!first.block)seen.add(first);
      edge.push({x:ego.x+depth*dx,z:ego.z+depth*dz,depth});
    }
    edge.push(edge[0]); // Seal the rear seam with the identical sample.
    for(const {body} of shapes)if(body.walker){
      const dx=body.x-ego.x,dz=body.z-ego.z;
      const a=Math.atan2(dx,-dz)-ego.yaw;
      const k=Math.round(180+180*Math.atan2(Math.sin(a),Math.cos(a))/Math.PI);
      if(edge[k]&&Math.hypot(dx,dz)<edge[k].depth)seen.add(body);
    }
    return {edge,seen};
  }

  // Only the observed set enters this policy. A parked van is enough
  // to warrant a cautious approach, even on an empty street.
  function plan(ego,observed){
    let limit=Infinity,reason="";
    const cap=(v,why)=>{if(v<limit){limit=v;reason=why;}};
    const s=Math.sin(ego.yaw),c=Math.cos(ego.yaw);
    for(const b of observed){
      const x=b.x-ego.x,z=b.z-ego.z;
      const ahead=x*s-z*c,side=x*c+z*s;
      if(ahead<=0)continue;
      if(b.van&&Math.abs(side)<9&&Math.cos(b.yaw-ego.yaw)>.94)
        cap(Math.sqrt(25+8*Math.max(0,ahead-10)),"a blind corner");
      // A bystander off the lane must not hold a merge indefinitely.
      const lateral=Math.sin(b.yaw-ego.yaw);
      if(b.walker&&Math.abs(side)<7&&Math.abs(lateral)>.8&&
          (Math.abs(side)<1.8||b.walking==null||(b.walking&&side*lateral<0)))
        cap(Math.sqrt(12*Math.max(0,ahead-12)),"a pedestrian");
      if(Number.isFinite(b.speed)&&Math.abs(side)<2.5&&Math.cos(b.yaw-ego.yaw)>Math.cos(.85))
        cap(Math.sqrt(Math.max(0,b.speed*b.speed+10*(ahead-10))),"traffic ahead");
    }
    return {limit,reason};
  }

  function draw(canvas,ego,{edge,seen},grid,cue){
    const ctx=canvas.getContext("2d");
    ctx.setTransform(1,0,0,1,0,0);
    ctx.fillStyle="#060d1c";ctx.fillRect(0,0,360,360);
    ctx.translate(180,180);ctx.scale(2.85,2.85);ctx.rotate(-ego.yaw);ctx.translate(-ego.x,-ego.z);
    ctx.strokeStyle="#111c33";ctx.lineWidth=20;
    ctx.beginPath();
    for(const n of grid){
      ctx.moveTo(n,-370);ctx.lineTo(n,370);
      ctx.moveTo(-370,n);ctx.lineTo(370,n);
    }
    ctx.stroke();
    ctx.beginPath();
    for(const p of edge)ctx.lineTo(p.x,p.z);
    ctx.closePath();
    const field=ctx.createRadialGradient(ego.x,ego.z,0,ego.x,ego.z,range);
    field.addColorStop(0,"#6f9dffc4");field.addColorStop(.42,"#3f74f080");field.addColorStop(1,"#2b4fe030");
    ctx.fillStyle=field;ctx.fill();
    ctx.lineWidth=.55;ctx.strokeStyle="#9cbcffaa";ctx.stroke();
    ctx.save();ctx.clip();
    for(const radius of [15,30,45,60]){
      ctx.beginPath();ctx.arc(ego.x,ego.z,radius,0,Math.PI*2);
      ctx.strokeStyle="#a9c4ff99";ctx.lineWidth=.42;ctx.stroke();
    }
    ctx.restore();

    for(const b of [...seen,ego]){
      ctx.save();ctx.translate(b.x,b.z);ctx.rotate(b.yaw);
      ctx.fillStyle=b===ego?"white":b.walker?"#ffbd62":"#8fb3ff";
      if(b.walker){ctx.beginPath();ctx.arc(0,0,1,0,Math.PI*2);ctx.fill();}
      else{
        const w=b===ego?1.4:b.halfWidth??1,l=b===ego?2.7:b.halfLength??2.4;
        ctx.fillRect(-w,-l,w*2,l*2);
        ctx.fillStyle="#0f1a33";ctx.fillRect(-w*.8,-l*.55,w*1.6,l*.4);
      }
      ctx.restore();
    }
    if(cue?.prediction){
      ctx.beginPath();ctx.moveTo(cue.origin.x,cue.origin.z);
      ctx.lineTo(cue.prediction.x,cue.prediction.z);
      ctx.lineWidth=.6;ctx.strokeStyle="#ffbd62";ctx.setLineDash([1,1]);ctx.stroke();ctx.setLineDash([]);
    }
    ctx.resetTransform();
    // Heading pointer and rim ticks stay aligned to the vehicle.
    ctx.translate(180,180);
    ctx.fillStyle="#fff";ctx.beginPath();ctx.moveTo(0,-23);ctx.lineTo(6,-13);ctx.lineTo(-6,-13);ctx.fill();
    for(let i=0;i<72;i++){
      ctx.fillStyle=i%9?"#bccbe866":"#eef3ff";
      ctx.fillRect(-1,-177,2,i%9?4:10);ctx.rotate(Math.PI/36);
    }
    ctx.resetTransform();
  }
  return {scan,draw,plan};
})();
