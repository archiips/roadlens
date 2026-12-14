/* RoadLens realistic renderer for Port Meridian.
 *
 * window.createCityBeauty(canvas, data) -> { frame(f), visible(on) }
 *
 * city-world.js still owns the layout, motion, cameras and every analytic
 * overlay. It hands this renderer the same static geometry (15 floats a
 * vertex: position, normal, colour, material vec4, uv), its mesh sets, and
 * each frame's exact projection, view, environment and actor transforms.
 * This file only changes how that world looks: physically based materials
 * with CC0 Poly Haven textures, image-based sky light, a camera-following sun
 * shadow, planar reflections on wet asphalt, ambient occlusion, bloom and a
 * filmic grade. Nothing here feeds back into perception or the story.
 */
import * as THREE from "three";
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, SMAAEffect, SMAAPreset, ToneMappingEffect,
  ToneMappingMode, VignetteEffect, NoiseEffect, BlendFunction, HueSaturationEffect, BrightnessContrastEffect
} from "postprocessing";
import { N8AOPostPass } from "n8ao";
import TEX from "./textures.js";
import { buildTrees } from "./trees.js";
import { buildTruck } from "./truck.js";
import { buildStreetFurniture, buildClutter } from "./street.js";
import { splitWheels, animateCar, forgetCars } from "./carmotion.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import CARS from "./cars.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const STRIDE = 15;

// ---------------------------------------------------------------- GLSL ----
const COMMON = /* glsl */`
uniform vec3 uSun, uSunC, uSunDir, uSkyZen, uSkyHor, uSkyGlow, uAmbTop, uAmbBot, uAmbSide;
uniform vec4 uEnv, uWeather; uniform float uTime, uExpo;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ return vnoise(p) * .5 + vnoise(p * 2.03 + 1.7) * .25 + vnoise(p * 4.11 + 3.1) * .125 + vnoise(p * 8.3 + 5.3) * .0625; }
float band(float x, float a, float b, float w){ return smoothstep(a - w, a + w, x) - smoothstep(b - w, b + w, x); }
vec3 haze(vec3 d){
  float h = d.y, s = max(dot(d, uSun), 0.0);
  vec3 c = mix(vec3(.024,.108,.20),vec3(.001,.004,.018),smoothstep(-.05,.38,h));
  c += vec3(.045,.032,.048)*exp(-abs(h)*10.)*s;
  float sd = max(dot(d, uSunDir), 0.0);
  // Clear days: blue arrives a few degrees above the rooftops, and the
  // horizon keeps a little of it instead of washing out to white.
  vec3 hor = mix(uSkyHor, uSkyZen * 1.25, 0.22 * (1.0 - max(uWeather.x, uWeather.y)));
  vec3 day = mix(hor, uSkyZen, pow(smoothstep(-0.02, 0.5, h), 0.55));
  day += uSkyGlow * (pow(sd, 5.0) * exp(-max(h, 0.0) * 2.5) * 0.9 + pow(sd, 90.0) * 0.6);
  day = mix(day, uSkyHor * 0.55 + uAmbBot * 0.4, 1.0 - smoothstep(-0.25, 0.0, h));
  c = mix(c, day, uEnv.x);
  float low = exp(-max(h, 0.0) * 5.0);
  float g = dot(uSkyHor * 0.45 + uSkyZen * 0.35 + uAmbTop * 0.2, vec3(0.333));
  vec3 rainC = mix(vec3(.026,.034,.046) * (.55 + .45 * low), vec3(g) * vec3(.82, .88, 1.0) * (.6 + .2 * low), uEnv.x);
  c = mix(c, rainC, uWeather.x * mix(.6, .85, uEnv.x));
  float glow = pow(max(dot(d,normalize(vec3(.14,.08,-1.))),0.),8.) * (1.0 - uEnv.x);
  vec3 mist = mix(vec3(.032,.061,.107),vec3(.16,.101,.087),low);
  vec3 mistDay = vec3(g * 1.05) * vec3(1.0, .98, .95) * (.85 + .2 * low) + uSkyGlow * pow(sd, 4.0) * .25;
  c = mix(c, mix(mist+vec3(.31,.114,.048)*glow*low, mistDay, uEnv.x), uWeather.y*.93);
  return c * (1.0 + uEnv.x * 0.55 * (1.0 - 0.7 * max(uWeather.x, uWeather.y)));
}
float fogAmount(vec3 P, vec3 cam){ float d = max(length(P - cam) - 5.0 - uWeather.y * 3.0, 0.0); float k = (0.0011 + uWeather.x * 0.0034) * mix(1.0, 0.42, uEnv.x * (1.0 - uWeather.x)) + uWeather.y * 0.0118;
  return clamp(1.0 - exp(-d * k * exp(-max(P.y, 0.0) * (0.005 + uWeather.y * 0.012))), 0.0, 1.0); }
const vec3 LAMPC = vec3(1.0, .55, .24);
float lampD, lampS;
void streetLamps(vec3 P, vec3 N, vec3 V, float pw){
  lampD = 0.0; lampS = 0.0;
  if (abs(P.x) > 380.0 || abs(P.z) > 380.0) return;
  for (int a = 0; a < 2; a++) {
    float u = a == 0 ? P.x : P.z, v = a == 0 ? P.z : P.x;
    float c = clamp(floor(u / 120.0 + 0.5) * 120.0, -360.0, 360.0);
    float ph = a == 0 ? 24.0 : 6.0;
    float k = ph + 36.0 * floor((v - ph) / 36.0 + 0.5);
    if (abs(k - floor(k / 120.0 + 0.5) * 120.0) < 18.0 || abs(k) > 366.0) continue;
    for (int sd = 0; sd < 2; sd++) {
      float sg = sd == 0 ? -1.0 : 1.0;
      vec3 L = a == 0 ? vec3(c + sg * 8.8, 6.75, k) : vec3(k, 6.75, c + sg * 8.8);
      vec3 d = L - P; float r2 = dot(d, d); vec3 l = d * inversesqrt(r2);
      float att = smoothstep(0.15, 0.8, l.y) / (1.0 + r2 * 0.045);
      lampD += att * max(dot(N, l), 0.0);
      lampS += att * pow(max(dot(N, normalize(l + V)), 0.0), pw) * step(0.0, dot(N, l));
    }
  }
  lampD *= uEnv.z; lampS *= uEnv.z;
}
// Interior mapping: a box room behind each window, seen through the glass.
// pos = point on the window plane in room metres (x across, y up), dir in
// the same frame with z going into the building. Returns surface colour and
// writes a 0..1 "light" term for the ceiling fixture.
vec3 roomInterior(vec2 pos, vec3 dir, vec2 size, float depth, float seed, out float ceilLight){
  vec3 o = vec3(pos, 0.0);
  vec3 tq = (vec3(dir.x > 0.0 ? size.x : 0.0, dir.y > 0.0 ? size.y : 0.0, depth) - o) / dir;
  float tt = min(min(tq.x, tq.y), tq.z);
  vec3 h = o + dir * tt;
  float s1 = hash(vec2(seed, 3.7)), s2 = hash(vec2(seed, 9.1));
  vec3 wallC = mix(vec3(.62, .58, .52), mix(vec3(.55, .62, .66), vec3(.7, .6, .48), s2), s1);
  vec3 c; ceilLight = 0.0;
  if (tt == tq.z) {           // back wall: a door or picture, a desk silhouette
    c = wallC * (0.75 + 0.25 * step(0.35, fract(h.x / size.x * 2.0 + s1)));
    float desk = step(h.y, 0.85) * step(0.2, h.y) * step(abs(h.x - size.x * (0.3 + 0.4 * s2)), 0.7);
    c = mix(c, vec3(.08, .06, .05), desk * 0.8);
  } else if (tt == tq.y) {
    if (dir.y > 0.0) { c = vec3(.75); ceilLight = exp(-length(h.xz - vec2(size.x * .5, depth * .55)) * .9); }
    else c = mix(vec3(.2, .14, .09), vec3(.32, .3, .28), s2) * (0.8 + 0.2 * step(0.5, fract(h.z * 1.3)));
  } else c = wallC * 0.85;
  c *= 0.55 + 0.45 * smoothstep(depth, 0.0, h.z);   // darker at the back
  return c;
}
// Shop interior: shelving along the walls with goods, a tiled floor, a dark
// ceiling with light strips, and a display table that parallaxes in front.
vec3 shopInterior(vec2 pos, vec3 dir, vec2 size, float depth, float seed, out float ceilLight){
  vec3 o = vec3(pos, 0.0);
  vec3 tq = (vec3(dir.x > 0.0 ? size.x : 0.0, dir.y > 0.0 ? size.y : 0.0, depth) - o) / dir;
  float tt = min(min(tq.x, tq.y), tq.z);
  vec3 h = o + dir * tt;
  float s1 = hash(vec2(seed, 5.3)), s2 = hash(vec2(seed, 1.9));
  vec3 wallC = mix(vec3(.75, .72, .66), vec3(.18, .19, .21), step(.6, s1));
  vec3 c; ceilLight = 0.0;
  // Shelves on the back and side walls: boards every 0.45 m, goods between.
  float along = tt == tq.z ? h.x : h.z;
  float shelf = step(h.y, 2.3) * step(0.15, h.y);
  float board = step(fract(h.y / 0.45), 0.09);
  vec2 item = vec2(floor(along / (0.18 + 0.2 * s2)), floor(h.y / 0.45));
  float ih = hash(item + seed);
  float gap = step(0.18, fract(along / (0.18 + 0.2 * s2))) * step(fract(h.y / 0.45), 0.35 + 0.5 * ih) * step(0.12, ih);
  vec3 goods = 0.06 + 0.42 * vec3(hash(item + 1.3 + seed), hash(item + 7.1), hash(item + 3.9 + seed)) * mix(0.3, 1.0, ih);
  goods = mix(goods, vec3(dot(goods, vec3(.33))), 0.5);
  if (tt == tq.y) {
    if (dir.y > 0.0) {
      c = vec3(.1, .1, .11);
      float strip = step(abs(fract(h.z / 2.2) - 0.5), 0.06) * step(abs(h.x - size.x * 0.5), size.x * 0.38);
      c += vec3(2.2) * strip; ceilLight = 0.6 + 0.4 * strip;
    } else {
      vec2 tl = floor(h.xz / 0.6);
      c = mix(vec3(.38, .37, .35), vec3(.2, .15, .1), step(.5, s2)) * (0.85 + 0.15 * step(0.5, fract((tl.x + tl.y) * 0.5)));
    }
  } else {
    c = wallC * 0.7;
    vec3 back = mix(vec3(.05, .045, .04), goods, gap);
    c = mix(c, mix(vec3(.16, .13, .1), back, 1.0 - board), shelf * (tt == tq.z ? 1.0 : step(0.45, s1)));
  }
  // Display table in the middle of the shop.
  float tz = depth * (0.35 + 0.2 * s1), td = (tz - o.z) / dir.z;
  vec3 hp = o + dir * td;
  if (td > 0.0 && td < tt && hp.y < 0.95 && abs(hp.x - size.x * (0.35 + 0.3 * s2)) < size.x * 0.22) {
    c = hp.y > 0.85 ? goods * 0.9 : vec3(.07, .06, .05); tt = td; h = hp;
  }
  c *= 0.5 + 0.5 * smoothstep(depth, 0.0, h.z);
  return c;
}
// World-space detail normal from a packed (xy normal, roughness) texture.
vec3 detailNormal(vec3 N, vec3 T, vec4 d, float k){
  vec2 xy = (d.xy * 2.0 - 1.0) * k;
  vec3 B = normalize(cross(N, T));
  return normalize(N + T * xy.x + B * xy.y);
}
`;

