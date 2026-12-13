import {sightlines} from "./visibility.mjs";

// Synthetic visibility experiment. One rigid AV2 cuboid moves sideways in the
// camera frame while the sensor, intrinsics and crossing stay frozen. Nothing
// here models traffic, drivable space or recorded motion.
//
// Corner order follows visibility.mjs: bits 4, 2 and 1 select the box axes.
// Bit 4 is the length, bit 2 the width and bit 1 the height.
// The direction is the truck's width axis with its height component removed,
// signed away from the sensor. Offsets run 0 to 8 m in 0.25 m steps.

const STEP=.25, LIMIT=8, EPS=1e-9;
const sub=(a,b)=>a.map((n,i)=>n-b[i]);
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const scale=(a,s)=>a.map(n=>n*s);
const norm=a=>Math.hypot(...a);

const isPoint=p=>Array.isArray(p) && p.length===3 && p.every(Number.isFinite);
function check(scene){
  if(!scene || typeof scene!=="object")throw new TypeError("scene must be an object");
  const {crossing,truck,intrinsics:k}=scene;
  if(!Array.isArray(crossing) || crossing.length!==4 || !crossing.every(isPoint))
    throw new TypeError("scene.crossing must hold four finite points");
  if(!Array.isArray(truck) || truck.length!==8 || !truck.every(isPoint))
    throw new TypeError("scene.truck must hold eight finite corners");
  if(!k || !["fx_px","fy_px","cx_px","cy_px","width_px","height_px"].every(n=>Number.isFinite(k[n]))
     || !(k.fx_px>0 && k.fy_px>0 && k.width_px>0 && k.height_px>0))
    throw new TypeError("scene.intrinsics must hold finite pinhole values");
  // Require a rigid box: three orthogonal non-degenerate edge axes from corner 0.
  const axes=[4,2,1].map(bit=>sub(truck[bit],truck[0]));
  if(axes.some(a=>norm(a)<1e-3))throw new RangeError("scene.truck is degenerate");
  for(let c=0;c<8;c++){
    const expect=axes.reduce((p,a,i)=>c&[4,2,1][i]?p.map((n,j)=>n+a[j]):p,truck[0]);
    if(norm(sub(truck[c],expect))>.02)throw new RangeError("scene.truck is not a box");
  }
  for(const [i,j] of [[0,1],[0,2],[1,2]])
    if(Math.abs(dot(axes[i],axes[j]))>.02*norm(axes[i])*norm(axes[j]))
      throw new RangeError("scene.truck is not a box");
  return axes;
}

function checkOffset(offset){
  if(typeof offset!=="number" || !Number.isFinite(offset) || offset<0 || offset>LIMIT
     || !Number.isInteger(offset/STEP))
    throw new RangeError("offset must be 0 to 8 metres in 0.25 m steps");
}

// Unit horizontal direction for the truck: width axis minus its component along
// the box height axis, pointing away from the sensor at the camera origin.
function direction(truck,axes){
  const up=scale(axes[2],1/norm(axes[2]));
  const side=sub(axes[1],scale(up,dot(axes[1],up)));
  const unit=scale(side,1/norm(side));
  const center=truck.reduce((s,p)=>s.map((n,i)=>n+p[i]/8),[0,0,0]);
  const along=dot(unit,center);
  if(Math.abs(along)<1e-6)throw new RangeError("truck is centred on the sensor; side is ambiguous");
  return along>0?unit:scale(unit,-1);
}

// Separating-axis test between the swept volume (box at 0 and at offset) and a
// convex point set. Returns true when the two are strictly apart.
function apart(hull,points,axes,dir,extra=[]){
  const edges=[...axes,dir];
  const candidates=[...axes,...extra];
  for(const a of axes)candidates.push(cross(a,dir));
  for(const e of extra)for(const a of edges)candidates.push(cross(e,a));
  for(const axis of candidates){
    if(norm(axis)<EPS)continue;
    const h=hull.map(p=>dot(p,axis)), q=points.map(p=>dot(p,axis));
    if(Math.max(...h)<Math.min(...q)-EPS || Math.max(...q)<Math.min(...h)-EPS)return true;
  }
  return false;
}

function experiment(scene,offset){
  const axes=check(scene);
  checkOffset(offset);
  const original=scene.truck;
  if(offset===0){
    const truck=original.map(p=>p.slice());
    return {truck,samples:sightlines({...scene,truck})};
  }
  const dir=direction(original,axes);
  const shift=scale(dir,offset);
  const truck=original.map(p=>p.map((n,i)=>n+shift[i]));
  // The swept box must never contain the sensor or touch the crossing.
  const hull=[...original,...truck];
  const sensor=[0,0,0];
  if(!apart(hull,[sensor],axes,dir))throw new RangeError("moving the truck would pass through the sensor");
  const c=scene.crossing;
  const crossingEdges=c.map((p,i)=>sub(c[(i+1)%4],p));
  const crossingNormal=cross(sub(c[2],c[0]),sub(c[3],c[1]));
  if(!apart(hull,c,axes,dir,[...crossingEdges,crossingNormal]))
    throw new RangeError("moving the truck would reach the crossing");
  return {truck,samples:sightlines({...scene,truck})};
}

const offsets=Object.freeze(Array.from({length:LIMIT/STEP+1},(_,i)=>i*STEP));
export {experiment,offsets};
