// Packs the hero car (2021 Tesla Model Y by tonielpro520, Sketchfab,
// CC BY 4.0) into a separate script so it loads after the first frames.
import { readFileSync, writeFileSync } from "node:fs";
const b = readFileSync(new URL("./assets/cars/hero_tesla.glb", import.meta.url)).toString("base64");
writeFileSync(new URL("../camera-study/city-hero.js", import.meta.url), "window.__roadlensHero=" + JSON.stringify(b) + ";\n");
console.log("hero " + (b.length >> 10) + "k");
