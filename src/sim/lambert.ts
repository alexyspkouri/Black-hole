import { add, cross, dot, len, norm, scale, type Vec3 } from '../physics/metric.ts'

export interface LambertSolution {
  v1: Vec3
  v2: Vec3
}

function stumpff(z: number) {
  if (z > 1e-8) {
    const s = Math.sqrt(z)
    return { c: (1 - Math.cos(s)) / z, s: (s - Math.sin(s)) / (s * s * s) }
  }
  if (z < -1e-8) {
    const s = Math.sqrt(-z)
    return { c: (1 - Math.cosh(s)) / z, s: (Math.sinh(s) - s) / (s * s * s) }
  }
  return { c: 0.5, s: 1 / 6 }
}

/** Universal-variable Lambert solve. mu is the gravitational parameter, 1 in geometric units. */
export function lambert(r1: Vec3, r2: Vec3, tof: number, mu = 1, prograde = true): LambertSolution | null {
  const R1 = len(r1)
  const R2 = len(r2)
  if (!(R1 > 1e-6 && R2 > 1e-6 && tof > 1e-6)) return null
  const cosDnu = Math.max(-1, Math.min(1, dot(r1, r2) / (R1 * R2)))
  const crossZ = cross(r1, r2)[2]
  let dnu = Math.acos(cosDnu)
  if (prograde ? crossZ < 0 : crossZ >= 0) dnu = 2 * Math.PI - dnu
  const A = Math.sin(dnu) * Math.sqrt((R1 * R2) / Math.max(1 - cosDnu, 1e-12))
  if (!isFinite(A) || Math.abs(A) < 1e-12) return null

  const yOf = (z: number) => {
    const { c, s } = stumpff(z)
    return R1 + R2 + (A * (z * s - 1)) / Math.sqrt(Math.max(c, 1e-12))
  }
  const tofOf = (z: number) => {
    const { c, s } = stumpff(z)
    const y = yOf(z)
    if (y < 0) return NaN
    const x = Math.sqrt(y / c)
    return (x * x * x * s + A * Math.sqrt(y)) / Math.sqrt(mu)
  }

  let z = 0
  let lo = -4 * Math.PI * Math.PI
  let hi = 4 * Math.PI * Math.PI
  for (let i = 0; i < 40; i++) {
    const t = tofOf(z)
    if (!isFinite(t)) {
      z = (z + hi) * 0.5
      continue
    }
    if (Math.abs(t - tof) < 1e-6 * Math.max(tof, 1)) break
    if (t <= tof) lo = z
    else hi = z
    z = 0.5 * (lo + hi)
  }
  const y = yOf(z)
  if (!(y > 0)) return null
  const f = 1 - y / R1
  const g = A * Math.sqrt(y / mu)
  const gdot = 1 - y / R2
  if (Math.abs(g) < 1e-12) return null
  const v1 = scale(add(r2, r1, -f), 1 / g)
  const v2 = scale(add(scale(r2, gdot), r1, -1), 1 / g)
  if (![...v1, ...v2].every(isFinite)) return null
  return { v1, v2 }
}

export function shipCoordVelocity(u: [number, number, number, number]): Vec3 {
  const u0 = Math.max(u[0], 0.2)
  return [u[1] / u0, u[2] / u0, u[3] / u0]
}

export function angleBetween(a: Vec3, b: Vec3) {
  const n = len(a) * len(b)
  if (n < 1e-12) return 0
  return Math.acos(Math.max(-1, Math.min(1, dot(a, b) / n)))
}

export function facing(dir: Vec3, fallback: Vec3): Vec3 {
  return len(dir) > 1e-8 ? norm(dir) : fallback
}

/** Solve J x = b where the columns of J are the three sensitivity vectors. */
export function solve3(cols: Vec3[], b: Vec3): Vec3 | null {
  const a = [
    [cols[0][0], cols[1][0], cols[2][0], b[0]],
    [cols[0][1], cols[1][1], cols[2][1], b[1]],
    [cols[0][2], cols[1][2], cols[2][2], b[2]],
  ]
  for (let i = 0; i < 3; i++) {
    let piv = i
    for (let r = i + 1; r < 3; r++) if (Math.abs(a[r][i]) > Math.abs(a[piv][i])) piv = r
    if (Math.abs(a[piv][i]) < 1e-12) return null
    ;[a[i], a[piv]] = [a[piv], a[i]]
    const d = a[i][i]
    for (let c = i; c < 4; c++) a[i][c] /= d
    for (let r = 0; r < 3; r++) {
      if (r === i) continue
      const f = a[r][i]
      for (let c = i; c < 4; c++) a[r][c] -= f * a[i][c]
    }
  }
  const x: Vec3 = [a[0][3], a[1][3], a[2][3]]
  return x.every(isFinite) ? x : null
}
