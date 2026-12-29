// Numerical checks of the physics core against closed-form GR results. Run: npm test
import {
  arrivalTimes, dTdTau, dTds, dot, cross, fOf, horizonRadius, imageDirection, integrateNull, integrateRadial, len, lookup,
  nullSlope, onePlusZJohnToMary, onePlusZMaryToJohn, photonFromObserver, scale, stableDiskBand, traceStep, unaberrate, type Vec3,
} from '../src/physics/metric.ts'
import { PAGE_TIME, hawkingTemperature, MSUN, tetherTension, accelPerM, tidal, evaporationTime, YEAR, interiorFallSeconds, secondsPerM } from '../src/physics/units.ts'
import { hoverAccel, hoverState, MAX_THRUST, stepFlight } from '../src/physics/thrust.ts'
import {
  ergosphereRadius, frameDragOmega, hoverShip, kerrConstants, kerrHorizon, kerrIsco, ksRadius, stepShip3,
} from '../src/physics/kerr.ts'
import { diskTempForMass, metersPerM, observedTemperature, passbandResponse, shipHalfGeom } from '../src/physics/units.ts'
import { lambert } from '../src/sim/lambert.ts'

let failed = 0
function check(name: string, got: number, want: number, tol: number) {
  const err = Math.abs(got - want) / Math.max(Math.abs(want), 1e-12)
  const ok = err <= tol
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: got ${got.toPrecision(8)}, expected ${want.toPrecision(8)} (rel err ${err.toExponential(1)})`)
}
function assert(name: string, ok: boolean) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
}
const g = { M: 1, lam: 0 }

// --- Infall ---
{
  const r0 = 10
  const e = Math.sqrt(fOf(r0, g))
  const p = integrateRadial(r0, 0, e, 0, g)
  // Cycloid: τ(r) = √(r0³/2) (η + sin η)/2, r = r0 (1+cos η)/2
  const tauAt = (r: number) => {
    const eta = Math.acos((2 * r) / r0 - 1)
    return Math.sqrt(r0 ** 3 / 8) * (eta + Math.sin(eta))
  }
  const rev = Float64Array.from(p.r).reverse()
  const tauRev = Float64Array.from(p.tau).reverse()
  check('proper time r0=10 → horizon (cycloid)', lookup(rev, tauRev, 2), tauAt(2), 1e-4)
  check('proper time r0=10 → r=0.05', lookup(rev, tauRev, 0.05), tauAt(0.05), 1e-4)
  assert('T finite and increasing across the horizon', p.T.every((t, i) => isFinite(t) && (i === 0 || t > p.T[i - 1])))
  const dt = dTdTau(2, -e, e, g)
  check('dT/dτ at horizon', dt, (1 + e * e) / (2 * e), 1e-12)

  // --- Signals: compare 1+z formula with finite-differenced arrival times ---
  const rJ = 14
  const arr = arrivalTimes(p, rJ, g)
  const i = p.r.findIndex((r) => r < 3)
  const zNum = ((arr[i + 1] - arr[i - 1]) * Math.sqrt(fOf(rJ, g))) / (p.tau[i + 1] - p.tau[i - 1])
  check('1+z Mary→John at r≈3 (from arrival spacing)', zNum, onePlusZMaryToJohn(p.r[i], e, rJ, g), 1e-3)
  const n = integrateNull(p.r[i], p.T[i], 1, g, { stop: (r) => r >= rJ })
  check('light travel time Mary→John, ODE vs quadrature', n.T.at(-1)!, arr[i], 5e-3)
  // John → Mary: two pulses, spacing on Mary's clock, received inside the horizon
  const recv = (T0: number) => {
    const q = integrateNull(rJ, T0, -1, g, { stop: (r, T) => r <= lookup(p.T, p.r, T) })
    return q.T.at(-1)!
  }
  const Tin = lookup(rev, Float64Array.from(p.T).reverse(), 1.2)
  let lo = -60, hi = Tin
  for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (recv(m) < Tin) lo = m; else hi = m }
  const rIn = lookup(p.T, p.r, recv(lo))
  assert(`John's light reaches Mary inside the horizon (r=${rIn.toFixed(3)})`, rIn < 2 && rIn > 0.5)
  assert('John→Mary redshift finite inside', isFinite(onePlusZJohnToMary(1.2, e, rJ, g)))
  // e-folding of the freeze: z grows as exp(T/4M)
  const a = p.r.findIndex((r) => r < 2.02), b = p.r.findIndex((r) => r < 2.002)
  const rate = Math.log(onePlusZMaryToJohn(p.r[b], e, rJ, g) / onePlusZMaryToJohn(p.r[a], e, rJ, g)) / (arr[b] - arr[a])
  check('late-time redshift e-folding rate 1/4M', rate, 0.25, 0.03)
}

