const assert=require("node:assert/strict");
global.window={};
require("../camera-study/city-perception.js");
const {scan}=window.cityPerception;
const ego={x:0,z:55,yaw:0};
const van={x:4,z:35,yaw:0,halfWidth:1.3,halfLength:3};
const person={x:8,z:15,yaw:0,walker:true};
const back={x:0,z:60,yaw:0};
const hidden=scan(ego,[van,person,back]);
assert(hidden.seen.has(van)&&!hidden.seen.has(person)&&hidden.seen.has(back));
assert(scan(ego,[person]).seen.has(person));
assert.equal(hidden.edge.length,361);
assert.deepEqual(hidden.edge[0],hidden.edge[360]);
for(const yaw of [0,.75,Math.PI,-Math.PI+.001]){
  const targets=[{x:9,z:55,yaw:0},{x:-9,z:55,yaw:0},back,van];
  const view=scan({...ego,yaw},targets);
  for(const t of targets)assert(view.seen.has(t));
  const rearWalker={x:0,z:65,walker:true,yaw:0};
  assert(!scan({...ego,yaw},[back,rearWalker]).seen.has(rearWalker));
  assert(scan({...ego,yaw},[rearWalker]).seen.has(rearWalker));
}
assert(scan({...ego,yaw:Math.PI},[back]).seen.has(back));
assert(!scan(ego,[{...person,x:24}]).seen.size);
assert(hidden.edge.every(p=>p.depth>=0&&p.depth<=60));
console.log("Passed sensor occlusion, van removal, field of view, blocks and range");

// Moving an unseen pedestrian must not change a planning decision.
const {plan}=window.cityPerception;
const parked={...van,van:true};
const decide=bodies=>plan(ego,scan(ego,bodies).seen);
const empty=decide([parked]);
assert.equal(empty.reason,"a blind corner");
assert.deepEqual(decide([parked,person]),empty);
assert.deepEqual(decide([parked,back]),empty);
const crossing={...person,x:3,z:44,yaw:Math.PI/2};
assert.deepEqual(decide([crossing]),{limit:0,reason:"a pedestrian"});
assert.equal(decide([]).limit,Infinity);
assert.equal(decide([{x:0,z:46,yaw:0,speed:0}]).limit,0);
console.log("Passed occluded versus visible planning and following distance");

const bystander={...crossing,x:4,walking:false};
assert.equal(decide([bystander]).limit,Infinity);
assert.equal(decide([{...bystander,walking:true,yaw:-Math.PI/2}]).limit,0);
assert.equal(decide([{...bystander,walking:true}]).limit,Infinity);
