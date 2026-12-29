precision highp float;
precision highp int;
precision highp sampler2D;

// ---------------------------------------------------------------------------
// Curved-spacetime ray marcher. Units G = c = 1, lengths in initial BH masses.
//
// Null geodesics are traced backwards from the camera with RK4 on
//      x'' = -3 M L² x / r⁵,     x = (r, angles) drawn as a Cartesian vector,
// which is exact for (r, φ) as functions of the affine parameter in Schwarzschild
// -(A)dS (it is the Binet equation u'' = 3Mu² - u, and Λ cancels). It is regular
// at r = 2M, so rays leave a camera inside the horizon without special treatment.
// The conserved energy E and the Gullstrand-Painlevé time T are carried along,
// giving exact frequency ratios and light-travel-time retardation.
// ---------------------------------------------------------------------------

#define MAX_STEPS 460
#define MAX_OBJ 16
#define ROW_W 512
#define PI 3.14159265359

out vec4 outColor;

uniform vec4 uView;        // viewport x, y, w, h in pixels
uniform vec3 uCamPos;
uniform mat3 uCamBasis;    // right, up, forward in the observer's local frame
uniform float uTanFov;
uniform vec2 uObs;         // observer Killing energy e and u^r
uniform float uM, uLam, uRh;
uniform float uT;          // Painlevé time of the observation
uniform float uClock;      // wall-clock seconds for decorative animation
uniform float uGain;       // per-view exposure
uniform vec3 uJitter;      // sub-pixel offset and per-frame dither phase
uniform int uSteps;
uniform float uKappa;      // base step / r
uniform float uRSky, uWall;
uniform float uSkyGain;
uniform sampler2D uSkyMap;
uniform float uSkyReady;

uniform float uDiskOn, uRin, uRout, uDiskTemp, uDiskNorm, uDiskGain;
uniform int uDiskSamples;
uniform sampler2D uNoise;  // tileable GLSL-baked fbm
uniform sampler2D uBB;     // blackbody chromaticity, log-spaced 500 K .. 100 000 K

uniform int uObjCount;
uniform vec4 uObjT[MAX_OBJ];  // T0, T1, type, radius
uniform vec4 uObjP[MAX_OBJ];  // Killing energy (or -99 static), visible before T0, visible after T1, self
uniform vec4 uJet[MAX_OBJ];   // throttle 0..1, world exhaust direction xyz
uniform sampler2D uRows;
uniform vec3 uAxis, uSide, uUp;
uniform float uSelfSkip;      // coordinate path length before own ship can be seen
uniform vec2 uCable;          // top radius, bottom row index (-1 = off)
uniform float uCableBreak;    // radius of the broken upper end, 0 = intact
uniform float uLoop;          // photon-sphere laser on/off
uniform int uHorizonMode;     // 0 smooth, 1 firewall, 2 fuzzball
uniform vec2 uHawking;        // temperature at infinity (K), gain
uniform vec2 uHolo;           // on, excitation width (rad)
uniform float uSpin;          // Kerr a/M
uniform float uBand;          // 0 visible, 1 infrared, 2 radio, 3 x-ray
uniform float uStretch;       // Mary radial stretch, 1 = none
uniform float uJets;          // polar jets on/off
uniform float uErgo;          // translucent ergosphere
uniform float uJohn3D;        // John flying in 3D
uniform vec3 uJohnPos;
uniform vec3 uBeta;           // observer local velocity for SR aberration
uniform vec4 uTetT, uTetR, uTetU, uTetF;
uniform float uTrueScale, uShipHalf, uDrawJohn, uDrawMary, uMainBurn;
uniform vec3 uRcs;
uniform vec3 uJohnRel, uMaryRel, uJohnFwd, uJohnUp, uMaryFwd, uMaryUp;
uniform int uBodyCount;
uniform vec3 uBodyRel[5];
uniform vec4 uBodyRad[5]; // radius, relief, seed, ice
uniform vec3 uBodyCol[5];
uniform vec4 uBodyVel[5]; // velocity xyz, spin angle
uniform float uLegs, uDust, uMeter, uAglM;
uniform int uPeerCount;
uniform vec3 uPeerRel[8];
uniform vec3 uPeerFwd[8];
uniform vec3 uPeerUp[8];
uniform vec4 uPeerFx[8]; // burn, rcs, legs, accent
float gLegs = 0.0;

vec3 hash3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3(v) * (1.0 / 4294967296.0);
}
// 3D value noise from the GLSL-baked lattice: channel a holds the z+1 slice of channel b.
float vnoise(vec3 p) {
  vec3 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = (i.xy + vec2(37.0, 239.0) * i.z + f.xy + 0.5) / 512.0;
  vec2 s = textureLod(uNoise, uv, 0.0).ba;
  return mix(s.x, s.y, f.z);
}
float fbm(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 7.1; a *= 0.5; }
  return s;
}

vec3 bbColor(float T) {
  float x = clamp(log(max(T, 1.0) / 500.0) / log(200.0), 0.002, 0.998);
  float cut = smoothstep(350.0, 900.0, T);
  return textureLod(uBB, vec2(x, 0.5), 0.0).rgb * cut;
}

vec3 bandShade(float T, float g, float I) {
  float Tobs = max(T * g, 1.0);
  if (uBand < 0.5) return bbColor(Tobs) * I * smoothstep(350.0, 850.0, Tobs);
  if (uBand < 1.5) {
    float x = clamp(log(max(Tobs, 40.0) / 40.0) / log(90.0), 0.0, 1.0);
    return mix(vec3(0.18, 0.03, 0.01), vec3(1.0, 0.78, 0.32), x) * I * smoothstep(25.0, 90.0, Tobs);
  }
  if (uBand < 2.5) {
    float x = clamp(0.18 + 0.82 * (1.0 - exp(-I * 0.55)), 0.0, 1.0);
    return mix(vec3(0.03, 0.0, 0.0), mix(vec3(1.0, 0.38, 0.05), vec3(1.0, 0.96, 0.82), x), x);
  }
  float hot = smoothstep(1.5e4, 1.8e5, Tobs);
  return vec3(0.55, 0.78, 1.0) * I * hot;
}

vec3 aberrate(vec3 n, vec3 beta) {
  float b2 = dot(beta, beta);
  if (b2 < 1e-6) return n;
  float b = sqrt(min(b2, 0.96));
  vec3 bh = beta / max(length(beta), 1e-6);
  float gam = 1.0 / sqrt(1.0 - b * b);
  float nb = dot(n, bh);
  return normalize((n + ((gam - 1.0) * nb + gam * b) * bh) / max(gam * (1.0 + nb * b), 1e-4));
}

float fOf(float r) { return 1.0 - 2.0 * uM / r - uLam * r * r / 3.0; }

// dT/ds along the backward ray; the second form is regular at f = 0.
float timeRate(float r, float kr, float E, float L2) {
  float f = fOf(r);
  float h = sqrt(max(1.0 - f, 0.0));
  if (h > 0.0 && kr < 0.0) return -(E * E + h * h * L2 / (r * r)) / (E - h * kr);
  return -(E + h * kr) / max(f, 1e-5);
}

// ---------------- celestial sphere ----------------
vec3 starLayer(vec3 d, float N, float w, float g, uint seed, float density, float amp) {
  vec3 a = abs(d);
  vec2 uv; uint face;
  if (a.x > a.y && a.x > a.z) { uv = d.yz / a.x; face = d.x > 0.0 ? 0u : 1u; }
  else if (a.y > a.z) { uv = d.xz / a.y; face = d.y > 0.0 ? 2u : 3u; }
  else { uv = d.xy / a.z; face = d.z > 0.0 ? 4u : 5u; }
  vec2 c = (uv * 0.5 + 0.5) * N;
  vec2 ci = floor(c);
  uvec3 key = uvec3(uvec2(ci), face + seed * 8u);
  vec3 h = hash3(key);
  if (h.z > density) return vec3(0);
  vec2 pos = ci + 0.2 + 0.6 * h.xy;
  float dist = length(c - pos) * 2.0 / N;
  float base = 0.00075;
  float sig = clamp(0.62 * w, 0.00025, 0.012);
  float I = base * base / (sig * sig) * exp(-0.5 * dist * dist / (sig * sig));
  if (I < 1e-5) return vec3(0);
  vec3 h2 = hash3(key + uvec3(91u, 17u, 5u));
  float mag = pow(h2.x, 14.0) * 22.0 + 0.16;
  float T = mix(3200.0, 12000.0, h2.y * h2.y);
  return bbColor(T * g) * I * mag * amp;
}

