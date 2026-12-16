"use strict";
const assert = require("node:assert/strict");
const {compare,project,snapshot} = require("../camera-study/city-camera-truth.js");

const car={kind:"vehicle",box:[10,10,50,40]};
const person={kind:"person",box:[90,45,105,80]};
const distant={kind:"vehicle",box:[140,20,145,30]};
const matched=compare([
  [2,.5,10,10,50,40], [7,.9,10,10,50,40], [0,.7,5,5,20,20],
  [2,.8,140,20,145,30], [11,.8,90,45,105,80]
],{eligible:[car,person],excluded:[distant]});
assert.deepEqual(matched.results.map(r=>r.status),["match","unscored","unscored","extra","extra"]);
assert.deepEqual(matched.misses,[person]);
assert.deepEqual(compare([[0,.9,10,10,50,40]],{eligible:[car],excluded:[]}).misses,[car]);
assert.equal(compare([[2,.9,20,10,60,40]],{eligible:[car],excluded:[]}).results[0].status,"match");
assert.equal(compare([[2,.9,30,10,70,40]],{eligible:[car],excluded:[]}).results[0].status,"extra");

const matrix=[1,0,0,0,0,1,0,0,0,0,1,-1,0,0,0,0]; // Driver looking down -Z.
const actor={x:0,z:-10,yaw:0,halfWidth:1,halfLength:2,height:2};
const bounds=project(matrix,actor,640,360);
assert.deepEqual(bounds.box,[280,135,360,180]);
assert(bounds.clear);
assert.equal(project(matrix,{...actor,z:10},640,360),null);
assert.equal(project(matrix,{...actor,x:30},640,360),null);
assert.equal(project(matrix,{...actor,x:9},640,360).clear,false);
assert.equal(project(matrix,{...actor,z:-100},640,360).clear,false);
const state={cars:[actor,{...actor,z:-15}],walkers:[{x:5,z:-10,yaw:0,kind:"adult"}]};
const reference=snapshot({matrix,eye:[0,1.2,0]},state,[],640,360,
  (_,actors)=>({seen:new Set(actors.filter(a=>a.kind==="vehicle"))}));
assert.equal(reference.eligible.length,1);
assert.equal(reference.eligible[0].kind,"vehicle");
assert.equal(reference.excluded.length,2);
state.cars[0].x=50;
assert(reference.eligible[0].box[0]<320);
console.log("Passed projection, visibility exclusions, frozen references, duplicate and class handling");
