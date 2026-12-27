import {
  add, arrivalTimes, cosmologicalHorizon, dTdTau, dfOf, fOf, horizonRadius, integrateNull, integrateRadial, lookup, norm,
  onePlusZJohnToMary, onePlusZMaryToJohn, scale, stableDiskBand, staticRadius, type Geometry, type Path, type Vec3,
} from '../physics/metric.ts'
import { hoverAccel, hoverState, INTERIOR_TAU, MAX_THRUST, stepFlight, type FlightState } from '../physics/thrust.ts'
import { MATERIALS, G_EARTH, accelPerM, evaporationTime, hawkingTemperature, massForTemperature, secondsPerM, tetherTension } from '../physics/units.ts'
import { settings, type Settings, type Snapshot } from './store.ts'

const DEG = Math.PI / 180
const AXIS_EL = 22 * DEG
/** Everyone (John's station, Mary, probe, missile, pulses) lives on this radial line. */
export const AXIS: Vec3 = [Math.cos(AXIS_EL), Math.sin(AXIS_EL), 0]
export const SIDE: Vec3 = [0, 0, 1]
export const UP: Vec3 = [-Math.sin(AXIS_EL), Math.cos(AXIS_EL), 0]
export const WALL = 40
export const CABLE_AREA = 1e-4
export const MARY_START = 10
const LAPSE_SECONDS = 36
const LAPSE_T0 = 1400
export const SURFACE_EPS = 1.015

export interface Pulse {
  from: 'john' | 'mary'
  T0: number
  T: Float64Array
  r: Float64Array
  /** Painlevé time and receiver proper time of arrival, if it arrives. */
  arriveT: number | null
  arriveTau: number | null
  arriveR: number | null
}

export interface SimObject {
  /** 0 ship, 1 station, 2 missile, 3 probe, 4 Mary's pulse, 5 John's pulse */
  type: number
  id: 'mary' | 'john' | 'missile' | 'probe' | 'pulse'
  T0: number
  T1: number
  radius: number
  e: number
  before: boolean
  after: boolean
  at: (T: number) => number
  /** Changes when the lookup row has to be re-uploaded. */
  key: string
}

export class Simulation {
  geo: Geometry = { M: 1, lam: 0 }
  rh = 2
  rc = Infinity
  rJ = 14
  r0 = MARY_START
  T = 0
  john: FlightState = hoverState(14, 0, 0, { M: 1, lam: 0 })
  johnThrust = 0
  johnJet = 0
  /** -1 inward, 0 coast/hover, +1 outward. */
  thrustCmd = 0
  touchThrust = 0
  private johnHistT: number[] = [-1, 0]
  private johnHistR: number[] = [14, 14]
  private arriveR = 14
  band: { rin: number; rout: number } | null = { rin: 6, rout: 24 }

  path: Path | null = null
  Tdrop = 0
  private arrive: Float64Array = new Float64Array()
  private lastSeenIdx = 0

  missile: null | { path: Path | null; T: Float64Array; r: Float64Array; T0: number; r0: number; e: number; beam: boolean; maryTauLeft: number; reached: boolean } = null
  armed = false

  pulses: Pulse[] = []
  epoch = 0

  probeR = 12
  snapped: null | { T: number; r: number; path: Path } = null
  private histT: number[] = []
  private histR: number[] = []

  lapse = 0
  private wallT = 0

  constructor() {
    this.reset()
  }

