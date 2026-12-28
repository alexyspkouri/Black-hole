/**
 * Schwarzschild-(anti-)de Sitter geometry, units G = c = M = 1.
 *
 * Horizon-penetrating time T:   ds² = -f dT² + 2h dT dr + (1-h²)/f dr² + r² dΩ²
 * With h² = 1 - f this is exactly the Gullstrand-Painlevé form
 *                               ds² = -f dT² + 2√(1-f) dT dr + dr² + r² dΩ².
 * For Λ < 0 the river speed √(1-f) turns imaginary far out; there we take h = 0,
 * i.e. T continues as a static time slice. T, r and all worldlines stay regular at
 * the horizon either way, because h = 1 there.
 */
export interface Geometry {
  M: number
  lam: number
  /** Kerr spin a/M. Zero keeps the Schwarzschild-(A)dS path. */
  a?: number
}

export const fOf = (r: number, g: Geometry) => 1 - (2 * g.M) / r - (g.lam * r * r) / 3
export const dfOf = (r: number, g: Geometry) => (2 * g.M) / (r * r) - (2 * g.lam * r) / 3
export const hOf = (r: number, g: Geometry) => Math.sqrt(Math.max(1 - fOf(r, g), 0))

function bisect(fn: (x: number) => number, a: number, b: number) {
  let fa = fn(a)
  for (let i = 0; i < 80; i++) {
    const m = 0.5 * (a + b)
    const fm = fn(m)
    if (fa * fm <= 0) b = m
    else {
      a = m
      fa = fm
    }
  }
  return 0.5 * (a + b)
}

/** Black hole horizon: the smallest positive root of f, or the Kerr outer horizon. */
export function horizonRadius(g: Geometry): number {
  if ((g.a ?? 0) > 1e-6 && Math.abs(g.lam) < 1e-12) return g.M + Math.sqrt(Math.max(g.M * g.M - g.a! * g.a!, 0))
  return bisect((r) => fOf(r, g), 1e-4 * g.M, 3 * g.M)
}

/** Cosmological horizon r_c for Λ > 0, otherwise Infinity. */
export function cosmologicalHorizon(g: Geometry): number {
  if (g.lam <= 0) return Infinity
  return bisect((r) => fOf(r, g), 3 * g.M, 2 * Math.sqrt(3 / g.lam))
}

/** Radius where attraction and cosmic repulsion balance (Λ > 0). */
export const staticRadius = (g: Geometry) => (g.lam > 0 ? Math.cbrt((3 * g.M) / g.lam) : Infinity)

/**
 * Radial band of stable circular orbits. L²(r) = r²(M/r - Λr²/3)/(1 - 3M/r)
 * must increase outward. For Λ M² > 4/5625 no stable orbit exists at all.
 */
export function stableDiskBand(g: Geometry, rOut: number): { rin: number; rout: number } | null {
  const spin = g.a ?? 0
  if (spin > 1e-6 && Math.abs(g.lam) < 1e-12) {
    const chi = Math.max(-0.999, Math.min(0.999, spin / g.M))
    const z1 = 1 + Math.cbrt(1 - chi * chi) * (Math.cbrt(1 + chi) + Math.cbrt(1 - chi))
    const z2 = Math.sqrt(3 * chi * chi + z1 * z1)
    const rin = g.M * (3 + z2 - Math.sqrt(Math.max((3 - z1) * (3 + z1 + 2 * z2), 0)))
    return { rin: Math.max(rin, horizonRadius(g) * 1.02), rout: rOut }
  }
  const L2 = (r: number) => (r * r * (g.M / r - (g.lam * r * r) / 3)) / (1 - (3 * g.M) / r)
  let rin = 0
  let rout = 0
  const dr = 0.01 * g.M
  for (let r = 3.2 * g.M; r < rOut; r += dr) {
    const stable = L2(r + dr) > L2(r) && L2(r) > 0
    if (stable && !rin) rin = r
    if (stable) rout = r + dr
    if (!stable && rin) break
  }
  return rin && rout - rin > 0.5 * g.M ? { rin, rout: Math.min(rout, rOut) } : null
}

export interface Path {
  tau: Float64Array
  T: Float64Array
  r: Float64Array
  /** Killing energy per unit mass (conserved, may be negative inside the horizon). */
  e: number
  end: 'singularity' | 'surface' | 'escaped' | 'timeout'
}

