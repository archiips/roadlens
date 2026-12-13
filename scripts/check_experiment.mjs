import assert from "node:assert/strict";
import {existsSync,readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {experiment,offsets} from "../camera-study/experiment.mjs";
import {sightlines} from "../camera-study/visibility.mjs";

const k={fx_px:100,fy_px:100,cx_px:50,cy_px:50,width_px:100,height_px:100};
// Box 1 m left of the optical axis, 5-6 m ahead; crossing patch straddles it at 10 m.
const box=Array.from({length:8},(_,i)=>[i&2?0:-2,i&1?1:-1,i&4?6:5]);
const scene={intrinsics:k,truck:box,crossing:[[-1.5,-.5,10],[-1.5,.5,10],[.5,.5,10],[.5,-.5,10]],step:[3,0,0]};
const frozen=JSON.stringify(scene);
const blocked=s=>s.filter(r=>r.state==="blocked").length;

assert.equal(offsets.length,33);
assert.deepEqual([offsets[0],offsets[1],offsets.at(-1)],[0,.25,8]);

// Baseline is exact and the input is untouched.
const base=experiment(scene,0);
assert.deepEqual(base.truck,box);
assert.notEqual(base.truck,box);
assert.notEqual(base.truck[0],box[0]);
assert.deepEqual(base.samples,sightlines(scene));
assert.equal(base.samples.length,561);
assert.ok(blocked(base.samples)>0);

// Width axis is x; centre has x=-1, so the box moves toward -x.
const moved=experiment(scene,2);
moved.truck.forEach((p,i)=>assert.deepEqual(p,[box[i][0]-2,box[i][1],box[i][2]]));
assert.equal(blocked(moved.samples),0);
assert.ok(blocked(experiment(scene,.5).samples)<blocked(base.samples));
assert.deepEqual(experiment(scene,2),moved);
assert.equal(JSON.stringify(scene),frozen);

// Invalid input.
for(const bad of [-.25,8.25,.1,NaN,Infinity,"1",null,undefined])
  assert.throws(()=>experiment(scene,bad),RangeError);
assert.throws(()=>experiment(null,0),TypeError);
assert.throws(()=>experiment({...scene,truck:null},0),TypeError);
assert.throws(()=>experiment({...scene,truck:box.slice(1)},0),TypeError);
assert.throws(()=>experiment({...scene,crossing:scene.crossing.slice(1)},0),TypeError);
assert.throws(()=>experiment({...scene,intrinsics:{...k,fx_px:0}},0),TypeError);
assert.throws(()=>experiment({...scene,truck:box.map((p,i)=>i===7?[p[0],p[1],p[2]+1]:p)},0),RangeError);
assert.throws(()=>experiment({...scene,truck:box.map(()=>[0,0,5])},0),RangeError);

// A box centred on the sensor axis has no defined "away" side.
const centred=box.map(([x,y,z])=>[x+1,y,z]);
assert.throws(()=>experiment({...scene,truck:centred},1),RangeError);
// Swept path would hit the crossing.
const near={...scene,crossing:[[-5,-.5,5.5],[-5,.5,5.5],[-4,.5,5.5],[-4,-.5,5.5]]};
assert.doesNotThrow(()=>experiment(near,1));
assert.throws(()=>experiment(near,3),RangeError);
// A box enclosing the sensor is rejected for any motion.
const enclosing=Array.from({length:8},(_,i)=>[i&2?.5:-1.5,i&1?1:-1,i&4?1:-1]);
assert.throws(()=>experiment({...scene,truck:enclosing},.25),/sensor/);
console.log("Experiment fixtures passed");

// Private recording, when present locally. Prints counts only.
const html=fileURLToPath(new URL("../camera-study/scene/RoadLens.html",import.meta.url));
if(!existsSync(html)){console.log("Private package absent; skipped recorded frames");process.exit(0);}
const text=readFileSync(html,"utf8");
const at=text.indexOf("window.recording=")+17;
const recording=JSON.parse(text.slice(at,text.indexOf(";\n",at)));
assert.equal(recording.frames.length,25);
const rows=[];
for(const [n,frame] of recording.frames.entries()){
  const snapshot=JSON.stringify([frame.truck,frame.crossing,frame.intrinsics]);
  const zero=experiment(frame,0);
  assert.deepEqual(zero.samples,sightlines(frame));
  assert.deepEqual(zero.truck,frame.truck);
  const counts=offsets.map(o=>blocked(experiment(frame,o).samples));
  const shift=experiment(frame,8).truck[0].map((v,i)=>v-frame.truck[0][i]);
  assert.ok(Math.abs(Math.hypot(...shift)-8)<1e-9);
  // Direction should agree in sign with the opposite of the recorded side-step.
  assert.ok(shift[0]*frame.step[0]<0);
  assert.ok(counts[32]<=counts[0]);
  assert.equal(JSON.stringify([frame.truck,frame.crossing,frame.intrinsics]),snapshot);
  rows.push([n,counts[0],counts[16],counts[32],shift.map(v=>+(v/8).toFixed(3))]);
}
const central=rows[recording.start];
assert.ok(central[3]<central[1],"central frame must improve at 8 m");
for(const r of rows)console.log(`frame ${String(r[0]).padStart(2)}${r[0]===recording.start?"*":" "} blocked 0m ${r[1]} 4m ${r[2]} 8m ${r[3]} dir ${r[4].join(",")}`);
console.log("Recorded frames passed");