// Sky: a back-facing dome that follows whichever camera is rendering.
const SKY_VS = /* glsl */`
varying vec3 vDir;
void main(){ vDir = position; vec4 w = modelMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * viewMatrix * w; gl_Position.z = gl_Position.w; }`;
const SKY_FS = /* glsl */`
${COMMON}
varying vec3 vDir; uniform float uEnvPass;
void main(){
  vec3 d = normalize(vDir);
  vec3 c = haze(d);
  float s = dot(d, uSun);
  c += mix(vec3(1.2, 1.45, 1.8), vec3(26.0, 20.0, 13.0) * (1.0 - 0.9 * max(uWeather.x, uWeather.y)), uEnv.x * step(0.0, uSunDir.y)) * smoothstep(0.99955, 0.99975, s) * (1.0 - uEnvPass * 0.7);
  if (d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.08) * vec2(0.55, 1.6) + vec2(uTime * 0.006, 0.0);
    float n = fbm(uv * 1.1);
    float cover = 0.58 - uWeather.x * 0.28 - uWeather.y * 0.16;
    float cl = smoothstep(cover, cover + 0.26, n) * smoothstep(0.02, 0.14, d.y) * (1.0 - smoothstep(0.55, 0.9, d.y));
    vec3 cc = mix(vec3(0.42, 0.24, 0.32), vec3(1.25, 0.58, 0.30), pow(max(s, 0.0), 2.5) * 0.8 + 0.2 * (1.0 - d.y));
    vec3 ccDay = mix(uSkyZen * 1.5 + uSkyHor * 0.6, uSkyGlow * 1.3, pow(max(dot(d, uSunDir), 0.0), 3.0)) + uAmbTop * 0.3;
    c = mix(c, mix(cc, ccDay, uEnv.x), cl * mix(0.03, 0.55, uEnv.x));
    // Night: a faint star field above the city glow.
    float st = step(0.9975, hash(floor(d.xz / (d.y + 0.2) * 420.0))) * smoothstep(0.15, 0.5, d.y) * (1.0 - uEnv.x) * (1.0 - max(uWeather.x, uWeather.y));
    c += vec3(st) * 0.6;
  }
  // Clear daylight: a deeper, more saturated blue overhead (ACES greys it).
  float clearDay = uEnv.x * (1.0 - max(uWeather.x, uWeather.y)) * (1.0 - uEnvPass * 0.5);
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, mix(vec3(lum), c, 1.45) * 0.82, clearDay * smoothstep(-0.02, 0.2, d.y));
  gl_FragColor = vec4(max(c, 0.0) * uExpo, 1.0);
}`;

