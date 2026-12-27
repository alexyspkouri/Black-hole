/**
 * Kerr geometry in units G = c = M = 1, spin axis +Y to match the renderer.
 * Horizon-penetrating ingoing Kerr-Schild coordinates (t, x, y, z).
 */
import { add, dot, len, norm, scale, type Vec3 } from './metric.ts'

export interface KerrGeo {
  M: number
  a: number
  lam: number
}

export const kerrHorizon = (M: number, a: number) => M + Math.sqrt(Math.max(M * M - a * a, 0))
export const kerrInnerHorizon = (M: number, a: number) => M - Math.sqrt(Math.max(M * M - a * a, 0))

/** Outer ergosphere radius at polar angle θ. Equator: 2M. Pole: r₊. */
export function ergosphereRadius(M: number, a: number, cosTheta: number) {
  return M + Math.sqrt(Math.max(M * M - a * a * cosTheta * cosTheta, 0))
}

/** Bardeen-Press-Teukolsky ISCO. Prograde shrinks from 6M toward M as a → M. */
export function kerrIsco(M: number, a: number, prograde = true) {
  const chi = Math.max(-0.999, Math.min(0.999, a / M))
  const z1 = 1 + Math.cbrt(1 - chi * chi) * (Math.cbrt(1 + chi) + Math.cbrt(1 - chi))
  const z2 = Math.sqrt(3 * chi * chi + z1 * z1)
  const sign = prograde ? -1 : 1
  return M * (3 + z2 + sign * Math.sqrt(Math.max((3 - z1) * (3 + z1 + 2 * z2), 0)))
}

/** Boyer-Lindquist frame-dragging angular velocity ω = −g_tφ / g_φφ. */
export function frameDragOmega(r: number, theta: number, M: number, a: number) {
  const s = Math.sin(theta)
  const rr = r * r
  const aa = a * a
  const sigma = rr + aa * Math.cos(theta) ** 2
  const gtp = -(2 * M * a * r * s * s) / sigma
  const gpp = (rr + aa + (2 * M * aa * r * s * s) / sigma) * s * s
  return gpp > 1e-12 ? -gtp / gpp : 0
}

export function ksRadius(p: Vec3, a: number) {
  const rho2 = dot(p, p)
  const a2 = a * a
  const b = rho2 - a2
  const r2 = 0.5 * (b + Math.sqrt(Math.max(b * b + 4 * a2 * p[1] * p[1], 0)))
  return Math.sqrt(Math.max(r2, 1e-16))
}

/** Spatial part of the Kerr-Schild null vector, l^t = 1. */
export function ksSpatialL(p: Vec3, a: number): Vec3 {
  const r = ksRadius(p, a)
  const d = r * r + a * a
  return [(r * p[0] + a * p[2]) / d, p[1] / Math.max(r, 1e-8), (r * p[2] - a * p[0]) / d]
}

export function ksF(p: Vec3, M: number, a: number) {
  const r = ksRadius(p, a)
  const r2 = r * r
  return (2 * M * r2 * r) / (r2 * r2 + a * a * p[1] * p[1])
}

/** Raise an index with the inverse Kerr-Schild metric: v^μ = g^{μν} v_ν. */
export function raiseKS(cov: [number, number, number, number], p: Vec3, M: number, a: number): [number, number, number, number] {
  const f = ksF(p, M, a)
  const l = ksSpatialL(p, a)
  // l^μ p_μ = 1*p_t + l·p_spatial
  const lp = cov[0] + l[0] * cov[1] + l[1] * cov[2] + l[2] * cov[3]
  return [-cov[0] - f * lp, cov[1] - f * l[0] * lp, cov[2] - f * l[1] * lp, cov[3] - f * l[2] * lp]
}

export function lowerKS(contra: [number, number, number, number], p: Vec3, M: number, a: number): [number, number, number, number] {
  const f = ksF(p, M, a)
  const l = ksSpatialL(p, a)
  const lDotU = -contra[0] + l[0] * contra[1] + l[1] * contra[2] + l[2] * contra[3]
  // l_μ = (-1, l_spatial) so l_μ u^μ = -u^t + l·u
  return [-contra[0] + f * lDotU * -1, contra[1] + f * l[0] * lDotU, contra[2] + f * l[1] * lDotU, contra[3] + f * l[2] * lDotU]
}