/** dT/dτ for a radial timelike path, written so it is finite at f = 0 when infalling. */
export function dTdTau(r: number, ur: number, e: number, g: Geometry): number {
  const f = fOf(r, g)
  const h = hOf(r, g)
  if (h > 0 && ur < 0) return (1 + e * e - f) / (e - h * ur)
  return (e + h * ur) / f
}

export interface IntegrateOpts {
  rStop?: number
  rEscape?: number
  maxT?: number
}

/**
 * Radial timelike geodesic. d²r/dτ² = -f'(r)/2 is exact and has no coordinate
 * singularity at f = 0, so the same RK4 loop runs from outside to r → 0.
 */
export function integrateRadial(
  r0: number,
  ur0: number,
  e: number,
  T0: number,
  g: Geometry,
  o: IntegrateOpts = {},
): Path {
  const rStop = o.rStop ?? 0.02
  const rEscape = o.rEscape ?? 80
  const maxT = o.maxT ?? 900
  const rh = horizonRadius(g)
  const taus = [0]
  const Ts = [T0]
  const rs = [r0]
  let r = r0
  let u = ur0
  let T = T0
  let tau = 0
  let end: Path['end'] = 'timeout'
  const acc = (x: number) => -0.5 * dfOf(x, g)
  for (let i = 0; i < 20000; i++) {
    // Fine sampling at the horizon: a distant observer sees that sliver stretched over all late times.
    const d = Math.min(0.012 * Math.pow(r, 1.5), 0.25, 0.08 * Math.abs(r - rh) + 2e-4)
    const k1r = u
    const k1u = acc(r)
    const r2 = r + 0.5 * d * k1r
    const u2 = u + 0.5 * d * k1u
    const k2u = acc(r2)
    const r3 = r + 0.5 * d * u2
    const u3 = u + 0.5 * d * k2u
    const k3u = acc(r3)
    const r4 = r + d * u3
    const u4 = u + d * k3u
    const k4u = acc(r4)
    const rn = r + (d / 6) * (k1r + 2 * u2 + 2 * u3 + u4)
    const un = u + (d / 6) * (k1u + 2 * k2u + 2 * k3u + k4u)
    T += (d / 6) * (dTdTau(r, u, e, g) + 4 * dTdTau(r3, u3, e, g) + dTdTau(rn, un, e, g))
    r = rn
    u = un
    tau += d
    taus.push(tau)
    Ts.push(T)
    rs.push(r)
    if (r <= rStop) {
      end = rStop > 0.5 ? 'surface' : 'singularity'
      break
    }
    if (r >= rEscape) {
      end = 'escaped'
      break
    }
    if (T - T0 > maxT) break
  }
  return { tau: Float64Array.from(taus), T: Float64Array.from(Ts), r: Float64Array.from(rs), e, end }
}

/** Radial null path in T. dir = +1 "outward-aimed", -1 inward. */
export function nullSlope(r: number, dir: 1 | -1, g: Geometry): number {
  const f = fOf(r, g)
  const h = hOf(r, g)
  if (dir > 0) return f / (1 + h) // = 1 - √(1-f): negative inside the horizon
  return h > 0 ? -(1 + h) : -f
}

export function integrateNull(
  r0: number,
  T0: number,
  dir: 1 | -1,
  g: Geometry,
  o: { rMax?: number; maxT?: number; stop?: (r: number, T: number) => boolean } = {},
): { T: Float64Array; r: Float64Array; stopped: boolean } {
  const rMax = o.rMax ?? 80
  const maxT = o.maxT ?? 400
  const Ts = [T0]
  const rs = [r0]
  let r = r0
  let T = T0
  let stopped = false
  const s = (x: number) => nullSlope(Math.max(x, 1e-3), dir, g)
  for (let i = 0; i < 6000; i++) {
    const d = Math.min(0.03 * r, 0.25)
    const k1 = s(r)
    const k2 = s(r + 0.5 * d * k1)
    const k3 = s(r + 0.5 * d * k2)
    const k4 = s(r + d * k3)
    r += (d / 6) * (k1 + 2 * k2 + 2 * k3 + k4)
    T += d
    Ts.push(T)
    rs.push(r)
    if (o.stop?.(r, T)) {
      stopped = true
      break
    }
    if (r < 0.02 || r > rMax || T - T0 > maxT) break
  }
  return { T: Float64Array.from(Ts), r: Float64Array.from(rs), stopped }
}