// --- Missile inside horizon ---
for (const beta of [0.5, 0.9, 0.99]) {
  const e0 = Math.sqrt(0.8)
  for (const r of [1.95, 1.5, 0.8]) {
    const ur = -Math.sqrt(e0 * e0 - fOf(r, g))
    const gm = 1 / Math.sqrt(1 - beta * beta)
    const p = integrateRadial(r, gm * (ur + beta * e0), gm * (e0 + beta * ur), 0, g)
    const dec = p.r.every((x, i) => i === 0 || x < p.r[i - 1])
    assert(`missile ${beta}c outward from r=${r}M: r strictly decreasing, ends at singularity`, dec && p.end === 'singularity')
  }
}
assert('outward light inside horizon still moves inward', nullSlope(1.9, 1, g) < 0 && Math.abs(nullSlope(2, 1, g)) < 1e-12)

// --- Null geodesics: reduced equation vs full 4D Gullstrand-Painlevé Hamiltonian ---
{
  // H = ½[p² - (E + β·p)²], β = √(2M/r³) x  (Cartesian GP). Traced from an infaller INSIDE the horizon.
  const r0 = 1.6, e = Math.sqrt(0.8), ur = -Math.sqrt(e * e - fOf(r0, g))
  const x0: Vec3 = [r0, 0, 0]
  const nn: Vec3 = [Math.cos(0.7), Math.sin(0.7), 0]
  const { E, k } = photonFromObserver(nn, [1, 0, 0], e, ur)
  const f0 = fOf(r0, g), h0 = Math.sqrt(1 - f0)
  // covariant p_r = h k^T + k^r with k^T from the regular ingoing formula
  const L2 = k[1] ** 2 * r0 * r0
  const kT = (E * E + h0 * h0 * k[1] ** 2) / (E - h0 * k[0])
  type S = number[]
  let s: S = [r0, 0, h0 * kT + k[0], k[1], 0] // x, y, px, py, T
  const rhs = (q: S): S => {
    const ham = (x: number, y: number, px: number, py: number) => {
      const b = Math.sqrt(2 / Math.hypot(x, y) ** 3)
      return 0.5 * (px * px + py * py - (E + b * (x * px + y * py)) ** 2)
    }
    const [x, y, px, py] = q
    const b = Math.sqrt(2 / Math.hypot(x, y) ** 3)
    const w = E + b * (x * px + y * py)
    const d = 1e-5
    return [px - w * b * x, py - w * b * y,
      -(ham(x + d, y, px, py) - ham(x - d, y, px, py)) / (2 * d),
      -(ham(x, y + d, px, py) - ham(x, y - d, px, py)) / (2 * d), w]
  }
  const mad = (a: S, b: S, c: number) => a.map((v, i) => v + c * b[i])
  let x = x0, p = scale(k, -1), T = 0
  const ds = 0.0005
  for (let i = 0; i < 16000; i++) {
    const k1 = rhs(s), k2 = rhs(mad(s, k1, -ds / 2)), k3 = rhs(mad(s, k2, -ds / 2)), k4 = rhs(mad(s, k3, -ds))
    s = s.map((v, j) => v - (ds / 6) * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]))
    const t1 = dTds(x, p, E, L2, g)
    const [xn, pn] = traceStep(x, p, L2, 1, ds)
    T += (ds / 2) * (t1 + dTds(xn, pn, E, L2, g)); x = xn; p = pn
  }
  assert(`ray traced out through the horizon (r: 1.6 → ${len(x).toFixed(3)})`, len(x) > 2.5)
  check('reduced vs 4D GP Hamiltonian: r', len(x), Math.hypot(s[0], s[1]), 1e-5)
  check('reduced vs 4D GP Hamiltonian: φ', Math.atan2(x[1], x[0]), Math.atan2(s[1], s[0]), 1e-5)
  check('reduced vs 4D GP Hamiltonian: T', T, s[4], 1e-4)
}