function metricContract(p: Vec3, M: number, a: number, cov: [number, number, number, number]) {
  const up = raiseKS(cov, p, M, a)
  return cov[0] * up[0] + cov[1] * up[1] + cov[2] * up[2] + cov[3] * up[3]
}

/** Hamiltonian RHS for a geodesic. mass2 = 0 null, −1 timelike. */
export function geodesicRHS(
  pos: Vec3,
  mom: [number, number, number, number],
  M: number,
  a: number,
): { dpos: Vec3; dt: number; dmom: [number, number, number, number] } {
  const up = raiseKS(mom, pos, M, a)
  const eps = 1e-4 * Math.max(ksRadius(pos, a), 0.4)
  const dmom: [number, number, number, number] = [0, 0, 0, 0]
  for (let i = 0; i < 3; i++) {
    const hi: Vec3 = [...pos]
    const lo: Vec3 = [...pos]
    hi[i] += eps
    lo[i] -= eps
    dmom[i + 1] = -0.25 * (metricContract(hi, M, a, mom) - metricContract(lo, M, a, mom)) / eps
  }
  return { dpos: [up[1], up[2], up[3]], dt: up[0], dmom }
}

export interface GeoState {
  t: number
  pos: Vec3
  mom: [number, number, number, number]
}

export function stepGeodesic(s: GeoState, dlam: number, M: number, a: number): GeoState {
  const addState = (base: GeoState, k: ReturnType<typeof geodesicRHS>, h: number): GeoState => ({
    t: base.t + h * k.dt,
    pos: add(base.pos, k.dpos, h),
    mom: [base.mom[0] + h * k.dmom[0], base.mom[1] + h * k.dmom[1], base.mom[2] + h * k.dmom[2], base.mom[3] + h * k.dmom[3]],
  })
  const k1 = geodesicRHS(s.pos, s.mom, M, a)
  const s2 = addState(s, k1, dlam / 2)
  const k2 = geodesicRHS(s2.pos, s2.mom, M, a)
  const s3 = addState(s, k2, dlam / 2)
  const k3 = geodesicRHS(s3.pos, s3.mom, M, a)
  const s4 = addState(s, k3, dlam)
  const k4 = geodesicRHS(s4.pos, s4.mom, M, a)
  return {
    t: s.t + (dlam / 6) * (k1.dt + 2 * k2.dt + 2 * k3.dt + k4.dt),
    pos: [
      s.pos[0] + (dlam / 6) * (k1.dpos[0] + 2 * k2.dpos[0] + 2 * k3.dpos[0] + k4.dpos[0]),
      s.pos[1] + (dlam / 6) * (k1.dpos[1] + 2 * k2.dpos[1] + 2 * k3.dpos[1] + k4.dpos[1]),
      s.pos[2] + (dlam / 6) * (k1.dpos[2] + 2 * k2.dpos[2] + 2 * k3.dpos[2] + k4.dpos[2]),
    ],
    mom: [0, 1, 2, 3].map((i) => s.mom[i] + (dlam / 6) * (k1.dmom[i] + 2 * k2.dmom[i] + 2 * k3.dmom[i] + k4.dmom[i])) as [
      number,
      number,
      number,
      number,
    ],
  }
}

