import { add, cross, dot, len, norm, scale, type Vec3 } from '../physics/metric.ts'
import { metersPerM } from '../physics/units.ts'

export type BodyId = 'mary' | 's2' | 's4714' | 'giant' | 'periastron' | 'nadir'
export type BodyKind = 'ship' | 'star' | 'planet'

export interface BodySpec {
  id: BodyId
  name: string
  kind: BodyKind
  /** Semi-major axis in M. */
  a: number
  e: number
  /** Inclination, longitude of node, argument of periapsis, mean anomaly at T=0, radians. */
  inc: number
  node: number
  peri: number
  M0: number
  /** Visual / collision radius, metres before preset scaling. Stars use geometric radius. */
  radiusM: number
  radiusKm: number
  color: [number, number, number]
  tempK: number
  seed: number
  /** Surface gravity, m/s². */
  surfaceG: number
  ice: boolean
}

export interface BodyState {
  spec: BodySpec
  pos: Vec3
  vel: Vec3
  radius: number
  /** Collision radius in metres, used for metre-scale surface detail. */
  radiusM: number
  /** Terrain amplitude in geometric units. */
  relief: number
}

const DEG = Math.PI / 180

export const BODY_SPECS: BodySpec[] = [
  { id: 's2', name: 'S2', kind: 'star', a: 46, e: 0.62, inc: 57 * DEG, node: 1.833, peri: 20 * DEG, M0: 5.89, radiusM: 0.72, radiusKm: 0, color: [0.72, 0.84, 1], tempK: 18000, seed: 2, surfaceG: 0, ice: false },
  { id: 's4714', name: 'S4714', kind: 'star', a: 26, e: 0.78, inc: 23 * DEG, node: 4.451, peri: 70 * DEG, M0: 0.196, radiusM: 0.42, radiusKm: 0, color: [0.85, 0.92, 1], tempK: 24000, seed: 4, surfaceG: 0, ice: false },
  { id: 'giant', name: 'IRS 16', kind: 'star', a: 68, e: 0.22, inc: 48 * DEG, node: 5.76, peri: 10 * DEG, M0: 5.105, radiusM: 1.15, radiusKm: 0, color: [1, 0.62, 0.32], tempK: 4200, seed: 6, surfaceG: 0, ice: false },
  { id: 'periastron', name: 'Periastron', kind: 'planet', a: 38, e: 0.16, inc: 6 * DEG, node: 15 * DEG, peri: 50 * DEG, M0: 0.2, radiusM: 0, radiusKm: 2800, color: [0.28, 0.2, 0.16], tempK: 0, seed: 11, surfaceG: 7.4, ice: false },
  { id: 'nadir', name: 'Nadir', kind: 'planet', a: 120, e: 0.2, inc: 9 * DEG, node: 250 * DEG, peri: 140 * DEG, M0: 1.1, radiusM: 0, radiusKm: 4600, color: [0.72, 0.82, 0.9], tempK: 0, seed: 19, surfaceG: 3.1, ice: true },
]

export const TARGETS: { id: BodyId; label: string }[] = [
  { id: 'mary', label: 'Other ship' },
  { id: 's2', label: 'S2' },
  { id: 's4714', label: 'S4714' },
  { id: 'giant', label: 'IRS 16' },
  { id: 'periastron', label: 'Periastron' },
  { id: 'nadir', label: 'Nadir' },
]

function keplerE(M: number, e: number) {
  let E = M
  for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E))
  return E
}