// ------------------------------------------------------- materials -------
// One physically based material per material class from city-world.js. The
// surface block decides albedo, roughness, metalness, normal and emission
// from the vertex colour, material vector and world position.
const SURFACE = {
  // Ground: asphalt streets with markings, plazas and parkland. Wet roads
  // pick up the planar reflection.
  G: /* glsl */`
    vec2 p = P.xz;
    bool inGrid = abs(p.x) <= 370.0 && abs(p.y) <= 370.0;
    float cx = clamp(floor(p.x / 120.0 + 0.5) * 120.0, -360.0, 360.0), cz = clamp(floor(p.y / 120.0 + 0.5) * 120.0, -360.0, 360.0);
    float dx = p.x - cx, dz = p.y - cz;
    bool rv = inGrid && abs(dx) < 10.0, rh = inGrid && abs(dz) < 10.0;
    if (rv || rh) {
      vec2 tuv = p / 5.0;
      vec3 ta = texture2D(tAsphaltA, tuv).rgb;
      vec4 td = texture2D(tAsphaltD, tuv);
      float macro = fbm(p * 0.06);
      alb = ta * vec3(0.62, 0.62, 0.66) * (0.8 + 0.4 * macro);
      float m = 0.0, y = 0.0, aw = max(fwidth(p.x) + fwidth(p.y), 0.01);
      float lat = rv ? dx : dz, alongR = rv ? p.y : p.x, toXr = rv ? abs(dz) : abs(dx);
      float iron = 0.0, patchK = 0.0, seal = 0.0;
      if (rv != rh) {
        // Utility patches: newer, darker asphalt in rectangles with sealed seams.
        vec2 pc = vec2(floor(alongR / 7.0), floor(lat / 4.5));
        if (hash(pc + 17.0) < 0.13) {
          vec2 lp = vec2(fract(alongR / 7.0) * 7.0, fract(lat / 4.5) * 4.5);
          vec2 c0 = vec2(0.4 + hash(pc + 3.0) * 2.4, 0.3 + hash(pc + 5.0) * 1.4);
          vec2 c1 = min(c0 + vec2(1.6 + hash(pc + 9.0) * 3.2, 0.9 + hash(pc + 11.0) * 2.0), vec2(6.8, 4.3));
          vec2 dd = min(lp - c0, c1 - lp); float e = min(dd.x, dd.y);
          patchK = step(0.0, e);
          seal = patchK * (1.0 - smoothstep(0.03, 0.03 + aw, e));
          alb = mix(alb, ta * vec3(0.47, 0.47, 0.5) * (0.92 + 0.16 * macro), patchK);
        }
        // Tar snakes: thin glossy crack seals, only in some stretches.
        float sn = abs(vnoise(p * 0.42 + 7.0) - 0.5);
        seal = max(seal, (1.0 - smoothstep(0.005, 0.005 + aw * 0.3, sn)) * step(0.6, vnoise(p * 0.045 + 2.0)));
        alb *= 1.0 - 0.6 * seal;
        // Manhole covers in lane centres, clear of crossings.
        float mc = floor(alongR / 26.0), mside = sign(lat), mh = hash(vec2(mc, mside + 3.0));
        if (mh < 0.45 && toXr > 17.0) {
          vec2 mpos = vec2((mc + 0.25 + 0.5 * hash(vec2(mc, 9.0 + mside))) * 26.0, mside * (mh < 0.22 ? 2.75 : 7.1));
          vec2 q = vec2(alongR, lat) - mpos; float r = length(q);
          float disc = 1.0 - smoothstep(0.34, 0.34 + aw, r);
          float rim = band(r, 0.3, 0.345, aw);
          float grid = step(0.5, fract(q.x * 6.0 + 0.25)) * step(0.5, fract(q.y * 6.0)) + step(0.5, fract(q.x * 6.0 + 0.75)) * step(0.5, fract(q.y * 6.0 + 0.5));
          iron = disc;
          alb = mix(alb, mix(vec3(0.07, 0.068, 0.065), vec3(0.13, 0.12, 0.11), grid * (1.0 - rim)) * (1.0 - 0.4 * rim), disc);
        }
        // Storm drain grates at the gutter.
        float gc = fract(alongR / 38.0) * 38.0;
        if (gc < 0.9 && toXr > 17.0) {
          float gl = abs(lat);
          float grate = band(gl, 9.25, 9.8, aw) * step(0.06, gc) * step(gc, 0.84);
          float slots = step(0.5, fract(gc * 10.0));
          iron = max(iron, grate);
          alb = mix(alb, mix(vec3(0.02), vec3(0.11, 0.1, 0.09), slots), grate);
        }
      }
      if (rv != rh) {
        float a = rv ? abs(dx) : abs(dz), along = rv ? p.y : p.x, across = rv ? p.x : p.y;
        float toX = rv ? abs(dz) : abs(dx);
        float sgnA = rv ? dx : dz, sgnB = rv ? dz : dx;
        bool zebra = toX > 11.0 && toX < 15.0;
        if (zebra) m = step(fract(across / 1.15), 0.55) * step(a, 9.4);
        else {
          y = band(a, 0.12, 0.32, aw);
          m = band(a, 4.88, 5.12, aw) * step(fract(along / 9.0), 0.5) + band(a, 8.75, 8.95, aw);
          if (toX > 15.2 && toX < 15.8 && sgnA * sgnB * (rv ? 1.0 : -1.0) > 0.0) m = 1.0;
        }
      }
      // Tyre tracks: cleaner, darker bands where wheels run.
      float lane = rv ? abs(dx) : abs(dz);
      float track = (band(lane, 1.4, 2.3, .4) + band(lane, 3.2, 4.1, .4) + band(lane, 6.0, 6.9, .4) + band(lane, 7.7, 8.6, .4)) * (rv != rh ? 1.0 : 0.0);
      alb *= 1.0 - 0.18 * track * (1.0 - iron);
      // Paint wears off where wheels run, most on the crossings.
      float wear = (0.55 + 0.45 * vnoise(p * 1.7)) * (0.75 + 0.25 * td.b) * (1.0 - 0.45 * track * (0.6 + 0.4 * vnoise(p * 0.9)));
      alb = mix(alb, vec3(0.78), clamp(m, 0.0, 1.0) * wear);
      alb = mix(alb, vec3(0.75, 0.52, 0.08), clamp(y, 0.0, 1.0) * wear);
      rough = mix(0.62 + 0.3 * td.b, 0.45, clamp(m + y, 0.0, 1.0));
      rough = mix(rough, 0.35, seal); rough = mix(rough, 0.48, iron); metal = 0.55 * iron;
      // Wetness: rain soaks everything, otherwise damp gutters and puddles.
      float puddle = smoothstep(0.55, 0.72, fbm(p * 0.11 + 4.0) + track * 0.12 - (rv ? smoothstep(8.0, 9.8, abs(dx)) : smoothstep(8.0, 9.8, abs(dz))) * -0.25);
      wet = clamp(max(uWeather.x * (0.65 + 0.35 * puddle), 0.03 + 0.2 * puddle * puddle) - uWeather.y * 0.1, 0.0, 1.0);
      nW = detailNormal(nW, vec3(1.0, 0.0, 0.0), td, 0.55 * (1.0 - wet) * (1.0 - iron) * (1.0 - 0.4 * patchK));
      reflK = 1.0;
    } else if (inGrid) {
      vec2 tuv = p / 3.0;
      alb = vColor.rgb * texture2D(tPaverA, tuv).rgb * 1.4;
      vec4 td = texture2D(tPaverD, tuv);
      rough = 0.7 + 0.25 * td.b; nW = detailNormal(nW, vec3(1.0, 0.0, 0.0), td, 0.5);
      wet = uWeather.x * 0.6;
    } else {
      float n = fbm(p * 0.04);
      alb = mix(vec3(0.05, 0.075, 0.03), vec3(0.09, 0.08, 0.05), n) * (0.75 + 0.5 * vnoise(p * 0.7));
      rough = 0.92; wet = uWeather.x * 0.3;
    }
    aoK = 1.0;
  `,
  // Sidewalks, plazas, kerbs.
  P: /* glsl */`
    if (t == 3) {
      vec2 ts = vec2(vMat.y, vMat.z > 0.0 ? vMat.z : vMat.y);
      vec2 tuv = P.xz / (ts * 2.0);
      vec3 ta = texture2D(tPaverA, tuv).rgb;
      vec4 td = texture2D(tPaverD, tuv);
      alb = vColor.rgb * ta * 1.55;
      if (nW.y < 0.5) alb = vColor.rgb * 0.75;
      rough = 0.62 + 0.3 * td.b;
      nW = nW.y > 0.5 ? detailNormal(nW, vec3(1.0, 0.0, 0.0), td, 0.7) : nW;
    } else {
      vec2 tuv = (abs(nW.y) > 0.5 ? P.xz : vec2(P.x + P.z, P.y)) / 3.0;
      alb = vColor.rgb * (0.7 + 0.6 * texture2D(tConcA, tuv).r);
      if (vMat.y > 0.5) alb *= 0.85 + 0.3 * step(0.5, fract(P.x / 6.0));
      rough = 0.85;
    }
    wet = uWeather.x * (nW.y > 0.5 ? 0.75 : 0.3);
  `,
  // Masonry and painted facades with punched windows.
  W: /* glsl */`
    float hseed = fract(vMat.w * 7.13);
    vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), nW + vec3(0.0001)));
    if (nW.y > 0.6) {
      vec2 tuv = P.xz / 4.0;
      alb = vColor.rgb * 0.5 * (0.55 + 0.6 * texture2D(tConcA, tuv).r) * (0.85 + 0.3 * vnoise(P.xz * 0.3));
      rough = 0.9; wet = uWeather.x * 0.5;
    } else {
      float fh = vMat.y, sp = vMat.z, seed = vMat.w; bool shops = sp > 50.0; if (shops) sp -= 100.0;
      vec2 g = vec2(vCityUv.x / sp, vCityUv.y / fh), cell = floor(g), f = fract(g), w = fwidth(g);
      float lod = clamp((max(w.x, w.y) - 0.18) * 3.0, 0.0, 1.0);
      float hh = hash(cell + seed * 131.7);
      // Wall material: brick, render or concrete, chosen by the building seed.
      vec2 wuv = vec2(vCityUv.x, vCityUv.y) / 2.2;
      vec3 brickA = texture2D(tBrickA, wuv).rgb; vec4 brickD = texture2D(tBrickD, wuv);
      vec3 plA = texture2D(tPlasterA, wuv * 0.6).rgb; vec4 plD = texture2D(tPlasterD, wuv * 0.6);
      float isBrick = step(0.45, hseed) * step(vColor.r, vColor.g * 1.6 + 0.12) * 0.0 + step(0.62, hseed);
      // A third finish: cast concrete / stone for some non-brick buildings.
      float isConc = (1.0 - isBrick) * step(0.36, hseed);
      vec3 concA = texture2D(tConcA, wuv * 0.45).rgb;
      vec3 wallTex = mix(mix(plA * 1.5, concA * 1.35, isConc), brickA * 1.9, isBrick);
      vec4 wallD = mix(plD, brickD, isBrick);
      // Per-building window style: proportions, frame colour and glazing bars.
      float st = fract(seed * 3.71), st2 = fract(seed * 5.29);
      float wx0 = st < 0.33 ? 0.2 : st < 0.66 ? 0.3 : 0.13, wx1 = 1.0 - wx0;
      float wy0 = st2 < 0.5 ? 0.3 : 0.24, wy1 = st2 < 0.5 ? 0.86 : 0.8;
      vec3 trimC = st2 < 0.3 ? vec3(0.78, 0.76, 0.72) : st2 < 0.65 ? vec3(0.06, 0.065, 0.07) : vec3(0.22, 0.15, 0.1);
      vec3 wall = vColor.rgb * wallTex * (0.92 + 0.12 * hash(vec2(cell.y, seed)));
      float detailK = 1.0 - lod;
      // Cornices, sills, pilasters, street grime.
      wall *= 1.0 - 0.25 * band(f.y, 0.88, 0.97, w.y);
      wall *= 1.0 + 0.2 * band(f.y, 0.255, 0.3, w.y) * detailK;
      wall *= 1.0 + 0.08 * (1.0 - band(f.x, 0.06, 0.94, w.x)) * detailK;
      wall *= 0.7 + 0.3 * smoothstep(0.0, 3.5, P.y);
      wall *= 0.85 + 0.15 * fbm(vec2(vCityUv.x * 0.15, P.y * 0.08) + seed);   // weathering streaks
      float shopFrame = 0.0;
      float win = (smoothstep(wx0 - w.x, wx0 + w.x, f.x) - smoothstep(wx1 - w.x, wx1 + w.x, f.x)) *
                  (smoothstep(wy0 - w.y, wy0 + w.y, f.y) - smoothstep(wy1 - w.y, wy1 + w.y, f.y));
      float tr = 0.035;
      float winO = (smoothstep(wx0 - tr - w.x, wx0 - tr + w.x, f.x) - smoothstep(wx1 + tr - w.x, wx1 + tr + w.x, f.x)) *
                   (smoothstep(wy0 - tr - w.y, wy0 - tr + w.y, f.y) - smoothstep(wy1 + tr * 0.5 - w.y, wy1 + tr * 0.5 + w.y, f.y));
      // The glass sits 0.22 m behind the facade: shift the opening along the
      // view ray so the jambs and the lintel soffit show at an angle.
      vec3 Tu = -T;   // direction of increasing facade u
      vec3 rdv = vec3(dot(-V, Tu), -V.y, max(dot(V, nW), 0.08));
      vec2 f2 = f + rdv.xy / rdv.z * 0.22 / vec2(sp, fh);
      float win2 = (smoothstep(wx0 - w.x, wx0 + w.x, f2.x) - smoothstep(wx1 - w.x, wx1 + w.x, f2.x)) *
                   (smoothstep(wy0 - w.y, wy0 + w.y, f2.y) - smoothstep(wy1 - w.y, wy1 + w.y, f2.y));
      float jamb = max(win - win2, 0.0) * (1.0 - lod);
      win = mix(win, win * win2, 1.0 - lod);
      float lit = step(hh, 0.1 + 0.16 * fract(seed * 7.3)) * step(1.0, cell.y);
      vec3 office = mix(vec3(1.0, .58, .26), vec3(.55, .78, 1.0), step(.6, hash(vec2(cell.y, seed))));
      float blind = mix(.25, 1., smoothstep(.12, .3, f.y)) * (.65 + .35 * step(fract(g.y * 14.), .78));
      if (shops && vCityUv.y < 4.9) {
        float sx = fract(vCityUv.x / (sp * 2.0)), sw = fwidth(vCityUv.x / (sp * 2.0));
        float shopWin = (smoothstep(0.08 - sw, 0.08 + sw, sx) - smoothstep(0.92 - sw, 0.92 + sw, sx)) * band(vCityUv.y, 0.6, 3.3, 0.03);
        float signB = band(vCityUv.y, 3.7, 4.5, 0.03) * (smoothstep(0.1, 0.12, sx) - smoothstep(0.88, 0.9, sx));
        float sh2 = hash(vec2(floor(vCityUv.x / (sp * 2.0)), seed * 17.0));
        // Shopfront frame: mullions about every 1.6 m and a transom bar.
        float bayW = sp * 2.0 * 0.84, np = max(1.0, floor(bayW / 1.6 + 0.5));
        float pu = (sx - 0.08) / 0.84 * np, pw = fwidth(pu);
        float mull = 1.0 - smoothstep(0.035 * np / bayW * 1.6, 0.035 * np / bayW * 1.6 + pw, abs(fract(pu + 0.5) - 0.5));
        float transom = band(vCityUv.y, 2.62, 2.7, 0.02);
        shopFrame = max(mull, transom) * shopWin * (1.0 - lod);
        jamb = 0.0; win = shopWin; lit = step(0.3, sh2) * (0.6 + 0.4 * fract(vCityUv.x * 0.37 + sh2 * 5.0));
        office = mix(vec3(1.0, .72, .45), vec3(.9, .95, 1.0), step(.7, sh2)); blind = 1.0;
        vec3 signC = mix(mix(vec3(0.6, 0.06, 0.04), vec3(0.03, 0.25, 0.2), step(0.6, sh2)), vec3(0.08, 0.1, 0.25), step(0.85, sh2));
        wall = mix(wall * 0.8, signC, signB * 0.85);
        emis += signC * signB * 1.6 * step(0.5, sh2) * mix(.15, 1.0, uEnv.w);
      }
      // Glazing bars: a centre mullion on wide windows, a transom on some.
      float bars = shopFrame;
      if (!(shops && vCityUv.y < 4.9)) {
        float bw = 0.012 / sp, bwy = 0.012 / fh;
        float midx = (wx0 + wx1) * 0.5;
        bars = max(st < 0.66 || st > 0.9 ? 1.0 - smoothstep(bw, bw + w.x, abs(f2.x - midx)) : 0.0,
                   st2 > 0.4 ? 1.0 - smoothstep(bwy, bwy + w.y, abs(f2.y - mix(wy0, wy1, 0.68))) : 0.0);
        bars *= win * detailK;
        wall = mix(wall, trimC * (0.8 + 0.2 * wallTex.g), max(winO - win, 0.0) * detailK * 0.9);
      }
      win = mix(win, 0.35, lod);
      alb = mix(wall, vec3(0.012, 0.014, 0.018), win);
      alb = mix(alb, shopFrame > 0.0 ? vec3(0.05, 0.055, 0.06) : trimC, bars);
      alb = mix(alb, wall * 0.6, jamb);
      rough = mix(0.55 + 0.4 * wallD.b, 0.03, win);
      metal = 0.0;
      // Low glass mostly mirrors the dark street across the way, not the sky
      // (the probe only holds the sky): damp its grazing reflection.
      spec = mix(0.5, (shops && vCityUv.y < 4.9) ? 0.3 : mix(0.3, 1.0, smoothstep(5.0, 30.0, P.y)), win);
      // Rooms behind the glass, in metres. Shops are deeper and taller.
      vec3 Bv = vec3(0.0, 1.0, 0.0);
      vec3 rd = vec3(dot(-V, Tu), dot(-V, Bv), max(dot(V, nW), 0.05));
      vec2 rsize = shops && vCityUv.y < 4.9 ? vec2(sp * 2.0, 4.6) : vec2(sp, fh);
      vec2 rpos = shops && vCityUv.y < 4.9 ? vec2(fract(vCityUv.x / (sp * 2.0)) * sp * 2.0, vCityUv.y) : vec2(f.x * sp, f.y * fh);
      float cl;
      vec3 room = (shops && vCityUv.y < 4.9)
        ? shopInterior(rpos, normalize(rd), rsize, 7.0, floor(vCityUv.x / (sp * 2.0)) * 13.1 + seed, cl)
        : roomInterior(rpos, normalize(rd), rsize, 4.5, hh * 91.0 + seed, cl);
      float night = mix(.05, 1.0, uEnv.w);
      // Unlit rooms only see daylight through the window; lit rooms glow warm.
      vec3 dayIn = room * (uAmbTop * 0.35 + uSunC * 0.04);
      vec3 lampIn = room * office * (0.35 + cl * 1.4) * (.6 + hh * .8);
      bool shopRow = shops && vCityUv.y < 4.9;
      vec3 inside = dayIn + lampIn * lit * (shopRow ? max(night, 0.55) * 0.6 : night);
      // Curtains or blinds on some windows.
      float curtain = step(0.72, hash(cell + seed * 3.1)) * (1.0 - smoothstep(0.45, 0.5, abs(f.x - 0.5) + (1.0 - f.y) * 0.1));
      inside = mix(inside, office * (0.06 + 0.5 * lit * night) * vec3(1.0, 0.9, 0.8) * blind, curtain * 0.85 * (shops ? 0.0 : 1.0));
      emis += inside * win * (1.0 - lod * 0.5) + office * lit * night * 0.25 * lod * win;
      nW = detailNormal(nW, T, wallD, 0.9 * (1.0 - win) * detailK);
      wet = uWeather.x * 0.25 * (1.0 - win);
      emis *= 1.0 - bars;
      glassK = win * (1.0 - bars);
    }
  `,
  // Glass curtain walls on towers.
  C: /* glsl */`
    vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), nW + vec3(0.0001)));
    if (nW.y > 0.6) {
      alb = vColor.rgb * 0.4 * (0.6 + 0.5 * texture2D(tConcA, P.xz / 4.0).r); rough = 0.85;
    } else {
      float fh = vMat.y, sp = vMat.z, seed = vMat.w; if (sp > 50.0) sp -= 100.0;
      vec2 g = vec2(vCityUv.x / sp, vCityUv.y / fh), cell = floor(g), f = fract(g), w = fwidth(g);
      float lod = clamp((max(w.x, w.y) - 0.18) * 3.0, 0.0, 1.0);
      float hh = hash(cell + seed * 131.7);
      float mull = (smoothstep(0.03, 0.03 + w.x * 1.5, f.x) - smoothstep(0.97 - w.x * 1.5, 0.97, f.x)) * smoothstep(0.2, 0.2 + w.y * 1.5, f.y);
      mull = mix(mull, 0.85, lod);
      float lit = step(hh, 0.12) * (1.0 - lod * 0.5);
      vec3 office = mix(vec3(1.0, .62, .3), vec3(.6, .82, 1.0), step(.5, hash(vec2(cell.y, seed))));
      // Slightly uneven panes so reflections break up like real glazing.
      vec3 pane = normalize(nW + T * (hash(cell + 3.0) - 0.5) * 0.025 + vec3(0.0, (hash(cell + 7.0) - 0.5) * 0.02, 0.0));
      alb = mix(vColor.rgb * 0.35, vColor.rgb * 0.18 + 0.01, mull);
      metal = mix(0.85, 0.15, mull);
      rough = mix(0.35, 0.03, mull);
      spec = 1.0;
      nW = mix(nW, pane, mull);
      {
        vec3 Tu = -T;
        vec3 rd = normalize(vec3(dot(-V, Tu), -V.y, max(dot(V, nW), 0.05)));
        float cl; vec3 room = roomInterior(vec2(f.x * sp, f.y * fh), rd, vec2(sp, fh), 6.0, hh * 53.0 + seed, cl);
        float night = mix(.05, 1.0, uEnv.w);
        vec3 inside = room * (uAmbTop * 0.25 + uSunC * 0.03) + room * office * (0.3 + cl * 1.5) * lit * night;
        emis += inside * mull * (1.0 - lod * 0.5) * 0.85 + office * lit * mull * night * 0.2 * lod;
      }
      glassK = mull;
    }
  `,
  // Street furniture, lamps, foliage, misc.
  S: /* glsl */`
    if (t == 5) {
      alb = vec3(0.0); rough = 0.3;
      float face = pow(abs(dot(nW, V)), 2.0);
      emis = vColor.rgb * vMat.y * mix(.45, 1.0, uEnv.w) * mix(0.8, 1.6, face) * 1.6;
      fogK = 0.6; aoK = 0.0;
    } else if (t == 7) {
      // Foliage: clustered leaf noise, wrap-around light and a warm backlit rim.
      float leaf = 0.55 + 0.6 * vnoise(P.xz * 3.1 + P.y * 2.3) * (0.6 + 0.4 * vnoise(P.zy * 6.7));
      float holes = smoothstep(0.25, 0.55, fbm(vec2(P.x + P.z, P.y) * 1.9));
      alb = vColor.rgb * leaf * mix(0.55, 1.0, holes) * 1.1;
      rough = 0.75;
      vec3 bump = vec3(vnoise(P.xy * 5.0) - .5, vnoise(P.yz * 5.0) - .5, vnoise(P.zx * 5.0) - .5);
      nW = normalize(nW + bump * 1.4);
      float back = pow(max(dot(-V, uSun), 0.0), 3.0);
      emis += vColor.rgb * vec3(1.0, 0.85, 0.4) * uSunC * back * 0.25;
      transK = 1.0;
    } else {
      alb = vColor.rgb;
      float lum = dot(vColor.rgb, vec3(.333));
      bool metalish = lum < 0.3 && abs(vColor.r - vColor.b) < 0.06;
      rough = metalish ? 0.45 : 0.65; metal = metalish ? 0.6 : 0.0;
      alb *= 0.85 + 0.3 * vnoise(P.xz * 3.0 + P.y);
      wet = uWeather.x * 0.4;
    }
  `,
  // Vehicles, the Ferris wheel, gondolas: clear-coated paint and glass.
  R: /* glsl */`
    if (t == 9) { alb = vec3(0.01, 0.012, 0.016); rough = 0.02; metal = 0.0; spec = 1.0; glassK = 1.0; }
    else {
      alb = vColor.rgb * 0.9; rough = 0.32; metal = 0.35;
      alb *= mix(0.55, 1.0, smoothstep(0.2, 0.85, P.y - vModelY));   // rocker and wheel-arch occlusion
    }
    wet = uWeather.x * 0.5;
  `,
  // Harbour water.
  A: /* glsl */`
    vec2 p = P.xz; float tt = uTime;
    vec3 n = normalize(vec3(sin(p.x * 0.11 + tt * 0.9) * 0.05 + sin(p.y * 0.23 - tt * 1.3 + p.x * 0.05) * 0.04 + (vnoise(p * 0.35 + tt * 0.4) - 0.5) * 0.16, 1.0,
                            cos(p.y * 0.13 - tt * 0.7) * 0.05 + sin(p.x * 0.19 + p.y * 0.07 + tt) * 0.04 + (vnoise(p.yx * 0.31 - tt * 0.37) - 0.5) * 0.16));
    nW = n; alb = vec3(0.004, 0.012, 0.016); rough = 0.06; metal = 0.0; spec = 1.0; aoK = 0.0;
  `
};

