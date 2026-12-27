export const fullscreenVert = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`

/** Tileable 4-channel fbm, baked once on the GPU and used by the disk. */
export const noiseBakeFrag = /* glsl */ `
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 o;
float h(ivec2 p, int per, int s) {
  p = ((p % per) + per) % per;
  uvec3 v = uvec3(p, s) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return float(v.z) / 4294967296.0;
}
float vn(vec2 p, int per, int s) {
  vec2 i = floor(p), f = p - i; f = f*f*f*(f*(f*6.0-15.0)+10.0);
  ivec2 k = ivec2(i);
  return mix(mix(h(k, per, s), h(k+ivec2(1,0), per, s), f.x),
             mix(h(k+ivec2(0,1), per, s), h(k+ivec2(1,1), per, s), f.x), f.y);
}
float fbm(vec2 uv, int base, int s) {
  float a = 0.5, t = 0.0, n = 0.0; int per = base;
  for (int i = 0; i < 6; i++) { t += a * vn(uv * float(per), per, s + i); n += a; a *= 0.58; per *= 2; }
  return t / n;
}
void main() {
  float r = fbm(vUv + 0.05 * vec2(fbm(vUv, 4, 40), fbm(vUv, 4, 50)), 5, 1);
  float g = fbm(vUv, 8, 11);
  // widen the histogram so thresholds in the disk have structure to cut
  o = vec4(clamp(0.5 + (r - 0.5) * 1.9, 0.0, 1.0), clamp(0.5 + (g - 0.5) * 1.9, 0.0, 1.0),
           h(ivec2(gl_FragCoord.xy), 512, 99), h(ivec2(gl_FragCoord.xy) + ivec2(37, 239), 512, 99));
}`

/** Exponential history blend; the weight is per pane and drops to "replace" when its camera moves. */
export const accumFrag = /* glsl */ `
precision highp float;
uniform sampler2D tSrc, tHist; uniform vec3 uBlend; // weight A, weight B, split mode
in vec2 vUv; out vec4 o;
void main() {
  float c = uBlend.z < 0.5 ? 0.0 : uBlend.z < 1.5 ? vUv.x : 1.0 - vUv.y;
  float w = c > 0.5 ? uBlend.y : uBlend.x;
  o = vec4(mix(texture(tHist, vUv).rgb, min(texture(tSrc, vUv).rgb, vec3(80.0)), w), 1.0);
}`

export const downFrag = /* glsl */ `
precision highp float;
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst;
in vec2 vUv; out vec4 o;
vec3 s(vec2 d) { return min(texture(tSrc, vUv + d * uTexel).rgb, vec3(60.0)); }
void main() {
  vec3 c = s(vec2(0)) * 0.125;
  c += (s(vec2(-1,-1)) + s(vec2(1,-1)) + s(vec2(-1,1)) + s(vec2(1,1))) * 0.125;
  c += (s(vec2(-2,0)) + s(vec2(2,0)) + s(vec2(0,-2)) + s(vec2(0,2))) * 0.0625;
  c += (s(vec2(-2,-2)) + s(vec2(2,-2)) + s(vec2(-2,2)) + s(vec2(2,2))) * 0.03125;
  if (uFirst > 0.5) {               // selective bloom: soft knee around 1.0
    float l = max(c.r, max(c.g, c.b));
    float k = clamp(l - 0.55, 0.0, 0.9); k = k * k / 1.8;
    c *= max(k, l - 1.0) / max(l, 1e-4);
  }
  o = vec4(c, 1.0);
}`

export const upFrag = /* glsl */ `
precision highp float;
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uGain;
in vec2 vUv; out vec4 o;
vec3 s(float x, float y) { return texture(tSrc, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  vec3 c = s(0.,0.) * 4.0 + (s(-1.,0.) + s(1.,0.) + s(0.,-1.) + s(0.,1.)) * 2.0
         + s(-1.,-1.) + s(1.,-1.) + s(-1.,1.) + s(1.,1.);
  o = vec4(c / 16.0 * uGain, 1.0);
}`

export const compositeFrag = /* glsl */ `
precision highp float;
uniform sampler2D tScene, tBloom; uniform vec2 uTexel; uniform float uExposure, uBloom, uTime;
uniform vec4 uFade; // per-pane fade to white/black: amountA, whiteA, amountB, whiteB
uniform vec3 uSplit; // 0 none / 1 side-by-side / 2 stacked, seam position
in vec2 vUv; out vec4 o;
// ACES filmic (Stephen Hill's RRT+ODT fit)
vec3 aces(vec3 c) {
  c = mat3(0.59719,0.07600,0.02840, 0.35458,0.90834,0.13383, 0.04823,0.01566,0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  c = mat3(1.60475,-0.10208,-0.00327, -0.53108,1.10813,-0.07276, -0.07367,-0.00605,1.07602) * c;
  return clamp(c, 0.0, 1.0);
}
vec3 tap(vec2 d) { return aces(texture(tScene, vUv + d * uTexel).rgb * uExposure); }
float luma(vec3 c) { return dot(sqrt(c), vec3(0.299, 0.587, 0.114)); }
void main() {
  // Compact FXAA evaluated on tone-mapped values
  vec3 m = texture(tScene, vUv).rgb;
  vec2 e = vec2(0.5);
  float a = luma(tap(vec2(-e.x,-e.y))), b = luma(tap(vec2(e.x,-e.y))), c = luma(tap(vec2(-e.x,e.y))), d = luma(tap(e));
  float mm = luma(aces(m * uExposure));
  float lo = min(mm, min(min(a,b),min(c,d))), hi = max(mm, max(max(a,b),max(c,d)));
  if (hi - lo > max(0.06, hi * 0.14)) {
    vec2 dir = vec2(-((a + b) - (c + d)), (a + c) - (b + d));
    float rc = 1.0 / (min(abs(dir.x), abs(dir.y)) + max((a+b+c+d) * 0.03, 0.008));
    dir = clamp(dir * rc, -6.0, 6.0) * uTexel;
    vec3 r1 = 0.5 * (texture(tScene, vUv - dir / 6.0).rgb + texture(tScene, vUv + dir / 6.0).rgb);
    vec3 r2 = 0.5 * r1 + 0.25 * (texture(tScene, vUv - dir * 0.5).rgb + texture(tScene, vUv + dir * 0.5).rgb);
    float l2 = luma(aces(r2 * uExposure));
    m = (l2 < lo || l2 > hi) ? r1 : r2;
  }
  vec3 col = m + texture(tBloom, vUv).rgb * uBloom;
  float coord = uSplit.x < 0.5 ? 0.0 : uSplit.x < 1.5 ? vUv.x : 1.0 - vUv.y;
  bool second = uSplit.x > 0.5 && coord > 0.5;
  vec2 fd = second ? uFade.zw : uFade.xy;
  col = mix(col, vec3(fd.y * 6.0, fd.y * 4.6, fd.y * 3.4), fd.x);
  col = aces(col * uExposure);
  if (uSplit.x > 0.5) {
    float px = uSplit.x < 1.5 ? uSplit.y : uSplit.z;
    if (abs(coord - 0.5) * px < 1.0) col = vec3(0.16, 0.18, 0.22);
  }
  col = mix(col * 12.92, 1.055 * pow(max(col, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, col));
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  o = vec4(col + (n - 0.5) / 255.0, 1.0);
}`
