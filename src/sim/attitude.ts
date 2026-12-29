import { add, cross, dot, len, norm, scale, type Vec3 } from '../physics/metric.ts'

export type SasMode = 'free' | 'prograde' | 'retrograde' | 'radialIn' | 'radialOut' | 'target' | 'intercept'

export interface Attitude {
  forward: Vec3
  up: Vec3
}

export function orthonormal(forward: Vec3, upHint: Vec3): Attitude {
  const f = norm(forward)
  let up = add(upHint, f, -dot(upHint, f))
  if (len(up) < 1e-5) up = Math.abs(f[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
  up = norm(add(up, f, -dot(up, f)))
  return { forward: f, up }
}

export function rightOf(a: Attitude): Vec3 {
  return norm(cross(a.forward, a.up))
}

/** Rotate attitude toward a world direction at a limited rate, in radians per step. */
export function slewToward(att: Attitude, target: Vec3, maxRad: number): Attitude {
  const want = norm(target)
  const c = Math.max(-1, Math.min(1, dot(att.forward, want)))
  const ang = Math.acos(c)
  if (ang < 1e-4) return orthonormal(want, att.up)
  const t = Math.min(1, maxRad / ang)
  const axis = cross(att.forward, want)
  if (len(axis) < 1e-6) return orthonormal(want, att.up)
  const k = norm(axis)
  const th = ang * t
  const rot = (v: Vec3): Vec3 => {
    const kv = cross(k, v)
    const kdv = dot(k, v)
    return add(add(scale(v, Math.cos(th)), kv, Math.sin(th)), k, kdv * (1 - Math.cos(th)))
  }
  return orthonormal(rot(att.forward), rot(att.up))
}

export function applyRates(att: Attitude, pitch: number, yaw: number, roll: number): Attitude {
  const r = rightOf(att)
  let f = att.forward
  let u = att.up
  const spin = (v: Vec3, axis: Vec3, ang: number): Vec3 => {
    if (Math.abs(ang) < 1e-6) return v
    const k = norm(axis)
    const kv = cross(k, v)
    return add(add(scale(v, Math.cos(ang)), kv, Math.sin(ang)), k, dot(k, v) * (1 - Math.cos(ang)))
  }
  f = spin(f, r, pitch)
  u = spin(u, r, pitch)
  f = spin(f, u, yaw)
  u = spin(u, f, roll)
  return orthonormal(f, u)
}

export function sasDirection(mode: SasMode, pos: Vec3, vel: Vec3, target: Vec3 | null): Vec3 | null {
  if (mode === 'prograde') return len(vel) > 1e-5 ? norm(vel) : null
  if (mode === 'retrograde') return len(vel) > 1e-5 ? scale(norm(vel), -1) : null
  if (mode === 'radialIn') return scale(norm(pos), -1)
  if (mode === 'radialOut') return norm(pos)
  if (mode === 'target' && target) return norm(target)
  return null
}
