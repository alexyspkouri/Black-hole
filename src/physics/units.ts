// SI constants and conversions between geometric units (M = 1) and the real world.
export const G = 6.6743e-11
export const C = 2.99792458e8
export const HBAR = 1.054571817e-34
export const KB = 1.380649e-23
export const MSUN = 1.98847e30
export const G_EARTH = 9.80665
export const YEAR = 3.15576e7

export const secondsPerM = (mSun: number) => (G * mSun * MSUN) / C ** 3

/** Horizon-to-singularity proper time for a radial fall with e = 1: 4M/3. */
export const interiorFallSeconds = (mSun: number) => (4 / 3) * secondsPerM(mSun)

/** Peak disk temperature scales as M^{-1/4}. Anchored near 1.2×10^7 K at 10 M☉. */
export function diskTempForMass(mSun: number) {
  return Math.min(2e7, Math.max(700, 1.2e7 * Math.pow(10 / Math.max(mSun, 1), 0.25)))
}

export type Passband = 'visible' | 'infrared' | 'radio' | 'xray'

/** Observed blackbody peak after gravitational + Doppler shift g = ν_obs/ν_emit. */
export function observedTemperature(tEmit: number, g: number) {
  return tEmit * g
}

/**
 * Relative passband response after redshift. Visible cuts off as the Planck peak
 * leaves the optical; infrared and radio keep the redshifted source glowing.
 */
export function passbandResponse(tObs: number, band: Passband) {
  if (band === 'visible') return tObs < 700 ? Math.max(0, (tObs - 350) / 350) : 1
  if (band === 'infrared') return tObs < 80 ? tObs / 80 : 1
  if (band === 'radio') return 1
  return tObs > 2e5 ? 1 : Math.max(0, (tObs - 2e4) / 1.8e5)
}

export const SPIN_PRESETS = [
  { spin: 0, label: '0', detail: 'Schwarzschild' },
  { spin: 0.7, label: '0.7', detail: 'Fast' },
  { spin: 0.998, label: '0.998', detail: 'Gargantua' },
] as const

export const MASS_PRESETS = [
  { massSun: 10, label: '10 M☉', detail: 'Stellar' },
  { massSun: 1e4, label: '10⁴ M☉', detail: 'Intermediate' },
  { massSun: 4.3e6, label: 'Sgr A*', detail: '4.3×10⁶ M☉' },
  { massSun: 6.5e9, label: 'M87*', detail: '6.5×10⁹ M☉' },
] as const
export const metersPerM = (mSun: number) => (G * mSun * MSUN) / C ** 2
/** Human-scale Starship-inspired craft, metres. */
export const SHIP_LENGTH_M = 50
export const shipHalfGeom = (mSun: number) => (SHIP_LENGTH_M * 0.5) / metersPerM(mSun)
/** Full 3D ship mesh is drawn inside this range; farther ships use HUD brackets. */
export const SHIP_MESH_RANGE_M = 5000
/** One unit of geometric acceleration (1/M) in m/s². */
export const accelPerM = (mSun: number) => C ** 2 / metersPerM(mSun)

export const hawkingTemperature = (kg: number) => (HBAR * C ** 3) / (8 * Math.PI * G * kg * KB)
export const massForTemperature = (T: number) => (HBAR * C ** 3) / (8 * Math.PI * G * T * KB)
/** Photon-only blackbody estimate, 5120 π G² M³ / (ħ c⁴). */
export const evaporationTime = (kg: number) => (5120 * Math.PI * G * G * kg ** 3) / (HBAR * C ** 4)

/** Coarse-grained entropy emitted per unit of black hole entropy lost (Page). */
export const PAGE_BETA = 1.4847
/** Entropies relative to the initial Bekenstein-Hawking entropy, x = t / t_evap. */
export function pageCurve(x: number) {
  const bh = Math.pow(Math.max(1 - x, 0), 2 / 3)
  const hawking = PAGE_BETA * (1 - bh)
  return { bh, hawking, page: Math.min(bh, hawking) }
}
export const PAGE_TIME = 1 - Math.pow(PAGE_BETA / (1 + PAGE_BETA), 1.5)

/**
 * Tidal relative acceleration (in g) across a body of length L metres, freely
 * falling at r (units of M). Radial: L(2M/r³ + Λ/3); transverse: -L(M/r³ - Λ/3).
 */
export function tidal(r: number, lam: number, mSun: number, L = 2) {
  const s2 = (C / metersPerM(mSun)) ** 2
  return {
    radial: ((2 / r ** 3 + lam / 3) * s2 * L) / G_EARTH,
    transverse: (-(1 / r ** 3 - lam / 3) * s2 * L) / G_EARTH,
  }
}

/** Static tension in newtons needed to hold mass m (kg) at r: m f'(r) / (2√f). */
export function tetherTension(r: number, lam: number, mSun: number, m: number) {
  const f = 1 - 2 / r - (lam * r * r) / 3
  if (f <= 0) return Infinity
  return (m * (1 / (r * r) - (lam * r) / 3) * accelPerM(mSun)) / Math.sqrt(f)
}

export const MATERIALS = {
  steel: { label: 'Steel', gpa: 2 },
  kevlar: { label: 'Kevlar', gpa: 3.6 },
  cnt: { label: 'Carbon nanotube', gpa: 60 },
} as const
export type Material = keyof typeof MATERIALS

export function fmt(x: number, digits = 3): string {
  if (!isFinite(x)) return '∞'
  const a = Math.abs(x)
  if (a !== 0 && (a >= 1e5 || a < 1e-3)) {
    const [m, e] = x.toExponential(Math.max(digits - 2, 1)).split('e')
    const sup = String(Number(e)).replace(/[-0-9]/g, (c) => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(c)])
    return `${m}×10${sup}`
  }
  return Number(x.toPrecision(digits)).toLocaleString('en-US', { maximumFractionDigits: 4 })
}

export function fmtTime(s: number): string {
  if (!isFinite(s)) return '∞'
  const a = Math.abs(s)
  if (a < 1e-6) return `${fmt(s * 1e9)} ns`
  if (a < 1e-3) return `${fmt(s * 1e6)} µs`
  if (a < 1) return `${fmt(s * 1e3)} ms`
  if (a < 120) return `${fmt(s)} s`
  if (a < 7200) return `${fmt(s / 60)} min`
  if (a < 172800) return `${fmt(s / 3600)} h`
  if (a < YEAR) return `${fmt(s / 86400)} d`
  return `${fmt(s / YEAR)} yr`
}
