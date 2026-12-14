const assert=require("node:assert/strict");
global.window={};
require("../camera-study/city-contact.js");
const p={x:0,z:0,yaw:0,speed:18};
const hit=(b,step=-.6)=>window.cityContact(p,{...p,z:step},[{x:0,z:-5,yaw:0,...b}]);
assert.equal(hit({}).speed,0);
assert.equal(hit({x:3}).speed,18);
assert.equal(hit({z:-4},.3).z,.3);
assert.equal(hit({z:-3.6,yaw:Math.PI/2}).speed,0);
assert.equal(hit({z:-3,walker:true,halfWidth:.35,halfLength:.35}).speed,0);
const scrape=hit({z:-4.7,yaw:Math.PI/4,x:2.5});
assert(scrape.contact&&scrape.speed>0&&scrape.speed<18);
console.log("Passed contact, reverse, pedestrian, clearance and glancing impact");

// ---- swept contact, relative motion and guided-driving guards ----
const C=window.cityContact, depth=(p,b)=>C.overlap(p,b)?.depth||0;
// Tunnelling: a 12 m step cannot pass through a 0.6 m deep body.
{
  const thin={x:0,z:-6,yaw:0,halfLength:.3,halfWidth:1.2};
  const r=C({x:0,z:0,yaw:0,speed:24},{x:0,z:-12,yaw:0,speed:24},[thin]);
  assert(r.z>-6&&r.contact&&r.speed===0&&!C.overlap(r,thin),"tunnelled to "+r.z);
}
// Turning in place cannot swing a corner into a car parked alongside.
{
  const side={x:2.06,z:0,yaw:0};
  const r=C({x:0,z:0,yaw:0,speed:0},{x:0,z:0,yaw:.4,speed:0},[side]);
  assert(r.yaw<.4&&!C.overlap(r,side),"rotated into neighbour "+r.yaw);
}
// Relative motion: a car pulling away faster than we close is not an impact,
// one driving towards us is.
{
  const away=C({x:0,z:0,yaw:0,speed:18},{x:0,z:-.6,yaw:0,speed:18},[{x:0,z:-5.3,yaw:0,speed:22}]);
  assert.equal(away.speed,18);
  // A late hit must use the same time interval for both velocities.
  const slower=hit({z:-5.3,speed:7});
  assert.equal(slower.speed,0);
  const towards=C({x:0,z:0,yaw:0,speed:6},{x:0,z:-.4,yaw:0,speed:6},[{x:0,z:-5,yaw:Math.PI,speed:10}]);
  assert.equal(towards.speed,0);
}
// Reverse escape from a deep overlap; pushing further in is refused.
{
  const b={x:0,z:-3,yaw:0};
  const out=C({x:0,z:0,yaw:0,speed:-3},{x:0,z:.1,yaw:0,speed:-3},[b]);
  assert.equal(out.z,.1);
  const deeper=C({x:0,z:0,yaw:0,speed:3},{x:0,z:-.1,yaw:0,speed:3},[b]);
  assert(depth(deeper,b)<=depth({x:0,z:0,yaw:0},b)+1e-3);
}
// Glancing contact with a long parallel body keeps sliding forward.
{
  const wall={x:2.3,z:-10,yaw:0,halfLength:30,halfWidth:.3};
  let p={x:0,z:0,yaw:.12,speed:12};
  for(let i=0;i<20;i++){
    const next={...p,x:p.x+Math.sin(p.yaw)*p.speed/30,z:p.z-Math.cos(p.yaw)*p.speed/30};
    p={...C(p,next,[wall]),yaw:p.yaw};
  }
  assert(p.z<-3&&p.speed>0&&!C.overlap(p,wall),"slide stalled "+JSON.stringify(p));
}
// Fuzz: no move ever deepens an overlap or creates a new one.
{
  let seed=3;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  for(let i=0;i<3000;i++){
    const before={x:rnd()*10-5,z:rnd()*10-5,yaw:rnd()*6.28,speed:rnd()*30-6};
    const step=rnd()*3,turn=(rnd()-.5)*.8;
    const after={...before,x:before.x+Math.sin(before.yaw)*step*(rnd()<.2?-1:1),z:before.z-Math.cos(before.yaw)*step,yaw:before.yaw+turn};
    const bodies=[0,1,2].map(()=>({x:rnd()*12-6,z:rnd()*12-6,yaw:rnd()*6.28,speed:rnd()<.5?0:rnd()*12,halfLength:.3+rnd()*3,halfWidth:.3+rnd()*1.2,walker:rnd()<.2}));
    const r=C(before,after,bodies);
    for(const b of bodies)assert(depth(r,b)<=depth(before,b)+2e-3,"deepened overlap at case "+i);
    assert(Number.isFinite(r.x)&&Number.isFinite(r.z)&&Number.isFinite(r.speed));
  }
}
// Guided driving: free distance ahead, and the deadlock release.
{
  const g=C.clearance({x:0,z:0,yaw:0},[{x:0,z:-20,yaw:0},{x:6,z:-8,yaw:0}]);
  assert(Math.abs(g-15.2)<.01,"clearance "+g);
  const state={x:0,z:0,yaw:0,speed:0};
  assert(C.releases({x:.5,z:-9},state,2));
  assert(!C.releases({x:.5,z:-9},state,.5));
  assert(!C.releases({x:.5,z:9},state,2));
  assert(!C.releases({x:.5,z:-9},{...state,speed:4},2));
}
console.log("Passed tunnelling, rotation, relative motion, reverse escape, slide, fuzz and guided guards");
