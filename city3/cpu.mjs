import puppeteer from "puppeteer-core";
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 900 });
await page.evaluateOnNewDocument(() => {
  window.__cpu = { beauty: [], raf: [] };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = cb => raf(t => { const a = performance.now(); cb(t); window.__cpu.raf.push(performance.now() - a); });
  let cb0 = null;
  Object.defineProperty(window, "createCityBeauty", { configurable: true, set(v) { cb0 = v; }, get() { return cb0 && ((...a) => { const b = cb0(...a); const fr = b.frame; b.frame = f => { const s = performance.now(); fr(f); window.__cpu.beauty.push(performance.now() - s); }; return b; }); } });
});
await page.goto("http://127.0.0.1:8765/City.html", { waitUntil: "load" });
await page.waitForFunction(() => !document.querySelector("#world")?.classList.contains("pending") && performance.now() > 500, { timeout: 20000 });
await page.evaluate(() => document.querySelector("#start").click());
await page.keyboard.down("w"); await new Promise(r => setTimeout(r, 2000));
await page.evaluate(() => { window.__cpu.beauty.length = 0; window.__cpu.raf.length = 0; });
await new Promise(r => setTimeout(r, 3000));
const r = await page.evaluate(() => { const m = a => { a = a.slice().sort((x, y) => x - y); return [a[a.length >> 1], a[Math.floor(a.length * .9)]].map(x => x?.toFixed(1)); }; return { beauty: m(window.__cpu.beauty), raf: m(window.__cpu.raf), n: window.__cpu.raf.length, hasBeauty: window.__cpu.beauty.length }; });
console.log(JSON.stringify(r)); await browser.close();