  reset(s: Settings = settings.get()) {
    this.epoch++
    this.geo = { M: 1, lam: s.lamMilli / 1000 }
    this.rh = horizonRadius(this.geo)
    this.rc = cosmologicalHorizon(this.geo)
    this.band = stableDiskBand(this.geo, 24)
    this.rJ = s.experiment === 'photon' ? 3 : 14
    this.r0 = MARY_START
    this.T = 0
    this.john = hoverState(this.rJ, 0, 0, this.geo)
    this.johnThrust = hoverAccel(this.rJ, this.geo)
    this.johnJet = 0
    this.thrustCmd = 0
    this.johnHistT = [-1, 0]
    this.johnHistR = [this.rJ, this.rJ]
    this.arriveR = this.rJ
    this.path = null
    this.missile = null
    this.armed = false
    this.snapped = null
    this.probeR = this.rJ - 1.2
    this.histT = [-1, 0]
    this.histR = [this.probeR, this.probeR]
    this.pulses = []
    this.lapse = 0
    this.lastSeenIdx = 0
    if (s.experiment === 'clocks') this.schedulePulses()
  }

  get maryPresent() {
    const s = settings.get()
    return s.experiment !== 'photon' && s.experiment !== 'tether' && !s.hawkingLapse
  }

  get canPilot() {
    const s = settings.get()
    return s.experiment === 'none' && !s.hawkingLapse && this.john.r > 0.05
  }

  setThrust(cmd: number) {
    this.thrustCmd = Math.max(-1, Math.min(1, cmd))
  }

  setTouchThrust(cmd: number) {
    this.touchThrust = Math.max(-1, Math.min(1, cmd))
    this.setThrust(this.touchThrust)
  }

  dropMary() {
    const s = settings.get()
    if (this.path || !this.maryPresent) return
    this.epoch++
    const e = Math.sqrt(fOf(this.r0, this.geo))
    const surface = s.horizon === 'firewall' || s.horizon === 'fuzzball'
    this.Tdrop = this.T
    this.path = integrateRadial(this.r0, 0, e, this.T, this.geo, {
      rStop: surface ? this.rh * SURFACE_EPS : 0.02,
      rEscape: this.rc < 60 ? this.rc * 0.995 : 60,
    })
    this.arrive = arrivalTimes(this.path, this.rJ, this.geo)
    if (s.experiment === 'clocks') this.schedulePulses()
  }

  maryR(T: number): number {
    return this.path ? lookup(this.path.T, this.path.r, T) : this.r0
  }
  maryTau(T: number): number {
    const st = Math.sqrt(fOf(this.r0, this.geo))
    if (!this.path || T < this.Tdrop) return T * st
    return this.Tdrop * st + lookup(this.path.T, this.path.tau, T)
  }
  maryU(T: number): { e: number; ur: number } {
    const r = this.maryR(T)
    if (!this.path || T <= this.Tdrop) return { e: Math.sqrt(fOf(r, this.geo)), ur: 0 }
    const p = this.path
    const e = p.e
    const sgn = p.r[p.r.length - 1] > p.r[0] ? 1 : -1
    return { e, ur: sgn * Math.sqrt(Math.max(e * e - fOf(r, this.geo), 0)) }
  }
  get maryEnded() {
    return !!this.path && this.T >= this.path.T[this.path.T.length - 1]
  }

