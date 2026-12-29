import { Simulation } from './sim/Simulation.ts'
import type { LabRenderer } from './render/Renderer.ts'
import { settings, type Experiment, type Settings, type ViewMode } from './sim/store.ts'

/** The one simulation and (once mounted) its renderer. */
export const lab: { sim: Simulation; renderer: LabRenderer | null } = { sim: new Simulation(), renderer: null }

export function setView(view: ViewMode) {
  settings.set({ view })
}

export function resetLook() {
  const l = lab.renderer?.look
  if (!l) return
  const s = settings.get()
  Object.assign(l.free, { az: 1.08, el: 0.131, dist: 34, fov: 46 })
  Object.assign(l.john, { yaw: 0, pitch: 0, fov: 62 })
  Object.assign(l.mary, { yaw: 0, pitch: 0, fov: 88 })
  if (s.experiment === 'photon') Object.assign(l.john, { yaw: Math.PI / 2, fov: s.telescope ? 0.35 : 80 })
  if (s.experiment === 'tether' || s.experiment === 'missile') Object.assign(l.free, { az: 0.8, el: 0.2, dist: 32 })
  if (s.experiment === 'lambda') Object.assign(l.free, { dist: 34, fov: 60 })
}

const PRESETS: Record<Experiment, Partial<Settings>> = {
  none: { view: 'john' },
  clocks: { view: 'split' },
  tether: { view: 'free', massSun: 1e8, probeTarget: 2 },
  missile: { view: 'free' },
  tidal: { view: 'mary' },
  photon: { view: 'john' },
  lambda: { view: 'free' },
}

export function startExperiment(experiment: Experiment, extra: Partial<Settings> = {}) {
  settings.set({ ...PRESETS[experiment], experiment, telescope: false, hawkingLapse: false, paused: false, ...extra })
  lab.sim.reset()
  resetLook()
  if (experiment === 'clocks' || experiment === 'tidal') lab.sim.dropMary()
}

/** Settings that change the geometry or worldlines restart the scenario. */
export function changeScenario(patch: Partial<Settings>) {
  settings.set(patch)
  lab.sim.reset()
}

/** Shareable state: ?exp=missile&view=split&lam=-3&horizon=firewall ... */
export function applyUrl() {
  const q = new URLSearchParams(location.search)
  const pick = <T extends string>(k: string, allowed: readonly T[]) => {
    const v = q.get(k) as T | null
    return v && allowed.includes(v) ? v : undefined
  }
  const num = (k: string, lo: number, hi: number) => {
    const v = q.has(k) ? Number(q.get(k)) : NaN
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined
  }
  const extra: Partial<Settings> = {}
  const put = <K extends keyof Settings>(k: K, v: Settings[K] | undefined) => {
    if (v !== undefined) extra[k] = v
  }
  put('view', pick('view', ['john', 'mary', 'split', 'free'] as const))
  put('horizon', pick('horizon', ['smooth', 'firewall', 'fuzzball', 'hologram'] as const))
  put('quality', pick('quality', ['auto', 'high', 'ultra'] as const))
  put('firePoint', pick('fire', ['outside', 'horizon', 'inside'] as const))
  put('lamMilli', num('lam', -4, 1.5))
  put('rate', num('rate', 0.1, 1e5))
  const mass = num('mass', 1, 1e12)
  if (mass !== undefined) extra.massSun = mass
  const spin = num('spin', 0, 0.998)
  if (spin !== undefined) extra.spin = spin
  put('band', pick('band', ['visible', 'infrared', 'radio', 'xray'] as const))
  put('flightMode', pick('fly', ['point', 'locked'] as const))
  if (q.get('mass') === '10') extra.massSun = 10
  if (q.get('rt') === '0') extra.realtime = false
  if (q.get('rt') === '1') extra.realtime = true
  if (q.get('lapse') === '1') extra.hawkingLapse = true
  if (q.get('scope') === '1') extra.telescope = true
  if (q.get('cockpit') === '0') extra.cockpit = false
  if (q.get('cockpit') === '1') extra.cockpit = true
  if (q.get('chase') === '1') extra.chase = true
  if (q.get('chase') === '0') extra.chase = false
  startExperiment(pick('exp', ['none', 'clocks', 'tether', 'missile', 'tidal', 'photon', 'lambda'] as const) ?? 'none', extra)
}
