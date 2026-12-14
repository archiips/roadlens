// Headed crash test: steers the driven car into the nearest fleet car and
// logs the impulse and how the struck car skids and recovers.
// Usage: node crash.mjs <outdir> <tag> [ahead|any]  (needs the 8765 server)
import puppeteer from "puppeteer-core";
const S = process.argv[2], tag = process.argv[3] || "a", pick = process.argv[4] || "ahead";
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: false, defaultViewport: null, args: ["--window-size=1440,900"] });
const page = await browser.newPage(); const errs = [];
page.on("pageerror", e => errs.push(e.message)); page.on("console", m => { if (m.type() === "error" && !/404/.test(m.text())) errs.push(m.text()); });
await page.goto("http://127.0.0.1:8765/City.html", { waitUntil: "load" });
await page.waitForFunction(() => !document.querySelector("#world")?.classList.contains("pending") && performance.now() > 500, { timeout: 20000 });
await new Promise(r => setTimeout(r, 1500));
await page.evaluate(() => {
  document.querySelector("#start").click();
  const I = window.cityImpact; window.__fleet = new Map(); window.__hit = null; window.__trace = [];
  const off = I.offset; I.offset = (a, car) => { const o = off(a, car); window.__fleet.set(car, { x: o.x, z: o.z, yaw: o.yaw, speed: o.speed }); return o; };
  window.__wall = null; let prevV = 0;
  const res = I.resolve; I.resolve = (...args) => { const v0 = args[0].speed || 0, a1 = args[1]; if (!window.__wall && Math.abs(v0) > 2 && a1.speed === 0) window.__wall = { v0: +v0.toFixed(2), t0: performance.now() }; const o = res(...args); if (o.impact && !window.__hit) { window.__hit = { j: +o.impact.toFixed(2), fleet: !!o.contactBody?.fleet, van: !!o.contactBody?.van, egoSpeedAfter: +o.speed.toFixed(2), before: +(args[0].speed || 0).toFixed(2), car: o.contactBody?.fleet || null, t0: performance.now() }; } return o; };
  const tick = () => { const h = window.__hit; if (h && h.car && performance.now() - h.t0 < 6000) { const k = h.car.knock, p = window.__fleet.get(h.car); window.__trace.push([Math.round(performance.now() - h.t0), k ? +Math.hypot(k.dx, k.dz).toFixed(2) : 0, k ? +(k.dyaw * 57.3).toFixed(1) : 0, k ? +k.stun.toFixed(2) : -1, p ? +p.speed.toFixed(1) : null]); } requestAnimationFrame(tick); }; tick();
});
const ego = () => page.evaluate(() => { const U = window.__roadlensBeauty.uniforms.uEgo.value; return { x: U.x, z: U.y, yaw: U.z }; });
await page.keyboard.down("w");
let key = null, hitAt = null;
for (let i = 0; i < 400; i++) {
  const st = await page.evaluate(() => ({ hit: !!window.__hit, cars: [...window.__fleet.values()] }));
  if (pick === "parked") st.cars = [{ x: -231.6, z: 211, yaw: 0, speed: 0 }, { x: -231.6, z: 204, yaw: 0, speed: 0 }];
  if (pick === "wall") { st.cars = [{ x: -200, z: 230, yaw: 0, speed: 0 }];
    const w = await page.evaluate(() => window.__wall); if (w) { hitAt = i; break; } }
  if (st.hit) { hitAt = i; break; }
  const e = await ego(), f = [Math.sin(e.yaw), -Math.cos(e.yaw)];
  let best = null, bd = 1e9;
  for (const c of st.cars) {
    const dx = c.x - e.x, dz = c.z - e.z, along = dx * f[0] + dz * f[1], d = Math.hypot(dx, dz);
    if (pick === "ahead" && (along < 2 || d > 70)) continue;
    if (d < bd) { bd = d; best = c; }
  }
  let want = null;
  if (best) { const lead = Math.min(1.2, bd / 12); const tx = best.x + Math.sin(best.yaw) * best.speed * lead, tz = best.z - Math.cos(best.yaw) * best.speed * lead; const err = Math.atan2(Math.sin(Math.atan2(tx - e.x, e.z - tz) - e.yaw), Math.cos(Math.atan2(tx - e.x, e.z - tz) - e.yaw)); want = err > 0.06 ? "d" : err < -0.06 ? "a" : null; }
  if (want !== key) { if (key) await page.keyboard.up(key); if (want) await page.keyboard.down(want); key = want; }
  await new Promise(r => setTimeout(r, 40));
}
if (key) await page.keyboard.up(key);
await page.keyboard.up("w");
if (hitAt !== null) {
  for (const [ms, n] of [[120, 1], [700, 2], [2200, 3]]) { await page.waitForFunction(ms => performance.now() - (window.__hit || window.__wall).t0 > ms, {}, ms); await page.screenshot({ path: `${S}/crash-${tag}${n}.png` }); }
  await new Promise(r => setTimeout(r, 3600));
}
const out = await page.evaluate(() => { const h = window.__hit; if (!h) return window.__wall ? { wall: window.__wall, moved: [...window.cityImpact.moved] } : null; const { car, ...rest } = h; return { ...rest, moved: [...window.cityImpact.moved], trace: window.__trace.filter((_, i) => i % 12 === 0) }; });
console.log(tag, "steps", hitAt, JSON.stringify(out), "errors", JSON.stringify(errs.slice(0, 4)));
await browser.close();