/** Position and velocity on a Kepler ellipse, with a slow relativistic periapsis advance. */
export function orbitState(spec: BodySpec, T: number): { pos: Vec3; vel: Vec3 } {
  const n = Math.pow(spec.a, -1.5)
  const advance = (6 * Math.PI) / (spec.a * (1 - spec.e * spec.e))
  const peri = spec.peri + advance * (T / (2 * Math.PI / n)) * 0.15
  const M = spec.M0 + n * T
  const E = keplerE(M, spec.e)
  const cE = Math.cos(E)
  const sE = Math.sin(E)
  const xp = spec.a * (cE - spec.e)
  const yp = spec.a * Math.sqrt(1 - spec.e * spec.e) * sE
  const dE = n / Math.max(1 - spec.e * cE, 1e-4)
  const vxp = -spec.a * sE * dE
  const vyp = spec.a * Math.sqrt(1 - spec.e * spec.e) * cE * dE
  const cp = Math.cos(peri), sp = Math.sin(peri)
  const cn = Math.cos(spec.node), sn = Math.sin(spec.node)
  const ci = Math.cos(spec.inc), si = Math.sin(spec.inc)
  const rot = (x: number, y: number): Vec3 => {
    const x1 = cp * x - sp * y
    const y1 = sp * x + cp * y
    return [cn * x1 - sn * ci * y1, sn * x1 + cn * ci * y1, si * y1]
  }
  const tilt = (x1: number, y1: number): Vec3 => [cn * x1 - sn * ci * y1, sn * x1 + cn * ci * y1, si * y1]
  // Periapsis advance rotates the ellipse, so the stored velocity has to include that drift.
  const periRate = advance * 0.15 * n / (2 * Math.PI)
  const x1 = cp * xp - sp * yp
  const y1 = sp * xp + cp * yp
  const drift = tilt(-y1 * periRate, x1 * periRate)
  const kepler = rot(vxp, vyp)
  return { pos: rot(xp, yp), vel: [kepler[0] + drift[0], kepler[1] + drift[1], kepler[2] + drift[2]] }
}

export function planetRadius(spec: BodySpec, massSun: number, periapsis: number) {
  const raw = (spec.radiusKm * 1000) / metersPerM(massSun)
  const cap = Math.max(periapsis * 0.16, 1e-8)
  // Keep the radius inside the float32 range that still resolves about a metre near the surface.
  const precisionCap = 7000_000 / metersPerM(massSun)
  return Math.min(raw, cap, precisionCap)
}

function hash3(x: number, y: number, z: number, seed: number) {
  let n = (Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1274126177) ^ Math.imul(seed | 0, 1103515245)) >>> 0
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0
  n = (n ^ (n >>> 16)) >>> 0
  return n / 4294967296
}

function valueNoise(p: Vec3, seed: number) {
  const ix = Math.floor(p[0]), iy = Math.floor(p[1]), iz = Math.floor(p[2])
  const fx = p[0] - ix, fy = p[1] - iy, fz = p[2] - iz
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), sz = fz * fz * (3 - 2 * fz)
  const h = (x: number, y: number, z: number) => hash3(x, y, z, seed)
  const x00 = h(ix, iy, iz) * (1 - sx) + h(ix + 1, iy, iz) * sx
  const x10 = h(ix, iy + 1, iz) * (1 - sx) + h(ix + 1, iy + 1, iz) * sx
  const x01 = h(ix, iy, iz + 1) * (1 - sx) + h(ix + 1, iy, iz + 1) * sx
  const x11 = h(ix, iy + 1, iz + 1) * (1 - sx) + h(ix + 1, iy + 1, iz + 1) * sx
  const y0 = x00 * (1 - sy) + x10 * sy
  const y1 = x01 * (1 - sy) + x11 * sy
  return y0 * (1 - sz) + y1 * sz
}

