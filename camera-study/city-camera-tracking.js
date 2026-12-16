"use strict";
(() => {
  // Solve clipX = u * clipW and clipY = v * clipW on the level road (Y=0).
  function groundPoint(matrix,u,v){
    const a=matrix[0]-u*matrix[3], b=matrix[8]-u*matrix[11], c=u*matrix[15]-matrix[12];
    const d=matrix[1]-v*matrix[3], e=matrix[9]-v*matrix[11], f=v*matrix[15]-matrix[13];
    const determinant=a*e-b*d;
    if(Math.abs(determinant)<1e-8)return null;
    const x=(c*e-b*f)/determinant, z=(a*f-c*d)/determinant;
    return matrix[3]*x+matrix[11]*z+matrix[15]>.12?{x,z}:null;
  }

  function measurements(detections,matrix,{width,height},ego){
    const sin=Math.sin(ego.yaw),cos=Math.cos(ego.yaw);
    return detections.flatMap(([classId,confidence,left,top,right,bottom],index)=>{
      const pedestrian=classId===0,large=classId===5||classId===7;
      if((!pedestrian&&!large&&classId!==2)||confidence<.35||
         left<=1||right>=width-1||bottom>=height-1||right-left<4||bottom-top<8)return [];
      const u=(left+right)/width-1, v=1-2*bottom/height;
      const point=groundPoint(matrix,u,v);
      if(!point)return [];
      const dx=point.x-ego.x,dz=point.z-ego.z,distance=Math.hypot(dx,dz);
      if(distance>55||dx*sin-dz*cos<1)return [];
      const higher=groundPoint(matrix,u,v+4/height);
      const error=higher?Math.hypot(higher.x-point.x,higher.z-point.z):3.5;
      return [{...point,kind:pedestrian?"pedestrian":"vehicle",yaw:ego.yaw,van:large,
        halfWidth:pedestrian?.35:large?1.35:1,halfLength:pedestrian?.38:large?2:1.35,
        positionUncertainty:Math.min(3.5,Math.max(.8,error)),index}];
    });
  }

  function create(tracking,braking,plan,findClearance){
    const tracker=tracking.createTracker();
    return {
      reset:tracker.reset,
      sample(detections,matrix,image,ego,grid){
        const points=measurements(detections,matrix,image,ego);
        const tracks=tracker.update(ego.time,points);
        const observed=braking.observations(tracks);
        const policy=braking.policy(ego,plan(ego,observed),tracks,grid,tracking.forecastLimit);
        const recommendation=braking.recommendation(ego,policy,braking.ahead(ego,observed),findClearance);
        const byDetection=new Map(tracks.filter(t=>!t.occluded).map(t=>[points[t.measurement].index,{id:t.id,speed:t.hits>=3?t.speed:null}]));
        return {recommendation,byDetection,count:tracks.length,coasting:tracks.length-observed.length};
      }
    };
  }

  const api={groundPoint,measurements,create};
  if(typeof module!=="undefined")module.exports=api;
  else window.cityCameraTracking=api;
})();