/** Static observer 4-velocity in Kerr-Schild, or a ZAMO-like fallback inside the ergosphere. */
export function staticVelocity(pos: Vec3, M: number, a: number): [number, number, number, number] {
  // Try u^i = 0. Then g_tt (u^t)^2 = -1.
  const f = ksF(pos, M, a)
  const gtt = -1 + f
  if (gtt < -1e-4) {
    const ut = 1 / Math.sqrt(-gtt)
    return [ut, 0, 0, 0]
  }
  // Inside the ergosphere, co-rotate with the frame-dragging angular velocity.
  const r = ksRadius(pos, a)
  const theta = Math.acos(Math.max(-1, Math.min(1, pos[1] / Math.max(r, 1e-6))))
  const omega = frameDragOmega(Math.max(r, kerrHorizon(M, a) * 1.001), theta, M, a)
  const vx = -omega * pos[2]
  const vz = omega * pos[0]
  // Normalize a crude 4-velocity (u^t, vx u^t, 0, vz u^t)
  let u: [number, number, number, number] = [1, vx, 0, vz]
  for (let i = 0; i < 6; i++) {
    const cov = lowerKS(u, pos, M, a)
    const n2 = -(u[0] * cov[0] + u[1] * cov[1] + u[2] * cov[2] + u[3] * cov[3])
    if (n2 > 1e-8) {
      const s = 1 / Math.sqrt(n2)
      u = [u[0] * s, u[1] * s, u[2] * s, u[3] * s]
      break
    }
    u = [u[0] * 1.05, u[1], u[2], u[3]]
  }
  return u
}

export function normalizeTimelike(u: [number, number, number, number], pos: Vec3, M: number, a: number): [number, number, number, number] {
  const cov = lowerKS(u, pos, M, a)
  const n2 = -(u[0] * cov[0] + u[1] * cov[1] + u[2] * cov[2] + u[3] * cov[3])
  if (!(n2 > 1e-10)) return staticVelocity(pos, M, a)
  const s = 1 / Math.sqrt(n2)
  return [u[0] * s, u[1] * s, u[2] * s, u[3] * s]
}

export interface Ship3 {
  t: number
  pos: Vec3
  u: [number, number, number, number]
  tau: number
}

export function hoverShip(pos: Vec3, t: number, tau: number, M: number, a: number): Ship3 {
  return { t, pos, u: staticVelocity(pos, M, a), tau }
}

/**
 * Proper-time step of a thrusting ship in Kerr-Schild coordinates.
 * accel is the spatial proper acceleration in the local frame, already
 * expressed as a coordinate 3-vector orthogonalized against u.
 */
export function stepShip3(s: Ship3, accel: Vec3, dtau: number, M: number, a: number): Ship3 {
  const mom = lowerKS(s.u, s.pos, M, a)
  const geo = stepGeodesic({ t: s.t, pos: s.pos, mom }, dtau, M, a)
  // Convert stepped momentum back to 4-velocity, then add thrust.
  let u = raiseKS(geo.mom, geo.pos, M, a)
  u = normalizeTimelike(u, geo.pos, M, a)
  const a4: [number, number, number, number] = [0, accel[0], accel[1], accel[2]]
  // Make acceleration orthogonal to u: a ← a + (a·u) u
  const covU = lowerKS(u, geo.pos, M, a)
  const adot = a4[0] * covU[0] + a4[1] * covU[1] + a4[2] * covU[2] + a4[3] * covU[3]
  const thrust: [number, number, number, number] = [u[0] + dtau * (a4[0] + adot * u[0]), u[1] + dtau * (a4[1] + adot * u[1]), u[2] + dtau * (a4[2] + adot * u[2]), u[3] + dtau * (a4[3] + adot * u[3])]
  u = normalizeTimelike(thrust, geo.pos, M, a)
  const r = ksRadius(geo.pos, a)
  const pos = r < 0.04 ? scale(norm(geo.pos), 0.04) : geo.pos
  return { t: geo.t, pos, u, tau: s.tau + dtau }
}

export function localSpeed(u: [number, number, number, number], pos: Vec3, M: number, a: number) {
  const st = staticVelocity(pos, M, a)
  const cov = lowerKS(st, pos, M, a)
  const gamma = -(u[0] * cov[0] + u[1] * cov[1] + u[2] * cov[2] + u[3] * cov[3])
  const v = Math.sqrt(Math.max(1 - 1 / Math.max(gamma * gamma, 1), 0))
  return { gamma, v }
}

