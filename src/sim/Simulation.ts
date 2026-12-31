import {
  add, arrivalTimes, cosmologicalHorizon, cross, dfOf, dot, fOf, horizonRadius, integrateNull, integrateRadial, len, lookup, norm,
  onePlusZJohnToMary, onePlusZMaryToJohn, scale, stableDiskBand, staticRadius, type Geometry, type Path, type Vec3,
} from '../physics/metric.ts'
import {
  buildTetrad, ergosphereRadius, frameDragOmega, hoverShip, inErgosphere, kerrIsco, ksRadius, localSpeed, normalizeTimelike, orbitalStatus,
  spinAxisAngle, staticVelocity, stepShip3, type Ship3,
} from '../physics/kerr.ts'
import { hoverAccel, hoverState, INTERIOR_TAU, MAX_THRUST, type FlightState } from '../physics/thrust.ts'
import { MATERIALS, C, G_EARTH, accelPerM, evaporationTime, hawkingTemperature, massForTemperature, metersPerM, secondsPerM, shipHalfGeom, tetherTension, SHIP_MESH_RANGE_M } from '../physics/units.ts'
import { applyRates, orthonormal, rightOf, sasDirection, slewToward, type Attitude, type SasMode } from './attitude.ts'
import { lambert, shipCoordVelocity, solve3 } from './lambert.ts'
import { orbitState } from './bodies.ts'
import { settings, type Settings, type Snapshot } from './store.ts'
import {
  altitudeOf, bodyStates, closingSpeed, planetVelocityAt, soiRadius, surfacePoint, type BodyState,
} from './bodies.ts'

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

export interface InterceptPlan {
  dv: Vec3
  dvMag: number
  dvMs: number
  burnTime: number
  tof: number
  tofSeconds: number
  closestM: number
  arrival: Vec3
  burnDir: Vec3
  coast: Vec3[]
  arc: Vec3[]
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
  /** World position at coordinate time T, including 3D flight. */
  worldAt: (T: number) => Vec3
  /** Changes when the lookup row has to be re-uploaded. */
  key: string
}