  /** Both observers flash every `pulsePeriod` M of their own proper time. */
  private schedulePulses() {
    const P = settings.get().pulsePeriod
    const g = this.geo
    const p = this.path
    const Tend = p ? p.T[p.T.length - 1] : this.T + 60
    const fJ = Math.sqrt(fOf(this.rJ, g))
    const f0 = Math.sqrt(fOf(this.r0, g))
    const mary = (r: number, T: number) => r <= (T < this.Tdrop || !p ? this.r0 : this.maryR(T))
    // John: proper time √f(r_J) T
    const all: Pulse[] = []
    for (let k = 0; k < 260; k++) {
      const T0 = (k * P) / fJ
      if (T0 > Tend) break
      const n = integrateNull(this.rJ, T0, -1, g, { stop: (r, T) => (!p || T < Tend) && mary(r, T) })
      const Ta = n.T[n.T.length - 1]
      all.push({ from: 'john', T0, T: n.T, r: n.r, arriveT: n.stopped ? Ta : null, arriveTau: n.stopped ? this.maryTau(Ta) : null, arriveR: n.stopped ? n.r[n.r.length - 1] : null })
    }
    // Mary
    const out: Pulse[] = []
    const tauEnd = p ? this.maryTau(Tend) : Tend * f0
    for (let k = 0; k * P < tauEnd && k < 260; k++) {
      const tau = k * P
      const T0 = !p || tau <= this.Tdrop * f0 ? tau / f0 : lookup(p.tau, p.T, tau - this.Tdrop * f0)
      const re = p && T0 > this.Tdrop ? this.maryR(T0) : this.r0
      const n = integrateNull(re, T0, 1, g, { stop: (r) => r >= this.rJ })
      const Ta = n.T[n.T.length - 1]
      out.push({ from: 'mary', T0, T: n.T, r: n.r, arriveT: n.stopped ? Ta : null, arriveTau: n.stopped ? Ta * fJ : null, arriveR: n.stopped ? this.rJ : null })
    }
    this.pulses = [...all, ...out]
  }

  setPulsePeriod() {
    this.epoch++
    if (settings.get().experiment === 'clocks') this.schedulePulses()
  }

  fireRadius(s: Settings = settings.get()) {
    return s.firePoint === 'outside' ? 5 : s.firePoint === 'horizon' ? this.rh : 1.5
  }

  /** Arm the launcher: Mary is dropped (again if necessary) and fires on reaching the chosen radius. */
  armMissile() {
    if (this.missile || (this.path && this.maryR(this.T) <= this.fireRadius())) this.reset()
    this.missile = null
    this.dropMary()
    this.armed = true
  }

  fireNow() {
    if (!this.path) this.dropMary()
    this.launch(this.T)
  }

  private launch(T0: number) {
    if (!this.path || this.maryEnded) return
    this.armed = false
    this.epoch++
    const s = settings.get()
    const r = this.maryR(T0)
    const { e, ur } = this.maryU(T0)
    const left = this.path.end === 'escaped' ? Infinity : this.path.tau[this.path.tau.length - 1] - lookup(this.path.T, this.path.tau, T0)
    if (s.missileLaser) {
      const n = integrateNull(r, T0, 1, this.geo, { stop: (x) => x >= this.rJ, maxT: 200 })
      this.missile = { path: null, T: n.T, r: n.r, T0, r0: r, e: NaN, beam: true, maryTauLeft: left, reached: n.stopped }
      return
    }
    // u_missile = γ(u + β s), with s the outward unit vector in Mary's frame
    const b = s.missileBeta
    const gm = 1 / Math.sqrt(1 - b * b)
    const em = gm * (e + b * ur)
    const urm = gm * (ur + b * e)
    const surface = s.horizon === 'firewall' || s.horizon === 'fuzzball'
    const p = integrateRadial(r, urm, em, T0, this.geo, { rEscape: this.rJ, rStop: surface ? this.rh * SURFACE_EPS : 0.02 })
    this.missile = { path: p, T: p.T, r: p.r, T0, r0: r, e: em, beam: false, maryTauLeft: left, reached: p.end === 'escaped' }
  }

  step(dtReal: number) {
    const s = settings.get()
    this.wallT += dtReal
    if (s.paused) return
    if (s.hawkingLapse) {
      this.lapse = Math.min(this.lapse + dtReal / LAPSE_SECONDS, 1.05)
      return
    }
    const dT = s.realtime ? (dtReal * s.rate) / secondsPerM(s.massSun) : dtReal * s.rate
    const Tprev = this.T
    this.T += dT
    this.stepJohn(dT, s)

    if (this.armed && this.path) {
      const rf = this.fireRadius(s)
      if (this.maryR(this.T) <= rf && this.maryR(Tprev) > rf) {
        let lo = Tprev
        let hi = this.T
        for (let i = 0; i < 50; i++) {
          const m = (lo + hi) / 2
          if (this.maryR(m) > rf) lo = m
          else hi = m
        }
        this.launch(hi)
      }
    }
    if (s.experiment === 'clocks' && !this.path && this.pulses.length && this.pulses[this.pulses.length - 1].T0 < this.T + 5)
      this.schedulePulses()
    if (s.experiment === 'tether') this.stepTether(dT, s)
    if (this.path && Math.abs(this.rJ - this.arriveR) > 0.05) {
      this.arrive = arrivalTimes(this.path, this.rJ, this.geo)
      this.arriveR = this.rJ
      this.lastSeenIdx = 0
    }
  }