vec3 skyMap(vec3 d) {
  // NASA Deep Star Maps 2020, galactic plate carrée: lon 0 at the centre, longitude increasing left.
  float lon = atan(d.x, d.z);
  float lat = asin(clamp(d.y, -1.0, 1.0));
  vec2 uv = vec2(0.5 - lon / (2.0 * PI), 0.5 - lat / PI);
  return texture(uSkyMap, uv).rgb;
}

vec3 sky(vec3 d, float w, float g) {
  float g4raw = g * g * g * g;
  // Soft rolloff keeps headlight beaming visible without turning the sky into a white sheet.
  float g4 = g4raw / (1.0 + g4raw / 36.0);
  vec3 col;
  float skyLum = 0.0;
  if (uSkyReady > 0.5) {
    vec3 rest = max(bbColor(6200.0), vec3(0.04));
    vec3 shift = bbColor(6200.0 * g) / rest;
    vec3 sampleCol = skyMap(d);
    skyLum = dot(sampleCol, vec3(0.2126, 0.7152, 0.0722));
    col = sampleCol * shift;
    col = pow(max(col, vec3(0.0)), vec3(0.82)) * 2.4;
  } else {
  col = starLayer(d, 26.0, w, g, 1u, 0.3, 4.0);
  col += starLayer(d, 70.0, w, g, 2u, 0.4, 1.1);
  col += starLayer(d, 170.0, w, g, 3u, 0.35, 0.5);
  // Milky Way: tilted band with bulge, star clouds and dust lanes
  const vec3 pole = vec3(0.6094, 0.6094, -0.5078);
  const vec3 centre = vec3(-0.7556, 0.2519, -0.6047);
  float lat = dot(d, pole);
  float lon = dot(d, centre);
  float band = exp(-lat * lat * 22.0);
  float bulge = exp(-(1.0 - lon) * 7.0) * exp(-lat * lat * 14.0);
  if (band + bulge > 0.004) {
    float n1 = fbm(d * 4.0 + 3.0);
    float n2 = fbm(d * 11.0 + n1 * 2.0);
    float dust = smoothstep(0.42, 0.66, fbm(d * 7.0 + 21.0) + 0.16 * exp(-lat * lat * 180.0));
    float clouds = pow(n1 * 1.5, 2.0) * (0.35 + 1.3 * n2);
    vec3 mw = mix(vec3(0.40, 0.52, 0.85), vec3(1.0, 0.72, 0.46), clamp(bulge * 1.6 + 0.35 * n2, 0.0, 1.0));
    float I = (band * 0.17 + bulge * 0.42) * clouds * (1.0 - 0.88 * dust);
    vec3 tint = bbColor(5600.0 * g) / max(bbColor(5600.0), vec3(0.05));
    col += mw * tint * I;
    col += starLayer(d, 330.0, w, g, 4u, 0.7, 0.6) * band;
  }
  // A handful of named bright stars so lensing draws crisp Einstein rings.
  vec3 bright[6];
  bright[0] = normalize(vec3(0.62, 0.18, -0.76));
  bright[1] = normalize(vec3(-0.48, 0.55, 0.68));
  bright[2] = normalize(vec3(0.12, -0.72, 0.68));
  bright[3] = normalize(vec3(-0.81, -0.22, -0.54));
  bright[4] = normalize(vec3(0.33, 0.81, 0.48));
  bright[5] = normalize(vec3(-0.15, 0.08, -0.98));
  for (int i = 0; i < 6; i++) {
    float ang = acos(clamp(dot(d, bright[i]), -1.0, 1.0));
    float sig = max(0.0045, 0.55 * w);
    col += bandShade(mix(4200.0, 11000.0, float(i) / 5.0), g, 18.0 * exp(-0.5 * ang * ang / (sig * sig)));
  }
  float neb = pow(fbm(d * 2.4 + 9.0), 3.0) * exp(-lat * lat * 8.0);
  col += vec3(0.35, 0.18, 0.55) * neb * 0.22;
  }
  // Unresolved mip haze must not ride g^4 into a gray sheet. Stars and dust lanes still beam.
  float beam = g4;
  if (uSkyReady > 0.5 && g4 > 1.0) beam = mix(1.0, g4, smoothstep(0.012, 0.048, skyLum));
  vec3 tinted = col * beam * uSkyGain;
  if (uSkyReady > 0.5 && g4 > 1.0) {
    // Keep a beamed Milky Way bright without clipping the band into a white sheet.
    tinted = tinted / (1.0 + tinted);
  }
  if (uBand > 0.5 && uBand < 1.5) tinted = mix(tinted, tinted.gbr * vec3(1.1, 0.7, 0.25), 0.55);
  if (uBand > 1.5 && uBand < 2.5) tinted = vec3(dot(tinted, vec3(0.4, 0.4, 0.2))) * vec3(1.0, 0.55, 0.18);
  if (uBand > 2.5) tinted *= vec3(0.45, 0.7, 1.2);
  // Empty texels stay black; starlight carries the Doppler shift.
  return tinted;
}

// ---------------- accretion disk ----------------
// Novikov-Thorne (Page & Thorne 1974) flux for a = 0, x = sqrt(r/M).
float ntFlux(float rb) {
  float x = sqrt(rb);
  const float s3 = 1.7320508, s6 = 2.4494897;
  float br = x - s6 + 0.5 * s3 * log(((x + s3) * (s6 - s3)) / ((x - s3) * (s6 + s3)));
  return max(br, 0.0) / ((rb - 3.0) * rb * rb * x);
}

vec2 diskPattern(float phi, float lr, float r, float om, float T) {
  // Keplerian shear winds a pattern up without limit, so two copies with
  // bounded shear are cross-faded.
  const float P = 46.0;
  float t = T / P;
  float ta = fract(t), tb = fract(t + 0.5);
  float ia = floor(t), ib = floor(t + 0.5) + 37.0;
  float wa = 1.0 - abs(2.0 * ta - 1.0);
  vec2 uva = vec2((phi - om * (ta - 0.5) * P) / (2.0 * PI), lr);
  vec2 uvb = vec2((phi - om * (tb - 0.5) * P) / (2.0 * PI), lr);
  vec4 a = textureLod(uNoise, uva * vec2(1.0, 0.9) + fract(ia * vec2(0.37, 0.61)), 0.0);
  vec4 b = textureLod(uNoise, uvb * vec2(1.0, 0.9) + fract(ib * vec2(0.37, 0.61)), 0.0);
  vec4 a2 = textureLod(uNoise, uva * vec2(3.0, 3.7) + fract(ib * vec2(0.13, 0.41)), 0.0);
  vec4 b2 = textureLod(uNoise, uvb * vec2(3.0, 3.7) + fract(ia * vec2(0.13, 0.41)), 0.0);
  float n1 = mix(b.r, a.r, wa), n2 = mix(b2.g, a2.g, wa);
  // restore contrast lost by averaging in the middle of the cross-fade
  float c = 1.0 / sqrt(wa * wa + (1.0 - wa) * (1.0 - wa));
  return vec2(0.5 + (n1 - 0.5) * c, 0.5 + (n2 - 0.5) * c);
}