export class Simulation {
  geo: Geometry = { M: 1, lam: 0, a: 0 }
  rh = 2
  rc = Infinity
  rJ = 14
  r0 = MARY_START
  T = 0
  john: FlightState = hoverState(14, 0, 0, { M: 1, lam: 0 })
  ship: Ship3 = hoverShip(johnCameraPos(14, false), 0, 0, 1, 0)
  johnPos: Vec3 = johnCameraPos(14, false)
  nose: Vec3 = [0, 0, 1]
  attitude: Attitude = orthonormal([0, 0, 1], [0, 1, 0])
  maryPos: Vec3 = johnCameraPos(10, false)
  maryAttitude: Attitude = orthonormal([0, 0, 1], [0, 1, 0])
  formation = false
  sas: SasMode = 'free'
  fineControl = false
  private rotSmooth = { pitch: 0, yaw: 0, roll: 0 }
  intercept: InterceptPlan | null = null
  private interceptAge = 99
  mainBurn = 0
  rcsTrans: Vec3 = [0, 0, 0]
  rcsRot = { pitch: 0, yaw: 0, roll: 0 }
  johnThrust = 0
  johnJet = 0
  jetDir: Vec3 = [1, 0, 0]
  /** -1 inward, 0 coast/hover, +1 outward. */
  thrustCmd = 0
  touchThrust = 0
  brakeCmd = 0
  strafe: Vec3 = [0, 0, 0]
  private johnHistT: number[] = [-1, 0]
  private johnHistR: number[] = [14, 14]
  private johnHistP: Vec3[] = [johnCameraPos(14, false), johnCameraPos(14, false)]
  private arriveR = 14
  band: { rin: number; rout: number } | null = { rin: 6, rout: 24 }
  targetId: string = 'mary'
  peers: import('../net/client.ts').PeerShip[] = []
  landed = false
  legs = 0
  legsWanted = false
  warpClamp = 1
  private bodies: BodyState[] = []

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
    const spin = s.lamMilli === 0 ? Math.max(0, Math.min(0.998, s.spin)) : 0
    this.geo = { M: 1, lam: s.lamMilli / 1000, a: spin }
    this.rh = horizonRadius(this.geo)
    this.rc = cosmologicalHorizon(this.geo)
    this.band = stableDiskBand(this.geo, 24)
    this.rJ = s.experiment === 'photon' ? Math.max(3, this.rh * 1.45) : 14
    this.r0 = MARY_START
    this.T = 0
    this.john = hoverState(this.rJ, 0, 0, this.geo)
    this.johnPos = johnCameraPos(this.rJ, s.experiment === 'photon')
    this.ship = hoverShip(this.johnPos, 0, 0, 1, spin)
    this.attitude = orthonormal(norm(cross([0, 1, 0], this.johnPos)), [0, 1, 0])
    this.nose = this.attitude.forward
    this.sas = 'free'
    this.mainBurn = 0
    this.rcsTrans = [0, 0, 0]
    this.rcsRot = { pitch: 0, yaw: 0, roll: 0 }
    this.formation = false
    if (s.experiment === 'none') this.placeFormation()
    else this.maryPos = scale(AXIS, this.r0)
    this.johnThrust = hoverAccel(this.rJ, this.geo)
    this.johnJet = 0
    this.jetDir = [1, 0, 0]
    this.thrustCmd = 0
    this.brakeCmd = 0
    this.strafe = [0, 0, 0]
    this.johnHistT = [-1, 0]
    this.johnHistR = [this.rJ, this.rJ]
    this.johnHistP = [this.johnPos, this.johnPos]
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
    this.targetId = 'mary'
    this.landed = false
    this.legs = 0
    this.legsWanted = false
    this.warpClamp = 1
    this.bodies = bodyStates(0, s.massSun)
    if (s.experiment === 'clocks') this.schedulePulses()
  }

  setTarget(id: string) {
    this.targetId = id
  }

  peerTarget() {
    if (!this.targetId.startsWith('peer:')) return null
    return this.peers.find((p) => p.id === this.targetId.slice(5)) ?? null
  }

  syncCoordinateTime(T: number) {
    const dT = T - this.T
    this.T = T
    this.bodies = bodyStates(T, settings.get().massSun)
    if (dT > 0 && this.canPilot) {
      const u0 = Math.max(this.ship.u[0], 0.2)
      this.ship = { ...this.ship, t: T, tau: this.ship.tau + dT / u0 }
    }
    if (this.landed) this.pinToSurface(0)
  }

  placeMultiplayerSlot(slot: number) {
    const spin = this.geo.a ?? 0
    const side = rightOf(this.attitude)
    const gap = ((slot % 8) * 90 + 40) / metersPerM(settings.get().massSun)
    const pos = add(this.johnPos, side, gap)
    this.ship = hoverShip(pos, this.T, this.ship.tau, 1, spin)
    this.johnPos = pos
    this.rJ = ksRadius(pos, spin)
    this.landed = false
    this.formation = false
  }

  setLegs(on: boolean) {
    this.legsWanted = on
  }

  bodyList() {
    return this.bodies
  }

  targetBody(): BodyState | null {
    return this.bodies.find((b) => b.spec.id === this.targetId) ?? null
  }

  targetWorld(): Vec3 {
    const peer = this.peerTarget()
    if (peer) return peer.pos
    const body = this.targetBody()
    return body ? body.pos : this.maryWorld()
  }

  predictTarget(T: number): Vec3 {
    const peer = this.peerTarget()
    if (peer) {
      const dt = T - this.T
      return add(peer.pos, peer.vel, dt)
    }
    const body = this.targetBody()
    if (body) return orbitState(body.spec, T).pos
    return this.maryWorld(T)
  }

  solveIntercept() {
    if (!this.canPilot) {
      this.intercept = null
      return
    }
    const r1 = this.ship.pos
    const vShip = shipCoordVelocity(this.ship.u)
    const rNow = Math.max(len(r1), 1)
    const rTgt = Math.max(len(this.targetWorld()), rNow)
    const period = 2 * Math.PI * Math.pow(Math.max(rNow, rTgt), 1.5)
    let best: { tof: number; v1: Vec3; dv: number } | null = null
    for (let i = 1; i <= 16; i++) {
      const tof = period * (0.06 + (1.6 * i) / 16)
      const r2 = this.predictTarget(this.T + tof)
      const sol = lambert(r1, r2, tof, 1, true) ?? lambert(r1, r2, tof, 1, false)
      if (!sol) continue
      const dv = len(add(sol.v1, vShip, -1))
      if (!best || dv < best.dv) best = { tof, v1: sol.v1, dv }
    }
    if (!best) {
      this.intercept = null
      return
    }
    const refined = this.refineIntercept(best.tof, best.v1)
    const mass = settings.get().massSun
    const accel = Math.max(this.pilotAccelMagnitude(), 1e-8)
    const dvMs = refined.dv * C
    this.intercept = {
      dv: refined.dvVec,
      dvMag: refined.dv,
      dvMs,
      burnTime: refined.dv / accel * secondsPerM(mass),
      tof: refined.tof,
      tofSeconds: refined.tof * secondsPerM(mass),
      closestM: refined.closest * metersPerM(mass),
      arrival: this.predictTarget(this.T + refined.tof),
      burnDir: len(refined.dvVec) > 1e-8 ? norm(refined.dvVec) : this.attitude.forward,
      coast: refined.coast,
      arc: refined.arc,
    }
  }

  applyInterceptBurn() {
    if (!this.intercept) this.solveIntercept()
    if (!this.intercept) return
    settings.set({ hoverAssist: false })
    const v = add(shipCoordVelocity(this.ship.u), this.intercept.dv)
    const u = normalizeTimelike([1, v[0], v[1], v[2]], this.ship.pos, 1, this.geo.a ?? 0)
    this.ship = { ...this.ship, u }
    this.sas = 'intercept'
  }

  private pilotAccelMagnitude() {
    const a = this.pilotAccel()
    const mag = len(a)
    if (mag > 1e-8) return mag
    return MAX_THRUST * this.thrustScale() * this.maneuverScale()
  }

  private coastTo(v1: Vec3, tof: number, steps: number) {
    const spin = this.geo.a ?? 0
    const tEnd = this.ship.t + tof
    let ship: Ship3 = { ...this.ship, u: normalizeTimelike([1, v1[0], v1[1], v1[2]], this.ship.pos, 1, spin) }
    const arc: Vec3[] = [ship.pos]
    let closest = Infinity
    const dT = tof / steps
    let guard = 0
    while (ship.t < tEnd - 1e-6 && guard++ < steps * 4) {
      const remain = tEnd - ship.t
      const u0 = Math.max(ship.u[0], 0.2)
      ship = stepShip3(ship, [0, 0, 0], Math.min(dT, remain) / u0, 1, spin)
      if (guard % Math.max(1, Math.floor(steps / 48)) === 0 || ship.t >= tEnd - 1e-6) arc.push(ship.pos)
      const miss = len(add(ship.pos, this.predictTarget(ship.t), -1))
      if (miss < closest) closest = miss
    }
    return { ship, arc, closest }
  }

  private refineIntercept(tof: number, v1: Vec3) {
    const vShip = shipCoordVelocity(this.ship.u)
    let v = v1
    let flown = this.coastTo(v, tof, 48)
    for (let i = 0; i < 4; i++) {
      const want = this.predictTarget(flown.ship.t)
      const err = add(want, flown.ship.pos, -1)
      if (len(err) < 2e-5) break
      const eps = 1e-4
      const cols: Vec3[] = []
      for (let axis = 0; axis < 3; axis++) {
        const bumped: Vec3 = [v[0], v[1], v[2]]
        bumped[axis] += eps
        const moved = this.coastTo(bumped, tof, 36).ship.pos
        cols.push(scale(add(moved, flown.ship.pos, -1), 1 / eps))
      }
      const delta = solve3(cols, err)
      if (!delta) break
      const mag = len(delta)
      v = add(v, mag > 0.2 ? scale(delta, 0.2 / mag) : delta)
      flown = this.coastTo(v, tof, 48)
    }
    // Finish on a fine coast so the published miss matches the flight integrator.
    flown = this.coastTo(v, tof, 640)
    for (let i = 0; i < 3; i++) {
      const err = add(this.predictTarget(flown.ship.t), flown.ship.pos, -1)
      if (len(err) < 2e-6) break
      const eps = 3e-5
      const cols: Vec3[] = []
      for (let axis = 0; axis < 3; axis++) {
        const bumped: Vec3 = [v[0], v[1], v[2]]
        bumped[axis] += eps
        const moved = this.coastTo(bumped, tof, 480).ship.pos
        cols.push(scale(add(moved, flown.ship.pos, -1), 1 / eps))
      }
      const delta = solve3(cols, err)
      if (!delta) break
      v = add(v, delta)
      flown = this.coastTo(v, tof, 640)
    }
    const arc = flown.arc
    const closest = this.coastTo(v, tof, 1800).closest
    let coastShip = this.ship
    const coast: Vec3[] = [coastShip.pos]
    const coastT = Math.min(tof, 2 * Math.PI * Math.pow(Math.max(len(this.ship.pos), 1), 1.5) * 0.35)
    for (let i = 0; i < 28; i++) {
      const u0 = Math.max(coastShip.u[0], 0.2)
      coastShip = stepShip3(coastShip, [0, 0, 0], (coastT / 28) / u0, 1, this.geo.a ?? 0)
      coast.push(coastShip.pos)
    }
    const dvVec = add(v, vShip, -1)
    return { tof, dv: len(dvVec), dvVec, closest, arc, coast }
  }

  targetVelocity(): Vec3 {
    const peer = this.peerTarget()
    if (peer) return peer.vel
    const body = this.targetBody()
    if (body) return body.vel
    return [0, 0, 0]
  }

  nearestPlanet() {
    let best: BodyState | null = null
    let bestAlt = Infinity
    for (const body of this.bodies) {
      if (body.spec.kind !== 'planet') continue
      const alt = altitudeOf(this.johnPos, body, this.T)
      if (alt < bestAlt) {
        bestAlt = alt
        best = body
      }
    }
    return best ? { body: best, alt: bestAlt } : null
  }

  surfaceReadout() {
    const near = this.nearestPlanet()
    if (!near || near.alt > soiRadius(near.body)) return null
    const massSun = settings.get().massSun
    const meters = metersPerM(massSun)
    const rel = add(this.johnPos, near.body.pos, -1)
    const up = norm(rel)
    const vShip: Vec3 = [this.ship.u[1] / this.ship.u[0], this.ship.u[2] / this.ship.u[0], this.ship.u[3] / this.ship.u[0]]
    const vRel = add(vShip, planetVelocityAt(near.body, this.johnPos), -1)
    const vertical = dot(vRel, up)
    const horizontal = len(add(vRel, up, -vertical))
    const r = Math.max(len(rel), near.body.radius)
    const g = near.body.spec.surfaceG * (near.body.radius * near.body.radius) / (r * r)
    const grav = Math.sqrt(Math.max(fOf(Math.max(this.john.r, this.rh * 1.001), this.geo), 1e-6))
    return {
      name: near.body.spec.name,
      aglM: near.alt * meters,
      verticalMs: vertical * C,
      horizontalMs: horizontal * C,
      g,
      clock: grav,
      landed: this.landed,
      legs: this.legs,
      surface: near.alt < near.body.radius * 0.35,
    }
  }

  /** Put the ship just above the selected planet, matched to the local surface velocity. */
  placeAboveSurface(aglM = 40) {
    const body = this.targetBody()
    if (!body || body.spec.kind !== 'planet' || !this.canPilot) return
    const rel = add(this.johnPos, body.pos, -1)
    const dir = len(rel) > 1e-8 ? norm(rel) : norm(body.pos)
    const ground = surfacePoint(body, dir, this.T)
    const pos = add(ground, dir, Math.max(aglM, 1) / metersPerM(settings.get().massSun))
    const vel = planetVelocityAt(body, pos)
    this.ship = { t: this.T, pos, u: normalizeTimelike([1, vel[0], vel[1], vel[2]], pos, 1, this.geo.a ?? 0), tau: this.ship.tau }
    this.johnPos = pos
    this.landed = false
    this.rJ = ksRadius(pos, this.geo.a ?? 0)
    this.john = { ...this.john, r: this.rJ }
  }

  quickApproach() {
    const body = this.targetBody()
    if (!this.canPilot) return
    const peer = this.peerTarget()
    if (peer) {
      const spin = this.geo.a ?? 0
      const away = norm(add(this.johnPos, peer.pos, -1))
      const gap = 80 / metersPerM(settings.get().massSun)
      const pos = add(peer.pos, len(away) > 0 ? away : [1, 0, 0], gap)
      const u = normalizeTimelike([1, peer.vel[0], peer.vel[1], peer.vel[2]], pos, 1, spin)
      this.ship = { t: this.T, pos, u, tau: this.ship.tau }
      this.johnPos = pos
      this.attitude = orthonormal(peer.forward, peer.up)
      this.nose = this.attitude.forward
      this.landed = false
      this.rJ = ksRadius(pos, spin)
      this.john = { ...this.john, r: this.rJ, T: this.T }
      this.sas = 'free'
      this.epoch++
      this.hoverOff()
      return
    }
    if (!body) return
    const spin = this.geo.a ?? 0
    if (body.spec.kind === 'planet') {
      // Near side, between the planet and Sgr A*, so the disk and the Milky Way are above the local horizon.
      const outward = norm(scale(body.pos, -1))
      const agl = 18000 / metersPerM(settings.get().massSun)
      const alt = body.radius + body.relief * 1.08 + agl
      const pos = add(body.pos, outward, alt)
      const radial = norm(add(pos, body.pos, -1))
      let tangent = cross(radial, Math.abs(radial[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])
      tangent = norm(tangent)
      const mu = body.spec.surfaceG * body.radius * body.radius / Math.max(accelPerM(settings.get().massSun), 1e-6)
      const speed = Math.sqrt(Math.max(mu / Math.max(body.radius + alt, 1e-8), 0))
      const vel = add(body.vel, tangent, Math.min(speed, 0.2))
      this.ship = { t: this.T, pos, u: normalizeTimelike([1, vel[0], vel[1], vel[2]], pos, 1, spin), tau: this.ship.tau }
      this.johnPos = pos
      this.attitude = orthonormal(tangent, radial)
      this.nose = this.attitude.forward
      this.landed = false
      this.hoverOff()
    } else {
      const away = norm(add(this.johnPos, body.pos, -1))
      const pos = add(body.pos, len(away) > 0 ? away : [1, 0, 0], body.radius * 4)
      this.ship = hoverShip(pos, this.T, this.ship.tau, 1, spin)
      this.johnPos = pos
      this.attitude = orthonormal(norm(add(body.pos, pos, -1)), [0, 1, 0])
      this.landed = false
    }
    this.rJ = ksRadius(this.johnPos, spin)
    this.john = { ...this.john, r: this.rJ, T: this.T }
    this.sas = 'free'
    this.epoch++
  }

  private hoverOff() {
    settings.set({ hoverAssist: false })
  }

  get maryPresent() {
    const s = settings.get()
    return s.experiment !== 'photon' && s.experiment !== 'tether' && !s.hawkingLapse && !s.multiplayer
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

  setBrake(cmd: number) {
    this.brakeCmd = Math.max(0, Math.min(1, cmd))
  }

  setStrafe(v: Vec3) {
    this.strafe = v
  }

  setNose(n: Vec3) {
    this.nose = norm(n)
  }

  setMainBurn(v: number) {
    this.mainBurn = Math.max(0, Math.min(1, v))
  }

  setRcsTrans(v: Vec3) {
    this.rcsTrans = v
  }

  setRcsRot(pitch: number, yaw: number, roll: number) {
    this.rcsRot = { pitch, yaw, roll }
  }

  setFineControl(on: boolean) {
    this.fineControl = on
  }

  setSas(mode: SasMode) {
    this.sas = mode
  }

  /** Point-and-thrust drag yaws and pitches the hull in the ship frame. */
  steer(yaw: number, pitch: number) {
    if (!this.canPilot) return
    this.sas = 'free'
    this.attitude = applyRates(this.attitude, pitch, yaw, 0)
    this.nose = this.attitude.forward
  }

  placeFormation() {
    const side = rightOf(this.attitude)
    const ahead = 220 / metersPerM(settings.get().massSun)
    const gap = 36 / metersPerM(settings.get().massSun)
    const lift = 28 / metersPerM(settings.get().massSun)
    this.maryPos = add(add(add(this.johnPos, this.attitude.forward, Math.max(ahead, 1e-8)), side, -Math.max(gap, 1e-9)), this.attitude.up, Math.max(lift, 1e-9))
    this.r0 = len(this.maryPos)
    // Mary holds the local station. Her position follows coasting motion only, never John's thrust.
    this.formation = false
    this.maryAttitude = { forward: this.attitude.forward, up: this.attitude.up }
  }

  targetReadout() {
    const target = this.targetWorld()
    const rel = add(target, this.johnPos, -1)
    const range = Math.max(len(rel), 1e-12)
    const vj: Vec3 = this.canPilot ? [this.ship.u[1] / this.ship.u[0], this.ship.u[2] / this.ship.u[0], this.ship.u[3] / this.ship.u[0]] : [0, 0, 0]
    const closing = closingSpeed(rel, this.targetVelocity(), vj)
    const meters = range * metersPerM(settings.get().massSun)
    const rs = 2 * metersPerM(settings.get().massSun)
    const body = this.targetBody()
    const peer = this.peerTarget()
    const targetRate = peer
      ? peer.clock
      : body
        ? Math.sqrt(Math.max(fOf(Math.max(len(body.pos), 0.05), this.geo), 1e-6))
        : Math.sqrt(Math.max(fOf(Math.max(len(this.maryWorld()), 0.05), this.geo), 1e-6))
    const johnRate = this.canPilot ? 1 / Math.max(this.ship.u[0], 0.2) : Math.sqrt(Math.max(fOf(this.rJ, this.geo), 1e-6))
    const speed = peer ? len(peer.vel) : body ? len(body.vel) : 0
    return { meters, rs, closing, clock: targetRate / Math.max(johnRate, 1e-4), name: peer?.callsign ?? body?.spec.name ?? 'Mary', speed }
  }

  maryWorld(T = this.T): Vec3 {
    if (this.path) return scale(AXIS, Math.max(this.maryR(T), 0.02))
    return this.maryPos
  }

  shipMeshRange() {
    return SHIP_MESH_RANGE_M / metersPerM(settings.get().massSun)
  }

  shipHalf() {
    return shipHalfGeom(settings.get().massSun)
  }

  get flying3d() {
    return this.canPilot
  }

  dropMary() {
    const s = settings.get()
    if (this.path || !this.maryPresent) return
    this.formation = false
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
    if (s.paused) {
      this.interceptAge += dtReal
      if (this.canPilot && this.interceptAge > 0.5) {
        this.interceptAge = 0
        this.solveIntercept()
      }
      return
    }
    if (s.hawkingLapse) {
      this.lapse = Math.min(this.lapse + dtReal / LAPSE_SECONDS, 1.05)
      return
    }
    let dT = s.multiplayer
      ? dtReal / secondsPerM(s.massSun)
      : s.realtime ? (dtReal * s.rate) / secondsPerM(s.massSun) : dtReal * s.rate
    this.bodies = bodyStates(this.T, s.massSun)
    dT *= this.warpFactor(dT)
    const Tprev = this.T
    this.T += dT
    this.bodies = bodyStates(this.T, s.massSun)
    this.interceptAge += dtReal
    if (this.canPilot && this.interceptAge > 0.5) {
      this.interceptAge = 0
      this.solveIntercept()
    }
    this.stepJohn(dT, s)
    this.settleLanding(s)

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
      this.johnPos = johnCameraPos(this.rJ, s.experiment === 'photon')
      this.ship = hoverShip(this.johnPos, this.T, this.john.tau, 1, this.geo.a ?? 0)
      this.johnThrust = hoverAccel(this.rJ, this.geo)
      this.johnJet = 0
      this.recordJohn()
      return
    }
    const spin = this.geo.a ?? 0
    const targetT = this.T
    let guard = 0
    while (this.ship.t < targetT - 1e-9 && ksRadius(this.ship.pos, spin) > 0.04 && guard++ < 4000) {
      if (this.landed && this.mainBurn < 0.05 && this.thrustCmd <= 0) {
        this.pinToSurface(targetT - this.ship.t)
        break
      }
      if (this.landed && (this.mainBurn > 0.05 || this.thrustCmd > 0)) {
        const near = this.nearestPlanet()
        if (near) {
          const up = norm(add(this.ship.pos, near.body.pos, -1))
          this.attitude = orthonormal(up, this.attitude.forward)
        }
        this.landed = false
      } else if (this.mainBurn > 0.05 || this.thrustCmd > 0) this.landed = false
      this.stepAttitude(dtauSafe(this.ship, targetT))
      const accel = this.commandedAccel(s)
      const mag = len(accel)
      this.johnThrust = mag
      this.jetDir = mag > 1e-5 ? scale(accel, -1 / mag) : scale(this.attitude.forward, -1)
      this.nose = this.attitude.forward
      this.johnJet = mag > 1e-4 ? Math.min(1, mag / MAX_THRUST) : 0
      if (this.mainBurn > 0) this.johnJet = Math.max(this.johnJet, this.mainBurn)
      if (this.thrustCmd !== 0 || this.brakeCmd > 0 || len(this.strafe) > 0) this.johnJet = Math.max(this.johnJet, 0.22)
      const remainT = targetT - this.ship.t
      const near = this.nearestPlanet()
      const inWell = !!near && near.alt <= soiRadius(near.body)
      const thrusting = this.mainBurn > 0 || this.thrustCmd !== 0 || this.brakeCmd > 0 || len(this.rcsTrans) > 0 || len(this.strafe) > 0
      const holdR = ksRadius(this.ship.pos, spin)
      const station = s.hoverAssist && !inWell && !this.landed && holdR > this.rh * 1.002 && !inErgosphere(this.ship.pos, 1, spin)
      if (station && !thrusting) {
        // Station-keep in place. Radial hover alone still slides the ship away from a parked Mary.
        const dT = Math.min(remainT, 0.004)
        const u = staticVelocity(this.ship.pos, 1, spin)
        this.ship = { t: this.ship.t + dT, pos: this.ship.pos, u, tau: this.ship.tau + dT / Math.max(u[0], 0.2) }
        this.johnThrust = hoverAccel(Math.max(holdR, this.rh * 1.01), this.geo)
        continue
      }
      if (station && thrusting) {
        // Integrate only the commanded burn. stepShip3 applies thrust to velocity after the geodesic step, so a paired geodesic step would cancel the motion and leave Mary unreachable.
        const dT = Math.min(remainT, 0.004)
        const u0 = Math.max(this.ship.u[0], 0.2)
        const vel: Vec3 = [this.ship.u[1] / u0, this.ship.u[2] / u0, this.ship.u[3] / u0]
        // The station frame already holds against gravity. Integrate the pilot burn, and keep the hover vector in the thrust readout.
        const drive = this.pilotAccel()
        const nextVel = add(vel, drive, dT)
        const pos = add(this.ship.pos, nextVel, dT)
        const next = normalizeTimelike([1, nextVel[0], nextVel[1], nextVel[2]], pos, 1, spin)
        this.ship = { t: this.ship.t + dT, pos, u: next, tau: this.ship.tau + dT / Math.max(next[0], 0.2) }
        this.johnPos = pos
        continue
      }
      if (inWell && near) {
        // Carry the ship with the planet, then add only local gravity and thrust.
        const dT = Math.min(remainT, 0.002)
        const mass = s.massSun
        const shipBefore = this.ship
        const before = bodyStates(this.ship.t, mass).find((b) => b.spec.id === near.body.spec.id) ?? near.body
        const after = bodyStates(this.ship.t + dT, mass).find((b) => b.spec.id === near.body.spec.id) ?? near.body
        const stepLocal = (drive: Vec3) => {
          const u = shipBefore.u
          const vShip: Vec3 = [u[1] / u[0], u[2] / u[0], u[3] / u[0]]
          const vRel = add(vShip, planetVelocityAt(before, shipBefore.pos), -1)
          const vRel2 = add(vRel, drive, dT)
          const rel = add(add(shipBefore.pos, before.pos, -1), vRel2, dT)
          const pos = add(after.pos, rel)
          const v = add(planetVelocityAt(after, pos), vRel2)
          const next = normalizeTimelike([1, v[0], v[1], v[2]], pos, 1, spin)
          return { t: shipBefore.t + dT, pos, u: next, tau: shipBefore.tau + dT / Math.max(next[0], 0.2) }
        }
        this.ship = stepLocal(accel)
        this.johnPos = this.ship.pos
      } else {
        const rate = Math.max(this.ship.u[0], 0.05)
        const r = ksRadius(this.ship.pos, spin)
        const dtau = Math.min(0.02, remainT / rate, 0.08 * Math.max(r, 0.2))
        this.ship = stepShip3(this.ship, accel, dtau, 1, spin)
      }
      if (inErgosphere(this.ship.pos, 1, spin)) this.forceCorotation()
    }
    if (this.ship.t < targetT) this.ship = { ...this.ship, t: targetT }
    this.followSurfaceFrame()
    this.johnPos = this.ship.pos
    this.r0 = len(this.maryPos)
    this.rJ = Math.max(ksRadius(this.ship.pos, spin), 0.04)
    this.john = {
      r: this.rJ,
      ur: dot(scale(this.ship.u.slice(1) as unknown as Vec3, 1), norm(this.ship.pos)),
      e: -this.ship.u[0] * (-1 + (spin === 0 ? 2 / Math.max(len(this.ship.pos), 0.2) : 0)),
      T: this.ship.t,
      tau: this.ship.tau,
    }
    this.recordJohn()
  }

  private stepAttitude(dtau: number) {
    const vel: Vec3 = [this.ship.u[1], this.ship.u[2], this.ship.u[3]]
    const toTarget = add(this.targetWorld(), this.ship.pos, -1)
    const want = this.sas === 'intercept' && this.intercept
      ? this.intercept.burnDir
      : sasDirection(this.sas, this.ship.pos, vel, len(toTarget) > 1e-8 ? toTarget : null)
    if (want) this.attitude = slewToward(this.attitude, want, 0.9 * Math.max(dtau, 0.01))
    const authority = this.fineControl ? 0.25 : 1
    const rotWant = this.rcsRot
    const ease = Math.min(1, Math.max(dtau, 0.008) * 8)
    this.rotSmooth.pitch += (rotWant.pitch * authority - this.rotSmooth.pitch) * ease
    this.rotSmooth.yaw += (rotWant.yaw * authority - this.rotSmooth.yaw) * ease
    this.rotSmooth.roll += (rotWant.roll * authority - this.rotSmooth.roll) * ease
    const { pitch, yaw, roll } = this.rotSmooth
    if (Math.abs(pitch) + Math.abs(yaw) + Math.abs(roll) > 1e-4) {
      this.attitude = applyRates(this.attitude, pitch * 0.8 * dtau, yaw * 0.8 * dtau, roll * 0.8 * dtau)
    }
    this.nose = this.attitude.forward
  }

  private pilotAccel(): Vec3 {
    const right = rightOf(this.attitude)
    const rcsScale = this.fineControl ? 0.25 : 1
    const body = add(add(scale(right, this.rcsTrans[0] * rcsScale), this.attitude.up, this.rcsTrans[1] * rcsScale), this.attitude.forward, this.rcsTrans[2] * rcsScale)
    let accel: Vec3 = [0, 0, 0]
    const scaleThrust = this.thrustScale() * this.maneuverScale()
    const main = Math.max(this.mainBurn, this.thrustCmd > 0 ? 1 : 0)
    if (main > 0) accel = add(accel, this.attitude.forward, MAX_THRUST * main * scaleThrust)
    if (len(body) > 1e-4) accel = add(accel, norm(body), MAX_THRUST * 0.22 * scaleThrust)
    if (this.thrustCmd < 0 || this.brakeCmd > 0) accel = add(accel, this.attitude.forward, -MAX_THRUST * 0.22 * scaleThrust)
    return accel
  }

  private hoverHold(s: Settings): Vec3 {
    if (!s.hoverAssist || this.landed) return [0, 0, 0]
    const spin = this.geo.a ?? 0
    const pos = this.ship.pos
    const r = ksRadius(pos, spin)
    const ergo = inErgosphere(pos, 1, spin)
    const need = hoverAccel(Math.max(r, this.rh * 1.01), this.geo)
    const near = this.nearestPlanet()
    const inWell = !!near && near.alt < soiRadius(near.body)
    if (inWell || ergo || r <= this.rh * 1.002 || !isFinite(need) || need > MAX_THRUST) return [0, 0, 0]
    return scale(norm(pos), need)
  }

  private commandedAccel(s: Settings): Vec3 {
    const accel = this.pilotAccel()
    const planetG = this.planetAccel()
    const hover = this.hoverHold(s)
    // Local landing thrust is far below the interplanetary 1e-5 cutoff, so any commanded burn still counts.
    if (len(accel) > 0) {
      const total = add(add(accel, planetG), hover)
      const mag = len(total)
      return mag > MAX_THRUST ? scale(total, MAX_THRUST / mag) : total
    }
    if (this.landed) return [0, 0, 0]
    const spin = this.geo.a ?? 0
    const pos = this.ship.pos
    const theta = spinAxisAngle(pos)
    const r = ksRadius(pos, spin)
    const ergo = inErgosphere(pos, 1, spin)
    const speed = localSpeed(this.ship.u, pos, 1, spin).v
    if (len(hover) > 0 && speed < 0.08) return hover
    if (ergo) {
      // Static hovering is impossible: cancel only the part of the velocity that is not co-rotation.
      const omega = frameDragOmega(Math.max(r, this.rh * 1.001), theta, 1, spin)
      const want: Vec3 = [-omega * pos[2], 0, omega * pos[0]]
      const have: Vec3 = [this.ship.u[1] / Math.max(this.ship.u[0], 0.2), this.ship.u[2] / Math.max(this.ship.u[0], 0.2), this.ship.u[3] / Math.max(this.ship.u[0], 0.2)]
      const err = add(want, have, -1)
      if (len(err) > 0.01) return add(scale(norm(err), Math.min(MAX_THRUST, 1.4 * len(err))), planetG)
    }
    return planetG
  }

  private planetAccel(): Vec3 {
    const near = this.nearestPlanet()
    if (!near || this.landed) return [0, 0, 0]
    const soi = soiRadius(near.body)
    if (near.alt > soi) return [0, 0, 0]
    const rel = add(this.ship.pos, near.body.pos, -1)
    const r = Math.max(len(rel), near.body.radius * 0.5)
    const gGeom = near.body.spec.surfaceG / Math.max(accelPerM(settings.get().massSun), 1e-9)
    const mag = gGeom * (near.body.radius * near.body.radius) / (r * r)
    const blend = 1 - Math.max(0, Math.min(1, near.alt / soi))
    return scale(norm(rel), -mag * blend * blend)
  }

  private warpFactor(dT: number) {
    const near = this.nearestPlanet()
    let factor = 1
    if (this.john.r < this.rh * 2.4) factor = Math.min(factor, 0.08)
    if (near) {
      const aglM = near.alt * metersPerM(settings.get().massSun)
      if (aglM < 250_000) factor = Math.min(factor, 0.2)
      if (aglM < 20_000) factor = Math.min(factor, 0.04)
      if (aglM < 2_000) factor = Math.min(factor, 0.01)
    }
    this.warpClamp = factor
    if (dT * factor > 0.35) factor = Math.min(factor, 0.35 / Math.max(dT, 1e-6))
    return factor
  }

  private pinToSurface(dT: number) {
    const near = this.nearestPlanet()
    if (!near) {
      this.landed = false
      return
    }
    const rel = add(this.ship.pos, near.body.pos, -1)
    const dir = norm(rel)
    const contact = this.shipHalf() * (1.02 + 0.55 * this.legs)
    const pos = add(surfacePoint(near.body, dir, this.T), dir, contact)
    const vel = planetVelocityAt(near.body, pos)
    const u = normalizeTimelike([1, vel[0], vel[1], vel[2]], pos, 1, this.geo.a ?? 0)
    this.ship = { t: this.ship.t + dT, pos, u, tau: this.ship.tau + dT / Math.max(u[0], 0.2) }
    this.johnPos = pos
    this.attitude = orthonormal(this.attitude.forward, dir)
  }

  /** Close to Mary, full Sgr A* thrust would cross her in a few milliseconds. */
  private maneuverScale() {
    const mass = settings.get().massSun
    if (mass < 1e6 || this.path) return 1
    const near = this.nearestPlanet()
    if (near && near.alt <= soiRadius(near.body)) return 1
    const local = 24 / Math.max(accelPerM(mass), 1e-9)
    return Math.min(1, local / MAX_THRUST)
  }

  /** Near a planet, keep the craft flyable: full interplanetary thrust would jump to relativistic speed. */
  private thrustScale() {
    const near = this.nearestPlanet()
    if (!near) return 1
    const soi = soiRadius(near.body)
    if (near.alt > soi) return 1
    const local = 36 / Math.max(accelPerM(settings.get().massSun), 1e-9)
    const surface = Math.min(1, local / MAX_THRUST)
    const t = Math.max(0, Math.min(1, near.alt / soi))
    return surface + (1 - surface) * t * t
  }

  /** Bleed sideways speed toward the rotating ground so a near-surface craft shares the planet frame. */
  private followSurfaceFrame() {
    if (this.landed || this.mainBurn > 0.12) return
    const near = this.nearestPlanet()
    if (!near) return
    const aglM = near.alt * metersPerM(settings.get().massSun)
    if (aglM > 1800) return
    const rel = add(this.ship.pos, near.body.pos, -1)
    const up = norm(rel)
    const u0 = Math.max(this.ship.u[0], 0.2)
    const vShip: Vec3 = [this.ship.u[1] / u0, this.ship.u[2] / u0, this.ship.u[3] / u0]
    const vPlanet = planetVelocityAt(near.body, this.ship.pos)
    const vRel = add(vShip, vPlanet, -1)
    const vertical = dot(vRel, up)
    const horiz = add(vRel, up, -vertical)
    const blend = Math.min(0.35, 0.08 + (1 - aglM / 1800) * 0.22)
    const vNew = add(vShip, horiz, -blend)
    const u = normalizeTimelike([1, vNew[0], vNew[1], vNew[2]], this.ship.pos, 1, this.geo.a ?? 0)
    this.ship = { ...this.ship, u }
  }

  private settleLanding(s: Settings) {
    if (!this.canPilot || s.hawkingLapse) return
    const near = this.nearestPlanet()
    if (!near) return
    const aglM = near.alt * metersPerM(s.massSun)
    const wantLegs = this.legsWanted || aglM < 500
    this.legs += ((wantLegs ? 1 : 0) - this.legs) * 0.18
    if (this.landed) return
    const contact = this.shipHalf() * (1.02 + 0.55 * this.legs)
    if (near.alt > contact * 1.8) return
    const rel = add(this.johnPos, near.body.pos, -1)
    const up = norm(rel)
    const vShip: Vec3 = [this.ship.u[1] / this.ship.u[0], this.ship.u[2] / this.ship.u[0], this.ship.u[3] / this.ship.u[0]]
    const vRel = add(vShip, planetVelocityAt(near.body, this.johnPos), -1)
    const vertical = dot(vRel, up)
    const horizontal = len(add(vRel, up, -vertical))
    const gentle = vertical * C > -25 && horizontal * C < 80
    if (near.alt <= contact * 1.15 && gentle && this.mainBurn < 0.2) {
      this.landed = true
      this.legsWanted = true
      const up = norm(add(this.johnPos, near.body.pos, -1))
      const toHole = norm(scale(this.johnPos, -1))
      const tangent = add(toHole, up, -dot(toHole, up))
      if (len(tangent) > 1e-6) this.attitude = orthonormal(norm(tangent), up)
      this.pinToSurface(0)
    } else if (near.alt < contact) {
      const pos = add(surfacePoint(near.body, up, this.T), up, contact)
      const u0 = Math.max(this.ship.u[0], 0.2)
      const vShip: Vec3 = [this.ship.u[1] / u0, this.ship.u[2] / u0, this.ship.u[3] / u0]
      const vPlanet = planetVelocityAt(near.body, pos)
      const vRel = add(vShip, vPlanet, -1)
      const inward = Math.min(0, dot(vRel, up))
      const v = add(vShip, up, -inward)
      const u = normalizeTimelike([1, v[0], v[1], v[2]], pos, 1, this.geo.a ?? 0)
      this.ship = { ...this.ship, pos, u }
      this.johnPos = pos
    }
  }

  private forceCorotation() {
    const spin = this.geo.a ?? 0
    const pos = this.ship.pos
    const r = ksRadius(pos, spin)
    const omega = frameDragOmega(Math.max(r, this.rh * 1.001), spinAxisAngle(pos), 1, spin)
    const u = this.ship.u
    const vx = u[1] / Math.max(u[0], 0.2)
    const vz = u[3] / Math.max(u[0], 0.2)
    const cx = -omega * pos[2]
    const cz = omega * pos[0]
    // If the ship is trying to sit still, drag it up to the local frame-dragging flow.
    if (Math.hypot(vx, vz) < 0.35 * Math.hypot(cx, cz)) {
      this.ship = { ...this.ship, u: staticVelocity(pos, 1, spin) }
    }
  }

  private recordJohn() {
    this.johnHistT.push(this.T)
    this.johnHistR.push(this.rJ)
    this.johnHistP.push(this.johnPos)
    if (this.johnHistT.length > 4000) {
      this.johnHistT.splice(0, 1000)
      this.johnHistR.splice(0, 1000)
      this.johnHistP.splice(0, 1000)
    }
  }

  johnR(T: number) {
    return lookupArr(this.johnHistT, this.johnHistR, T)
  }

  johnPosAt(T: number): Vec3 {
    const xs = this.johnHistT
    const ps = this.johnHistP
    const n = xs.length
    if (n === 0) return this.johnPos
    if (T <= xs[0]) return ps[0]
    if (T >= xs[n - 1]) return ps[n - 1]
    let a = 0
    let b = n - 1
    while (b - a > 1) {
      const m = (a + b) >> 1
      if (xs[m] <= T) a = m
      else b = m
    }
    const d = xs[b] - xs[a]
    const t = d > 0 ? (T - xs[a]) / d : 1
    return [
      ps[a][0] + (ps[b][0] - ps[a][0]) * t,
      ps[a][1] + (ps[b][1] - ps[a][1]) * t,
      ps[a][2] + (ps[b][2] - ps[a][2]) * t,
    ]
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
      e: this.canPilot ? Math.max(this.john.e, 0.2) : -99, before: true, after: true,
      at: (T) => this.johnR(T), worldAt: (T) => this.johnPosAt(T),
      key: `j${ep}${this.T.toFixed(3)}${this.johnJet.toFixed(2)}${this.johnPos.map((x) => x.toFixed(2)).join(',')}`,
    })
    if (this.maryPresent) {
      const p = this.path
      out.push({
        type: 0, id: 'mary', radius: 0.5, before: true, key: `m${ep}`,
        T0: p ? this.Tdrop : 0, T1: p ? p.T[p.T.length - 1] : 1, e: p ? p.e : -99, after: !p, at: (T) => this.maryR(T),
        worldAt: (T) => this.maryWorld(T),
      })
    }
    const m = this.missile
    if (m && m.T0 <= this.T)
      out.push({
        type: m.beam ? 4 : 2, id: 'missile', radius: m.beam ? 0.35 : 0.36, before: false, after: false, key: `x${ep}`,
        T0: m.T0, T1: m.T[m.T.length - 1], e: m.beam ? 0 : m.e, at: (T) => lookup(m.T, m.r, T),
        worldAt: (T) => scale(AXIS, Math.max(lookup(m.T, m.r, T), 0.02)),
      })
    if (s.experiment === 'tether') {
      const t1 = this.T
      const t0 = Math.max(this.histT[0], t1 - 110)
      const hT = this.histT
      const hR = this.histR
      out.push({
        type: 3, id: 'probe', radius: 0.42, before: true, after: !this.snapped, key: `p${this.T}`,
        T0: Math.min(t0, t1 - 1), T1: t1 + 1e-3, e: this.snapped ? this.snapped.path.e : -99,
        at: (T) => lookupArr(hT, hR, T), worldAt: (T) => scale(AXIS, Math.max(lookupArr(hT, hR, T), 0.02)),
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
            worldAt: (T) => scale(AXIS, Math.max(lookup(p.T, p.r, T), 0.02)),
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
      geo: {
        rh: this.rh, rc: this.rc, disk: !!this.band, rin: this.band?.rin ?? 0, rout: this.band?.rout ?? 0, rStatic: staticRadius(g),
        spin: g.a ?? 0, isco: kerrIsco(1, g.a ?? 0, true), ergoEq: ergosphereRadius(1, g.a ?? 0, 0),
      },
      hawking: { x: Math.min(this.lapse, 1), m: mass, T: hawkingTemperature(Math.max(kg, 1e-3)), kg, left: evaporationTime(kg) },
      scale: scaleNow,
      fps,
    }
  }

  johnJetState() {
    const axis = len(this.jetDir) > 1e-5 ? norm(this.jetDir) : scale(norm(this.johnPos), -1)
    return { throttle: this.johnJet, axis }
  }

  johnVelocity(): [number, number, number, number] {
    return this.canPilot ? this.ship.u : staticVelocity(this.johnPos, 1, this.geo.a ?? 0)
  }

  johnTetrad(right: Vec3, up: Vec3, fwd: Vec3) {
    return buildTetrad(this.johnPos, this.johnVelocity(), right, up, fwd, 1, this.geo.a ?? 0)
  }

  private johnSnapshot(s: Settings): Snapshot['john'] {
    const spin = this.geo.a ?? 0
    const need = hoverAccel(this.john.r, this.geo)
    const gForce = (Math.abs(this.johnThrust) * accelPerM(s.massSun)) / G_EARTH
    const inside = this.john.r < this.rh
    const ergo = inErgosphere(this.johnPos, 1, spin)
    const speed = this.canPilot ? localSpeed(this.ship.u, this.johnPos, 1, spin).v : 0
    const omega = frameDragOmega(Math.max(this.john.r, this.rh * 1.001), spinAxisAngle(this.johnPos), 1, spin)
    const orbit = this.canPilot ? orbitalStatus(this.johnPos, this.ship.u, 1, spin) : 'stable'
    let status: Snapshot['john']['status'] = 'hovering'
    if (this.john.r <= 0.05) status = 'singularity'
    else if (inside) status = 'inside'
    else if (this.landed) status = 'landed'
    else if (this.thrustCmd !== 0 || this.brakeCmd > 0 || len(this.strafe) > 0) status = 'thrusting'
    else if (speed > 0.02 || !s.hoverAssist) status = 'falling'
    return {
      r: this.john.r, tau: this.john.tau, ur: this.john.ur, e: this.john.e,
      thrust: this.johnThrust, hoverNeed: need, gForce,
      canHover: !ergo && isFinite(need) && need <= MAX_THRUST,
      inside, status, speed, omega, ergo, orbit,
    }
  }
}

function dtauSafe(ship: { t: number }, targetT: number) {
  return Math.min(0.04, Math.max(0.01, targetT - ship.t))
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

export function johnWorldPos(sim: Simulation, photon: boolean): Vec3 {
  return sim.canPilot ? sim.johnPos : johnCameraPos(sim.rJ, photon)
}
