"use strict";
(() => {
  function observations(tracks){
    return tracks.filter(t=>!t.occluded).map(t=>({...t,walker:t.kind==="pedestrian",
      van:t.kind==="van"||t.van===true,yaw:t.heading,walking:t.hits>=3?t.speed>.35:undefined,
      speed:t.hits>=3&&t.kind==="vehicle"?t.speed:undefined}));
  }

  function ahead(ego,observed){
    const sin=Math.sin(ego.yaw), cos=Math.cos(ego.yaw);
    return observed.filter(b=>(b.x-ego.x)*sin-(b.z-ego.z)*cos>0);
  }

  function policy(ego,visibility,tracks,grid,forecastLimit){
    const predicted=forecastLimit(ego,tracks,grid);
    return predicted.limit<visibility.limit?predicted:visibility;
  }

  function clearance(ego,forward,findClearance){
    const free=findClearance(ego,forward,1.2,40);
    return {limit:Math.sqrt(9*Math.max(0,free-1.5)),reason:"space ahead",observed:free<40};
  }

  function recommendation(ego,perception,forward,findClearance){
    const space=clearance(ego,forward,findClearance);
    const choice=space.observed&&space.limit<perception.limit?space:perception;
    return {wouldBrake:choice.limit<ego.speed-.1,limit:choice.limit,reason:choice.reason};
  }

  const api={observations,ahead,policy,clearance,recommendation};
  if(typeof module!=="undefined")module.exports=api;
  else window.cityBraking=api;
})();