// --- Lensing ---
{
  const deflect = (b: number) => {
    let x: Vec3 = [-4000, b, 0], p: Vec3 = [1, 0, 0]
    const c = cross(x, p), L2 = dot(c, c)
    for (let i = 0; i < 20000 && (x[0] < 4000 && len(x) > 2); i++) [x, p] = traceStep(x, p, L2, 1, 0.02 * len(x))
    return len(x) <= 2 ? Infinity : -Math.atan2(p[1], p[0])
  }
  check('weak deflection b=400M: 4/b + 15π/4b²', deflect(400), 4 / 400 + (15 * Math.PI) / 4 / 400 ** 2, 2e-3)
  const bc = Math.sqrt(27)
  assert('critical impact parameter √27 M', deflect(bc * 1.001) < Infinity && deflect(bc * 0.999) === Infinity)
}

// --- Marker projection: primary image of a static target ---
{
  const cam: Vec3 = [30, 0, 0], tgt: Vec3 = [-6, 11, 0]
  const e = Math.sqrt(fOf(30, g))
  const d = imageDirection(cam, 0, e, 0, () => tgt, g)
  assert('image direction solver converges and bends light outward', !!d && Math.atan2(d[1], -d[0]) > Math.atan2(11, 36))
  const flown: Vec3 = [2, 5, 12]
  const radialGuess = scale([1, 0, 0], len(flown))
  const d3 = imageDirection(cam, 0, e, 0, () => flown, g)
  const dAxis = imageDirection(cam, 0, e, 0, () => radialGuess, g)
  assert('3D marker target is not the old radial-axis position', !!d3 && !!dAxis && len([d3[0] - dAxis[0], d3[1] - dAxis[1], d3[2] - dAxis[2]]) > 0.05)
  const beta: Vec3 = [0.4, 0.1, -0.2]
  const nLook = scale([0.2, 0.3, 0.93], 1 / len([0.2, 0.3, 0.93]))
  const b = Math.sqrt(Math.min(beta[0] ** 2 + beta[1] ** 2 + beta[2] ** 2, 0.96))
  const bh = scale(beta, 1 / len(beta))
  const gam = 1 / Math.sqrt(1 - b * b)
  const nb = nLook[0] * bh[0] + nLook[1] * bh[1] + nLook[2] * bh[2]
  const aberrated = scale(
    [nLook[0] + ((gam - 1) * nb + gam * b) * bh[0], nLook[1] + ((gam - 1) * nb + gam * b) * bh[1], nLook[2] + ((gam - 1) * nb + gam * b) * bh[2]],
    1 / len([nLook[0] + ((gam - 1) * nb + gam * b) * bh[0], nLook[1] + ((gam - 1) * nb + gam * b) * bh[1], nLook[2] + ((gam - 1) * nb + gam * b) * bh[2]]),
  )
  const back = unaberrate(aberrated, beta)
  assert('marker unaberration recovers the screen look direction', len([back[0] - nLook[0], back[1] - nLook[1], back[2] - nLook[2]]) < 1e-6)
}