  private stepJohn(dT: number, s: Settings) {
    if (!this.canPilot) {
      this.john = hoverState(this.rJ, this.T, this.john.tau + dT * Math.sqrt(Math.max(fOf(this.rJ, this.geo), 1e-8)), this.geo)
      this.johnThrust = hoverAccel(this.rJ, this.geo)
      this.johnJet = 0
      this.recordJohn()
      return
    }
    const targetT = this.T
    let guard = 0
    while (this.john.T < targetT - 1e-9 && this.john.r > 0.04 && guard++ < 4000) {
      const alpha = this.commandedThrust(s)
      this.johnThrust = alpha
      this.johnJet = Math.abs(this.thrustCmd) > 0 || (s.hoverAssist && this.john.r >= this.rh && Math.abs(alpha) > 1e-4) ? Math.min(1, Math.abs(alpha) / MAX_THRUST) : 0
      if (this.thrustCmd !== 0) this.johnJet = Math.max(this.johnJet, 0.55)
      const remainT = targetT - this.john.T
      const rate = Math.max(dTdTauSafe(this.john, this.geo), 0.05)
      const dtau = Math.min(0.02, remainT / rate, 0.08 * Math.max(this.john.r, 0.2))
      this.john = stepFlight(this.john, alpha, dtau, this.geo)
    }
    if (this.john.T < targetT) this.john = { ...this.john, T: targetT }
    this.rJ = this.john.r
    this.recordJohn()
  }

  private commandedThrust(s: Settings) {
    const r = this.john.r
    const need = hoverAccel(r, this.geo)
    if (this.thrustCmd > 0) return MAX_THRUST
    if (this.thrustCmd < 0) return -MAX_THRUST
    if (s.hoverAssist && r > this.rh * 1.002 && isFinite(need) && need <= MAX_THRUST && Math.abs(this.john.ur) < 0.08) {
      // Kill residual radial speed, then hold the local hover thrust.
      const brake = Math.max(-MAX_THRUST, Math.min(MAX_THRUST, need - this.john.ur * 1.8))
      return brake
    }
    return 0
  }

  private recordJohn() {
    this.johnHistT.push(this.T)
    this.johnHistR.push(this.rJ)
    if (this.johnHistT.length > 4000) {
      this.johnHistT.splice(0, 1000)
      this.johnHistR.splice(0, 1000)
    }
  }

  johnR(T: number) {
    return lookupArr(this.johnHistT, this.johnHistR, T)
  }

  private stepTether(dT: number, s: Settings) {
    if (this.snapped) this.probeR = lookup(this.snapped.path.T, this.snapped.path.r, this.T)
    else {
      const speed = 0.35 * Math.max(fOf(this.probeR, this.geo), 0.004) // quasi-static winch
      const want = Math.max(s.probeTarget, this.rh * 1.0002)
      const d = Math.max(-speed * dT, Math.min(2 * speed * dT, want - this.probeR))
      this.probeR += d
      if (this.tetherStress(this.probeR, s) > MATERIALS[s.material].gpa * 1e9) {
        const e = Math.sqrt(fOf(this.probeR, this.geo))
        this.snapped = { T: this.T, r: this.probeR, path: integrateRadial(this.probeR, 0, e, this.T, this.geo) }
      }
    }
    this.histT.push(this.T)
    this.histR.push(this.probeR)
    if (this.histT.length > 6000) {
      this.histT.splice(0, 1500)
      this.histR.splice(0, 1500)
    }
  }
  private tetherStress(r: number, s: Settings) {
    return tetherTension(r, this.geo.lam, s.massSun, s.probeMass) / CABLE_AREA
  }
  /** Radius of the recoiling upper cable end, or 0 while intact. */
  get cableBreak() {
    return this.snapped ? Math.min(this.snapped.r + (this.T - this.snapped.T) * 0.8, this.rJ) : 0
  }

