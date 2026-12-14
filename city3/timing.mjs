import puppeteer from "puppeteer-core";
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 900 });
await page.evaluateOnNewDocument(() => {
  window.__t = []; const mark = n => window.__t.push([n, Math.round(performance.now())]);
  const oc = Object.getOwnPropertyDescriptor(window, "createCityBeauty");
  let first = true; const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = f => raf(t => { if (first) { first = false; mark("first-raf"); } f(t); });
  document.addEventListener("DOMContentLoaded", () => mark("dom"));
  window.addEventListener("load", () => mark("load"));
});
const t0 = Date.now();
await page.goto("http://127.0.0.1:8765/City.html", { waitUntil: "load" });
// time until 10 frames have rendered
const frames = await page.evaluate(() => new Promise(r => { let n = 0; const s = performance.now(); const f = () => { if (++n === 10) r(Math.round(performance.now())); else requestAnimationFrame(f); }; requestAnimationFrame(f); }));
console.log("marks", JSON.stringify(await page.evaluate(() => window.__t)), "10 frames at", frames, "ms; wall", Date.now() - t0);
const prof = await page.evaluate(() => performance.getEntriesByType("resource").map(e => [e.name.split("/").pop(), Math.round(e.duration)]));
console.log(JSON.stringify(prof));
await browser.close();
