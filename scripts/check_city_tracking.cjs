"use strict";
const assert=require("node:assert/strict");
const {measure,createTracker,hypotheses,score,forecastLimit}=require("../camera-study/city-tracking.js");

global.window=global;
require("../camera-study/city-perception.js");
const grid=[-120,0,120], tracker=createTracker();
const body={id:71,x:2.5,z:18,yaw:0,speed:500,walking:true,route:[0]};
const m=measure(body);
assert.deepEqual(Object.keys(m),["x","z","yaw","kind","halfWidth","halfLength"]);
assert.equal(m.kind,"vehicle");
let track;
const person={x:7,z:12,yaw:-Math.PI/2,walker:true,id:7};
for(let i=0;i<=8;i++){
  [track]=tracker.update(i/10,[{...m,z:18-i},measure({...person,x:7-i*.16})]);
}
assert(track.speed>9.6&&track.speed<10);
assert.equal(track.heading,0);
const id=track.id;
const paths=hypotheses(track,grid);
assert.deepEqual(paths.map(p=>p.name),["continue","brake","turn left","turn right"]);
assert(paths.every(p=>p.points.length===9&&p.points[0].z===10));
const endpoint=paths.find(p=>p.name==="turn right").points.at(-1);
assert(endpoint.x>track.position.x);
assert.equal(score(paths,endpoint)[3].error,0);
assert(hypotheses({...track,position:{x:6,z:70}},grid).some(p=>p.name==="merge into lane"));

const [hidden,pedestrian]=tracker.update(.95,[measure({...person,x:5.5})]);
assert(hidden.occluded&&hidden.id===id&&hidden.measurement===null);
assert(hidden.position.z<track.position.z);
assert(hidden.uncertainty>track.uncertainty);
assert(pedestrian.kind==="pedestrian"&&pedestrian.speed>1&&pedestrian.heading< -1);
assert(forecastLimit({x:2.5,z:23,yaw:0,speed:15},[hidden],grid).track.occluded);
const [found]=tracker.update(1.04,[{...m,z:7.6}]);
assert(found.id===id&&!found.occluded);
assert(!tracker.update(2.45,[]).some(t=>t.id===id));
assert(tracker.update(2.5,[m])[0].id!==id);
tracker.reset();
assert.equal(tracker.update(0,[]).length,0);

const detached=createTracker();
const ego={x:2.5,z:38,yaw:0};
const truck={x:7.5,z:27,yaw:0,halfWidth:1.23,halfLength:4.16,van:true};
const cross={x:20.5,z:-2.5,yaw:-Math.PI/2};
const blocked=cityPerception.scan(ego,[truck,cross]);
assert(blocked.seen.has(truck)&&!blocked.seen.has(cross));
assert.equal(detached.update(0,[...blocked.seen].map(measure)).length,1);
assert(cityPerception.scan(ego,[{...truck,x:-2.5},cross]).seen.has(cross));
console.log("Passed measured motion, occlusion, expiry, reacquisition, hypotheses, scoring and forecast braking");