function makeUniforms() {
  const v3 = () => ({ value: new THREE.Vector3() });
  return {
    uSun: v3(), uSunC: v3(), uSunDir: v3(), uSkyZen: v3(), uSkyHor: v3(), uSkyGlow: v3(),
    uAmbTop: v3(), uAmbBot: v3(), uAmbSide: v3(),
    uEnv: { value: new THREE.Vector4(1, 1, 0, 0) }, uWeather: { value: new THREE.Vector4() },
    uTime: { value: 0 }, uExpo: { value: 1 },
    uRefl: { value: null }, uReflMat: { value: new THREE.Matrix4() }, uReflOn: { value: 0 },
    uEgo: { value: new THREE.Vector4() }
  };
}

function cityMaterial(cls, U, tex) {
  const physical = cls === "R";
  const mat = physical
    ? new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06 })
    : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
  mat.side = cls === "S" || cls === "R" ? THREE.DoubleSide : THREE.FrontSide;
  mat.customProgramCacheKey = () => "city-" + cls;
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, U, tex);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>
attribute vec4 aMat; attribute vec2 cuv;
flat varying vec4 vMat; varying vec3 vWPos; varying vec3 vWNor; varying vec2 vCityUv; varying float vModelY;`)
      .replace("#include <fog_vertex>", `#include <fog_vertex>
vMat = aMat; vCityUv = cuv;
vec4 cityW = modelMatrix * vec4(transformed, 1.0); vWPos = cityW.xyz;
vWNor = normalize(mat3(modelMatrix) * objectNormal); vModelY = modelMatrix[3].y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
${COMMON}
uniform sampler2D tAsphaltA, tAsphaltD, tPaverA, tPaverD, tBrickA, tBrickD, tPlasterA, tPlasterD, tConcA;
uniform sampler2D uRefl; uniform mat4 uReflMat; uniform float uReflOn; uniform vec4 uEgo;
flat varying vec4 vMat; varying vec3 vWPos; varying vec3 vWNor; varying vec2 vCityUv; varying float vModelY;
float cityRough, cityMetal, cityWet, cityReflK, cityFogK, cityGlass, cityTrans, citySpec; vec3 cityEmis, cityNormal, cityAlb;`)
      .replace("#include <color_fragment>", `#include <color_fragment>
{
  int t = int(vMat.x + 0.5);
  vec3 P = vWPos, V = normalize(cameraPosition - P);
  vec3 nW = normalize(vWNor); if (!gl_FrontFacing && ${cls === "S" || cls === "R" ? "true" : "false"}) nW = -nW;
  vec3 alb = vColor.rgb, emis = vec3(0.0);
  float rough = 0.8, metal = 0.0, wet = 0.0, reflK = 0.0, fogK = 1.0, aoK = 1.0, spec = 0.5, glassK = 0.0, transK = 0.0;
  ${SURFACE[cls]}
  // Rain darkens porous surfaces and makes them glossy.
  alb *= 1.0 - wet * 0.45 * (1.0 - glassK);
  rough = mix(rough, 0.06, wet * 0.9);
  cityRough = rough; cityMetal = metal; cityWet = wet; cityReflK = reflK; cityFogK = fogK; cityGlass = glassK; cityTrans = transK; citySpec = spec;
  cityEmis = emis; cityNormal = nW; cityAlb = alb;
  diffuseColor.rgb = alb;
}`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = cityRough;")
      .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = cityMetal;")
      // spec scales dielectric reflectance (0.5 = the usual 4 %; 1.0 brighter).
      .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\n{ float sk = mix(clamp(citySpec * 2.0, 0.0, 2.0), 1.0, cityMetal); material.specularColor *= sk; material.specularF90 = min(material.specularF90 * sk, 1.0); }")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = normalize((viewMatrix * vec4(cityNormal, 0.0)).xyz);")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance = cityEmis;")
      .replace("#include <opaque_fragment>", `
{
  vec3 P = vWPos, V = normalize(cameraPosition - P), N = cityNormal;
  float ndv = max(dot(N, V), 0.0);
  // Sodium pools under the street lamps (analytic, matches the lamp grid).
  streetLamps(P, N, V, mix(12.0, 220.0, 1.0 - cityRough));
  outgoingLight += cityAlb * LAMPC * lampD * 2.2 + LAMPC * lampS * (0.04 + cityWet * 0.5) * (1.0 - cityRough * 0.7);
  ${cls === "S" ? "outgoingLight += cityAlb * LAMPC * lampD * cityTrans * 0.8;" : ""}
  ${cls === "G" ? `
  // Planar reflection of the street (mirror pass), blurred by roughness.
  if (uReflOn > 0.5 && cityReflK > 0.0) {
    vec4 rc = uReflMat * vec4(P.x, 0.0, P.z, 1.0);
    vec2 ruv = rc.xy / rc.w + N.xz * (0.035 + cityRough * 0.05) * vec2(1.0, 1.0);
    float lod = cityRough * 6.0;
    // Vertical streaks, as rain-soaked asphalt stretches lights toward the viewer.
    vec3 refl = vec3(0.0); float wsum = 0.0;
    for (int k = -3; k <= 3; k++) {
      float o = float(k) * (0.006 + cityRough * 0.02), wk = exp(-float(k * k) * 0.22);
      refl += textureLod(uRefl, ruv + vec2(0.0, o), lod * 0.55).rgb * wk; wsum += wk;
    }
    refl /= wsum;
    float fr = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    float edge = smoothstep(0.0, 0.04, ruv.x) * smoothstep(1.0, 0.96, ruv.x) * smoothstep(0.0, 0.04, ruv.y) * smoothstep(1.0, 0.96, ruv.y);
    outgoingLight = mix(outgoingLight, refl, clamp(0.1 + 0.9 * fr, 0.0, 1.0) * cityWet * edge * (1.0 - cityRough * 0.6));
  }
  // Ego tail-light and headlight spill on the street.
  if (uEgo.w > 0.5) {
    vec2 d = P.xz - uEgo.xy, f = vec2(sin(uEgo.z), -cos(uEgo.z));
    float along = dot(d, f), across = abs(dot(d, vec2(-f.y, f.x)));
    float rear = max(0., -along - 2.);
    outgoingLight += vec3(1., .03, .01) * (0.25 + cityWet) * exp(-pow(across * 0.9, 2.0) - rear * 0.5) * smoothstep(1.6, 3.2, -along) * 0.35;
    outgoingLight += vec3(1.0, .88, .7) * exp(-across * across * 0.18 - pow(max(along - 9.0, 0.0) * 0.07, 2.0)) * smoothstep(2.5, 6.0, along) * 0.12 * (0.3 + uEnv.z);
  }` : ""}
  outgoingLight = mix(outgoingLight, haze(-V), fogAmount(P, cameraPosition) * cityFogK);
  outgoingLight *= uExpo;
}
#include <opaque_fragment>`);
  };
  return mat;
}

// ------------------------------------------------------- geometry -------
function interleaved(v, i, usage) {
  const g = new THREE.BufferGeometry();
  const buf = new THREE.InterleavedBuffer(v, STRIDE);
  if (usage) buf.setUsage(usage);
  g.setAttribute("position", new THREE.InterleavedBufferAttribute(buf, 3, 0));
  g.setAttribute("normal", new THREE.InterleavedBufferAttribute(buf, 3, 3));
  g.setAttribute("color", new THREE.InterleavedBufferAttribute(buf, 3, 6));
  g.setAttribute("aMat", new THREE.InterleavedBufferAttribute(buf, 4, 9));
  g.setAttribute("cuv", new THREE.InterleavedBufferAttribute(buf, 2, 13));
  const idx = new THREE.BufferAttribute(i, 1);
  if (usage) idx.setUsage(usage);
  g.setIndex(idx);
  return g;
}