  /** Mass fraction left in the evaporation time-lapse. */
  get lapseMass() {
    return Math.cbrt(Math.max(1 - this.lapse, 0))
  }

  objects(): SimObject[] {
    const s = settings.get()
    if (s.hawkingLapse) return []
    const out: SimObject[] = []
    const ep = `${this.epoch}`
    out.push({
      type: 1, id: 'john', T0: 0, T1: this.T + 1, radius: s.experiment === 'photon' ? 0.4 : 0.6,
      e: this.canPilot ? this.john.e : -99, before: true, after: true,
      at: (T) => this.johnR(T), key: `j${ep}${this.T.toFixed(3)}${this.johnJet.toFixed(2)}`,
    })
    if (this.maryPresent) {
      const p = this.path
      out.push({
        type: 0, id: 'mary', radius: 0.5, before: true, key: `m${ep}`,
        T0: p ? this.Tdrop : 0, T1: p ? p.T[p.T.length - 1] : 1, e: p ? p.e : -99, after: !p, at: (T) => this.maryR(T),
      })
    }
    const m = this.missile
    if (m && m.T0 <= this.T)
      out.push({
        type: m.beam ? 4 : 2, id: 'missile', radius: m.beam ? 0.35 : 0.36, before: false, after: false, key: `x${ep}`,
        T0: m.T0, T1: m.T[m.T.length - 1], e: m.beam ? 0 : m.e, at: (T) => lookup(m.T, m.r, T),
      })
    if (s.experiment === 'tether') {
      const t1 = this.T
      const t0 = Math.max(this.histT[0], t1 - 110)
      const hT = this.histT
      const hR = this.histR
      out.push({
        type: 3, id: 'probe', radius: 0.42, before: true, after: !this.snapped, key: `p${this.T}`,
        T0: Math.min(t0, t1 - 1), T1: t1 + 1e-3, e: this.snapped ? this.snapped.path.e : -99,
        at: (T) => lookupArr(hT, hR, T),
      })
      if (this.snapped && this.probeR <= 0.05) out[out.length - 1].after = false
    }
    if (s.experiment === 'clocks') {
      for (const from of ['mary', 'john'] as const) {
        const live = this.pulses.filter((p) => p.from === from && p.T0 <= this.T).slice(-6)
        for (const p of live)
          out.push({
            type: from === 'mary' ? 4 : 5, id: 'pulse', radius: 0.32, before: false, after: false, key: `${from}${p.T0}${ep}`,
            T0: p.T0, T1: p.T[p.T.length - 1], e: 0, at: (T) => lookup(p.T, p.r, T),
          })
      }
    }
    return out
  }