void diskSegment(vec3 x0, vec3 x1, vec3 p, float T0, float T1, float E, float jitter, inout vec3 col, inout float tr) {
  float rm = length(0.5 * (x0 + x1));
  if (rm < uRin * 0.8 || rm > uRout * 1.15) return;
  float Hb = 0.115 * rm;
  float dy = x1.y - x0.y;
  float a = 0.0, b = 1.0;
  if (abs(dy) > 1e-6) {
    float ta = (-Hb - x0.y) / dy, tb = (Hb - x0.y) / dy;
    a = max(0.0, min(ta, tb)); b = min(1.0, max(ta, tb));
  } else if (abs(x0.y) > Hb) return;
  if (b <= a) return;
  float seg = length(x1 - x0) * (b - a);
  float dl = seg / float(uDiskSamples);
  for (int i = 0; i < 8; i++) {
    if (i >= uDiskSamples) break;
    float s = mix(a, b, (float(i) + jitter) / float(uDiskSamples));
    vec3 x = mix(x0, x1, s);
    float r = length(x.xz);
    if (r < uRin || r > uRout) continue;
    float om = uSpin > 0.001 ? 1.0 / (pow(r, 1.5) + uSpin) : sqrt(max(uM / (r * r * r) - uLam / 3.0, 0.0));
    float phi = atan(x.z, x.x);
    float edge = smoothstep(uRin, uRin * 1.06, r) * (1.0 - smoothstep(uRout * 0.62, uRout, r));
    vec2 n = diskPattern(phi, log(r) * 2.2, r, om, mix(T0, T1, s));
    float H = r * (0.022 + 0.022 * n.x);
    float v = x.y / H;
    float gas = n.x * 0.62 + n.y * 0.38;
    float dens = exp(-v * v) * edge * (0.05 + 2.4 * pow(smoothstep(0.28, 0.80, gas), 1.5));
    if (dens < 0.002) continue;
    // Circular emitter. Schwarzschild uses u^t = (1-3M/r)^(-1/2); Kerr uses the equatorial circular orbit.
    float r15 = pow(r, 1.5);
    float kerrDen = r * r * r - 3.0 * uM * r * r + 2.0 * uSpin * sqrt(uM) * r15;
    float ut = uSpin > 0.001
      ? (r15 + uSpin * sqrt(uM)) / sqrt(max(kerrDen, 0.08))
      : 1.0 / sqrt(max(1.0 - 3.0 * uM / r, 0.02));
    float Lz = x.z * p.x - x.x * p.z;
    float g = 1.0 / max(ut * (E - om * Lz), 0.08);
    g = clamp(g, 0.05, 3.2);
    float T4 = ntFlux(6.0 * r / max(uRin, 1.05)) * uDiskNorm;
    float Tem = uDiskTemp * pow(max(T4, 0.0), 0.25) * (0.86 + 0.28 * n.y);
    float g2 = g * g;
    float g4 = min(g2 * g2, 48.0);
    float opt = dens * dl * 2.4 / (0.045 * r);
    float ab = 1.0 - exp(-opt);
    col += tr * ab * bandShade(Tem, g, T4 * g4 * uDiskGain * (0.25 + 1.6 * n.y * n.y));
    tr *= 1.0 - ab * 0.94;
  }
}