/** Piecewise-linear lookup in a monotonically increasing table. */
export function lookup(xs: Float64Array, ys: Float64Array, x: number): number {
  const n = xs.length
  if (x <= xs[0]) return ys[0]
  if (x >= xs[n - 1]) return ys[n - 1]
  let a = 0
  let b = n - 1
  while (b - a > 1) {
    const m = (a + b) >> 1
    if (xs[m] <= x) a = m
    else b = m
  }
  const t = (x - xs[a]) / (xs[b] - xs[a])
  return ys[a] + t * (ys[b] - ys[a])
}

/**
 * For each sample of an infalling path, the time T at which light emitted there
 * reaches a static receiver at rJ: T_arr = T_emit + ∫ (1+h)/f dr.
 * Infinite at and inside the horizon.
 */
export function arrivalTimes(p: Path, rJ: number, g: Geometry): Float64Array {
  const rh = horizonRadius(g)
  const out = new Float64Array(p.r.length).fill(Infinity)
  const w = (r: number) => (1 + hOf(r, g)) / fOf(r, g)
  // Substituting r = rh + e^y removes the logarithmic divergence from the quadrature.
  const seg = (a: number, b: number) => {
    const ya = Math.log(a - rh)
    const yb = Math.log(b - rh)
    const n = Math.max(2, Math.ceil(Math.abs(yb - ya) / 0.05))
    const d = (yb - ya) / n
    let s = 0
    for (let i = 0; i < n; i++) {
      const x = Math.exp(ya + (i + 0.5) * d)
      s += w(rh + x) * x * d
    }
    return s
  }
  let acc = 0
  let prev = rJ
  for (let i = 0; i < p.r.length; i++) {
    const r = p.r[i]
    if (r <= rh * (1 + 1e-9) || r > rJ) break
    acc += seg(r, prev)
    prev = r
    out[i] = p.T[i] + acc
  }
  return out
}

/** Redshift factor 1+z for Mary → static John (both on the same radial line). */
export function onePlusZMaryToJohn(rM: number, e: number, rJ: number, g: Geometry): number {
  const f = fOf(rM, g)
  if (f <= 0) return Infinity
  return ((e + Math.sqrt(Math.max(e * e - f, 0))) * Math.sqrt(fOf(rJ, g))) / f
}

/** Redshift factor 1+z for static John → Mary. Finite everywhere down to r = 0. */
export function onePlusZJohnToMary(rM: number, e: number, rJ: number, g: Geometry): number {
  return (e + Math.sqrt(Math.max(e * e - fOf(rM, g), 0))) / Math.sqrt(fOf(rJ, g))
}

export type Vec3 = [number, number, number]
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]]
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
export const norm = (a: Vec3): Vec3 => scale(a, 1 / (len(a) || 1))

/**
 * Observer moving radially with 4-velocity (Killing energy e, u^r = ur) and local
 * outward unit vector s = (E: ur, s^r: e). A photon seen in local direction n with
 * unit frequency has conserved energy E and coordinate momentum k:
 */
export function photonFromObserver(n: Vec3, rhat: Vec3, e: number, ur: number): { E: number; k: Vec3 } {
  const nr = dot(n, rhat)
  const E = e - nr * ur
  const kr = ur - nr * e
  return { E, k: [0, 1, 2].map((i) => -n[i] + nr * rhat[i] + kr * rhat[i]) as Vec3 }
}

/**
 * Backward ray step used by the CPU marker projection (same equation as the GPU):
 * d²x/ds² = -3M L² x / r⁵, exact for (r, φ) of null geodesics for every Λ.
 */
export function traceStep(x: Vec3, p: Vec3, L2: number, M: number, ds: number): [Vec3, Vec3] {
  const a = (q: Vec3): Vec3 => {
    const r2 = dot(q, q)
    return scale(q, (-3 * M * L2) / (r2 * r2 * Math.sqrt(r2)))
  }
  const k1 = a(x)
  const p2 = add(p, k1, ds / 2)
  const k2 = a(add(x, p, ds / 2))
  const p3 = add(p, k2, ds / 2)
  const k3 = a(add(x, p2, ds / 2))
  const p4 = add(p, k3, ds)
  const k4 = a(add(x, p3, ds))
  return [
    [0, 1, 2].map((i) => x[i] + (ds / 6) * (p[i] + 2 * p2[i] + 2 * p3[i] + p4[i])) as Vec3,
    [0, 1, 2].map((i) => p[i] + (ds / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i])) as Vec3,
  ]
}

