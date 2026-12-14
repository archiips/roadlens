#!/bin/sh
# shots.sh prefix  -> default, noon clear, night clear, sunset rain
S=/private/tmp/claude-501/s/939132926457/scratchpad; P=${1:-x}
set_js() { echo "(()=>{const s=document.querySelector('#sunMode');s.value='$1';s.dispatchEvent(new Event('change',{bubbles:true}));const w=document.querySelector('#weather');w.value='$2';w.dispatchEvent(new Event('change',{bubbles:true}));return 1})()"; }
node shot.mjs $S/${P}-default.png "" 8000 &
node shot.mjs $S/${P}-noon.png "" 5000 "$(set_js 12 clear)" &
node shot.mjs $S/${P}-night.png "" 5000 "$(set_js 23 clear)" &
node shot.mjs $S/${P}-sunset.png "" 5000 "$(set_js 18 clear)" &
wait
