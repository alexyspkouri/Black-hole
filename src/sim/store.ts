import { useSyncExternalStore } from 'react'
import type { Material, Passband } from '../physics/units.ts'
export type { Passband }

export type ViewMode = 'john' | 'mary' | 'split' | 'free'
export type Experiment = 'none' | 'clocks' | 'tether' | 'missile' | 'tidal' | 'photon' | 'lambda'
export type Quality = 'auto' | 'high' | 'ultra'
export type HorizonModel = 'smooth' | 'firewall' | 'fuzzball' | 'hologram'
export type FirePoint = 'outside' | 'horizon' | 'inside'
export type FlightMode = 'point' | 'locked'

export interface Settings {
  view: ViewMode
  experiment: Experiment
  quality: Quality
  /** Black hole mass in solar masses. */
  massSun: number
  /** Λ M² × 1000 */
  lamMilli: number
  paused: boolean
  /**
   * Playback speed. In real-time mode this is a multiplier on the black hole's
   * own clock; otherwise it is M of Painlevé time per real second.
   */
  rate: number
  /** When true, one real second advances one real second of the chosen mass, times `rate`. */
  realtime: boolean
  hoverAssist: boolean
  pulsePeriod: number
  missileBeta: number
  missileLaser: boolean
  firePoint: FirePoint
  probeTarget: number
  probeMass: number
  material: Material
  horizon: HorizonModel
  hawkingLapse: boolean
  telescope: boolean
  disk: boolean
  diskTemp: number
  exposure: number
  bloom: number
  labels: boolean
  /** Kerr spin a/M, 0 … 0.998. */
  spin: number
  flightMode: FlightMode
  band: Passband
  showErgo: boolean
  showJets: boolean
  /** First-person cockpit interior for John and Mary. Free orbit stays unobstructed. */
  cockpit: boolean
  /** Third-person chase camera behind John's Starship. */
  chase: boolean
  /** Cockpit picture-in-picture hull camera. */
  hullCam: 'off' | 'aft' | 'port' | 'starboard'
  /** Shared Sgr A* room. Solo Lab keeps its own clock, warp, and mass controls. */
  multiplayer: boolean
}

export const defaults: Settings = {
  view: 'john',
  experiment: 'none',
  quality: 'auto',
  massSun: 4.3e6,
  lamMilli: 0,
  paused: false,
  rate: 8,
  realtime: true,
  hoverAssist: true,
  pulsePeriod: 2,
  missileBeta: 0.9,
  missileLaser: false,
  firePoint: 'outside',
  probeTarget: 10,
  probeMass: 1,
  material: 'steel',
  horizon: 'smooth',
  hawkingLapse: false,
  telescope: false,
  disk: true,
  diskTemp: 48000,
  exposure: 1,
  bloom: 1,
  labels: true,
  spin: 0,
  flightMode: 'point',
  band: 'visible',
  showErgo: false,
  showJets: true,
  cockpit: true,
  chase: false,
  hullCam: 'off',
  multiplayer: false,
}

type Listener = () => void
export class Store<T extends object> {
  private value: T
  private listeners = new Set<Listener>()
  constructor(v: T) {
    this.value = v
  }
  get = () => this.value
  set = (patch: Partial<T>) => {
    this.value = { ...this.value, ...patch }
    this.listeners.forEach((l) => l())
  }
  subscribe = (l: Listener) => {
    this.listeners.add(l)
    return () => {
      this.listeners.delete(l)
    }
  }
}

export const settings = new Store<Settings>(defaults)
export const useSettings = () => useSyncExternalStore(settings.subscribe, settings.get)

export interface Snapshot {
  T: number
  tauJohn: number
  rJohn: number
  john: {
    r: number
    tau: number
    ur: number
    e: number
    thrust: number
    hoverNeed: number
    gForce: number
    canHover: boolean
    inside: boolean
    status: 'hovering' | 'thrusting' | 'falling' | 'inside' | 'singularity' | 'landed'
    speed: number
    omega: number
    ergo: boolean
    orbit: 'stable' | 'plunging' | 'escaping' | 'coasting' | 'inside'
  }
  interiorTau: number
  mary: {
    dropped: boolean
    r: number
    tau: number
    e: number
    speed: number
    status: 'hovering' | 'falling' | 'inside' | 'singularity' | 'surface' | 'receding'
    tauLeft: number
    tauHorizon: number
  }
  /** What reaches John's eyes right now. */
  seen: { r: number; tau: number; onePlusZ: number; dim: number }
  /** What reaches Mary from John right now. */
  johnSeenByMary: { onePlusZ: number }
  clocks: { johnInterval: number | null; maryInterval: number | null; sentM: number; gotM: number; sentJ: number; gotJ: number }
  missile: null | {
    r: number
    r0: number
    drdtau: number
    e: number
    status: string
    decreasing: boolean
    inside: boolean
    tauTotal: number | null
    maryTauLeft: number
  }
  armed: boolean
  tether: { r: number; tension: number; stress: number; topTension: number; snapped: boolean; snapR: number; fallen: boolean }
  geo: { rh: number; rc: number; disk: boolean; rin: number; rout: number; rStatic: number; spin: number; isco: number; ergoEq: number }
  hawking: { x: number; m: number; T: number; kg: number; left: number }
  scale: number
  fps: number
}

export const snapshot = new Store<{ s: Snapshot | null }>({ s: null })
export const useSnapshot = () => useSyncExternalStore(snapshot.subscribe, snapshot.get).s