// ------------------------------------------------------- renderer -------
function createCityBeauty(canvas, data) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, stencil: false, depth: true, powerPreference: "high-performance" });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const U = makeUniforms();
  const loader = new THREE.TextureLoader();
  const load = (src, srgb) => {
    const t = loader.load(src);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return t;
  };
  const tex = {
    tAsphaltA: { value: load(TEX.asphalt_02.albedo, true) }, tAsphaltD: { value: load(TEX.asphalt_02.detail) },
    tPaverA: { value: load(TEX.square_concrete_pavers.albedo, true) }, tPaverD: { value: load(TEX.square_concrete_pavers.detail) },
    tBrickA: { value: load(TEX.red_brick_03.albedo, true) }, tBrickD: { value: load(TEX.red_brick_03.detail) },
    tPlasterA: { value: load(TEX.white_plaster_rough_02.albedo, true) }, tPlasterD: { value: load(TEX.white_plaster_rough_02.detail) },
    tConcA: { value: load(TEX.concrete_wall_008.albedo, true) }
  };
  const MATS = {};
  for (const c of ["W", "C", "S", "R", "P", "A", "G"]) MATS[c] = cityMaterial(c, U, tex);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.3, 6000);

  // Sky dome (also the source of image-based light).
  const skyMat = new THREE.ShaderMaterial({ uniforms: Object.assign({ uEnvPass: { value: 0 } }, U), vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 48, 24), skyMat);
  sky.frustumCulled = false; sky.renderOrder = -1000;
  sky.onBeforeRender = (r, s, cam) => sky.position.setFromMatrixPosition(cam.matrixWorld);
  scene.add(sky);

  // Environment probe rendered from the same sky.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSkyMat = skyMat.clone(); envSkyMat.uniforms = Object.assign({}, U, { uEnvPass: { value: 1 } });
  const envSky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), envSkyMat);
  envScene.add(envSky);
  let envRT = null, envKey = "", envAt = 0;

  // Sun / moon.
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.06; sun.shadow.radius = 2;
  scene.add(sun); scene.add(sun.target);

  // Fog, street lamps, wind and exposure for materials that are not city
  // classes (trees, props).
  function atmosphere(mat, kind) {
    mat.customProgramCacheKey = () => (kind === "leaf" ? "atmo-leaf" : "atmo");   // one program per variant, not per material
    mat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, U);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float uTime; varying vec3 vAWPos, vAWNor;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
