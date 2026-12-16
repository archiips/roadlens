import puppeteer from "puppeteer-core";
const q = process.argv[2] || "";
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 900 });
const t0 = Date.now();
await page.goto("http://127.0.0.1:8765/City.html" + q, { waitUntil: "load" });
await page.waitForFunction(() => !document.querySelector("#world")?.classList.contains("pending") && performance.now() > 500, { timeout: 20000 });
console.log("visible after", Date.now() - t0, "ms");
await new Promise(r => setTimeout(r, 1500));
await page.evaluate(() => document.querySelector("#start").click());
await page.evaluate(() => { window.__ft = []; let l = performance.now(); const f = t => { window.__ft.push(t - l); l = t; if (window.__ft.length < 100000) requestAnimationFrame(f); }; requestAnimationFrame(f); });
await page.keyboard.down("w"); await new Promise(r => setTimeout(r, 4000));
for (let i = 0; i < 3; i++) { await page.keyboard.down("a"); await new Promise(r => setTimeout(r, 600)); await page.keyboard.up("a"); await page.keyboard.down("d"); await new Promise(r => setTimeout(r, 600)); await page.keyboard.up("d"); }
await page.keyboard.up("w");
console.log("resizes", await page.evaluate(() => window.__roadlensBeauty.debug.resizes), "k", await page.evaluate(() => window.__roadlensBeauty.debug.dyn)); const ft0 = await page.evaluate(() => window.__ft.slice(2)); console.log("hitches", ft0.map((x,i)=>x>50?i+":"+x.toFixed(0):"").filter(Boolean).join(" ")); const ft=ft0;
ft.sort((a, b) => a - b);
const p = k => ft[Math.floor(ft.length * k)].toFixed(1);
console.log(q || "beauty", "frames", ft.length, "median", p(.5), "p90", p(.9), "p99", p(.99), "max", ft[ft.length - 1].toFixed(0), ">50ms", ft.filter(x => x > 50).length);
await browser.close();
