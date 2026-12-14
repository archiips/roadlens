// Usage: node shot.mjs out.png [url-suffix] [waitMs] [js-to-run-before-shot]
import puppeteer from "puppeteer-core";
const [out = "/tmp/shot.png", q = "", wait = "6000", js = ""] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: "new", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--window-size=1440,900"] });
const page = await browser.newPage();
await page.setViewport({ width: +(process.env.VW || 1440), height: +(process.env.VH || 900), deviceScaleFactor: 1 });
page.on("console", m => { if (/error|warn/i.test(m.type())) console.log("[console." + m.type() + "]", m.text().slice(0, 600)); });
page.on("pageerror", e => console.log("[pageerror]", e.message.slice(0, 600)));
await page.goto("http://127.0.0.1:8765/City.html" + q, { waitUntil: "load" });
await new Promise(r => setTimeout(r, +wait));
if (js) { console.log("js:", JSON.stringify(await page.evaluate(js))); await new Promise(r => setTimeout(r, 3000)); }
console.log("info:", JSON.stringify(await page.evaluate(() => document.querySelector("#world").classList.contains("overlay"))));
await page.screenshot({ path: out });
await browser.close();