// --- SdS / misc ---
check('Λ horizon root f(r₊)=0', 1 + fOf(horizonRadius({ M: 1, lam: -0.004 }), { M: 1, lam: -0.004 }), 1, 1e-9)
check('ISCO for Λ=0', stableDiskBand(g, 24)!.rin, 6, 3e-3)
assert('no stable orbits for Λ > 4/5625', stableDiskBand({ M: 1, lam: 0.00073 }, 24) === null && stableDiskBand({ M: 1, lam: 0.0005 }, 24) !== null)
check('Page time fraction', PAGE_TIME, 0.5381, 1e-3)
check('T_H of 1 solar mass (K)', hawkingTemperature(MSUN), 6.17e-8, 2e-3)
check('Evaporation time of 1 solar mass (yr)', evaporationTime(MSUN) / YEAR, 2.1e67, 0.02)
check('tether vs spec formula m M/(r²√(1-2M/r))', tetherTension(3, 0, 1e8, 1), accelPerM(1e8) / 9 / Math.sqrt(1 / 3), 1e-9)
assert('10 M☉ horizon tides lethal, 1e8 M☉ negligible', tidal(2, 0, 10).radial > 1e6 && tidal(2, 0, 1e8).radial < 1e-3)
check('hover thrust at r=3 is (M/r²)/√f', hoverAccel(3, g), (1 / 9) / Math.sqrt(1 - 2 / 3), 1e-12)
check('10 M☉ interior fall ~65 µs', interiorFallSeconds(10) * 1e6, 65.7, 0.02)
check('10^4 M☉ interior fall ~66 ms', interiorFallSeconds(1e4) * 1e3, 65.7, 0.02)
check('Sgr A* interior fall ~26 s', interiorFallSeconds(4e6), (4 / 3) * secondsPerM(4e6), 1e-12)
check('M87* interior fall ~11.9 h', interiorFallSeconds(6.5e9) / 3600, 11.86, 0.02)
assert('a heavier hole takes longer to fall from horizon to singularity', interiorFallSeconds(6.5e9) > interiorFallSeconds(4e6) && interiorFallSeconds(4e6) > interiorFallSeconds(10))
// Real-time playback: one real second advances 1/secondsPerM geometric units, so a larger hole lasts longer.
assert('real-time step shrinks as mass grows', (1 / secondsPerM(6.5e9)) < (1 / secondsPerM(10)))
{
  let s = hoverState(8, 0, 0, g)
  const hold = hoverAccel(8, g)
  for (let i = 0; i < 400; i++) s = stepFlight(s, hold, 0.02, g)
  check('hover thrust holds r = 8M', s.r, 8, 2e-3)
  s = hoverState(1.6, 0, 0, g)
  s = { ...s, ur: -Math.sqrt(Math.max(s.e * s.e - fOf(1.6, g), 0)), e: 0.9 }
  const r0 = s.r
  for (let i = 0; i < 80; i++) s = stepFlight(s, MAX_THRUST, 0.01, g)
  assert('max outward thrust inside the horizon still falls inward', s.r < r0 && s.ur < 0)
}

