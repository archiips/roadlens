"use strict";
const assert=require("node:assert/strict");
const tracking=require("../camera-study/city-tracking.js");
const braking=require("../camera-study/city-braking.js");
const {groundPoint,measurements,create}=require("../camera-study/city-camera-tracking.js");
global.window=global;
require("../camera-study/city-perception.js");
require("../camera-study/city-contact.js");

const image={width:640,height:360};
const grid=[-120,0,120];
const ego={x:0,z:0,yaw:0,speed:12,time:0};
const camera=z=>[1,0,0,0,0,1,0,0,0,0,1,-1,0,-1.2,0,z];
const carAtRange=range=>{
  const bottom=180*(1+1.2/range);
  return [2,.85,303,bottom-32,337,bottom];
};
const matrix=camera(0);
assert.deepEqual(groundPoint(matrix,0,-.1),{x:0,z:-11.999999999999998});
assert.equal(groundPoint(matrix,0,.1),null);
assert.equal(groundPoint(matrix,0,0),null);
assert.equal(measurements([carAtRange(70),[9,.8,40,50,80,240],[2,.9,0,50,30,240]],matrix,image,ego).length,0);

const tracker=create(tracking,braking,cityPerception.plan,cityContact.clearance);
const first=tracker.sample([carAtRange(12)],matrix,image,ego,grid);
assert(first.recommendation.wouldBrake&&first.count===1);
assert(first.recommendation.reason==="space ahead");
const initial=first.byDetection.get(0).id;
tracker.sample([carAtRange(10)],camera(-2),image,{...ego,time:.5,z:-2},grid);
const third=tracker.sample([carAtRange(8)],camera(-4),image,{...ego,time:1,z:-4},grid);
assert.equal(third.byDetection.get(0).id,initial);
assert(third.byDetection.get(0).speed<.01,"Ego motion should not move a stationary world track");
const coasting=tracker.sample([],camera(-4),image,{...ego,time:1.5,z:-4},grid);
assert.equal(coasting.coasting,1);
assert.equal(coasting.byDetection.size,0);
const expired=tracker.sample([],camera(-4),image,{...ego,time:2.5,z:-4},grid);
assert.equal(expired.count,0);
assert.equal(expired.recommendation.wouldBrake,false);

const seen=[{x:0,z:-12,yaw:0,speed:0}];
const sim=braking.recommendation(ego,cityPerception.plan(ego,seen),seen,cityContact.clearance);
assert(sim.wouldBrake);
assert.notEqual(sim.wouldBrake,expired.recommendation.wouldBrake);
assert(!braking.recommendation({...ego,speed:22},{limit:Infinity},[],cityContact.clearance).wouldBrake);
console.log("Passed camera projection, stationary tracks with ego motion, coasting, expiry and matched-rule brake decisions");