// ---------------- ships, probes, missiles ----------------
float rowR(int i, float T) {
  vec4 o = uObjT[i];
  float s = clamp((T - o.x) / (o.y - o.x), 0.0, 1.0) * float(ROW_W - 1);
  int a = int(min(floor(s), float(ROW_W - 2)));
  return mix(texelFetch(uRows, ivec2(a, i), 0).r, texelFetch(uRows, ivec2(a + 1, i), 0).r, s - float(a));
}
bool rowVisible(int i, float T) {
  return (T >= uObjT[i].x || uObjP[i].y > 0.5) && (T <= uObjT[i].y || uObjP[i].z > 0.5);
}
float capsule(vec3 q, float a, float b, float r) {
  q.x -= clamp(q.x, a, b);
  return length(q) - r;
}
float torus(vec3 q, float R, float r) { return length(vec2(length(q.yz) - R, q.x)) - r; }
// Local frame: x = radial (outward), unit bounding sphere.
float bodyHash(vec3 cell, float seed) {
  uint n = uint(int(cell.x)) * 374761393u ^ uint(int(cell.y)) * 668265263u ^ uint(int(cell.z)) * 1274126177u ^ uint(int(seed)) * 1103515245u;
  n = (n ^ (n >> 13)) * 1274126177u;
  n = n ^ (n >> 16);
  return float(n) / 4294967296.0;
}
float bodyNoise(vec3 p, float seed) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = bodyHash(i, seed), n100 = bodyHash(i + vec3(1, 0, 0), seed);
  float n010 = bodyHash(i + vec3(0, 1, 0), seed), n110 = bodyHash(i + vec3(1, 1, 0), seed);
  float n001 = bodyHash(i + vec3(0, 0, 1), seed), n101 = bodyHash(i + vec3(1, 0, 1), seed);
  float n011 = bodyHash(i + vec3(0, 1, 1), seed), n111 = bodyHash(i + vec3(1, 1, 1), seed);
  float nx00 = mix(n000, n100, f.x), nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x), nx11 = mix(n011, n111, f.x);
  return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
}
float terrain(vec3 dir, float seed, float ice, float radius) {
  float amp = 1.0, freq = 3.2, sum = 0.0, normSum = 0.0;
  for (int i = 0; i < 5; i++) {
    sum += (bodyNoise(dir * freq, seed + float(i) * 3.0) * 2.0 - 1.0) * amp;
    normSum += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  float ridge = abs(bodyNoise(dir * 7.5, seed + 21.0) * 2.0 - 1.0);
  vec3 craterCell = dir * (ice > 0.5 ? 9.0 : 6.5);
  vec3 cell = floor(craterCell);
  float crater = bodyHash(cell, seed + 40.0);
  vec3 local = craterCell - cell - 0.5;
  float d = length(local);
  float bowl = crater > 0.72 ? -max(0.0, 0.34 - d) * 1.6 + max(0.0, 0.08 - abs(d - 0.34)) * 2.2 : 0.0;
  float grit = (bodyNoise(dir * 48.0, seed + 63.0) * 2.0 - 1.0) * 0.012
    + (bodyNoise(dir * 140.0, seed + 79.0) * 2.0 - 1.0) * 0.005;
  float spanM = max(radius * uMeter, 1.0);
  float rockM = (bodyNoise(dir * (spanM / 180.0), seed + 91.0) * 2.0 - 1.0) * 28.0
    + (bodyNoise(dir * (spanM / 18.0), seed + 107.0) * 2.0 - 1.0) * 3.2
    + (bodyNoise(dir * (spanM / 4.5), seed + 131.0) * 2.0 - 1.0) * 0.7;
  float terrace = floor(ridge * 6.0) / 6.0;
  float relief = radius * (ice > 0.5 ? 0.018 : 0.024);
  return (relief * (0.58 * (sum / normSum) + 0.22 * (terrace - 0.45) + bowl + grit) + rockM / uMeter) / max(relief, 1e-8);
}
float starshipSdf(vec3 q) {
  // Local frame: +z nose, units of half-length. 50 m tall, 9 m diameter.
  float body = length(vec2(q.x, q.y)) - 0.18;
  body = max(body, abs(q.z + 0.16) - 0.70);
  float noseT = clamp((q.z - 0.42) / 0.58, 0.0, 1.0);
  float noseR = mix(0.18, 0.012, noseT * noseT * (3.0 - 2.0 * noseT));
  float nose = length(vec2(q.x, q.y)) - noseR;
  nose = max(nose, 0.42 - q.z);
  nose = max(nose, q.z - 1.0);
  float skirt = max(length(vec2(q.x, q.y)) - 0.20, abs(q.z + 0.90) - 0.07);
  float flapF = max(abs(q.y) - 0.016, max(abs(q.x) - 0.34, abs(q.z - 0.52) - 0.07));
  float flapA = max(abs(q.y) - 0.02, max(abs(q.x) - 0.42, abs(q.z + 0.68) - 0.14));
  float hull = min(min(body, nose), min(skirt, min(flapF, flapA)));
  if (gLegs < 0.02) return hull;
  float drop = 0.28 * gLegs;
  float legs = 1e3;
  for (int i = 0; i < 4; i++) {
    float sx = (i == 0 || i == 3) ? -1.0 : 1.0;
    float sz = (i < 2) ? -1.0 : 1.0;
    vec3 a = vec3(sx * 0.14, -0.10, -0.72 + sz * 0.08);
    vec3 b = vec3(sx * 0.26, -0.10 - drop, -0.86 + sz * 0.06);
    vec3 pa = q - a, ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
    legs = min(legs, length(pa - ba * h) - 0.022);
    legs = min(legs, length(q - b) - 0.04);
  }
  return min(hull, legs);
}
vec3 starshipShade(vec3 q, vec3 rd, float accentSel) {
  vec2 e = vec2(0.012, -0.012);
  vec3 n = normalize(e.xyy * starshipSdf(q + e.xyy) + e.yyx * starshipSdf(q + e.yyx)
                   + e.yxy * starshipSdf(q + e.yxy) + e.xxx * starshipSdf(q + e.xxx));
  float key = max(dot(n, normalize(vec3(0.35, 0.55, 0.4))), 0.0);
  vec3 hull = vec3(0.90, 0.91, 0.93);
  vec3 accent = accentSel > 0.5 ? vec3(0.25, 0.55, 1.0) : vec3(1.0, 0.32, 0.22);
  vec3 c = hull * (0.18 + 0.82 * key) + hull * pow(1.0 - abs(dot(n, rd)), 3.0) * 0.35;
  float tiles = smoothstep(0.04, -0.02, q.y) * step(q.z, 0.42) * step(-0.86, q.z);
  c = mix(c, vec3(0.035, 0.038, 0.042), tiles * 0.94);
  float flap = step(0.19, abs(q.x)) * (step(abs(q.z - 0.52), 0.08) + step(abs(q.z + 0.68), 0.15));
  c = mix(c, vec3(0.12, 0.13, 0.15), flap * 0.85);
  float stripe = smoothstep(0.03, 0.0, abs(q.x - 0.17)) * step(abs(q.z), 0.55) * step(0.0, q.y);
  c = mix(c, accent, stripe * 0.9);
  float win = step(0.62, q.z) * step(q.z, 0.82) * step(abs(q.x), 0.07) * step(0.08, q.y);
  c += vec3(0.35, 0.55, 0.8) * win * 0.8;
  float bell = smoothstep(0.16, 0.02, length(q.xy)) * smoothstep(-0.78, -0.92, q.z);
  c = mix(c, vec3(0.18, 0.2, 0.24), bell);
  c += accent * 1.6 * bell;
  return c;
}
vec3 shipLocal(vec3 rel, vec3 fwd, vec3 up) {
  vec3 f = normalize(fwd);
  vec3 r = normalize(cross(f, up));
  vec3 u = cross(r, f);
  return vec3(dot(rel, r), dot(rel, u), dot(rel, f));
}

float shipSdf(vec3 q, int type) {
  if (type == 0 && uStretch > 1.01) {
    q.x /= uStretch;
    q.yz *= sqrt(uStretch);
  }
  if (type == 0) { // Mary: hull + ring + engine
    float d = capsule(q, -0.55, 0.45, 0.21 + 0.09 * q.x);
    d = min(d, torus(q - vec3(0.15, 0, 0), 0.62, 0.065));
    return min(d, max(abs(q.y) - 0.03, max(abs(q.z) - 0.62, abs(q.x - 0.15) - 0.07)));
  }
  if (type == 1) { // John: station
    float d = capsule(q, -0.45, 0.45, 0.17);
    d = min(d, torus(q, 0.78, 0.09));
    d = min(d, max(abs(q.y) - 0.04, max(abs(q.z) - 0.78, abs(q.x) - 0.05)));
    return min(d, max(abs(q.z) - 0.04, max(abs(q.y) - 0.78, abs(q.x) - 0.05)));
  }
  if (type == 2) // missile
    return min(capsule(q, -0.6, 0.65, 0.16 - 0.08 * q.x), max(max(abs(q.y) - 0.42, abs(q.z) - 0.04), abs(q.x + 0.6) - 0.16));
  return min(length(q + vec3(0.2, 0, 0)) - 0.55, capsule(q, 0.0, 0.9, 0.09)); // probe
}
vec3 shipShade(vec3 q, vec3 rd, int type) {
  vec2 e = vec2(0.01, -0.01);
  vec3 n = normalize(e.xyy * shipSdf(q + e.xyy, type) + e.yyx * shipSdf(q + e.yyx, type)
                   + e.yxy * shipSdf(q + e.yxy, type) + e.xxx * shipSdf(q + e.xxx, type));
  float key = max(dot(n, normalize(vec3(0.3, -0.5, 0.8))), 0.0);
  float rim = pow(1.0 - abs(dot(n, rd)), 3.0);
  bool craft = type == 0 || type == 1;
  vec3 accent = craft ? vec3(0.96, 0.97, 0.98)
              : type == 2 ? vec3(0.1, 0.95, 0.45) : vec3(1.0, 0.85, 0.35);
  vec3 hull = craft ? vec3(0.86, 0.87, 0.88) : vec3(0.55, 0.57, 0.6);
  vec3 c = hull * (0.16 + 0.78 * key) + accent * rim * (craft ? 0.42 : 0.8);
  float ring = length(q.yz);
  float lamps = step(0.5, fract(atan(q.y, q.z) * 12.0 / PI)) * step(0.5, ring);
  float stripe = smoothstep(0.05, 0.0, abs(q.x - 0.25)) * step(ring, 0.4);
  c += accent * (lamps * (craft ? 2.8 : 2.2) + stripe * (craft ? 1.1 : 3.0));
  if (type == 2) c += accent * 5.0 * smoothstep(-0.55, -0.72, q.x);
  if (craft) c += vec3(0.92, 0.94, 0.96) * 1.4 * smoothstep(-0.52, -0.7, q.x);
  return c;
}

// Closest points of two segments. Returns the distance and writes the parameters.
float segSeg(vec3 p1, vec3 q1, vec3 p2, vec3 q2, out float s, out float t) {
  vec3 d1 = q1 - p1, d2 = q2 - p2, r = p1 - p2;
  float a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  if (a <= 1e-8 && e <= 1e-8) { s = 0.0; t = 0.0; }
  else if (a <= 1e-8) { s = 0.0; t = clamp(f / e, 0.0, 1.0); }
  else {
    float c = dot(d1, r);
    if (e <= 1e-8) { t = 0.0; s = clamp(-c / a, 0.0, 1.0); }
    else {
      float b = dot(d1, d2);
      float denom = a * e - b * b;
      s = denom > 1e-8 ? clamp((b * f - c * e) / denom, 0.0, 1.0) : 0.0;
      t = (b * s + f) / e;
      if (t < 0.0) { t = 0.0; s = clamp(-c / a, 0.0, 1.0); }
      else if (t > 1.0) { t = 1.0; s = clamp((b - c) / a, 0.0, 1.0); }
    }
  }
  return length((p1 + d1 * s) - (p2 + d2 * t));
}
vec3 toLocal(vec3 rel, float R) {
  return vec3(dot(rel, uAxis), dot(rel, uSide), dot(rel, uUp)) / R;
}
// Rocket exhaust opposite the thrust, in the ship's local frame.
vec3 plumeGlow(vec3 p0, vec3 p1, float throttle, vec3 exhaustLocal, float clock) {
  if (throttle < 0.02) return vec3(0);
  vec3 dir = length(exhaustLocal) > 1e-4 ? normalize(exhaustLocal) : vec3(-1.0, 0.0, 0.0);
  vec3 axis0 = dir * 0.55;
  vec3 axis1 = dir * 4.8;
  float s, t;
  float rad = segSeg(p0, p1, axis0, axis1, s, t);
  vec3 hit = mix(axis0, axis1, t);
  float back = dot(hit, dir);
  if (back < 0.22 || back > 4.8) return vec3(0);
  float width = 0.34 + 0.46 * back;
  if (rad > width * 2.8) return vec3(0);
  float flick = 0.78 + 0.22 * sin(clock * 37.0 + back * 9.0) * sin(clock * 23.0 + hit.y * 11.0);
  float core = exp(-rad * rad / (width * width * 0.28));
  float glow = exp(-rad * rad / (width * width));
  float fade = exp(-(back - 0.22) * 0.32) * throttle * flick;
  // Closest-approach glow. A ray crosses the exhaust on only a few march steps,
  // so each hit has to be bright enough to read as a flame.
  float span = clamp(length(p1 - p0) * 0.35, 0.45, 1.15);
  return (vec3(1.0, 0.98, 0.94) * core * 22.0 + vec3(1.0, 0.48, 0.12) * glow * 11.0 + vec3(0.35, 0.58, 1.0) * glow * 3.2) * fade * span;
}

// Frequency ratio for an emitter moving radially (e, u^r), regular at the horizon.
float gRadial(float r, float E, float kr, float L2, float e, float ur) {
  float f = fOf(r);
  float w;
  if (ur < 0.0 && kr < 0.0) w = (E * E + L2 / (r * r) * ur * ur) / (E * e + kr * ur);
  else w = (E * e - kr * ur) / max(f, 1e-5);
  return 1.0 / max(w, 1e-3);
}

vec3 horizonSurface(vec3 d, float E) {
  vec3 res;
  // Hypothetical structure sits just above r+, held static: g = sqrt(f_s)/E.
  float gs = 0.13 / max(E, 0.02);
  vec3 q = d * (uHorizonMode == 1 ? 1.6 : 1.5);
  float t = uClock;
  if (uHorizonMode == 1) {
    float n = fbm(q * 1.7 + vec3(0, t * 0.9, t * 0.4));
    float fl = pow(1.0 - abs(2.0 * n - 1.0), 9.0);
    res = bbColor(26000.0 * gs * (0.55 + 0.7 * fl)) * min(gs * gs * 60.0, 60.0) * (0.10 + 1.7 * fl);
  } else {
  vec3 wv = vec3(fbm(q + t * 0.12), fbm(q + 11.0 - t * 0.1), fbm(q + 23.0));
  float s = fbm(q * 1.6 + wv * 3.0);
  float strands = pow(1.0 - abs(2.0 * fract(s * 9.0) - 1.0), 4.0);
  vec3 hue = mix(vec3(1.0, 0.62, 0.25), vec3(0.35, 0.55, 1.0), smoothstep(0.35, 0.62, wv.x)) * (0.6 + 0.8 * wv.z);
  res = hue * (0.05 + 1.1 * strands) * min(gs * gs * 45.0, 30.0);
  }
  return res;
}

vec3 accel(vec3 x, float K) {
  float r2 = dot(x, x);
  return x * (K / (r2 * r2 * sqrt(r2)));
}

float ksR(vec3 p) {
  float a2 = uSpin * uSpin;
  float rho2 = dot(p, p);
  float b = rho2 - a2;
  float r2 = 0.5 * (b + sqrt(max(b * b + 4.0 * a2 * p.y * p.y, 0.0)));
  return sqrt(max(r2, 1e-10));
}
vec3 ksL(vec3 p, float r) {
  float d = r * r + uSpin * uSpin;
  return vec3((r * p.x + uSpin * p.z) / d, p.y / max(r, 1e-6), (r * p.z - uSpin * p.x) / d);
}
float ksF(vec3 p, float r) {
  float r2 = r * r;
  return (2.0 * uM * r2 * r) / (r2 * r2 + uSpin * uSpin * p.y * p.y);
}
vec4 raiseKS(vec4 cov, vec3 p) {
  float r = ksR(p);
  float f = ksF(p, r);
  vec3 l = ksL(p, r);
  float lp = cov.x + dot(l, cov.yzw);
  return vec4(-cov.x - f * lp, cov.yzw - f * l * lp);
}
vec4 lowerKS(vec4 contra, vec3 p) {
  float r = ksR(p);
  float f = ksF(p, r);
  vec3 l = ksL(p, r);
  float lu = -contra.x + dot(l, contra.yzw);
  return vec4(-contra.x - f * lu, contra.yzw + f * l * lu);
}
float hamKS(vec3 p, vec4 mom) {
  vec4 up = raiseKS(mom, p);
  return dot(mom, up);
}
void kerrRHS(vec3 x, vec4 mom, out vec3 dx, out float dt, out vec4 dm) {
  vec4 up = raiseKS(mom, x);
  dt = up.x;
  dx = up.yzw;
  float eps = 1e-3 * max(ksR(x), 0.5);
  dm = vec4(0.0);
  dm.y = -0.25 * (hamKS(x + vec3(eps, 0, 0), mom) - hamKS(x - vec3(eps, 0, 0), mom)) / eps;
  dm.z = -0.25 * (hamKS(x + vec3(0, eps, 0), mom) - hamKS(x - vec3(0, eps, 0), mom)) / eps;
  dm.w = -0.25 * (hamKS(x + vec3(0, 0, eps), mom) - hamKS(x - vec3(0, 0, eps), mom)) / eps;
}
void kerrStep(inout vec3 x, inout vec4 mom, inout float T, float ds) {
  vec3 k1x; float k1t; vec4 k1m;
  kerrRHS(x, mom, k1x, k1t, k1m);
  vec3 x2 = x + 0.5 * ds * k1x; vec4 m2 = mom + 0.5 * ds * k1m;
  vec3 k2x; float k2t; vec4 k2m;
  kerrRHS(x2, m2, k2x, k2t, k2m);
  vec3 x3 = x + 0.5 * ds * k2x; vec4 m3 = mom + 0.5 * ds * k2m;
  vec3 k3x; float k3t; vec4 k3m;
  kerrRHS(x3, m3, k3x, k3t, k3m);
  vec3 x4 = x + ds * k3x; vec4 m4 = mom + ds * k3m;
  vec3 k4x; float k4t; vec4 k4m;
  kerrRHS(x4, m4, k4x, k4t, k4m);
  x += ds / 6.0 * (k1x + 2.0 * k2x + 2.0 * k3x + k4x);
  mom += ds / 6.0 * (k1m + 2.0 * k2m + 2.0 * k3m + k4m);
  T += ds / 6.0 * (k1t + 2.0 * k2t + 2.0 * k3t + k4t);
}

vec3 jetGlow(vec3 x0, vec3 x1, vec3 pdir) {
  if (uJets < 0.5 || uSpin < 0.1 || uDiskOn < 0.5) return vec3(0);
  vec3 xm = 0.5 * (x0 + x1);
  float y = abs(xm.y);
  if (y < uRh * 0.7) return vec3(0);
  float rho = length(xm.xz);
  float width = 0.28 + 0.045 * y;
  float dens = exp(-rho * rho / (width * width)) * smoothstep(uRh * 0.8, uRh + 0.6, y) * exp(-y / 16.0);
  if (dens < 0.01) return vec3(0);
  float toward = xm.y > 0.0 ? 1.0 : -1.0;
  float mu = clamp(dot(normalize(pdir), vec3(0.0, toward, 0.0)), -0.95, 0.95);
  float beta = 0.92;
  float gjet = 1.0 / max(1.0 - beta * mu, 0.18); // approaching jet brighter
  float beam = gjet * gjet * gjet;
  beam = beam / (1.0 + beam / 6.0);
  float spin2 = uSpin * uSpin;
  return bandShade(18000.0, 1.0, 1.0) * dens * spin2 * beam * 0.16;
}

float ergoShell(vec3 x) {
  if (uErgo < 0.5 || uSpin < 0.02) return 0.0;
  float r = ksR(x);
  float c = x.y / max(r, 1e-4);
  float re = uM + sqrt(max(uM * uM - uSpin * uSpin * c * c, 0.0));
  return exp(-pow((r - re) / 0.08, 2.0));
}

void main() {
  vec2 px = gl_FragCoord.xy - uView.xy + uJitter.xy;
  vec2 ndc = (px * 2.0 - uView.zw) / uView.w;
  vec3 n = normalize(uCamBasis * vec3(ndc * uTanFov, 1.0));
  n = aberrate(n, uBeta);
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)) + uJitter.z));

  // Photon with unit local frequency arriving from direction n.
  vec3 rhat = normalize(uCamPos);
  float nr = dot(n, rhat);
  float E = uObs.x - nr * uObs.y;
  vec3 x = uCamPos;
  vec3 p = (n - nr * rhat) - (uObs.y - nr * uObs.x) * rhat;  // p = -k, points into the past
  vec4 kmom = vec4(0.0);
  bool kerr = uSpin > 0.001;
  if (kerr) {
    // Look direction n: the past ray leaves the camera along +n, toward the scene.
    vec4 kfut = uTetT + n.x * uTetR + n.y * uTetU + n.z * uTetF;
    kmom = -lowerKS(kfut, x);
    E = clamp(abs(kmom.x), 0.08, 8.0);
    p = -raiseKS(kmom, x).yzw;
  }

  vec3 col = vec3(0);
  float tr = 1.0;
  vec3 c0 = cross(x, p);
  float L2 = dot(c0, c0);
  float K = -3.0 * uM * L2;
  float T = uT;
  float r = length(x);
  float rate = timeRate(r, -dot(p, x) / r, E, L2);
  float path = 0.0;
  int fate = 0;            // 0 sky, 1 horizon, 2 blocked, 3 black (no exterior source)
  int bounces = 0;
  int hitType = -1; vec3 hitQ = vec3(0), hitD = vec3(0); float hitG = 0.0;

  // Inside the horizon only photons with E > 0 came from our universe.
  if (r < uRh && E <= 0.0) fate = 3;

  if (fate == 0) for (int i = 0; i < MAX_STEPS; i++) {
    if (i >= uSteps) { fate = r < 6.0 * uM ? 1 : 0; break; }
    bool inward = dot(p, x) < 0.0;
    float st = uKappa * r;
    st *= mix(0.45, 1.0, smoothstep(0.0, 1.6 * uM, abs(r - 3.0 * uM)));
    if (inward) st = min(st, 0.35 * abs(r - uRh) + 0.004 * uM);
    else if (r > uRout) st *= 2.0;
    float ds = st / max(length(p), 1e-4);

    vec3 x1;
    vec3 p1;
    float T1;
    if (kerr) {
      x1 = x; p1 = p; T1 = T;
      vec4 m = kmom;
      ds = st / max(length(raiseKS(kmom, x).yzw), 1e-4);
      kerrStep(x1, m, T1, ds);
      kmom = m;
      p1 = -raiseKS(kmom, x1).yzw;
    } else {
      vec3 k1 = accel(x, K);
      vec3 p2 = p + 0.5 * ds * k1;
      vec3 k2 = accel(x + 0.5 * ds * p, K);
      vec3 p3 = p + 0.5 * ds * k2;
      vec3 k3 = accel(x + 0.5 * ds * p2, K);
      vec3 p4 = p + ds * k3;
      vec3 k4 = accel(x + ds * p3, K);
      x1 = x + ds / 6.0 * (p + 2.0 * p2 + 2.0 * p3 + p4);
      p1 = p + ds / 6.0 * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
      float rtmp = length(x1);
      float rate1 = timeRate(rtmp, -dot(p1, x1) / rtmp, E, L2);
      T1 = T + 0.5 * ds * (rate + rate1);
    }
    float r1 = kerr ? ksR(x1) : length(x1);
    float rate1 = kerr ? 0.0 : timeRate(r1, -dot(p1, x1) / max(r1, 1e-4), E, L2);
    path += st;

    if (uDiskOn > 0.5) diskSegment(x, x1, p1, T, T1, E, fract(jitter + float(i) * 0.61803), col, tr);
    col += tr * jetGlow(x, x1, p1) * st;
    col += tr * vec3(0.35, 0.75, 1.0) * ergoShell(0.5 * (x + x1)) * st * 0.35;

    // All worldlines lie on one radial line, so one cheap test rejects most steps.
    vec3 xm = 0.5 * (x + x1);
    float along = dot(xm, uAxis);
    vec3 offv = xm - uAxis * along;
    float off = length(offv);
    if (uObjCount > 0 && (uJohn3D > 0.5 || (along > -1.0 && off < 3.2 + 0.6 * st))) {
      for (int j = 0; j < MAX_OBJ; j++) {
        if (j >= uObjCount) break;
        if (uObjP[j].w > 0.5 && path < uSelfSkip) continue;
        if (!rowVisible(j, 0.5 * (T + T1))) continue;
        int type = int(uObjT[j].z);
        if (uTrueScale > 0.5 && type <= 1) continue;
        float R = uObjT[j].w;
        // Position at the retarded time of each end of the segment
        vec3 jpos0 = (type == 1 && uJohn3D > 0.5) ? uJohnPos : uAxis * rowR(j, T);
        vec3 jpos1 = (type == 1 && uJohn3D > 0.5) ? uJohnPos : uAxis * rowR(j, T1);
        vec3 a = x - jpos0, b = x1 - jpos1;
        vec3 d = b - a;
        float dl = length(d);
        vec3 dn = d / max(dl, 1e-6);
        float tb = -dot(a, dn);
        if (type >= 4) {  // light pulse: additive glow
          float m2 = dot(a, a) - tb * tb;
          float cov = clamp(tb + 0.5 * dl, 0.0, dl) > 0.0 && tb > 0.0 && tb <= dl ? 1.0 : 0.0;
          vec3 pc = type == 4 ? vec3(1.0, 0.36, 0.1) : vec3(0.16, 0.5, 1.0);
          // Light scattered by static dust along the beam; faded near the receiver to avoid a blinding flash
          float gp = smoothstep(0.6, 3.5, path) * sqrt(max(fOf(rowR(j, T)), 0.0)) / max(E, 0.05);
          col += tr * cov * pc * exp(-m2 / (R * R * 0.18)) * 2.6 * min(gp * gp, 3.0);
          continue;
        }
        if (type <= 1 && uJet[j].x > 0.02) {
          float pr = R * 5.0;
          float pcc = dot(a, a) - pr * pr;
          float pdisc = tb * tb - pcc;
          if (pdisc > 0.0) {
            float ps0 = max(tb - sqrt(pdisc), 0.0), ps1 = min(tb + sqrt(pdisc), dl);
            if (ps1 > ps0) {
              float Thp = mix(T, T1, 0.5 * (ps0 + ps1) / max(dl, 1e-6));
              float rop = rowR(j, Thp);
              float ep = uObjP[j].x, urp = 0.0, fp = fOf(rop);
              if (ep < -90.0) ep = sqrt(max(fp, 1e-4));
              else urp = sign(rowR(j, Thp + 0.15) - rowR(j, Thp - 0.15)) * sqrt(max(ep * ep - fp, 0.0));
              float gp = gRadial(rop, E, -dot(p1, x1) / r1, L2, ep, urp);
              float g2p = gp * gp;
              vec3 exhaustLocal = vec3(dot(uJet[j].yzw, uAxis), dot(uJet[j].yzw, uSide), dot(uJet[j].yzw, uUp));
              vec3 plume = plumeGlow(toLocal(a, R), toLocal(b, R), uJet[j].x, exhaustLocal, uClock);
              col += tr * plume * min(g2p * g2p, 40.0);
            }
          }
        }
        float cc = dot(a, a) - R * R;
        float disc = tb * tb - cc;
        if (disc <= 0.0) continue;
        float s0 = max(tb - sqrt(disc), 0.0), s1 = min(tb + sqrt(disc), dl);
        if (s1 <= s0) continue;
        vec3 q0 = vec3(dot(a, uAxis), dot(a, uSide), dot(a, uUp)) / R;
        vec3 qd = vec3(dot(dn, uAxis), dot(dn, uSide), dot(dn, uUp));
        float s = s0 / R, sEnd = s1 / R;
        bool hit = false;
        for (int m = 0; m < 28; m++) {
          float dist = shipSdf(q0 + qd * s, type);
          if (dist < 0.008) { hit = true; break; }
          s += dist * 0.85;
          if (s > sEnd) break;
        }
        if (hit) {
          float Th = mix(T, T1, s * R / max(dl, 1e-6));
          float ro = rowR(j, Th);
          float e = uObjP[j].x, ur = 0.0, f = fOf(ro);
          if (e < -90.0) e = sqrt(max(f, 1e-4));
          else ur = sign(rowR(j, Th + 0.15) - rowR(j, Th - 0.15)) * sqrt(max(e * e - f, 0.0));
          hitG = gRadial(ro, E, -dot(p1, x1) / r1, L2, e, ur);
          hitType = type; hitQ = q0 + qd * s; hitD = qd;
          fate = 2;
          break;
        }
      }
      if (fate == 2) break;
    }

    // Tether and photon-sphere laser: thin emissive filaments
    if (uCable.y > -0.5 && off < 0.4 + st) {
      vec3 a = x - uAxis * dot(x, uAxis), b = x1 - uAxis * dot(x1, uAxis);
      vec3 d = b - a;
      float s = clamp(-dot(a, d) / max(dot(d, d), 1e-9), 0.0, 1.0);
      float dist = length(a + d * s);
      float al = mix(dot(x, uAxis), dot(x1, uAxis), s);
      float lo = max(rowR(int(uCable.y), T), uCableBreak);
      float wdt = 0.022 + 0.0009 * path;
      if (al > lo && al < uCable.x && s > 0.0 && s < 1.0) {
        float f = max(fOf(al), 1e-4);
        float gc = min(sqrt(f) / max(E, 0.05), 2.0);
        col += tr * vec3(1.0, 0.82, 0.45) * exp(-dist * dist / (wdt * wdt)) * 1.6 * gc * gc;
      }
    }
    if (uLoop > 0.5 && r < 4.5 && path > 0.3) {
      vec3 up = cross(uAxis, uSide);
      float h = dot(xm, up);
      float dist = length(vec2(h, length(xm - up * h) - 3.0));
      float ph = atan(dot(xm, uSide), dot(xm, uAxis));
      float beat = 0.5 + 0.5 * cos(3.0 * (ph - T * 0.19245));
      col += tr * vec3(0.12, 1.0, 0.35) * exp(-dist * dist / 0.0022) * st * (0.5 + 4.0 * pow(beat, 8.0));
    }

    vec3 xp = x; float rp = r;
    x = x1; p = p1; T = T1; r = r1; rate = rate1;
    if (tr < 0.01) { fate = 2; break; }
    inward = dot(p, x) < 0.0;
    float rs = uHorizonMode > 0 ? uRh * 1.015 : uRh * 1.002;
    float rStop = kerr ? ksR(x) : r;
    if (rStop < rs && inward) { fate = 1; break; }
    if (!inward && r > uWall) {   // reflecting AdS boundary, regulated at finite r
      vec3 rh = normalize(mix(xp, x, clamp((uWall - rp) / max(r - rp, 1e-5), 0.0, 1.0)));
      if (uHolo.x > 0.5) {
        float la = asin(clamp(rh.y, -1.0, 1.0)), lo = atan(rh.z, rh.x);
        vec2 gr = abs(fract(vec2(la, lo) * 12.0 / PI) - 0.5);
        float line = smoothstep(0.46, 0.495, max(gr.x, gr.y));
        float ang = acos(clamp(dot(rh, uAxis), -1.0, 1.0));
        float blob = exp(-ang * ang / (2.0 * uHolo.y * uHolo.y)) / (0.35 + 3.0 * uHolo.y);
        col += tr * (vec3(0.05, 0.35, 0.5) * line * 0.5 + vec3(0.1, 0.8, 1.0) * blob * 0.5);
      } else col += tr * vec3(0.012, 0.02, 0.045);
      if (bounces >= 2) { fate = 0; break; }
      bounces++;
      p -= 2.0 * dot(p, rh) * rh;
      x = rh * uWall * 0.9995; r = uWall * 0.9995;
      rate = timeRate(r, -dot(p, x) / r, E, L2);
      tr *= 0.75;
    } else if (!inward && (kerr ? ksR(x) : r) > uRSky) { fate = 0; break; }
  }

  vec3 dir = normalize(p);
  float w = length(fwidth(dir));
  if (fate == 0 && tr > 0.005) {
    col += tr * sky(dir, w, 1.0 / max(E, 0.02));
  } else if (fate == 1) {
    if (uHorizonMode > 0) col += tr * horizonSurface(normalize(x), E);
    if (uHawking.y > 0.0) {
      // Geometric-optics Hawking emission: the capture cross-section glows as a blackbody
      float Th = uHawking.x / max(E, 0.05);
      col += tr * bbColor(Th) * uHawking.y;
    }
  } else if (fate == 2 && hitType >= 0) {
    vec3 c = shipShade(hitQ, hitD, hitType);
    vec3 tint = bandShade(6000.0, hitG, 1.0) / max(bandShade(6000.0, 1.0, 1.0), vec3(0.04));
    float g2 = hitG * hitG;
    col += tr * c * tint * min(g2 * g2, 40.0) * 1.3;
  }
  if (uBodyCount > 0) {
    vec3 rd = n;
    float best = 1e9;
    vec3 bodyCol = vec3(0);
    bool bodyHit = false;
    for (int i = 0; i < 5; i++) {
      if (i >= uBodyCount) break;
      vec3 rel = uBodyRel[i];
      float rad = uBodyRad[i].x;
      float ice = uBodyRad[i].w;
      float seed = uBodyRad[i].z;
      float b = dot(rd, rel);
      float c = dot(rel, rel) - rad * rad * 1.08;
      float disc = b * b - c;
      float tFar = b + sqrt(max(disc, 0.0));
      if (disc < 0.0 || tFar < 0.0) continue;
      float t = max(b - sqrt(disc), 0.0);
      if (t > best) continue;
      if (uBodyVel[i].w < -0.5) {
        // Stars store spin slot as -1. Emissive photosphere with a soft corona.
        vec3 hit = rd * t;
        vec3 nrm = normalize(hit - rel);
        float limb = pow(max(dot(nrm, -rd), 0.0), 0.45);
        vec3 emit = uBodyCol[i] * (1.8 + 2.6 * limb);
        float g = 1.0 + 1.6 * dot(normalize(uBodyVel[i].xyz + vec3(1e-5)), -rd) * length(uBodyVel[i].xyz);
        float shift = clamp(g, 0.55, 3.2);
        bodyCol = emit * shift;
        bodyCol *= mix(vec3(1.15, 0.72, 0.55), vec3(0.75, 0.9, 1.2), smoothstep(0.7, 1.6, shift));
        bodyCol += uBodyCol[i] * 0.45;
        best = t;
        bodyHit = true;
      } else {
        float relief = uBodyRad[i].y;
        float t1 = b + sqrt(disc);
        float stepT = max((t1 - t) / 48.0, 2.0 / max(uMeter, 1.0));
        float tt = max(t, 0.0);
        bool hit = false;
        for (int k = 0; k < 64; k++) {
          vec3 p = rd * tt;
          vec3 local = p - rel;
          float dist = length(local);
          vec3 dir = local / max(dist, 1e-8);
          float ang = uBodyVel[i].w;
          vec3 spun = vec3(cos(ang) * dir.x + sin(ang) * dir.z, dir.y, -sin(ang) * dir.x + cos(ang) * dir.z);
          float h = terrain(spun, seed, ice, rad) * relief;
          if (dist < rad + h) { hit = true; break; }
          tt += max(stepT, (dist - rad - relief) * 0.55);
          if (tt > t1) break;
        }
        if (!hit) continue;
        vec3 p = rd * tt;
        vec3 local = p - rel;
        vec3 dir = normalize(local);
        float ang = uBodyVel[i].w;
        vec3 spun = vec3(cos(ang) * dir.x + sin(ang) * dir.z, dir.y, -sin(ang) * dir.x + cos(ang) * dir.z);
        float e = 2.2 / max(rad * uMeter, 1.0);
        float hx = terrain(normalize(spun + vec3(e, 0, 0)), seed, ice, rad) - terrain(normalize(spun - vec3(e, 0, 0)), seed, ice, rad);
        float hy = terrain(normalize(spun + vec3(0, e, 0)), seed, ice, rad) - terrain(normalize(spun - vec3(0, e, 0)), seed, ice, rad);
        float hz = terrain(normalize(spun + vec3(0, 0, e)), seed, ice, rad) - terrain(normalize(spun - vec3(0, 0, e)), seed, ice, rad);
        // terrain() is height / relief, so convert the finite difference back into a surface slope.
        float span = max(2.0 * e * rad, 1e-8);
        vec3 nrm = normalize(dir - vec3(hx, hy, hz) * relief / span);
        vec3 light = normalize(-(uCamPos + rd * tt));
        float key = max(dot(nrm, light), 0.0);
        float hemi = 0.5 + 0.5 * dot(nrm, dir);
        float h = terrain(spun, seed, ice, rad);
        float grain = bodyNoise(spun * (max(rad * uMeter, 1.0) / 4.5), seed + 131.0);
        float crevice = smoothstep(-0.15, 0.45, h);
        vec3 base = uBodyCol[i] * (0.10 + 1.15 * key + 0.08 * hemi) * (0.48 + 0.52 * crevice) * (0.78 + 0.44 * grain);
        if (ice > 0.5) base = mix(base, vec3(0.86, 0.93, 0.98), smoothstep(-0.2, 0.55, h));
        else base = mix(base * vec3(0.55, 0.42, 0.34), base, smoothstep(-0.35, 0.4, h));
        float rim = pow(1.0 - max(dot(nrm, -rd), 0.0), 2.4);
        base += uBodyCol[i] * rim * 0.22;
        if (uAglM < 500.0) {
          vec3 toShip = normalize(uJohnRel - rd * tt);
          float spot = pow(max(dot(nrm, toShip), 0.0), 8.0) * (1.0 - uAglM / 500.0);
          base += vec3(1.0, 0.92, 0.75) * spot * 0.85;
          vec3 nadir = normalize(uJohnRel - rel);
          float under = length(cross(dir - nadir, dir));
          float ring = smoothstep(0.012, 0.004, abs(under - 0.018)) * (1.0 - uAglM / 500.0);
          base += vec3(0.35, 0.85, 1.0) * ring;
          base *= 1.0 - 0.28 * smoothstep(0.03, 0.0, under) * (1.0 - uAglM / 500.0);
        }
        bodyCol = base;
        best = tt;
        bodyHit = true;
      }
    }
    if (bodyHit) {
      col = bodyCol;
      tr = 0.0;
    }
    for (int i = 0; i < 5; i++) {
      if (i >= uBodyCount) break;
      if (uBodyVel[i].w >= -0.5) continue;
      vec3 rel = uBodyRel[i];
      float rad = uBodyRad[i].x;
      float along = dot(rd, rel);
      if (along < 0.0) continue;
      float miss = length(rel - rd * along);
      float corona = rad * 3.4;
      if (miss < rad * 0.98 || miss > corona) continue;
      float glow = pow(1.0 - miss / corona, 2.2);
      col += uBodyCol[i] * glow * 1.8;
    }
  }
  gLegs = uLegs;
  if (uTrueScale > 0.5) {
    vec3 rd = n;
    for (int s = 0; s < 2; s++) {
      float draw = s == 0 ? uDrawJohn : uDrawMary;
      if (draw < 0.5) continue;
      vec3 rel = s == 0 ? uJohnRel : uMaryRel;
      vec3 fwd = s == 0 ? uJohnFwd : uMaryFwd;
      vec3 upv = s == 0 ? uJohnUp : uMaryUp;
      float tHit = -1.0;
      float t = 0.0;
      for (int k = 0; k < 48; k++) {
        vec3 pnt = rd * t;
        vec3 q = shipLocal(pnt - rel, fwd, upv) / max(uShipHalf, 1e-12);
        float d = starshipSdf(q) * uShipHalf;
        if (d < uShipHalf * 0.02) { tHit = t; break; }
        t += max(d, uShipHalf * 0.04);
        if (t > length(rel) + 8.0 * uShipHalf) break;
      }
      if (tHit > 0.0) {
        vec3 q = shipLocal(rd * tHit - rel, fwd, upv) / max(uShipHalf, 1e-12);
        vec3 c = starshipShade(q, shipLocal(rd, fwd, upv), s == 0 ? 1.0 : 0.0);
        if (s == 0 && uMainBurn > 0.02 && q.z < -0.78) c += vec3(0.55, 0.78, 1.0) * (1.8 * uMainBurn);
        col = c * 1.4;
        tr = 0.0;
      } else if (s == 0 && (uMainBurn > 0.02 || length(uRcs) > 0.02)) {
        float along = dot(rel, rd);
        if (along > 0.0) {
          vec3 miss = rel - rd * along;
          float plume = exp(-dot(miss, miss) / max(uShipHalf * uShipHalf * 0.08, 1e-20));
          float diamond = 0.65 + 0.35 * sin(along / max(uShipHalf, 1e-12) * 18.0);
          col += vec3(0.62, 0.82, 1.0) * plume * diamond * (1.1 * uMainBurn + 0.35 * length(uRcs));
          col += vec3(0.85, 0.92, 1.0) * plume * 0.35 * length(uRcs);
        }
      }
    }
    for (int p = 0; p < 8; p++) {
      if (p >= uPeerCount) break;
      vec3 rel = uPeerRel[p];
      float span = length(rel);
      if (span > 400.0 * uShipHalf) continue;
      float along = dot(rel, rd);
      if (along < 0.0) continue;
      if (length(rel - rd * along) > 3.0 * uShipHalf) continue;
      gLegs = uPeerFx[p].z;
      float tHit = -1.0;
      float t = 0.0;
      for (int k = 0; k < 40; k++) {
        vec3 pnt = rd * t;
        vec3 q = shipLocal(pnt - rel, uPeerFwd[p], uPeerUp[p]) / max(uShipHalf, 1e-12);
        float d = starshipSdf(q) * uShipHalf;
        if (d < uShipHalf * 0.02) { tHit = t; break; }
        t += max(d, uShipHalf * 0.04);
        if (t > length(rel) + 8.0 * uShipHalf) break;
      }
      if (tHit > 0.0) {
        vec3 q = shipLocal(rd * tHit - rel, uPeerFwd[p], uPeerUp[p]) / max(uShipHalf, 1e-12);
        vec3 c = starshipShade(q, shipLocal(rd, uPeerFwd[p], uPeerUp[p]), uPeerFx[p].w);
        if (uPeerFx[p].x > 0.02 && q.z < -0.62) c += vec3(1.0, 0.55, 0.22) * (1.4 * uPeerFx[p].x);
        col = c * 1.4;
        tr = 0.0;
      } else if (uPeerFx[p].x > 0.02 || uPeerFx[p].y > 0.02) {
        float along = dot(rel, rd);
        if (along > 0.0) {
          vec3 miss = rel - rd * along;
          float plume = exp(-dot(miss, miss) / max(uShipHalf * uShipHalf * 0.08, 1e-20));
          col += vec3(1.0, 0.62, 0.28) * plume * (0.8 * uPeerFx[p].x + 0.45 * uPeerFx[p].y);
        }
      }
    }
    gLegs = uLegs;
  }
  if (uDust > 0.02) {
    // Keep the plume under the hull. The cockpit camera sits on the ship, so a plume centred on the camera would wash out the whole sky.
    vec3 dustPos = uJohnRel - uJohnUp * uShipHalf * 1.15;
    float along = dot(dustPos, n);
    if (along > 0.0) {
      vec3 miss = dustPos - n * along;
      float plume = exp(-dot(miss, miss) / max(uShipHalf * uShipHalf * 1.6, 1e-20));
      col += vec3(0.55, 0.42, 0.28) * plume * uDust * 0.55;
    }
  }
  outColor = vec4(min(max(col * uGain, vec3(0)), vec3(400.0)), 1.0);
}
