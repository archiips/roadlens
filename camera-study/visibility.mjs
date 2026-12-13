// AV2 corner order has binary axes 4, 2 and 1. Test the finite camera-to-target
// segment in box coordinates. Treat a 1 mm band around a grazing hit as unknown.
function classify(target, corners, k) {
  const [x,y,z]=target;
  const u=k.fx_px*x/z+k.cx_px, v=k.fy_px*y/z+k.cy_px;
  if(z<=0 || u<0 || u>=k.width_px || v<0 || v>=k.height_px)return {state:"outside"};
  if(!corners)return {state:"unknown"};
  const dot=(a,b)=>a.reduce((sum,n,i)=>sum+n*b[i],0);
  function interval(padding){
    let near=0, far=1;
    for(const bit of [4,2,1]){
      const axis=corners[bit].map((n,i)=>n-corners[0][i]);
      const length=Math.hypot(...axis);
      const origin=-dot(corners[0],axis)/length, delta=dot(target,axis)/length;
      if(Math.abs(delta)<1e-10){
        if(origin < -padding || origin > length+padding)return null;
        continue;
      }
      const a=(-padding-origin)/delta, b=(length+padding-origin)/delta;
      near=Math.max(near,Math.min(a,b));
      far=Math.min(far,Math.max(a,b));
      if(near>far)return null;
    }
    return {near,far};
  }
  if(!interval(.001))return {state:"miss"};
  if(!interval(-.001))return {state:"unknown"};
  return {state:"blocked",...interval(0)};
}

function sightlines(scene){
  const [a,b,c,d]=scene.crossing;
  const samples=[];
  for(let i=0;i<17;i++)for(let j=0;j<33;j++){
    const u=.02+.96*i/16,v=.02+.96*j/32;
    const point=a.map((n,k)=>(1-u)*((1-v)*n+v*b[k])+u*((1-v)*d[k]+v*c[k]));
    samples.push({point,...classify(point,scene.truck,scene.intrinsics)});
  }
  return samples;
}
export {classify,sightlines};