/**
 * Inverse of the shader's relativistic aberration. `dir` is the physical
 * arrival direction; the result is the screen look direction that shows it.
 */
export function unaberrate(dir: Vec3, beta: Vec3): Vec3 {
  const b2 = Math.min(dot(beta, beta), 0.96)
  if (b2 < 1e-8) return dir
  const b = Math.sqrt(b2)
  const bh = scale(beta, 1 / (len(beta) || 1))
  const dPar = dot(dir, bh)
  const dPerp = add(dir, bh, -dPar)
  // Forward map: v = n_perp + γ (n_par + b) bh, then normalize.
  // Invert the parallel boost, then restore a unit look direction.
  const nPar = (dPar - b) / Math.max(1 - b * dPar, 1e-4)
  const nPerpScale = Math.sqrt(Math.max(1 - nPar * nPar, 0)) / Math.max(len(dPerp), 1e-6)
  return norm(add(scale(dPerp, nPerpScale), bh, nPar))
}

/** dT/ds along a backward-traced photon (negative: we look into the past). */
export function dTds(x: Vec3, p: Vec3, E: number, L2: number, g: Geometry): number {
  const r = len(x)
  const f = fOf(r, g)
  const h = hOf(r, g)
  const kr = -dot(p, x) / r
  if (h > 0 && kr < 0) return -(E * E + (h * h * L2) / (r * r)) / (E - h * kr)
  return -(E + h * kr) / f
}

/**
 * Local direction in which a static observer sees the primary image of a target
 * whose position is known as a function of T (light-travel time included).
 * Secant shooting on the signed miss distance at closest approach.
 */
export function imageDirection(
  cam: Vec3,
  T: number,
  e: number,
  ur: number,
  target: (T: number) => Vec3 | null,
  g: Geometry,
): Vec3 | null {
  const rhat = norm(cam)
  const t0 = target(T)
  if (!t0) return null
  const flat = norm(add(t0, cam, -1))
  let tang = add(flat, rhat, -dot(flat, rhat))
  if (len(tang) < 1e-4) return flat
  tang = norm(tang)
  const rh = horizonRadius(g)
  let closest = Infinity
  const miss = (alpha: number): number | null => {
    const n = add(scale(rhat, Math.cos(alpha)), tang, Math.sin(alpha))
    const { E, k } = photonFromObserver(n, rhat, e, ur)
    let x = cam
    let p = scale(k, -1)
    const c = cross(x, p)
    const L2 = dot(c, c)
    let tt = T
    let best = Infinity
    let res: number | null = null
    for (let i = 0; i < 260; i++) {
      const pl = len(p)
      const tgt = target(tt)
      if (tgt) {
        const d = add(tgt, x, -1)
        const dl = len(d)
        const along = dot(d, p) / pl
        if (dl < best) {
          best = dl
          const perp = add(d, p, -along / pl)
          const plane = cross(rhat, tang)
          res = Math.sign(dot(cross(p, perp), plane)) * len(perp)
        }
        if (along < 0 && dl > best * 1.5) break
      }
      const r = len(x)
      if (r < rh * 1.001 && dot(p, x) < 0) break
      if (r > 120) break
      let step = 0.06 * r
      if (dot(p, x) < 0) step = Math.min(step, 0.5 * Math.abs(r - rh) + 0.004)
      if (tgt) step = Math.min(step, Math.max(0.35 * len(add(tgt, x, -1)), 0.02))
      const ds = step / pl
      tt += dTds(x, p, E, L2, g) * ds
      ;[x, p] = traceStep(x, p, L2, g.M, ds)
    }
    closest = best
    return res
  }
  let a0 = Math.acos(Math.max(-1, Math.min(1, dot(flat, rhat))))
  let m0 = miss(a0)
  if (m0 === null) return null
  let a1 = a0 + 0.01
  let m1 = miss(a1)
  for (let i = 0; i < 7 && m1 !== null && Math.abs(m1) > 0.02; i++) {
    const slope = (m1 - (m0 as number)) / (a1 - a0)
    if (Math.abs(slope) < 1e-6) return null
    const a2 = a1 - Math.max(-0.25, Math.min(0.25, m1 / slope))
    a0 = a1
    m0 = m1
    a1 = a2
    m1 = miss(a1)
  }
  // The ray must actually meet the target: an object inside the horizon has no image outside.
  if (m1 === null || Math.abs(m1) > 0.2 || closest > 0.25) return null
  return add(scale(rhat, Math.cos(a1)), tang, Math.sin(a1))
}