  /** Radius, clock and redshift of Mary's image currently arriving at John. */
  seenByJohn() {
    const p = this.path
    const g = this.geo
    const z0 = Math.sqrt(fOf(this.rJ, g) / fOf(this.r0, g))
    if (!p || !isFinite(this.arrive[0]) || this.T <= this.arrive[0]) {
      const delay = p && isFinite(this.arrive[0]) ? this.arrive[0] - p.T[0] : 0
      return { r: this.r0, tau: Math.max(this.maryTau(this.T - delay), 0), onePlusZ: z0 }
    }
    const a = this.arrive
    let i = this.lastSeenIdx
    if (a[i] > this.T) i = 0
    while (i + 1 < a.length && a[i + 1] <= this.T) i++
    this.lastSeenIdx = i
    let r: number
    let tau: number
    if (i + 1 < a.length && isFinite(a[i + 1])) {
      const t = (this.T - a[i]) / (a[i + 1] - a[i])
      r = p.r[i] + t * (p.r[i + 1] - p.r[i])
      tau = p.tau[i] + t * (p.tau[i + 1] - p.tau[i])
    } else {
      // Past the last sample outside: r - r₊ decays with the surface gravity κ = f'(r₊)/2
      const kappa = dfOf(this.rh, g) / 2
      r = this.rh + (p.r[i] - this.rh) * Math.exp(-kappa * (this.T - a[i]))
      tau = p.tau[i]
    }
    const base = this.Tdrop * Math.sqrt(fOf(this.r0, g))
    return { r, tau: base + tau, onePlusZ: onePlusZMaryToJohn(Math.max(r, this.rh * (1 + 1e-12)), p.e, this.rJ, g) }
  }

  snapshot(scaleNow: number, fps: number): Snapshot {
    const s = settings.get()
    const g = this.geo
    const r = this.maryR(this.T)
    const u = this.maryU(this.T)
    const p = this.path
    const ended = this.maryEnded
    let status: Snapshot['mary']['status'] = 'hovering'
    if (p) {
      status = r < this.rh ? 'inside' : u.ur > 0 ? 'receding' : 'falling'
      if (ended && p.end === 'singularity') status = 'singularity'
      if (ended && p.end === 'surface') status = 'surface'
    }
    const tauTot = p ? p.tau[p.tau.length - 1] : 0
    let tauHorizon = NaN
    if (p && p.end === 'singularity') tauHorizon = p.tau[p.r.findIndex((x) => x <= this.rh)]
    const seen = this.rJ > this.rh * 1.001 ? this.seenByJohn() : { r: this.maryR(this.T), tau: this.maryTau(this.T), onePlusZ: NaN }
    const iv = (from: Pulse['from']) => {
      const arr = this.pulses.filter((q) => q.from === from && q.arriveT !== null && q.arriveT <= this.T)
      const n = arr.length
      return {
        interval: n > 1 ? arr[n - 1].arriveTau! - arr[n - 2].arriveTau! : null,
        got: n,
        sent: this.pulses.filter((q) => q.from === from && q.T0 <= this.T).length,
      }
    }
    const cm = iv('mary')
    const cj = iv('john')
    const m = this.missile
    let missile: Snapshot['missile'] = null
    if (m) {
      const done = this.T >= m.T[m.T.length - 1]
      const mr = lookup(m.T, m.r, this.T)
      const inside = m.r0 <= this.rh * (1 + 1e-9)
      const rPrev = lookup(m.T, m.r, this.T - 0.02)
      const f = fOf(mr, g)
      const speed = m.beam ? NaN : Math.sqrt(Math.max(m.e * m.e - f, 0)) * (mr < rPrev || (inside && m.path) ? -1 : 1)
      let max = -Infinity
      for (const x of m.r) max = Math.max(max, x)
      missile = {
        r: mr, r0: m.r0, drdtau: done ? 0 : speed, e: m.e, inside,
        decreasing: max <= m.r0 + 1e-9,
        status: done ? (m.reached ? 'Reached John' : m.beam ? 'Hit the singularity' : m.path?.end === 'surface' ? 'Hit the surface' : 'Hit the singularity')
          : m.reached ? 'Climbing to John' : inside ? 'Falling with the river' : mr < rPrev ? 'Falling back' : 'Climbing, will fall back',
        tauTotal: m.path && !m.reached ? m.path.tau[m.path.tau.length - 1] : null,
        maryTauLeft: m.maryTauLeft,
      }
    }
    const tension = this.snapped ? 0 : tetherTension(this.probeR, g.lam, s.massSun, s.probeMass)
    const mass = this.lapseMass
    const kg = s.hawkingLapse ? massForTemperature(LAPSE_T0) * mass : s.massSun * 1.98847e30
    return {
      T: this.T,
      tauJohn: this.john.tau,
      rJohn: this.rJ,
      john: this.johnSnapshot(s),
      interiorTau: INTERIOR_TAU,
      mary: {
        dropped: !!p, r, tau: this.maryTau(this.T), e: u.e,
        speed: Math.abs(u.ur), status,
        tauLeft: p ? Math.max(tauTot - lookup(p.T, p.tau, this.T), 0) : NaN,
        tauHorizon,
      },
      seen: { ...seen, dim: seen.onePlusZ ** -4 },
      johnSeenByMary: { onePlusZ: u.ur > 0 ? NaN : onePlusZJohnToMary(r, u.e, this.rJ, g) },
      clocks: { johnInterval: cm.interval, maryInterval: cj.interval, sentM: cm.sent, gotM: cm.got, sentJ: cj.sent, gotJ: cj.got },
      missile,
      armed: this.armed,
      tether: {
        r: this.probeR, tension, stress: tension / CABLE_AREA,
        // Killing-energy argument: force at the winch is redshifted by √f(r)/√f(r_J)
        topTension: tension * Math.sqrt(Math.max(fOf(this.probeR, g), 0) / fOf(this.rJ, g)),
        snapped: !!this.snapped, snapR: this.snapped?.r ?? NaN, fallen: !!this.snapped && this.probeR <= this.rh,
      },
      geo: { rh: this.rh, rc: this.rc, disk: !!this.band, rin: this.band?.rin ?? 0, rout: this.band?.rout ?? 0, rStatic: staticRadius(g) },
      hawking: { x: Math.min(this.lapse, 1), m: mass, T: hawkingTemperature(Math.max(kg, 1e-3)), kg, left: evaporationTime(kg) },
      scale: scaleNow,
      fps,
    }
  }

