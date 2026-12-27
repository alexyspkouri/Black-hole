import { dTdTau, dfOf, fOf, type Geometry } from './metric.ts'

/** Peak proper acceleration of the ship, in geometric units (1/M). */
export const MAX_THRUST = 0.42

/** Proper acceleration needed to hover at r, a = (f'/2)/√f. Infinite at the horizon. */
export function hoverAccel(r: number, g: Geometry): number {
  const f = fOf(r, g)
  if (f <= 1e-8) return Infinity
  return dfOf(r, g) / 2 / Math.sqrt(f)
}

export interface FlightState {
  r: number
  ur: number
  e: number
  T: number
  tau: number
}

export function hoverState(r: number, T: number, tau: number, g: Geometry): FlightState {
  const f = Math.max(fOf(r, g), 1e-8)
  return { r, ur: 0, e: Math.sqrt(f), T, tau }
}

/**
 * One proper-time step of a radially thrusting ship.
 * α > 0 thrusts outward. The radial equation is d²r/dτ² = −f'/2 + α e,
 * with Killing energy changing as de/dτ = α u^r.
 */
export function stepFlight(s: FlightState, alpha: number, dtau: number, g: Geometry): FlightState {
  const acc = (r: number, e: number) => -0.5 * dfOf(r, g) + alpha * e
  const k1r = s.ur
  const k1u = acc(s.r, s.e)
  const k1e = alpha * s.ur
  const r2 = s.r + 0.5 * dtau * k1r
  const u2 = s.ur + 0.5 * dtau * k1u
  const e2 = s.e + 0.5 * dtau * k1e
  const k2u = acc(r2, e2)
  const k2e = alpha * u2
  const r3 = s.r + 0.5 * dtau * u2
  const u3 = s.ur + 0.5 * dtau * k2u
  const e3 = s.e + 0.5 * dtau * k2e
  const k3u = acc(r3, e3)
  const k3e = alpha * u3
  const r4 = s.r + dtau * u3
  const u4 = s.ur + dtau * k3u
  const e4 = s.e + dtau * k3e
  const k4u = acc(r4, e4)
  const k4e = alpha * u4
  let r = s.r + (dtau / 6) * (k1r + 2 * u2 + 2 * u3 + u4)
  let ur = s.ur + (dtau / 6) * (k1u + 2 * k2u + 2 * k3u + k4u)
  let e = s.e + (dtau / 6) * (k1e + 2 * k2e + 2 * k3e + k4e)
  const T =
    s.T +
    (dtau / 6) *
      (dTdTau(s.r, s.ur, s.e, g) + 4 * dTdTau(r3, u3, e3, g) + dTdTau(r, ur, e, g))
  // Reproject onto the mass shell e² = f + (u^r)².
  const disc = fOf(r, g) + ur * ur
  if (disc > 0) e = (e < 0 ? -1 : 1) * Math.sqrt(disc)
  // Inside the horizon every future-directed timelike path has decreasing r.
  if (fOf(r, g) <= 0 && ur > -1e-4) ur = -1e-4
  r = Math.max(r, 0.03)
  return { r, ur, e, T, tau: s.tau + dtau }
}

/** Characteristic proper time from the horizon to the singularity for e = 1: 4M/3. */
export const INTERIOR_TAU = 4 / 3
