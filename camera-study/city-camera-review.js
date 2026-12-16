"use strict";
window.createCityCameraReview = function ({paint,score,prepare,infer,showBrakes}){
  const dialog = document.querySelector("#cameraReview");
  const open = document.querySelector("#reviewCamera");
  const openDifference = document.querySelector("#reviewBrakeDifference");
  const scrub = document.querySelector("#cameraReviewTime");
  const offset = document.querySelector("#cameraReviewOffset");
  const play = document.querySelector("#playCameraReview");
  const output = document.querySelector("#cameraReviewResult");
  const brakeReadout = document.querySelector("#cameraReplayBrake");
  const canvas = dialog.querySelector("canvas");
  const conditions = [...dialog.querySelectorAll("[data-replay-weather]")];
  const history = [];
  let run = [], anchor = 0, condition = "recorded", timer, generation = 0, playback = 0;
  let playing = false;
  let weatherFrame, ready, comparison, incident, disagreement;

  function remember(clip,entry,trigger){
    if (trigger){
      return {frames:history.filter(frame=>frame.scene.time>=entry.scene.time-6).slice(-15),anchor:entry};
    }
    if (clip&&clip.frames.length<20&&entry.scene.time-clip.anchor.scene.time<=2)clip.frames.push(entry);
    return clip;
  }

  function push(entry){
    history.push(entry);
    const cutoff=entry.scene.time-8;
    while (history.length>20 || history[0].scene.time<cutoff) history.shift();
    incident=remember(incident,entry,entry.score.hasError);
    disagreement=remember(disagreement,entry,entry.score.brakesDiffer);
    open.disabled=false;
    openDifference.hidden=!disagreement;
  }

  function stop(){
    clearTimeout(timer);
    playing=false;
    playback++;
    play.textContent="Play samples";
  }

  function choose(value){
    condition=value;
    for (const button of conditions) button.setAttribute("aria-pressed",String(button.dataset.replayWeather===value));
    play.disabled=run.length<2;
  }

  function renderer(){
    if (!ready){
      weatherFrame=document.createElement("iframe");
      weatherFrame.className="camera-weather-renderer";
      weatherFrame.setAttribute("aria-hidden","true");
      weatherFrame.tabIndex=-1;
      weatherFrame.src="city-camera-weather.html";
      const frame=weatherFrame;
      ready=new Promise((resolve,reject)=>{
        frame.addEventListener("load",()=>{
          const render=frame.contentWindow.renderCameraWeather;
          if (render) resolve(render);
          else reject(Error("Weather renderer unavailable"));
        },{once:true});
      });
      dialog.append(frame);
    }
    return ready;
  }

  function show(entry, label){
    canvas.style.visibility="";
    const scale=Math.min(dialog.clientWidth/entry.image.width,innerHeight*.47/entry.image.height);
    paint(canvas,entry,scale);
    output.textContent=label+" · "+entry.score.text;
    showBrakes(brakeReadout,entry.comparison);
  }

  async function showSample(){
    const revision=++generation;
    const index=Number(scrub.value);
    const entry=run[index];
    const relative=entry.scene.time-run[anchor].scene.time;
    const label=(relative>=0?"+":"")+relative.toFixed(1)+" s";
    offset.textContent=label;
    scrub.setAttribute("aria-valuetext",label+", sample "+(index+1)+" of "+run.length);

    if (condition==="recorded"){
      show(entry,"Original ("+entry.scene.weather+")");
      return;
    }
    const weather=condition;
    const current=()=>dialog.open&&revision===generation;
    canvas.style.visibility="hidden";
    showBrakes(brakeReadout,null);
    output.textContent="Running NanoDet in "+weather+"…";
    try {
      const render=await renderer();
      if (!current()) return;
      if (comparison?.entry!==entry){
        const variants=render(entry.scene,entry.parked,entry.image.width,entry.image.height);
        comparison={entry,variants,results:new Map()};
      }
      const batch=comparison;
      let result=batch.results.get(weather);
      if (!result){
        const {image,reference}=batch.variants[weather];
        result=infer(prepare(image),()=>dialog.open&&comparison===batch)
          .then(detections=>({image,score:score(detections,reference)}));
        batch.results.set(weather,result);
        result.catch(()=>{if (batch.results.get(weather)===result) batch.results.delete(weather);});
      }
      const evaluated=await result;
      if (current()) show(evaluated,weather[0].toUpperCase()+weather.slice(1)+" · Classic comparison");
    } catch {
      if (current()) output.textContent="Comparison unavailable. Select a weather condition to retry.";
    }
  }

  async function playSample(token){
    await showSample();
    if (!playing||token!==playback) return;
    const index=Number(scrub.value);
    if (index>=run.length-1){stop();return;}
    const interval=Math.max(120,(run[index+1].scene.time-run[index].scene.time)*1000);
    timer=setTimeout(()=>{
      scrub.value=index+1;
      playSample(token);
    },interval);
  }

  function showClip(clip){
    if (!history.length) return;
    run=[...(clip?.frames||history)];
    anchor=clip?run.indexOf(clip.anchor):run.length-1;
    scrub.max=run.length-1;
    scrub.value=anchor;
    choose("recorded");
    dialog.showModal();
    showSample();
  }
  open.onclick=()=>showClip(incident);
  openDifference.onclick=()=>showClip(disagreement);
  function close(){
    generation++;
    stop();
    run=[];
    comparison=null;
    weatherFrame?.remove();
    weatherFrame=ready=null;
    dialog.close();
  }
  document.querySelector("#closeCameraReview").onclick=close;
  dialog.addEventListener("cancel",event=>{
    event.preventDefault();
    close();
  });
  scrub.oninput=()=>{
    stop();
    if (condition==="recorded") showSample();
    else {
      generation++;
      canvas.style.visibility="hidden";
      showBrakes(brakeReadout,null);
      output.textContent="Release the slider to compare this sample.";
    }
  };
  scrub.onchange=()=>{if (condition!=="recorded") showSample();};
  for (const button of conditions){
    button.onclick=()=>{
      stop();
      choose(button.dataset.replayWeather);
      showSample();
    };
  }
  play.onclick=()=>{
    if (playing){stop();return;}
    if (Number(scrub.value)>=run.length-1) scrub.value=0;
    playing=true;
    play.textContent="Pause replay";
    playSample(++playback);
  };
  return {push};
};