  johnJetState() {
    return { throttle: this.johnJet, dir: this.johnThrust >= 0 ? 1 : -1 }
  }

  private johnSnapshot(s: Settings): Snapshot['john'] {
    const need = hoverAccel(this.john.r, this.geo)
    const gForce = (Math.abs(this.johnThrust) * accelPerM(s.massSun)) / G_EARTH
    const inside = this.john.r < this.rh
    let status: Snapshot['john']['status'] = 'hovering'
    if (this.john.r <= 0.05) status = 'singularity'
    else if (inside) status = 'inside'
    else if (this.thrustCmd !== 0) status = 'thrusting'
    else if (Math.abs(this.john.ur) > 0.02 || !s.hoverAssist) status = 'falling'
    return {
      r: this.john.r, tau: this.john.tau, ur: this.john.ur, e: this.john.e,
      thrust: this.johnThrust, hoverNeed: need, gForce,
      canHover: isFinite(need) && need <= MAX_THRUST,
      inside, status,
    }
  }
}

function dTdTauSafe(s: FlightState, g: { M: number; lam: number }) {
  return dTdTau(s.r, s.ur, s.e, g)
}

function lookupArr(xs: number[], ys: number[], x: number) {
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
  const d = xs[b] - xs[a]
  return d > 0 ? ys[a] + ((x - xs[a]) / d) * (ys[b] - ys[a]) : ys[b]
}

/** John's camera floats a few degrees off the drop line so the tether and Mary are not end-on. */
export function johnCameraPos(rJ: number, photon: boolean): Vec3 {
  if (photon) return scale(AXIS, rJ)
  const a = 5 * DEG
  return scale(norm(add(add(scale(AXIS, Math.cos(a)), SIDE, Math.sin(a) * 0.8), UP, Math.sin(a) * 0.6)), rJ)
}