export function orbitalStatus(pos: Vec3, u: [number, number, number, number], M: number, a: number) {
  const r = ksRadius(pos, a)
  const rh = kerrHorizon(M, a)
  const isco = kerrIsco(M, a, true)
  const { v } = localSpeed(u, pos, M, a)
  const radial = dot(u.slice(1) as unknown as Vec3, norm(pos))
  if (r < rh) return 'inside' as const
  if (r < isco * 1.02 && radial < -0.01) return 'plunging' as const
  if (v > 0.72 && radial > 0.02) return 'escaping' as const
  if (r >= isco && Math.abs(radial) < 0.08) return 'stable' as const
  return 'coasting' as const
}

export function spinAxisAngle(pos: Vec3) {
  const r = len(pos)
  return Math.acos(Math.max(-1, Math.min(1, pos[1] / Math.max(r, 1e-8))))
}

function metricDot(a: [number, number, number, number], b: [number, number, number, number], pos: Vec3, M: number, spin: number) {
  const cov = lowerKS(b, pos, M, spin)
  return a[0] * cov[0] + a[1] * cov[1] + a[2] * cov[2] + a[3] * cov[3]
}

/** Orthonormal tetrad: time = u, then camera right/up/forward Gram-Schmidt against u. */
export function buildTetrad(
  pos: Vec3,
  u: [number, number, number, number],
  right: Vec3,
  up: Vec3,
  fwd: Vec3,
  M: number,
  spin: number,
) {
  const et = normalizeTimelike(u, pos, M, spin)
  const spatial = (v: Vec3): [number, number, number, number] => {
    let w: [number, number, number, number] = [0, v[0], v[1], v[2]]
    const proj = metricDot(w, et, pos, M, spin)
    w = [w[0] + proj * et[0], w[1] + proj * et[1], w[2] + proj * et[2], w[3] + proj * et[3]]
    const n2 = metricDot(w, w, pos, M, spin)
    const s = 1 / Math.sqrt(Math.max(n2, 1e-10))
    return [w[0] * s, w[1] * s, w[2] * s, w[3] * s]
  }
  let er = spatial(right)
  let eu = spatial(up)
  const pr = metricDot(eu, er, pos, M, spin)
  eu = [eu[0] - pr * er[0], eu[1] - pr * er[1], eu[2] - pr * er[2], eu[3] - pr * er[3]]
  const nu = Math.sqrt(Math.max(metricDot(eu, eu, pos, M, spin), 1e-10))
  eu = [eu[0] / nu, eu[1] / nu, eu[2] / nu, eu[3] / nu]
  let ef = spatial(fwd)
  const fr = metricDot(ef, er, pos, M, spin)
  const fu = metricDot(ef, eu, pos, M, spin)
  ef = [ef[0] - fr * er[0] - fu * eu[0], ef[1] - fr * er[1] - fu * eu[1], ef[2] - fr * er[2] - fu * eu[2], ef[3] - fr * er[3] - fu * eu[3]]
  const nf = Math.sqrt(Math.max(metricDot(ef, ef, pos, M, spin), 1e-10))
  ef = [ef[0] / nf, ef[1] / nf, ef[2] / nf, ef[3] / nf]
  return { et, er, eu, ef }
}

export function inErgosphere(pos: Vec3, M: number, a: number) {
  if (a <= 1e-6) return false
  const r = ksRadius(pos, a)
  return r < ergosphereRadius(M, a, pos[1] / Math.max(r, 1e-8)) && r > kerrHorizon(M, a)
}

/** Conserved Kerr energy and angular momentum, for tests. */
export function kerrConstants(pos: Vec3, u: [number, number, number, number], M: number, a: number) {
  const cov = lowerKS(u, pos, M, a)
  const e = -cov[0]
  const lz = pos[0] * cov[3] - pos[2] * cov[1]
  return { e, lz }
}

export function circularOrbitVelocity(r: number, M: number, a: number, prograde = true): number {
  const sign = prograde ? 1 : -1
  return sign * Math.sqrt(M / r) / (1 + sign * a * Math.sqrt(M / (r * r * r)))
}