${kind === "leaf" ? `{
  vec2 ph = vec2(0.0);
#ifdef USE_INSTANCING
  ph = instanceMatrix[3].xz;
#endif
  float sway = max(position.y - 2.0, 0.0) * 0.022;
  transformed.x += sin(uTime * 1.3 + ph.x * 0.31 + position.y * 0.6) * sway;
  transformed.z += cos(uTime * 1.1 + ph.y * 0.27 + position.x * 0.8) * sway * 0.7;
  transformed += normal * sin(uTime * 3.1 + dot(position, vec3(3.1, 1.7, 2.3))) * 0.025;
}` : ""}`)
        .replace("#include <fog_vertex>", `#include <fog_vertex>
{ vec4 aw = vec4(transformed, 1.0); vec3 an = objectNormal;
#ifdef USE_INSTANCING
  aw = instanceMatrix * aw; an = mat3(instanceMatrix) * an;
#endif
  aw = modelMatrix * aw; vAWPos = aw.xyz; vAWNor = normalize(mat3(modelMatrix) * an); }`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\n" + COMMON + "\nvarying vec3 vAWPos, vAWNor;")
        .replace("#include <opaque_fragment>", `{
  vec3 P = vAWPos, V = normalize(cameraPosition - P), N = normalize(vAWNor);
  streetLamps(P, N, V, 8.0);
  outgoingLight += diffuseColor.rgb * LAMPC * lampD * 2.2;
  ${kind === "leaf" ? `float back = pow(max(dot(-V, uSun), 0.0), 3.0);
  outgoingLight += diffuseColor.rgb * vec3(1.0, 0.9, 0.5) * uSunC * back * 0.35;
  outgoingLight += diffuseColor.rgb * LAMPC * lampD * 0.9 * smoothstep(0.3, -0.6, N.y);` : ""}
  outgoingLight = mix(outgoingLight, haze(-V), fogAmount(P, cameraPosition));
  outgoingLight *= uExpo;
}
#include <opaque_fragment>`);
    };
  }

  // Drop the classic trees (material w = -7); real ones replace them below.
  {
    const A = data.all, I = data.allIdx, keep = new Uint32Array(I.length);
    let o = 0;
    data.chunks = data.chunks.map(c => Object.assign({}, c));   // never touch the classic renderer's chunks
    for (const c of data.chunks) {
      const first = o;
      for (let k = c.first; k < c.first + c.count; k += 3) {
        const a = I[k], b = I[k + 1], d = I[k + 2];
        if (A[a * STRIDE + 12] === -7 && A[b * STRIDE + 12] === -7 && A[d * STRIDE + 12] === -7) continue;
        keep[o++] = a; keep[o++] = b; keep[o++] = d;
      }
      c.first = first; c.count = o - first;
    }
    data.allIdx = keep.subarray(0, o);
  }
  const trees = data.trees && data.trees.length ? buildTrees(scene, data.trees, atmosphere) : null;
  buildRooftops();
  buildCornices();
  const street = buildStreetFurniture(scene, data, atmosphere);
  const clutter = buildClutter(scene, data, atmosphere);
  const tiles = tileInstanced(scene, 300);
  // City-wide instanced meshes have one bounding sphere, so neither the camera
  // nor the shadow pass could ever cull them. Split them into map tiles.
  function tileInstanced(root, size) {
    const list = [], out = []; root.traverse(o => { if (o.isInstancedMesh && o.count > 48) list.push(o); });
    const m = new THREE.Matrix4(), c = new THREE.Color();
    for (const im of list) {
      const buckets = new Map();
      for (let i = 0; i < im.count; i++) {
        im.getMatrixAt(i, m);
        const k = Math.floor(m.elements[12] / size) + "," + Math.floor(m.elements[14] / size);
        if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(i);
      }
      if (buckets.size < 2) continue;
      const reach = im.material.alphaTest ? 420 : 300;   // trees read from further away
      for (const [key, ids] of buckets) {
        const t = new THREE.InstancedMesh(im.geometry, im.material, ids.length);
        ids.forEach((i, j) => { im.getMatrixAt(i, m); t.setMatrixAt(j, m); if (im.instanceColor) { im.getColorAt(i, c); t.setColorAt(j, c); } });
        t.castShadow = im.castShadow; t.receiveShadow = im.receiveShadow; t.customDepthMaterial = im.customDepthMaterial;
        t.computeBoundingSphere(); im.parent.add(t);
        const [tx, tz] = key.split(",").map(Number);
        out.push({ mesh: t, x: (tx + 0.5) * size, z: (tz + 0.5) * size, reach });
      }
      im.parent.remove(im);
    }
    return out;
  }
  // Stone cornices and parapet caps along the top edge of every masonry wall
  // (one instance per wall quad, found from its upper triangle).
  function buildCornices() {
    const A = data.all, I = data.allIdx, list = [];
    for (const c of data.chunks) {
      if (c.cls !== "W") continue;
      for (let k = c.first; k < c.first + c.count; k += 3) {
        const ids = [I[k], I[k + 1], I[k + 2]].map(i => i * STRIDE);
        if (Math.abs(A[ids[0] + 4]) > 0.1) continue;                 // vertical walls only
        const ys = ids.map(i => A[i + 1]), top = Math.max(...ys);
        const tops = ids.filter(i => Math.abs(A[i + 1] - top) < 0.01);
        if (tops.length !== 2 || top < 4) continue;
        const bot = Math.min(...ys);
        if (top - bot < 2.5) continue;
        const [p, q] = tops;
        const L = Math.hypot(A[q] - A[p], A[q + 2] - A[p + 2]);
        if (L < 1.5) continue;
        list.push([(A[p] + A[q]) / 2, top, (A[p + 2] + A[q + 2]) / 2, Math.atan2(A[q + 2] - A[p + 2], A[q] - A[p]), L, A[p + 3], A[p + 5], A[p + 6], A[p + 7], A[p + 8]]);
      }
    }
    if (!list.length) return;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
    atmosphere(mat, "cornice");
    // Profile: a projecting cap, a frieze band and a dentil course, in one mesh
    // extruded along x (unit length), wall face at z = 0, outward +z.
    const parts = [
      new THREE.BoxGeometry(1, 0.22, 0.62).translate(0, -0.11, 0.31 - 0.02),
      new THREE.BoxGeometry(1, 0.3, 0.38).translate(0, -0.37, 0.19 - 0.02),
      new THREE.BoxGeometry(1, 0.12, 0.5).translate(0, -0.58, 0.25 - 0.02),
      new THREE.BoxGeometry(1, 0.5, 0.3).translate(0, 0.25, 0.0)   // parapet above the roof line
    ];
    const merged = mergeBoxes(parts);
    const im = new THREE.InstancedMesh(merged, mat, list.length);
    const m4 = new THREE.Matrix4(), qv = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), col = new THREE.Color();
    list.forEach(([x, y, z, ang, L, nx, nz, r, g, b], j) => {
      // Local +z must point along the wall normal; local x along the edge.
      const yaw = Math.atan2(nx, nz);
      qv.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      sv.set(L + 0.6, 1, 1); pv.set(x, y, z);
      m4.compose(pv, qv, sv); im.setMatrixAt(j, m4);
      col.setRGB(r, g, b, THREE.LinearSRGBColorSpace).multiplyScalar(1.15);
      im.setColorAt(j, col);
    });
    im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im);
  }
  function mergeBoxes(geos) {
    const pos = [], nor = [], idx = []; let base = 0;
    for (const g of geos) {
      const gi = g.index ? g.index.array : null, gp = g.attributes.position.array, gn = g.attributes.normal.array;
      for (let i = 0; i < gp.length; i++) { pos.push(gp[i]); nor.push(gn[i]); }
      if (gi) for (const i of gi) idx.push(base + i);
      base += gp.length / 3;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); out.setIndex(idx);
    return out;
  }
  // Rooftop equipment on flat roofs: AC units, water tanks, vents.
  function buildRooftops() {
    const A = data.all, I = data.allIdx, spots = { ac: [], tank: [], vent: [] };
    let seed = 99173; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const c of data.chunks) {
      if (c.cls !== "W" && c.cls !== "C") continue;
      for (let k = c.first; k < c.first + c.count; k += 3) {
        const a = I[k] * STRIDE, b = I[k + 1] * STRIDE, d = I[k + 2] * STRIDE;
        if (A[a + 4] < 0.95 || A[a + 1] < 7 || Math.abs(A[a + 1] - A[b + 1]) > 0.01 || Math.abs(A[a + 1] - A[d + 1]) > 0.01) continue;
        const ux = A[b] - A[a], uz = A[b + 2] - A[a + 2], vx = A[d] - A[a], vz = A[d + 2] - A[a + 2];
        const area = Math.abs(ux * vz - uz * vx) / 2;
        if (area < 35) continue;
        let n = Math.floor(area / 70) + (r() < 0.6 ? 1 : 0);
        n = Math.min(n, 6);
        for (let i = 0; i < n; i++) {
          let p = r(), q = r(); if (p + q > 1) { p = 1 - p; q = 1 - q; }
          const cx = (A[a] + A[b] + A[d]) / 3, cz = (A[a + 2] + A[b + 2] + A[d + 2]) / 3;
          const x = A[a] + ux * p + vx * q, z = A[a + 2] + uz * p + vz * q;
          const px = cx + (x - cx) * 0.7, pz = cz + (z - cz) * 0.7, y = A[a + 1];
          const kind = r(), rot = Math.floor(r() * 4) * Math.PI / 2;
          (kind < 0.55 ? spots.ac : kind < 0.75 && area > 80 ? spots.tank : spots.vent).push([px, y, pz, rot, 0.8 + r() * 0.5]);
        }
      }
    }
    const srgb = h => new THREE.Color().setHex(h, THREE.SRGBColorSpace);
    const metal = new THREE.MeshStandardMaterial({ color: srgb(0x9aa0a4), roughness: 0.45, metalness: 0.7 });
    const wood = new THREE.MeshStandardMaterial({ color: srgb(0x5a4030), roughness: 0.85 });
    const dark = new THREE.MeshStandardMaterial({ color: srgb(0x2a2c30), roughness: 0.6, metalness: 0.4 });
    atmosphere(metal, "roof-metal"); atmosphere(wood, "roof-wood"); atmosphere(dark, "roof-dark");
    const roofMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.45 });
    atmosphere(roofMat, "roof");
    const parts = {
      ac: [[new THREE.BoxGeometry(1.7, 1.1, 1.2).translate(0, 0.55, 0), metal], [new THREE.CylinderGeometry(0.42, 0.42, 0.06, 8).translate(0, 1.12, 0), dark]],
      tank: [[new THREE.CylinderGeometry(1.25, 1.25, 2.2, 10).translate(0, 3.0, 0), wood], [new THREE.ConeGeometry(1.35, 0.8, 10).translate(0, 4.5, 0), dark],
        ...[[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]].map(([x, z]) => [new THREE.BoxGeometry(0.14, 1.9, 0.14).translate(x, 0.95, z), dark])],
      vent: [[new THREE.CylinderGeometry(0.22, 0.22, 1.4, 6).translate(0, 0.7, 0), metal], [new THREE.CylinderGeometry(0.36, 0.3, 0.2, 6).translate(0, 1.45, 0), dark],
        [new THREE.BoxGeometry(0.9, 0.5, 0.9).translate(1.2, 0.25, 0.4), metal]]
    };
    const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (const [kind, list] of Object.entries(spots)) {
      if (!list.length) continue;
      // One draw per kind: merge its parts with per-vertex colour.
      const geos = parts[kind].map(([geo, mat]) => {
        const g = (geo.index ? geo.toNonIndexed() : geo.clone()); g.deleteAttribute("uv");
        const c = mat.color, n = g.attributes.position.count, col = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
        g.setAttribute("color", new THREE.BufferAttribute(col, 3)); return g;
      });
      for (const [geo, mat] of [[mergeGeometries(geos), roofMat]]) {
        const im = new THREE.InstancedMesh(geo, mat, list.length);
        list.forEach(([x, y, z, rot, s], j) => { qq.setFromAxisAngle(up, rot); sv.set(s, s, s); pv.set(x, y, z); m4.compose(pv, qq, sv); im.setMatrixAt(j, m4); });
        im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im);
      }
    }
  }

  // Static city: one shared buffer. Classic chunks are regrouped into 240 m
  // super-chunks per class (one draw each) by rewriting the index order.
  const SUP = 240, groups = new Map();
  for (const c of data.chunks) {
    if (!c.count) continue;
    const k = c.cls + "|" + (c.detail ? 1 : 0) + "|" + Math.floor(c.c[0] / SUP) + "|" + Math.floor(c.c[1] / SUP);
    if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c);
  }
  let total = 0; for (const l of groups.values()) for (const c of l) total += c.count;
  const superIdx = new Uint32Array(total), supers = []; let off = 0;
  for (const list of groups.values()) {
    const first = off, mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; let reach = 0;
    for (const c of list) {
      superIdx.set(data.allIdx.subarray(c.first, c.first + c.count), off); off += c.count;
      for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], c.min[i]); mx[i] = Math.max(mx[i], c.max[i]); }
      reach = Math.max(reach, c.reach);
    }
    supers.push({ first, count: off - first, min: mn, max: mx, cls: list[0].cls, detail: list[0].detail, reach: reach + SUP * 0.6, c: [(mn[0] + mx[0]) / 2, (mn[2] + mx[2]) / 2] });
  }
  const statGeoBase = interleaved(data.all, superIdx);
  const chunkMeshes = [];
  for (const c of supers) {
    if (!c.count) continue;
    const g = new THREE.BufferGeometry();
    for (const k of ["position", "normal", "color", "aMat", "cuv"]) g.setAttribute(k, statGeoBase.getAttribute(k));
    g.setIndex(statGeoBase.index);
    g.setDrawRange(c.first, c.count);
    const mn = new THREE.Vector3(...c.min), mx = new THREE.Vector3(...c.max);
    g.boundingBox = new THREE.Box3(mn, mx);
    g.boundingSphere = new THREE.Sphere(mn.clone().add(mx).multiplyScalar(0.5), mn.distanceTo(mx) / 2 + 0.5);
    const m = new THREE.Mesh(g, MATS[c.cls]);
    m.castShadow = c.cls !== "A"; m.receiveShadow = true;
    m.matrixAutoUpdate = false; m.userData.chunk = c;
    scene.add(m); chunkMeshes.push(m);
  }

  // Mesh sets (cars, truck, ego, wheel, ground) as pooled instances.
  const setGeo = {};
  for (const [id, list] of Object.entries(data.sets)) setGeo[id] = list.map(p => {
    const g = interleaved(p.v, p.i); g.computeBoundingSphere(); g.computeBoundingBox();
    return { g, cls: p.cls };
  });
  const pools = {};
  let lastFrameS = 0;
  // Hand-built replacements for classic mesh sets (same frame and footprint).
  const overrides = { truck: mergeByMaterial(buildTruck(atmosphere)) };
  function take(id) {
    const P = pools[id] || (pools[id] = { list: [], used: 0 });
    if (P.used >= P.list.length) {
      const grp = new THREE.Group(); grp.matrixAutoUpdate = false;
      if (overrides[id]) grp.add(overrides[id].clone());
      else for (const { g, cls } of setGeo[id]) {
        const m = new THREE.Mesh(g, MATS[cls]); m.castShadow = cls !== "A" && id !== "ground"; m.receiveShadow = true;
        m.matrixAutoUpdate = false; grp.add(m);
      }
      scene.add(grp); P.list.push(grp);
    }
    const grp = P.list[P.used++]; grp.visible = true; return grp;
  }
  // Parked cars at the positions the classic city used for its proxies.
  const parkedGroup = new THREE.Group(); scene.add(parkedGroup);
  const parkedByPos = new Map();   // "x,z" at build time -> { grp, yaw }
  function parkedMatrix(grp, x, z, yaw) {
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    grp.matrix.fromArray([-ca, 0, -sa, 0, 0, 1, 0, 0, sa, 0, -ca, 0, x, 0, z, 1]); grp.matrixWorldNeedsUpdate = true;
  }
  function placeParked() {
    parkedGroup.clear(); parkedByPos.clear();
    if (data.parked) for (let i = 0; i < data.parked.length; i += 4) {
      const [x, z, yaw, k] = data.parked.slice(i, i + 4), id = "carHi" + (k % 6);
      if (!setGeo[id]) continue;
      const grp = new THREE.Group(); grp.matrixAutoUpdate = false;
      if (overrides[id]) grp.add(overrides[id].clone());
      else for (const { g, cls } of setGeo[id]) { const m = new THREE.Mesh(g, MATS[cls]); m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; grp.add(m); }
      parkedMatrix(grp, x, z, yaw);
      parkedByPos.set(x.toFixed(1) + "," + z.toFixed(1), { grp, yaw });
      parkedGroup.add(grp);
    }
  }
  placeParked();

  // Textured car models (Sketchfab, slowpoly / aeroux, CC BY 4.0), processed in
  // Blender to the classic frame: front +z, ground at y = 0. The classic model
  // matrix mirrors x, so each template flips x back to keep badges readable.
  {
    const loader = new GLTFLoader(), templates = [];
    let left = CARS.length;
    CARS.forEach(([name, b64], i) => {
      const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
      loader.parse(bin, "", gltf => {
        const root = new THREE.Group(), car = gltf.scene;
        car.scale.x = -1; root.add(car);
        const shared = new Map();   // one material per source material, so parts merge
        car.traverse(o => {
          if (!o.isMesh) return;
          o.castShadow = o.receiveShadow = true;
          if (!shared.has(o.material)) {
            const pm = new THREE.MeshPhysicalMaterial({ map: o.material.map, roughness: 0.42, metalness: 0.15, clearcoat: 0.6, clearcoatRoughness: 0.12 });
            atmosphere(pm, "car-" + name); shared.set(o.material, pm);
          }
          o.material = shared.get(o.material);
        });
        const merged = mergeByMaterial(root);
        templates[i] = splitWheels(merged) || merged;
        if (--left === 0) carsReady();
      }, e => { console.warn("RoadLens: car model failed", name, e); if (--left === 0) carsReady(); });
    });
    function carsReady() {
      const ok = templates.filter(Boolean);
      if (!ok.length) return;
      for (let k = 0; k < 6; k++) overrides["carHi" + k] = overrides["carLow" + k] = ok[k % ok.length];
      overrides.carMesh = ok[0];
      for (const id of Object.keys(pools)) if (/^car(Hi|Low|Mesh)/.test(id)) { for (const g of pools[id].list) scene.remove(g); delete pools[id]; }
      placeParked();
    }
  }
  let heroDone = false;
  setTimeout(() => { heroDone = true; }, 6000);
  // Hero car: 2021 Tesla Model Y (tonielpro520, Sketchfab, CC BY 4.0),
  // decimated in Blender,
  // with a rebuilt roof sensor. Loaded from city-hero.js after start-up.
  {
    const tag = document.createElement("script");
    tag.onerror = () => { heroDone = true; };
    tag.src = "city-hero.js"; tag.async = true;
    tag.onload = () => {
      const b64 = window.__roadlensHero; if (!b64) return;
      const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
      new GLTFLoader().parse(bin, "", gltf => {
        const root = new THREE.Group(), car = gltf.scene;
        car.scale.x = -1; root.add(car);
        car.traverse(o => {
          if (!o.isMesh) return;
          o.castShadow = o.receiveShadow = true;
          const src = o.material, c = src.color, n = (src.name || "").toLowerCase();
          const glass = src.transparent || src.opacity < 0.9 || /vidro/.test(n);
          const paint = /pintura/.test(n), red = c.r > 0.25 && c.g < 0.05;
          const pm = new THREE.MeshPhysicalMaterial({
            map: src.map, color: glass ? new THREE.Color(0x05080b) : c.clone(),
            roughness: paint ? 0.28 : glass ? 0.04 : Math.max(0.25, src.roughness ?? 0.5),
            metalness: paint ? 0.05 : Math.min(src.metalness ?? 0, 0.9),
            clearcoat: paint || glass ? 1 : 0.2, clearcoatRoughness: 0.05,
            transparent: glass, opacity: glass ? 0.82 : 1, side: glass ? THREE.DoubleSide : THREE.FrontSide
          });
          if (red) { pm.emissive = new THREE.Color(1, 0.02, 0.01); pm.emissiveIntensity = 0.6; }
          if (glass) o.castShadow = false;
          atmosphere(pm, glass ? "car-hero-glass" : "car-hero"); o.material = pm;
        });
        root.updateMatrixWorld(true);
        const merged = mergeByMaterial(root); root.clear(); for (const c of [...merged.children]) root.add(c);
        const box = new THREE.Box3().setFromObject(root);
        const sensor = buildSensor(box);
        if (!splitWheels(root, { extra: [sensor] })) root.add(sensor);
        overrides.ego = root; heroDone = true;
        if (pools.ego) { for (const g of pools.ego.list) scene.remove(g); delete pools.ego; }
      }, e => { heroDone = true; console.warn("RoadLens: hero car failed", e); });
    };
    document.head.appendChild(tag);
  }
  // Collapse a loaded model into one mesh per material (fewer draw calls).
  function mergeByMaterial(root) {
    root.updateMatrixWorld(true);
    const byMat = new Map();
    root.traverse(o => {
      if (!o.isMesh) return;
      const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
      if (o.matrixWorld.determinant() < 0) { const idx = g.index; if (idx) { const a = idx.array; for (let i = 0; i < a.length; i += 3) { const t = a[i]; a[i] = a[i + 2]; a[i + 2] = t; } } }
      for (const k of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!byMat.has(o.material)) byMat.set(o.material, { geos: [], shadow: o.castShadow });
      byMat.get(o.material).geos.push(g.index ? g : g);
    });
    const out = new THREE.Group();
    for (const [mat, { geos, shadow }] of byMat) {
      const ok = geos.every(g => !!g.index) || geos.every(g => !g.index) ? geos : geos.map(g => g.index ? g.toNonIndexed() : g);
      const merged = mergeGeometries(ok);
      if (!merged) continue;
      const m = new THREE.Mesh(merged, mat); m.castShadow = shadow; m.receiveShadow = true; out.add(m);
    }
    return out;
  }
  function buildSensor(box) {
    // Roof rack, smoked lidar drum with a blue band and a ceramic cap, plus
    // corner sensor pods; same layout as the classic observation car.
    const g = new THREE.Group(), y0 = box.max.y - 0.04, z0 = (box.min.z + box.max.z) / 2 - 0.25;
    const paint = new THREE.MeshPhysicalMaterial({ color: 0xe8eeec, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
    const smoke = new THREE.MeshPhysicalMaterial({ color: 0x0a141b, roughness: 0.08, metalness: 0.2, clearcoat: 1 });
    const rack = new THREE.MeshStandardMaterial({ color: 0x1a2630, roughness: 0.55, metalness: 0.6 });
    const teal = new THREE.MeshStandardMaterial({ color: 0x0b1a3d, emissive: 0x3b7bff, emissiveIntensity: 2.2 });
    for (const [m, k] of [[paint, "paint"], [smoke, "smoke"], [rack, "rack"], [teal, "teal"]]) atmosphere(m, "sensor-" + k);
    const add = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; g.add(o); return o; };
    add(new RoundedBoxGeometry(1.0, 0.05, 0.9, 2, 0.02), rack, 0, y0 + 0.025, z0);
    add(new THREE.CylinderGeometry(0.36, 0.38, 0.06, 48), paint, 0, y0 + 0.08, z0);
    add(new THREE.CylinderGeometry(0.31, 0.31, 0.15, 48), smoke, 0, y0 + 0.185, z0);
    add(new THREE.CylinderGeometry(0.314, 0.314, 0.016, 48), teal, 0, y0 + 0.2, z0);
    add(new THREE.CylinderGeometry(0.29, 0.315, 0.045, 48), paint, 0, y0 + 0.282, z0);
    for (const sx of [-1, 1]) {
      add(new RoundedBoxGeometry(0.09, 0.14, 0.12, 2, 0.03), smoke, sx * (box.max.x - 0.02), box.min.y + 0.95, box.max.z - 1.2);
    }
    return g;
  }
  const ground = take("ground"); pools.ground.used = 0; ground.userData.fixed = true;
  const wheelGrp = take("wheel"); pools.wheel.used = 0; wheelGrp.userData.fixed = true;

  // Dynamic geometry from city-world.js (walkers, gondolas).
  function dynMesh(cls) {
    const m = new THREE.Mesh(new THREE.BufferGeometry(), MATS[cls]);
    m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true; m.matrixAutoUpdate = false;
    m.userData.cap = 0; scene.add(m); return m;
  }
  const walkersMesh = dynMesh("S"), gondolaMesh = dynMesh("R");

  // Pedestrians: scanned Renderpeople characters (CC BY 4.0) sharing one walk
  // cycle, loaded from city-people.js after start-up. Each walker gets a pooled
  // skinned clone whose clip time follows the classic gait phase.
  const people = { templates: [], pool: [], used: 0, ready: false };
  {
    const tag = document.createElement("script");
    tag.src = "city-people.js"; tag.async = true;
    tag.onload = () => {
      const list = window.__roadlensPeople || []; let left = list.length;
      const loader = new GLTFLoader();
      list.forEach(([name, b64], i) => {
        const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
        loader.parse(bin, "", gltf => {
          gltf.scene.traverse(o => {
            if (!o.isMesh) return;
            o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
            const mm = new THREE.MeshStandardMaterial({ map: o.material.map, roughness: 0.82, metalness: 0 });
            atmosphere(mm, "person"); o.material = mm;
          });
          people.templates[i] = { scene: gltf.scene, clip: gltf.animations[0] };
          if (--left === 0) people.ready = people.templates.some(Boolean);
        }, e => { console.warn("RoadLens: person failed", name, e); if (--left === 0) people.ready = people.templates.some(Boolean); });
      });
    };
    document.head.appendChild(tag);
  }
  const umbrellaGeo = new THREE.ConeGeometry(0.55, 0.28, 12, 1, true).translate(0, 2.05, 0);
  const umbrellaMat = new THREE.MeshStandardMaterial({ color: 0x14181d, roughness: 0.45, side: THREE.DoubleSide });
  atmosphere(umbrellaMat, "umbrella");
  function takePerson(k) {
    const T = people.templates.filter(Boolean), t = T[k % T.length];
    let slot = people.pool.find(p => !p.busy && p.k === k % T.length);
    if (!slot) {
      const obj = SkeletonUtils.clone(t.scene), mixer = new THREE.AnimationMixer(obj), action = mixer.clipAction(t.clip);
      action.play();
      const root = new THREE.Group(); root.add(obj);
      const umb = new THREE.Mesh(umbrellaGeo, umbrellaMat); umb.castShadow = true; root.add(umb);
      scene.add(root);
      slot = { k: k % T.length, root, mixer, action, dur: t.clip.duration, umb, busy: false };
      people.pool.push(slot);
    }
    slot.busy = true; slot.root.visible = true; return slot;
  }
  const gait = new Map();
  function updatePeople(f) {
    if (gait.size > 3000) gait.clear();
    for (const p of people.pool) p.busy = false;
    let list = f.people || [];
    if (debug.demoPeople && f.ego) {
      // Debug: line people up across the road ahead of the car.
      const fx = Math.sin(f.ego.yaw), fz = -Math.cos(f.ego.yaw), rx = Math.cos(f.ego.yaw), rz = Math.sin(f.ego.yaw);
      list = Array.from({ length: 8 }, (_, i) => ({ x: f.ego.x + fx * (9 + (i % 2) * 2) + rx * (i - 3.5) * 1.3, y: 0, z: f.ego.z + fz * (9 + (i % 2) * 2) + rz * (i - 3.5) * 1.3,
        yaw: f.ego.yaw + (i % 3 === 0 ? Math.PI : i % 3 === 1 ? Math.PI / 2 : 0), stride: f.time * 5 + i, walking: true, kind: i === 6 ? "child" : "adult", h: i / 8 + 0.01 }));
    }
    const eye = f.eye;
    const sorted = list.length > 70 ? list.slice().sort((a, b) => Math.hypot(a.x - eye[0], a.z - eye[2]) - Math.hypot(b.x - eye[0], b.z - eye[2])).slice(0, 70) : list;
    for (const w of sorted) {
      const h = w.h % 1, kind = w.kind;
      const k = kind === "child" ? 2 + Math.floor(h * 2) : Math.floor(h * 4);
      const p = takePerson(k);
      const sc = kind === "child" ? 0.62 + ((h * 13) % 1) * 0.08 : 0.94 + ((h * 13) % 1) * 0.12;
      p.root.position.set(w.x, w.y, w.z);
      p.root.rotation.set(kind === "elder" ? 0 : 0, Math.PI - w.yaw, 0);
      p.root.scale.setScalar(sc);
      // Advance the gait by distance walked: about 1.5 m per gait cycle at
      // adult height. The clip holds two gait cycles.
      let g = gait.get(w.h);
      if (!g) { g = { x: w.x, z: w.z, p: (w.h * 7) % 2 }; gait.set(w.h, g); }
      const moved = Math.hypot(w.x - g.x, w.z - g.z);
      if (moved < 3) g.p += moved / (1.5 * sc);
      g.x = w.x; g.z = w.z;
      const phase = w.walking || moved > 0.004 ? ((g.p % 2) + 2) % 2 / 2 : 0.24;
      p.mixer.setTime(phase * p.dur);
      p.umb.visible = !!f.rain && kind !== "child" && kind !== "jogger" && ((h * 57) % 1) < 0.75;
    }
    for (const p of people.pool) if (!p.busy) p.root.visible = false;
  }
  function updateDyn(m, pair) {
    if (!pair) { m.visible = false; return; }
    const [v, i] = pair;
    m.visible = true;
    if (m.userData.cap < v.length || m.userData.icap < i.length) {
      m.geometry.dispose();
      const cv = new Float32Array(Math.ceil(v.length * 1.5 / STRIDE) * STRIDE), ci = new Uint32Array(Math.ceil(i.length * 1.5));
      m.geometry = interleaved(cv, ci, THREE.DynamicDrawUsage);
      m.userData.cap = cv.length; m.userData.icap = ci.length;
    }
    const g = m.geometry, buf = g.getAttribute("position").data;
    buf.array.set(v); buf.needsUpdate = true; buf.clearUpdateRanges?.(); buf.addUpdateRange?.(0, v.length);
    g.index.array.set(i); g.index.needsUpdate = true; g.index.clearUpdateRanges?.(); g.index.addUpdateRange?.(0, i.length);
    g.setDrawRange(0, i.length);
  }

  // Planar reflection for wet streets (half resolution, mipmapped).
  const reflRT = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true });
  const mirrorCam = new THREE.PerspectiveCamera();
  const clipY = [new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.02)];
  const texBias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  U.uRefl.value = reflRT.texture;

  // Post: AO, bloom, filmic tone mapping, vignette, grain, SMAA.
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
  composer.addPass(new RenderPass(scene, camera));
  const ao = new N8AOPostPass(scene, camera, 2, 2);
  ao.configuration.aoRadius = 3.0; ao.configuration.distanceFalloff = 1.2; ao.configuration.intensity = 2.6;
  ao.configuration.halfRes = true; ao.configuration.depthAwareUpsampling = true; ao.configuration.gammaCorrection = false;
  ao.setQualityMode("Performance");
  composer.addPass(ao);
  const bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 0.75, luminanceSmoothing: 0.25, intensity: 1.0, radius: 0.72 });
  const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
  const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.52 });
  const grain = new NoiseEffect({ blendFunction: BlendFunction.SOFT_LIGHT, premultiply: false });
  grain.blendMode.opacity.value = 0.06;
  // A light grade after tone mapping: ACES flattens saturated daylight.
  const sat = new HueSaturationEffect({ saturation: 0.0 }), con = new BrightnessContrastEffect({ contrast: 0.0 });
  composer.addPass(new EffectPass(camera, bloom, tone, sat, con, vignette, grain));
  composer.addPass(new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.MEDIUM })));

  let W = 0, H = 0, shown = true, lastShadow = new THREE.Vector3(1e9, 0, 0), shadowTick = 0;
  function resize(scale) {
    const w = Math.max(1, canvas.clientWidth || 2), h = Math.max(1, canvas.clientHeight || 2);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const cap = Math.sqrt(2.0e6 / (w * h * dpr * dpr));   // lighting and post cost scale with pixels
    const k = dpr * Math.min(1, cap) * (scale || 1);
    const w2 = Math.max(2, Math.round(w * k)), h2 = Math.max(2, Math.round(h * k));
    if (w2 !== W || h2 !== H) {
      W = w2; H = h2; debug.resizes = (debug.resizes || 0) + 1;
      renderer.setPixelRatio(1); renderer.setSize(W, H, false); composer.setSize(W, H, false);
      reflRT.setSize(Math.max(2, W >> 1), Math.max(2, H >> 1));
    }
  }

  const tmpM = new THREE.Matrix4(), tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();
  function setEnv(env, weather, time) {
    U.uSun.value.fromArray(env.light); U.uSunDir.value.fromArray(env.sunDir);
    U.uSunC.value.fromArray(env.sunC); U.uSkyZen.value.fromArray(env.zen); U.uSkyHor.value.fromArray(env.hor);
    U.uSkyGlow.value.fromArray(env.glow); U.uAmbTop.value.fromArray(env.ambTop); U.uAmbBot.value.fromArray(env.ambBot);
    U.uAmbSide.value.fromArray(env.ambSide);
    U.uEnv.value.set(env.skyBlend, env.exposure, env.lamps, env.windows);
    U.uWeather.value.fromArray(weather);
    U.uTime.value = time;
    U.uExpo.value = env.exposure * 1.15;
    // Bloom catches lamps, signals and glints; in daylight sunlit paint is
    // already above the night threshold, so raise it and soften the spread.
    const day = env.skyBlend * (1 - 0.6 * Math.max(weather[0], weather[1]));
    bloom.luminanceMaterial.threshold = 0.75 + 2.4 * day;
    bloom.intensity = 1.0 - 0.45 * day;
    sat.saturation = 0.1 * day; con.contrast = 0.07 * day;
    // Direct light in physical units: three divides diffuse by pi.
    const sc = env.sunC, mag = Math.max(sc[0], sc[1], sc[2], 1e-4);
    sun.color.setRGB(sc[0] / mag, sc[1] / mag, sc[2] / mag, THREE.LinearSRGBColorSpace);
    sun.intensity = mag * Math.PI * 1.25;
    // Sky probe: refreshed when the hour or weather moves visibly.
    // Refresh at most every 3 s into one reused target: each pass costs a frame.
    const key = [Math.round(env.hour * 4), weather[0].toFixed(1), weather[1].toFixed(1)].join("|");
    const nowMs = performance.now();
    if (key !== envKey && (!envRT || nowMs - envAt > 3000)) {
      envKey = key; envAt = nowMs;
      envRT = pmrem.fromScene(envScene, 0, 0.1, 500, envRT ? { size: 128, renderTarget: envRT } : { size: 128 });
      scene.environment = envRT.texture;
      // City light bounce at night keeps facades from going pitch black.
      scene.environmentIntensity = 0.8 + (1.0 - env.skyBlend) * 1.7;
    }
  }

  function placeCamera(f) {
    camera.near = f.near || 0.3; camera.far = 6000;
    camera.projectionMatrix.fromArray(f.proj);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    tmpM.fromArray(f.view).invert();
    tmpM.decompose(camera.position, camera.quaternion, camera.scale);
    camera.updateMatrixWorld(true);
  }

  function updateShadow(f) {
    // Follow the point the camera looks at, snapped to shadow texels.
    const eye = f.eye, look = f.look;
    const fwd = tmpV.set(look[0] - eye[0], 0, look[2] - eye[2]);
    const fl = fwd.length() || 1; fwd.multiplyScalar(1 / fl);
    const R = THREE.MathUtils.clamp(40 + eye[1] * 1.4, 45, 200);
    const cx = eye[0] + fwd.x * R * 0.6, cz = eye[2] + fwd.z * R * 0.6;
    const texel = (2 * R) / 2048;
    const L = U.uSun.value;
    const tx = Math.round(cx / texel) * texel, tz = Math.round(cz / texel) * texel;
    sun.target.position.set(tx, 0, tz);
    sun.position.set(tx + L.x * 600, L.y * 600, tz + L.z * 600);
    const sc = sun.shadow.camera;
    if (sc.right !== R) { sc.left = -R; sc.right = R; sc.top = R; sc.bottom = -R; sc.near = 50; sc.far = 1400; sc.updateProjectionMatrix(); }
    sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
    // Re-render shadows when the view or light has moved enough.
    tmpV2.set(tx, L.x * 1000 + L.y * 100, tz);
    shadowTick++;
    if (debug.shadow && (tmpV2.distanceTo(lastShadow) > 0.01 || shadowTick % 2 === 0)) { renderer.shadowMap.needsUpdate = true; lastShadow.copy(tmpV2); }
  }

  const debug = { refl: true, ao: true, shadow: true, scale: 1, people: true, get dyn() { return dyn.k; } };
  window.__roadlensBeauty = { debug, uniforms: U, composer, ao, renderer, scene, clutter, get people() { return people; } };
  let mirrorTick = 0, reflFresh = false;
  function renderMirror(f) {
    // Reflections only matter on wet streets; in rain refresh them every other
    // frame (the texture keeps the matrix it was rendered with).
    if (!debug.refl || U.uWeather.value.x < 0.12) { U.uReflOn.value = 0; return; }
    mirrorTick++;
    if (mirrorTick % 2 === 0 && reflFresh) { U.uReflOn.value = 1; return; }
    reflFresh = true;
    // Mirror the camera about the street plane (y = 0).
    const p = camera.position;
    mirrorCam.position.set(p.x, -p.y, p.z);
    const fwd = tmpV.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const target = tmpV2.set(p.x + fwd.x, -(p.y + fwd.y), p.z + fwd.z);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion); up.y = -up.y;
    mirrorCam.up.copy(up);
    mirrorCam.lookAt(target);
    mirrorCam.projectionMatrix.copy(camera.projectionMatrix);
    mirrorCam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    mirrorCam.near = camera.near; mirrorCam.far = camera.far;
    mirrorCam.updateMatrixWorld(true);
    U.uReflMat.value.copy(texBias).multiply(mirrorCam.projectionMatrix).multiply(mirrorCam.matrixWorldInverse);
    // Hide the street and water while rendering their reflection.
    const hidden = [];
    for (const m of chunkMeshes) if (m.visible && (m.userData.chunk.cls === "G" || m.userData.chunk.cls === "A" || m.userData.far)) { m.visible = false; hidden.push(m); }
    ground.visible = false;
    U.uReflOn.value = 0;
    renderer.clippingPlanes = clipY;
    const sm = renderer.shadowMap.needsUpdate; renderer.shadowMap.needsUpdate = false;
    renderer.setRenderTarget(reflRT); renderer.clear(); renderer.render(scene, mirrorCam);
    renderer.setRenderTarget(null);
    renderer.shadowMap.needsUpdate = sm;
    renderer.clippingPlanes = [];
    for (const m of hidden) m.visible = true;
    ground.visible = true;
    U.uReflOn.value = 1;
  }

  // Adaptive resolution: hold a steady 60 fps by trading a little sharpness.
  const dyn = { k: 1, lvl: 0, last: 0, win: [], good: 0, drops: 0 };
  const LEVELS = [1, 0.84, 0.7];
  function adapt() {
    // Coarse steps decided over ~2 s, since every change reallocates targets.
    const now = performance.now(), dt = dyn.last ? now - dyn.last : 16.7; dyn.last = now;
    if (dt > 250) { dyn.win.length = 0; return; }                 // tab was hidden
    dyn.win.push(dt); if (dyn.win.length < 120) return;
    const a = dyn.win.slice().sort((x, y) => x - y), med = a[60], p80 = a[96]; dyn.win.length = 0;
    if ((med > 18.5 || p80 > 30) && dyn.lvl < LEVELS.length - 1) { dyn.lvl++; dyn.drops++; dyn.good = 0; }
    else if (p80 < 15 && dyn.lvl > 0 && dyn.drops < 2 && ++dyn.good >= 3) { dyn.lvl--; dyn.good = 0; }
    dyn.k = LEVELS[dyn.lvl];
  }
  function frame(f) {
    adapt();
    resize(debug.scale * dyn.k);   // own adaptive scale; the classic one would resize every few seconds
    setEnv(f.env, f.weather, f.time);
    placeCamera(f);
    // Debug: look at a sidewalk item, e.g. debug.peek = { kind: "shelter", i: 0, d: 7 }.
    if (debug.peek?.ego && f.ego) {
      // Follow the ego: [right, forward, up] offsets in metres from its centre.
      const [rgt, fwd, up] = debug.peek.ego, fx = Math.sin(f.ego.yaw), fz = -Math.cos(f.ego.yaw);
      camera.position.set(f.ego.x - fz * rgt + fx * fwd, up, f.ego.z + fx * rgt + fz * fwd);
      camera.lookAt(f.ego.x, 0.6, f.ego.z); camera.updateMatrixWorld(true);
      f.eye = camera.position.toArray(); f.look = [f.ego.x, 0.6, f.ego.z];
    } else if (debug.peek?.at) {
      const [x, y, z, lx, ly, lz] = debug.peek.at;
      camera.position.set(x, y, z); camera.lookAt(lx, ly, lz); camera.updateMatrixWorld(true);
      f.eye = [x, y, z]; f.look = [lx, ly, lz];
    } else if (debug.peek && clutter.kinds?.[debug.peek.kind]?.length) {
      const [x, z, dx, dz] = clutter.kinds[debug.peek.kind][debug.peek.i || 0], d = debug.peek.d || 6, a = debug.peek.a ?? 0.5;
      const ca = Math.cos(a), sa = Math.sin(a), vx = dx * ca - dz * sa, vz = dx * sa + dz * ca;
      camera.position.set(x + vx * d, 1.6, z + vz * d); camera.lookAt(x, 1.0, z); camera.updateMatrixWorld(true);
      f.eye = [camera.position.x, camera.position.y, camera.position.z]; f.look = [x, 1.0, z];
    }
    const eye = f.eye;
    // Distance culling as in the classic renderer.
    for (const m of chunkMeshes) {
      const c = m.userData.chunk;
      const d = Math.max(0, Math.hypot(c.c[0] - eye[0], c.c[1] - eye[2]) - 85);
      m.visible = d < c.reach;
      m.userData.far = d > 260;
      m.castShadow = c.cls !== "A" && d < 130;
    }
    if (clutter.adMat) clutter.adMat.emissiveIntensity = 0.5 + 1.6 * Math.max(0, Math.min(1, U.uEnv.value.z));
    if (street.lensMat) street.lensMat.emissiveIntensity = 0.15 + 6 * Math.max(0, Math.min(1, f.env.lamps ?? U.uEnv.value.z));
    // Parked cars shoved in a collision (city-impact.js) are drawn where they ended up.
    const shoved = window.cityImpact?.moved;
    if (shoved?.size) for (const [key, p] of shoved) { const e = parkedByPos.get(key); if (e) parkedMatrix(e.grp, p.x, p.z, e.yaw - p.dyaw); }
    for (const t of tiles) t.mesh.visible = Math.hypot(t.x - eye[0], t.z - eye[2]) < t.reach;
    // Actors.
    for (const P of Object.values(pools)) { for (let k = P.used; k < P.list.length; k++) if (!P.list[k].userData.fixed) P.list[k].visible = false; P.used = 0; }
    ground.visible = true; wheelGrp.visible = true;
    const nowS = performance.now() / 1000, dtS = Math.min(0.1, Math.max(0, nowS - (lastFrameS || nowS))); lastFrameS = nowS;
    const seen = new Set();
    for (const [M, id, actor] of f.inst) {
      if (!setGeo[id]) continue;
      if (id !== "ego" && (M[12] - eye[0]) ** 2 + (M[14] - eye[2]) ** 2 > 300 * 300) continue;   // far traffic
      const grp = take(id);
      grp.matrix.fromArray(M); grp.matrixWorldNeedsUpdate = true;
      if (debug.carMotion !== false && /^(car|ego)/.test(id)) {
        const key = actor?.ego ? "ego" : Number.isFinite(+actor?.id) ? "c" + actor.id : null;
        if (key) { seen.add(key); animateCar(grp, key, M, dtS, nowS); }
      }
    }
    if (Math.random() < 0.01) forgetCars(seen);
    for (const P of Object.values(pools)) for (let k = P.used; k < P.list.length; k++) if (!P.list[k].userData.fixed) P.list[k].visible = false;
    wheelGrp.matrix.fromArray(f.wheelM); wheelGrp.matrixWorldNeedsUpdate = true;
    updateDyn(walkersMesh, f.walkers); updateDyn(gondolaMesh, f.gondola);
    if (people.ready && debug.people) updatePeople(f);
    const ego = f.inst.find(e => e[2] && e[2].ego);
    U.uEgo.value.set(f.ego.x, f.ego.z, f.ego.yaw, ego ? 1 : 0);
    updateShadow(f);
    renderMirror(f);
    ao.enabled = debug.ao;
    composer.render();
  }

  // Compile every program in the background (KHR_parallel_shader_compile)
  // before the first realistic frame; the classic renderer shows meanwhile.
  let isReady = false;
  camera.position.set(-240, 2, 300); camera.updateMatrixWorld(true);
  renderer.compileAsync(scene, camera).catch(() => {}).then(() => { isReady = true; });
  return {
    frame,
    ready: () => isReady && heroDone,
    peopleReady: () => people.ready,
    visible(on) { if (on !== shown) { shown = on; canvas.style.visibility = on ? "" : "hidden"; } },
    renderer
  };
}

window.createCityBeauty = createCityBeauty;