/** Terrain height above the reference sphere, in the same units as `radius`. Direction is unit length. */
export function terrainHeight(dir: Vec3, spec: BodySpec, radius: number, radiusM = radius * 6.349679671e9) {
  let amp = 1
  let freq = 3.2
  let sum = 0
  let normSum = 0
  for (let i = 0; i < 5; i++) {
    sum += (valueNoise(scale(dir, freq), spec.seed + i * 3) * 2 - 1) * amp
    normSum += amp
    amp *= 0.5
    freq *= 2.05
  }
  const ridge = Math.abs(valueNoise(scale(dir, 7.5), spec.seed + 21) * 2 - 1)
  const craterCell = scale(dir, spec.ice ? 9 : 6.5)
  const cx = Math.floor(craterCell[0]), cy = Math.floor(craterCell[1]), cz = Math.floor(craterCell[2])
  const crater = hash3(cx, cy, cz, spec.seed + 40)
  const local: Vec3 = [craterCell[0] - cx - 0.5, craterCell[1] - cy - 0.5, craterCell[2] - cz - 0.5]
  const d = len(local)
  const bowl = crater > 0.72 ? -Math.max(0, 0.34 - d) * 1.6 + Math.max(0, 0.08 - Math.abs(d - 0.34)) * 2.2 : 0
  const grit = (valueNoise(scale(dir, 48), spec.seed + 63) * 2 - 1) * 0.012
    + (valueNoise(scale(dir, 140), spec.seed + 79) * 2 - 1) * 0.005
  const spanM = Math.max(radiusM, 1)
  const relief = radius * (spec.ice ? 0.018 : 0.024)
  const rockM = (valueNoise(scale(dir, spanM / 180), spec.seed + 91) * 2 - 1) * 28
    + (valueNoise(scale(dir, spanM / 18), spec.seed + 107) * 2 - 1) * 3.2
    + (valueNoise(scale(dir, spanM / 4.5), spec.seed + 131) * 2 - 1) * 0.7
  const terrace = Math.floor(ridge * 6) / 6
  const fine = rockM / spanM
  return relief * (0.58 * (sum / normSum) + 0.22 * (terrace - 0.45) + bowl + grit) + fine
}

export function surfaceRadius(dir: Vec3, body: BodyState) {
  return body.radius + terrainHeight(dir, body.spec, body.radius, body.radiusM)
}

export function bodyStates(T: number, massSun: number): BodyState[] {
  return BODY_SPECS.map((spec) => {
    const { pos, vel } = orbitState(spec, T)
    const peri = spec.a * (1 - spec.e)
    const radius = spec.kind === 'planet' ? planetRadius(spec, massSun, peri) : spec.radiusM
    return { spec, pos, vel, radius, radiusM: radius * metersPerM(massSun), relief: radius * (spec.ice ? 0.018 : 0.024) }
  })
}

export function spinAngle(spec: BodySpec, T: number) {
  return T * (spec.ice ? 0.015 : 0.021)
}

/** Rotate a world direction into the planet-fixed frame. */
export function toBodyFrame(dir: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle), s = Math.sin(angle)
  return [c * dir[0] + s * dir[2], dir[1], -s * dir[0] + c * dir[2]]
}

export function fromBodyFrame(dir: Vec3, angle: number): Vec3 {
  return toBodyFrame(dir, -angle)
}

export function surfacePoint(body: BodyState, worldDir: Vec3, T: number): Vec3 {
  const local = toBodyFrame(norm(worldDir), spinAngle(body.spec, T))
  const r = surfaceRadius(local, body)
  return add(body.pos, norm(worldDir), r)
}

export function altitudeOf(ship: Vec3, body: BodyState, T: number) {
  const rel = add(ship, body.pos, -1)
  const dist = len(rel)
  const dir = dist > 1e-12 ? scale(rel, 1 / dist) : ([0, 1, 0] as Vec3)
  const local = toBodyFrame(dir, spinAngle(body.spec, T))
  return dist - surfaceRadius(local, body)
}

export function planetVelocityAt(body: BodyState, ship: Vec3): Vec3 {
  const rel = add(ship, body.pos, -1)
  const omega = body.spec.ice ? 0.015 : 0.021
  const spinVel: Vec3 = [-omega * rel[2], 0, omega * rel[0]]
  return add(body.vel, spinVel)
}

export function soiRadius(body: BodyState) {
  return body.radius * 14
}

export function lookBasis(pos: Vec3): { up: Vec3 } {
  const up = Math.abs(pos[1]) < 0.9 * len(pos) ? ([0, 1, 0] as Vec3) : ([1, 0, 0] as Vec3)
  return { up: norm(cross(cross(pos, up), pos)) }
}

export function closingSpeed(rel: Vec3, vTarget: Vec3, vShip: Vec3) {
  const range = Math.max(len(rel), 1e-12)
  return -dot(rel, add(vTarget, vShip, -1)) / range
}