// --- Kerr spin ---
check('Kerr horizon a=0', kerrHorizon(1, 0), 2, 1e-12)
check('Kerr horizon a=0.998', kerrHorizon(1, 0.998), 1 + Math.sqrt(1 - 0.998 ** 2), 1e-12)
check('equatorial ergosphere', ergosphereRadius(1, 0.9, 0), 2, 1e-12)
check('polar ergosphere equals horizon', ergosphereRadius(1, 0.9, 1), kerrHorizon(1, 0.9), 1e-12)
check('Schwarzschild ISCO', kerrIsco(1, 0), 6, 1e-9)
{
  const kerrUt = (r: number, a: number) => {
    const r15 = r ** 1.5
    return (r15 + a) / Math.sqrt(r ** 3 - 3 * r ** 2 + 2 * a * r15)
  }
  check('Kerr circular u^t matches Schwarzschild at a=0, r=6', kerrUt(6, 0), 1 / Math.sqrt(0.5), 1e-9)
  assert('Kerr circular u^t stays finite inside r=3 for a=0.9', Number.isFinite(kerrUt(1.6, 0.9)) && kerrUt(1.6, 0.9) > 1)
}
check('prograde ISCO a=0.998', kerrIsco(1, 0.998), 1.23697, 2e-3)
assert('prograde ISCO shrinks with spin', kerrIsco(1, 0.998) < kerrIsco(1, 0.7) && kerrIsco(1, 0.7) < kerrIsco(1, 0))
assert('frame dragging vanishes at a=0', Math.abs(frameDragOmega(4, Math.PI / 2, 1, 0)) < 1e-12)
assert('frame dragging is prograde for a>0', frameDragOmega(4, Math.PI / 2, 1, 0.8) > 0)
{
  let ship = hoverShip([12, 0.3, 0], 0, 0, 1, 0.6)
  const c0 = kerrConstants(ship.pos, ship.u, 1, 0.6)
  for (let i = 0; i < 240; i++) ship = stepShip3(ship, [0, 0, 0], 0.04, 1, 0.6)
  const c1 = kerrConstants(ship.pos, ship.u, 1, 0.6)
  check('3D Kerr energy conservation', c1.e, c0.e, 2e-4)
  check('3D Kerr Lz conservation', c1.lz, c0.lz, 2e-4)
  assert('frame dragging deflects a released ship', Math.abs(ship.pos[2]) > 1e-4)
  assert('Kerr radius stays finite across the fall', ksRadius(ship.pos, 0.6) > 0.2)
}
check('disk temperature falls as M^{-1/4}', diskTempForMass(160) / diskTempForMass(10), 0.5, 1e-9)
check('observed temperature scales with g', observedTemperature(6000, 0.25), 1500, 1e-12)
assert('infrared still sees a redshifted 6000 K hull', passbandResponse(observedTemperature(6000, 0.08), 'infrared') > 0.9)
assert('visible eyes lose a deeply redshifted hull', passbandResponse(observedTemperature(6000, 0.08), 'visible') < 0.4)
assert('radio passband stays open', passbandResponse(20, 'radio') === 1)
check('Sgr A* 50 m ship is far below one M', shipHalfGeom(4.3e6) * metersPerM(4.3e6), 25, 1e-9)
assert('Sgr A* ship is sub-kilometre in geometric units', shipHalfGeom(4.3e6) < 1e-7)
{
  const { BODY_SPECS, bodyStates, orbitState, terrainHeight, planetRadius } = await import('../src/sim/bodies.ts')
  const s2 = BODY_SPECS.find((b) => b.id === 's2')!
  const a = orbitState(s2, 0)
  const period = 2 * Math.PI * Math.pow(s2.a, 1.5)
  const b = orbitState(s2, period)
  const r0 = Math.hypot(...a.pos)
  const r1 = Math.hypot(...b.pos)
  assert('S2 stays on its ellipse after one Kepler period', Math.abs(r0 - r1) < 0.4 && r0 > s2.a * (1 - s2.e) - 0.2)
  const worlds = bodyStates(0, 4.3e6).filter((w) => w.spec.kind === 'planet')
  assert('both Sgr A* worlds stay inside a metre-scale radius', worlds.every((w) => w.radius * 6.35e9 < 8e6))
  const peri = worlds[0]
  const h1 = terrainHeight([0.2, 0.7, 0.68], peri.spec, peri.radius)
  const h2 = terrainHeight([0.2, 0.7, 0.68], peri.spec, peri.radius)
  assert('terrain height is deterministic', h1 === h2)
  assert('terrain stays within the rendered relief', Math.abs(h1) < peri.relief * 1.4)
  assert('stellar planet radius stays inside its orbit', planetRadius(worlds[0].spec, 10, worlds[0].spec.a * (1 - worlds[0].spec.e)) < worlds[0].spec.a * 0.2)
  const speeds = bodyStates(0, 4.3e6).filter((b) => b.spec.kind === 'star').map((b) => Math.hypot(...b.vel))
  assert('S-stars keep bound orbital speeds', speeds.every((v) => v > 0.02 && v < 0.55))
  const world = BODY_SPECS.find((b) => b.id === 'periastron')!
  const t0 = 1.7
  const dt = 1e-3
  const p0 = orbitState(world, t0)
  const p1 = orbitState(world, t0 + dt)
  const fd = Math.hypot(p1.pos[0] - p0.pos[0], p1.pos[1] - p0.pos[1], p1.pos[2] - p0.pos[2]) / dt
  const stored = Math.hypot(...p0.vel)
  assert('planet velocity matches its advancing orbit', Math.abs(fd - stored) / stored < 2e-3)
}
{
  const { statSync } = await import('node:fs')
  const sky4 = statSync(new URL('../public/starmap_2020_4k.webp', import.meta.url)).size
  const sky8 = statSync(new URL('../public/starmap_2020_8k.webp', import.meta.url)).size
  assert('4K Milky Way map stays within a phone-friendly download', sky4 > 400_000 && sky4 < 3_500_000)
  assert('8K Milky Way map is present for desktop', sky8 > sky4 && sky8 < 8_000_000)
}

{
  const r = 14
  const v = 1 / Math.sqrt(r)
  const sol = lambert([r, 0, 0], [0, r, 0], (Math.PI / 2) * Math.pow(r, 1.5), 1, true)
  assert('Lambert quarter-orbit exists', !!sol)
  if (sol) {
    check('Lambert departure speed on a circular quarter-orbit', Math.hypot(...sol.v1), v, 0.03)
    check('Lambert arrival speed on a circular quarter-orbit', Math.hypot(...sol.v2), v, 0.03)
  }
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll physics checks passed')
process.exit(failed ? 1 : 0)
