// Usage: node audit.mjs <url> <screenshot.png> [width height]
// Loads a page, lists failed or large requests and page errors, then screenshots it.
import puppeteer from "puppeteer-core";
const [url, out, w = 1440, h = 900] = process.argv.slice(2);
const b = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage(); await p.setViewport({ width: +w, height: +h });
let bytes = 0; const reqs = [];
p.on("response", r => { const l = +(r.headers()["content-length"] || 0); bytes += l; reqs.push([r.status(), l, r.url()]); });
p.on("pageerror", e => console.log("[pageerror]", e.message));
p.on("console", m => { if (m.type() === "error") console.log("[console.error]", m.text().slice(0, 200)); });
const t0 = Date.now(); await p.goto(url, { waitUntil: "networkidle0" }); console.log("networkidle ms", Date.now() - t0);
for (const r of reqs) if (r[0] >= 400 || r[1] > 1e6) console.log(r.join("  "));
console.log("total MB", (bytes / 1e6).toFixed(1), "requests", reqs.length);
await new Promise(r => setTimeout(r, 8000)); await p.screenshot({ path: out }); await b.close();
