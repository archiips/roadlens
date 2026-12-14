// Packs the pedestrians (Renderpeople Nathan, Eric, Carla, Claudia on Sketchfab,
// CC BY 4.0; Nathan's walk retargeted in Blender, decimated) into a script that
// loads after start-up.
import { readFileSync, writeFileSync } from "node:fs";
const names = ["nathan", "eric", "carla", "claudia"];
const out = names.map(n => [n, readFileSync(new URL("./assets/people/" + n + ".glb", import.meta.url)).toString("base64")]);
writeFileSync(new URL("../camera-study/city-people.js", import.meta.url), "window.__roadlensPeople=" + JSON.stringify(out) + ";\n");
console.log(out.map(([n, b]) => n + " " + (b.length >> 10) + "k").join(", "));
