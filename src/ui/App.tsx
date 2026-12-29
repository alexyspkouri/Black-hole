import { useEffect, useState, type PointerEvent, type ReactNode } from 'react'
import { changeScenario, lab, resetLook, setView, startExperiment } from '../lab.ts'
import { MATERIALS, MASS_PRESETS, PAGE_TIME, SPIN_PRESETS, diskTempForMass, fmt, fmtTime, interiorFallSeconds, metersPerM, pageCurve, secondsPerM, tidal, type Material } from '../physics/units.ts'
import { settings, useSettings, useSnapshot, type Experiment, type FirePoint, type HorizonModel, type Passband, type Quality, type Snapshot, type ViewMode } from '../sim/store.ts'
import { BoundaryMap, GREEN, JOHN, LightConeMap, LineChart, MARY } from './charts.tsx'
import { Viewport } from './Viewport.tsx'
import { ModeBar, Roster } from './Lobby.tsx'
import { PhoneHud, PhoneSheet } from './PhoneHud.tsx'
import { touchFlight, useTouchLayout } from './touchFlight.ts'
import { LayoutPicker } from './PhoneHud.tsx'

type BadgeKind = 'gr' | 'semi' | 'spec'
const BADGES: Record<BadgeKind, string> = {
  gr: 'Established GR',
  semi: 'Semiclassical quantum',
  spec: 'Speculative quantum gravity',
}
const Badge = ({ kind }: { kind: BadgeKind }) => <span className={`badge ${kind}`}>{BADGES[kind]}</span>

function Seg<T extends string | number>(p: { value: T; options: { v: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={p.label}>
      {p.options.map((o) => (
        <button key={o.v} aria-pressed={o.v === p.value} disabled={o.disabled} onClick={() => p.onChange(o.v)}>{o.label}</button>
      ))}
    </div>
  )
}
function Slider(p: { label: string; value: number; min: number; max: number; step: number; show: string; onChange: (v: number) => void }) {
  return (
    <label className="slider">
      <span>{p.label}<b>{p.show}</b></span>
      <input type="range" min={p.min} max={p.max} step={p.step} value={p.value} onChange={(e) => p.onChange(Number(e.target.value))} />
    </label>
  )
}
const Row = ({ k, v }: { k: string; v: ReactNode }) => <div className="row"><span>{k}</span><b>{v}</b></div>
const Toggle = (p: { label: string; on: boolean; onChange: (v: boolean) => void }) => (
  <label className="toggle"><span>{p.label}</span><input type="checkbox" role="switch" checked={p.on} onChange={(e) => p.onChange(e.target.checked)} /></label>
)

const EXPERIMENTS: { id: Experiment; name: string; short: string }[] = [
  { id: 'none', name: 'Explore', short: 'Fly around freely' },
  { id: 'clocks', name: 'Laser clocks', short: 'Flash every tick' },
  { id: 'tether', name: 'Fishing line', short: 'Dip a probe on a cable' },
  { id: 'missile', name: 'Outward missile', short: 'Try to shoot out' },
  { id: 'tidal', name: 'Spaghettification', short: 'Feel the tides' },
  { id: 'photon', name: 'Photon sphere', short: 'Park at r = 3M' },
  { id: 'lambda', name: 'Cosmological Λ', short: 'AdS, flat, de Sitter' },
]

export function App() {
  const s = useSettings()
  const [open, setOpen] = useState(() => !matchMedia('(max-width: 760px), (max-height: 500px)').matches)
  const [tab, setTab] = useState<'lab' | 'frontier' | 'view'>('lab')
  const phone = useTouchLayout()
  const [sheet, setSheet] = useState(false)
  useEffect(() => {
    const held = new Set<string>()
    const apply = () => {
      const sNow = settings.get()
      const pilot = lab.sim.canPilot && (sNow.view === 'john' || sNow.view === 'free' || sNow.view === 'split')
      const burn = held.has('KeyW') || held.has('Space')
      const touchBurn = touchFlight.burn > 0
      lab.sim.setMainBurn(pilot && (burn || touchBurn || lab.sim.touchThrust > 0) ? (touchBurn ? touchFlight.throttle : 1) : 0)
      lab.sim.setThrust(0)
      lab.sim.setBrake(pilot && (held.has('KeyS') || held.has('ShiftLeft')) ? 1 : 0)
      if (pilot) {
        const keyTrans: [number, number, number] = [
          (held.has('KeyL') ? 1 : 0) - (held.has('KeyJ') ? 1 : 0),
          (held.has('KeyI') ? 1 : 0) - (held.has('KeyK') ? 1 : 0),
          0,
        ]
        const trans = keyTrans.some((v) => v !== 0) ? keyTrans : touchFlight.trans
        lab.sim.setRcsTrans(trans)
        const keyPitch = (held.has('ArrowUp') ? 1 : 0) - (held.has('ArrowDown') ? 1 : 0)
        const keyYaw = (held.has('KeyD') ? 1 : 0) - (held.has('KeyA') ? 1 : 0)
        const keyRoll = (held.has('KeyE') ? 1 : 0) - (held.has('KeyQ') ? 1 : 0)
        lab.sim.setRcsRot(keyPitch || touchFlight.pitch, keyYaw || touchFlight.yaw, keyRoll || touchFlight.roll)
      } else {
        lab.sim.setRcsTrans([0, 0, 0])
        lab.sim.setRcsRot(0, 0, 0)
      }
      const look = lab.renderer?.look
      if (!look) return
      const view = sNow.view
      if (view === 'free') {
        const yaw = (held.has('KeyD') ? 1 : 0) - (held.has('KeyA') ? 1 : 0)
        look.free.az += yaw * 0.04
        if (held.has('KeyQ')) look.free.el = Math.max(-1.5, look.free.el - 0.03)
        if (held.has('KeyE')) look.free.el = Math.min(1.5, look.free.el + 0.03)
      }
    }
    const down = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
      const views: Record<string, ViewMode> = { 1: 'john', 2: 'mary', 3: 'split', 4: 'free' }
      if (views[e.key] && !settings.get().hawkingLapse) setView(views[e.key])
      if (e.code === 'KeyP') settings.set({ paused: !settings.get().paused })
      if (['Space', 'ArrowUp', 'ArrowDown', 'ShiftLeft', 'ShiftRight', 'KeyI', 'KeyJ', 'KeyK', 'KeyL'].includes(e.code)) e.preventDefault()
      held.add(e.code)
      apply()
    }
    const up = (e: KeyboardEvent) => {
      held.delete(e.code)
      apply()
    }
    const tick = () => {
      apply()
      raf = requestAnimationFrame(tick)
    }
    let raf = requestAnimationFrame(tick)
    addEventListener('keydown', down)
    addEventListener('keyup', up)
    return () => {
      cancelAnimationFrame(raf)
      removeEventListener('keydown', down)
      removeEventListener('keyup', up)
      lab.sim.setThrust(0)
    }
  }, [])
  return (
    <div className={`app ${open ? 'open' : ''} ${phone ? 'phoneHud' : ''} ${sheet ? 'sheetOpen' : ''} ${s.cockpit && !s.chase && s.view !== 'free' && !s.hawkingLapse ? 'cockpitOn' : ''} ${s.view === 'free' ? 'freeView' : ''}`}>
      <main>
        <Viewport />
        {phone ? <PhoneHud sheet={sheet} onSheet={setSheet} /> : <>
        <header>
          <h1>Event Horizon Lab</h1>
          <ModeBar />
          <MassBar />
          <BandBar />
          <Seg<ViewMode> label="Observer" value={s.view} onChange={setView}
            options={[
              { v: 'john', label: 'John', disabled: s.hawkingLapse },
              { v: 'mary', label: 'Mary', disabled: s.hawkingLapse || s.experiment === 'photon' || s.experiment === 'tether' },
              { v: 'split', label: 'Split', disabled: s.hawkingLapse || s.experiment === 'photon' || s.experiment === 'tether' },
              { v: 'free', label: 'Free orbit' },
            ]} />
        </header>
        <Telemetry />
        <Transport />
        <FlightBar />
        <ThrustPad />
        <Roster />
        </>}
      </main>
      {phone && sheet && <PhoneSheet onClose={() => setSheet(false)} tab={tab} setTab={setTab} />}
      <aside hidden={phone && !sheet} className={phone ? 'phonePanel' : undefined}>
        <button className="handle" onClick={() => phone ? setSheet(false) : setOpen(!open)} aria-expanded={phone ? sheet : open}>
          <span className="grip" />{phone ? 'Experiments' : open ? 'Hide controls' : 'Experiments and controls'}
        </button>
        <div className="panel" hidden={phone ? false : !open}>
          <Seg label="Panel" value={tab} onChange={setTab} options={[{ v: 'lab', label: 'Experiments' }, { v: 'frontier', label: 'Frontier' }, { v: 'view', label: 'Display' }]} />
          <div className="scroll">
            {tab === 'lab' && <LabTab />}
            {tab === 'frontier' && <FrontierTab />}
            {tab === 'view' && <DisplayTab />}
          </div>
        </div>
      </aside>
    </div>
  )
}

export function Transport() {
  const s = useSettings()
  const snap = useSnapshot()
  const mary = lab.sim.maryPresent
  const maxLog = s.realtime ? 5 : 0.9
  return (
    <footer>
      <button onClick={() => settings.set({ paused: !s.paused })}>{s.paused ? 'Play' : 'Pause'}</button>
      {mary && <button className="primary" disabled={snap?.mary.dropped} onClick={() => lab.sim.dropMary()}>Drop Mary</button>}
      <button onClick={() => lab.sim.reset()}>Restart</button>
      <button onClick={resetLook}>Recenter</button>
      {(s.view === 'mary' || s.view === 'split') && (
        <button onClick={() => {
          const l = lab.renderer?.look.mary
          if (!l) return
          l.yaw = Math.abs(Math.cos(l.yaw) + 1) < 0.3 ? 0 : Math.PI
          l.pitch = 0
        }}>Mary: turn round</button>
      )}
      {!s.multiplayer && <button aria-pressed={s.realtime} onClick={() => settings.set({ realtime: !s.realtime, rate: s.realtime ? 1.5 : 8 })}>
        {s.realtime ? 'Real time' : 'Sim speed'}
      </button>}
      {!s.multiplayer && <label className="speed">Speed
        <input type="range" min={-1} max={maxLog} step={0.05} value={Math.min(maxLog, Math.log10(Math.max(s.rate, 0.1)))} onChange={(e) => settings.set({ rate: 10 ** Number(e.target.value) })} />
        <b>{s.realtime ? `${fmt(s.rate, 2)}× real` : `${fmt(s.rate, 2)} M/s`}</b>
      </label>}
      {s.multiplayer && <span className="roomClock">Room clock · warp off</span>}
    </footer>
  )
}

export function MassBar() {
  const s = useSettings()
  return (
    <div className="massBar" role="group" aria-label="Black hole mass">
      {MASS_PRESETS.map((p) => (
        <button key={p.massSun} aria-pressed={s.massSun === p.massSun} disabled={s.multiplayer} onClick={() => settings.set({ massSun: p.massSun, diskTemp: diskTempForMass(p.massSun) })}>
          <b>{p.label}</b>
          <span>{fmtTime(interiorFallSeconds(p.massSun))} inside</span>
        </button>
      ))}
    </div>
  )
}

export function BandBar() {
  const s = useSettings()
  return (
    <div className="bandBar" role="group" aria-label="Wavelength">
      {([
        ['visible', 'Eyes'],
        ['infrared', 'IR'],
        ['radio', 'Radio'],
        ['xray', 'X-ray'],
      ] as const).map(([v, label]) => (
        <button key={v} aria-pressed={s.band === v} onClick={() => settings.set({ band: v })}>{label}</button>
      ))}
    </div>
  )
}

export function FlightBar() {
  const s = useSettings()
  if (!lab.sim.canPilot || s.hawkingLapse || s.view === 'mary') return null
  return (
    <div className="flightBar" role="group" aria-label="Flight mode">
      <button aria-pressed={s.flightMode === 'point'} onClick={() => settings.set({ flightMode: 'point' })}>Point & thrust</button>
      <button aria-pressed={s.flightMode === 'locked'} onClick={() => settings.set({ flightMode: 'locked' })}>Locked</button>
      <button aria-pressed={!s.chase} onClick={() => settings.set({ chase: false })}>Cockpit</button>
      <button aria-pressed={s.chase} onClick={() => {
        settings.set({ chase: true })
        const look = lab.renderer?.look.john
        if (look) { look.yaw = 0; look.pitch = 0 }
      }}>Chase</button>
    </div>
  )
}

function ThrustPad() {
  const s = useSettings()
  const snap = useSnapshot()
  if (!snap || !lab.sim.canPilot || s.hawkingLapse) return null
  if (s.view === 'mary') return null
  const holdRcs = (x: number, y: number, z: number) => ({
    onPointerDown: (e: PointerEvent) => { e.preventDefault(); lab.sim.setRcsTrans([x, y, z]) },
    onPointerUp: () => lab.sim.setRcsTrans([0, 0, 0]),
    onPointerCancel: () => lab.sim.setRcsTrans([0, 0, 0]),
    onPointerLeave: () => lab.sim.setRcsTrans([0, 0, 0]),
  })
  const holdRot = (p: number, y: number, r: number) => ({
    onPointerDown: (e: PointerEvent) => { e.preventDefault(); lab.sim.setRcsRot(p, y, r) },
    onPointerUp: () => lab.sim.setRcsRot(0, 0, 0),
    onPointerCancel: () => lab.sim.setRcsRot(0, 0, 0),
    onPointerLeave: () => lab.sim.setRcsRot(0, 0, 0),
  })
  return (
    <div className="thrustPad">
      <button className="primary"
        onPointerDown={(e) => { e.preventDefault(); lab.sim.setMainBurn(1); lab.sim.setTouchThrust(1) }}
        onPointerUp={() => { lab.sim.setMainBurn(0); lab.sim.setTouchThrust(0) }}
        onPointerCancel={() => { lab.sim.setMainBurn(0); lab.sim.setTouchThrust(0) }}
        onPointerLeave={() => { lab.sim.setMainBurn(0); lab.sim.setTouchThrust(0) }}>Main</button>
      <div className="strafeRow">
        <button {...holdRcs(-1, 0, 0)}>Left</button>
        <button {...holdRcs(1, 0, 0)}>Right</button>
      </div>
      <div className="strafeRow">
        <button {...holdRcs(0, 1, 0)}>Up</button>
        <button {...holdRcs(0, -1, 0)}>Down</button>
      </div>
      <div className="strafeRow">
        <button {...holdRcs(0, 0, 1)}>Fore</button>
        <button {...holdRcs(0, 0, -1)}>Aft</button>
      </div>
      <div className="strafeRow">
        <button {...holdRot(1, 0, 0)}>Pitch+</button>
        <button {...holdRot(-1, 0, 0)}>Pitch−</button>
      </div>
      <div className="strafeRow">
        <button {...holdRot(0, 1, 0)}>Yaw+</button>
        <button {...holdRot(0, -1, 0)}>Yaw−</button>
      </div>
      <div className="strafeRow">
        <button {...holdRot(0, 0, 1)}>Roll+</button>
        <button {...holdRot(0, 0, -1)}>Roll−</button>
      </div>
      <Seg<'hover' | 'coast'> label="Flight assist" value={s.hoverAssist ? 'hover' : 'coast'}
        onChange={(mode) => settings.set({ hoverAssist: mode === 'hover' })}
        options={[{ v: 'hover', label: 'Hover' }, { v: 'coast', label: 'Coast' }]} />
      <div className="thrustRead">
        <span>Main burns along the nose. RCS translates and rotates. SAS holds a navball marker.</span>
        <span>r = {snap.john.r.toFixed(2)} M · v = {fmt(snap.john.speed, 2)} c</span>
        {lab.sim.warpClamp < 0.999 && <span>Time warp clamped to {fmt(lab.sim.warpClamp * 100, 2)}%</span>}
        {snap.john.status === 'landed' && <span>LANDED</span>}
        <span>{fmt(snap.john.gForce, 3)} g · {snap.john.orbit}</span>
        <span>ω = {fmt(snap.john.omega, 3)} /M</span>
        {snap.john.inside && <span className="warn">Inside r₊: max thrust cannot stop the fall</span>}
        {snap.john.ergo && <span className="warn">Ergosphere: forced to co-rotate</span>}
        {!snap.john.canHover && !snap.john.inside && !snap.john.ergo && <span className="warn">Hover needs more than max thrust</span>}
      </div>
    </div>
  )
}

const STATUS: Record<Snapshot['mary']['status'], string> = {
  hovering: 'Hovering', falling: 'Free fall', inside: 'Inside horizon', singularity: 'At singularity', surface: 'Destroyed', receding: 'Swept outward',
}

function Telemetry() {
  const snap = useSnapshot()
  const s = useSettings()
  if (!snap) return null
  if (s.hawkingLapse) {
    return (
      <div className="telemetry"><section>
        <h2>Evaporating black hole</h2>
        <Row k="Temperature" v={snap.hawking.x < 1 ? `${fmt(snap.hawking.T)} K` : 'gone'} />
        <Row k="Mass left" v={`${fmt(snap.hawking.m * 100)} %`} />
      </section></div>
    )
  }
  const sec = secondsPerM(s.massSun)
  const { mary, seen } = snap
  return (
    <div className="telemetry">
      <section>
        <h2><i style={{ background: JOHN }} />John <em>{snap.john.status}</em></h2>
        <Row k="His clock" v={`${snap.tauJohn.toFixed(1)} M`} />
        <Row k="In real time" v={fmtTime(snap.tauJohn * sec)} />
        <Row k="Radius" v={`${snap.john.r.toFixed(2)} M`} />
        <Row k="Hover thrust" v={isFinite(snap.john.hoverNeed) ? `${fmt(snap.john.hoverNeed, 3)} /M` : 'impossible'} />
        <Row k="Felt thrust" v={`${fmt(snap.john.gForce, 3)} g`} />
        <Row k="Speed" v={`${fmt(snap.john.speed, 3)} c`} />
        <Row k="Frame drag ω" v={`${fmt(snap.john.omega, 3)} /M`} />
        <Row k="Orbit" v={snap.john.orbit} />
        {lab.sim.maryPresent && <>
          <Row k="Sees Mary at" v={mary.dropped && seen.r < snap.geo.rh * 1.05 ? `r₊ + ${fmt(seen.r - snap.geo.rh, 2)} M` : `${seen.r.toFixed(2)} M`} />
          <Row k="Her redshift 1+z" v={fmt(seen.onePlusZ)} />
          <Row k="Her brightness" v={`${fmt(seen.dim * 100, 2)} %`} />
        </>}
      </section>
      {lab.sim.maryPresent && (
        <section>
          <h2><i style={{ background: MARY }} />Mary <em>{STATUS[mary.status]}</em></h2>
          <Row k="Her clock" v={`${mary.tau.toFixed(1)} M`} />
          <Row k="Actual radius" v={`${mary.r.toFixed(2)} M`} />
          <Row k="Sees John at 1+z" v={mary.status === 'singularity' || !isFinite(snap.johnSeenByMary.onePlusZ) ? 'n/a' : fmt(snap.johnSeenByMary.onePlusZ)} />
          <Row k="Time to singularity" v={mary.dropped && s.horizon !== 'firewall' && s.horizon !== 'fuzzball' && mary.status !== 'receding' ? fmtTime(mary.tauLeft * sec) : 'n/a'} />
        </section>
      )}
    </div>
  )
}

function LabTab() {
  const s = useSettings()
  const snap = useSnapshot()
  return (
    <>
      <div className="exps">
        {EXPERIMENTS.map((e) => (
          <button key={e.id} aria-pressed={s.experiment === e.id} onClick={() => startExperiment(e.id)}>
            <b>{e.name}</b><span>{e.short}</span>
          </button>
        ))}
      </div>
      {snap && s.experiment === 'none' && <Explore snap={snap} />}
      {snap && s.experiment === 'clocks' && <Clocks snap={snap} />}
      {snap && s.experiment === 'tether' && <Tether snap={snap} />}
      {snap && s.experiment === 'missile' && <Missile snap={snap} />}
      {s.experiment === 'tidal' && snap && <Tidal snap={snap} />}
      {snap && s.experiment === 'photon' && <Photon />}
      {snap && s.experiment === 'lambda' && <Lambda snap={snap} />}
      <SpinPicker />
      <MassPicker />
    </>
  )
}

function SpinPicker() {
  const s = useSettings()
  const snap = useSnapshot()
  return (
    <section className="card">
      <h3>Black hole spin</h3>
      <Slider label="Spin a/M" value={s.spin} min={0} max={0.998} step={0.001} show={s.spin.toFixed(3)}
        onChange={(spin) => changeScenario({ spin, lamMilli: 0 })} />
      <Seg label="Spin presets" value={s.spin} onChange={(spin) => changeScenario({ spin, lamMilli: 0 })}
        options={SPIN_PRESETS.map((p) => ({ v: p.spin, label: p.label }))} />
      {snap && <>
        <Row k="Horizon r₊" v={`${fmt(snap.geo.rh, 4)} M`} />
        <Row k="Ergosphere, equator" v={`${fmt(snap.geo.ergoEq, 3)} M`} />
        <Row k="Prograde ISCO" v={`${fmt(snap.geo.isco, 3)} M`} />
      </>}
      <p className="note">Spin and Λ are separate modes. Raising spin turns Λ off so the Kerr horizon stays exact. Inside the ergosphere a ship cannot hover; it is dragged around with the hole.</p>
    </section>
  )
}

function MassPicker() {
  const s = useSettings()
  return (
    <section className="card">
      <h3>Black hole mass</h3>
      <Seg label="Mass" value={s.massSun} onChange={(massSun) => (s.experiment === 'tether' ? changeScenario({ massSun, diskTemp: diskTempForMass(massSun) }) : settings.set({ massSun, diskTemp: diskTempForMass(massSun) }))}
        options={MASS_PRESETS.map((p) => ({ v: p.massSun, label: p.label }))} />
      <Row k="1 M of distance" v={`${fmt(metersPerM(s.massSun) / 1000)} km`} />
      <Row k="1 M of time" v={fmtTime(secondsPerM(s.massSun))} />
      <Row k="Horizon to singularity" v={fmtTime(interiorFallSeconds(s.massSun))} />
      <p className="note">Shapes in the image do not depend on mass. Real clocks do: a larger hole gives you more real time to fly and fire thrusters inside the horizon. Real-time playback uses that clock; the speed slider fast-forwards.</p>
    </section>
  )
}

function Explore({ snap }: { snap: Snapshot }) {
  return (
    <section className="card">
      <h3>Two observers <Badge kind="gr" /></h3>
      <p>John is at r = {snap.rJohn.toFixed(2)} M. Fly with W/S or the Out/In buttons, then drop Mary and compare. She crosses the horizon in finite time on her own clock, while John only ever sees her slow down, redden and fade just above it.</p>
      <LightConeMap />
    </section>
  )
}

function Clocks({ snap }: { snap: Snapshot }) {
  const s = useSettings()
  const { clocks: c, mary } = snap
  return (
    <section className="card">
      <h3>Synchronized laser clocks <Badge kind="gr" /></h3>
      <p>Both flash every {s.pulsePeriod} M of their own proper time ({fmtTime(s.pulsePeriod * secondsPerM(s.massSun))}). Orange pulses are Mary’s, blue are John’s.</p>
      <table>
        <thead><tr><th /><th>John receives</th><th>Mary receives</th></tr></thead>
        <tbody>
          <tr><td>Interval now</td><td>{c.johnInterval ? `${fmt(c.johnInterval)} M` : '…'}</td><td>{c.maryInterval ? `${fmt(c.maryInterval)} M` : '…'}</td></tr>
          <tr><td>1 + z</td><td>{fmt(snap.seen.onePlusZ)}</td><td>{isFinite(snap.johnSeenByMary.onePlusZ) ? fmt(snap.johnSeenByMary.onePlusZ) : 'n/a'}</td></tr>
          <tr><td>Arrived / sent</td><td>{c.gotM} / {c.sentM}</td><td>{c.gotJ} / {c.sentJ}</td></tr>
        </tbody>
      </table>
      <LightConeMap />
      <p className="note">{mary.r < snap.geo.rh
        ? 'Mary is inside. John’s pulses still reach her, but every pulse she sends now moves toward smaller r.'
        : 'Light cones tip inward as r falls. At the horizon the outward edge points straight up: light aimed out just hangs there.'}</p>
      <Slider label="Tick length" value={s.pulsePeriod} min={1} max={5} step={0.5} show={`${s.pulsePeriod} M`}
        onChange={(pulsePeriod) => { settings.set({ pulsePeriod }); lab.sim.setPulsePeriod() }} />
      <button className="wide" onClick={() => { lab.sim.reset(); lab.sim.dropMary() }}>Run again</button>
    </section>
  )
}

function Tether({ snap }: { snap: Snapshot }) {
  const s = useSettings()
  const t = snap.tether
  const gpa = t.stress / 1e9
  const pos = (g: number) => Math.max(0, Math.min(1, (Math.log10(Math.max(g, 1e-4)) + 3) / 6)) * 100
  const limit = MATERIALS[s.material].gpa
  return (
    <section className="card">
      <h3>The fishing line <Badge kind="gr" /></h3>
      <p>John lowers a probe on a cable. Holding it still needs local tension T = mM / (r²√(1 − 2M/r)), which has no upper limit as r → 2M.</p>
      <Slider label="Lower probe to" value={s.probeTarget} min={2} max={12.8} step={0.05} show={`${s.probeTarget.toFixed(2)} M`} onChange={(probeTarget) => settings.set({ probeTarget })} />
      <div className="gauge" role="meter" aria-label="Cable stress" aria-valuenow={gpa} aria-valuemin={0} aria-valuemax={1000}>
        <div className={`fill ${t.snapped ? 'bad' : gpa > limit * 0.6 ? 'warn' : ''}`} style={{ width: `${t.snapped ? 0 : pos(gpa)}%` }} />
        {Object.values(MATERIALS).map((m, i) => <i key={m.label} className={i === 1 ? 'low' : ''} style={{ left: `${pos(m.gpa)}%` }}><span>{m.label}</span></i>)}
      </div>
      <Row k="Probe radius" v={`${fmt(t.r, 4)} M`} />
      <Row k="Tension at probe" v={t.snapped ? 'none (cut)' : `${fmt(t.tension)} N`} />
      <Row k="Cable stress" v={t.snapped ? 'none (cut)' : `${fmt(gpa)} GPa of ${limit}`} />
      <Row k="Pull felt by John" v={t.snapped ? 'none (cut)' : `${fmt(t.topTension)} N`} />
      {t.snapped && <p className="alert"><b>Cable snapped at r = {fmt(t.snapR, 4)} M.</b> {t.fallen ? 'The probe is inside the horizon and cannot be recovered.' : 'The probe is now in free fall.'}</p>}
      <h4>Cable material</h4>
      <Seg<Material> label="Material" value={s.material} onChange={(material) => settings.set({ material })}
        options={(Object.keys(MATERIALS) as Material[]).map((k) => ({ v: k, label: k === 'cnt' ? 'Nanotube' : MATERIALS[k].label }))} />
      <Slider label="Probe mass" value={Math.log10(s.probeMass)} min={-3} max={2} step={0.1} show={`${fmt(s.probeMass, 2)} kg`} onChange={(v) => settings.set({ probeMass: 10 ** v })} />
      <button className="wide" onClick={() => lab.sim.reset()}>New cable</button>
      <p className="note">Cable cross-section 1 cm², its own weight ignored. The pull at John’s end stays finite; it is the end near the horizon that breaks. For 10 M☉ even a gram-scale probe is too heavy.</p>
    </section>
  )
}

function Missile({ snap }: { snap: Snapshot }) {
  const s = useSettings()
  const m = snap.missile
  const sec = secondsPerM(s.massSun)
  return (
    <section className="card">
      <h3>Mary fires straight outward <Badge kind="gr" /></h3>
      <Seg<FirePoint> label="Where to fire" value={s.firePoint} onChange={(firePoint) => settings.set({ firePoint })}
        options={[{ v: 'outside', label: 'Outside, 5M' }, { v: 'horizon', label: 'At 2M' }, { v: 'inside', label: 'Inside, 1.5M' }]} />
      <Seg label="Projectile" value={s.missileLaser ? 'laser' : 'missile'} onChange={(v) => settings.set({ missileLaser: v === 'laser' })}
        options={[{ v: 'missile', label: 'Missile' }, { v: 'laser', label: 'Laser pulse' }]} />
      {!s.missileLaser && <Slider label="Launch speed (Mary’s frame)" value={s.missileBeta} min={0.5} max={0.99} step={0.01} show={`${s.missileBeta.toFixed(2)} c`} onChange={(missileBeta) => settings.set({ missileBeta })} />}
      <div className="two">
        <button className="primary" onClick={() => lab.sim.armMissile()}>{snap.armed ? 'Armed, falling…' : m ? 'Drop and fire again' : 'Drop Mary and fire'}</button>
        <button disabled={snap.mary.status === 'singularity' || snap.mary.status === 'surface'} onClick={() => lab.sim.fireNow()}>Fire now</button>
      </div>
      {m && <>
        <Row k="Status" v={m.status} />
        <Row k="Missile radius" v={`${m.r.toFixed(3)} M`} />
        {!s.missileLaser && isFinite(m.drdtau) && <Row k="dr/dτ" v={m.drdtau.toFixed(2)} />}
        {m.decreasing && <p className="alert"><b>r has only ever decreased.</b> Fired outward from r = {m.r0.toFixed(2)} M, {m.inside ? 'it was carried inward anyway: inside the horizon smaller r is the future.' : 'it was still dragged inward.'}</p>}
        {m.tauTotal !== null && m.inside && <>
          <Row k="Missile lives" v={fmtTime(m.tauTotal * sec)} />
          <Row k="Mary lived on for" v={fmtTime(m.maryTauLeft * sec)} />
          <p className="note">{m.tauTotal < m.maryTauLeft ? 'Thrusting outward made things worse: the missile reached the end in less proper time than free-falling Mary.' : 'A moderate outward kick buys a little proper time, never an exit. The most anyone can have after crossing is πM.'}</p>
        </>}
      </>}
      <LightConeMap />
    </section>
  )
}

function Tidal({ snap }: { snap: Snapshot }) {
  const s = useSettings()
  const r = Math.max(snap.mary.r, 0.02)
  const lam = s.lamMilli / 1000
  const t = tidal(r, lam, s.massSun)
  const strain = Math.max(0, Math.min(1, (Math.log10(Math.max(t.radial, 1e-9)) - 0.3) / 3))
  const sy = 1 + strain * 1.1
  const sx = 1 - strain * 0.62
  const torn = t.radial > 1000
  const curve = (m: number) => Array.from({ length: 90 }, (_, i): [number, number] => {
    const x = 0.1 + (i / 89) * 9.9
    return [x, Math.max(tidal(x, lam, m).radial, 1e-12)]
  })
  // radius where 2GM L / r³ reaches 100 g
  const s2 = tidal(1, 0, s.massSun).radial
  const rKill = Math.cbrt(s2 / 100)
  return (
    <section className="card">
      <h3>Spaghettification <Badge kind="gr" /></h3>
      <div className="body">
        <svg viewBox="0 0 90 190" aria-label="Body stretched by tidal forces">
          <g transform={`translate(45 95) scale(${sx} ${sy})`} fill="none" stroke={torn ? '#e8c15a' : '#e7eaf0'} strokeWidth={5} strokeLinecap="round" opacity={torn ? 0.75 : 1}>
            <circle cx={0} cy={-34} r={7} />
            <path d={torn ? 'M0 -24V-4M0 4V14M0 -18L-15 -2M0 -18L15 -2M-2 18L-10 40M2 18L10 40' : 'M0 -24V12M0 -18L-15 2M0 -18L15 2M0 12L-10 40M0 12L10 40'} />
          </g>
          <path d="M80 20V6M76 10L80 5L84 10M80 170V184M76 180L80 185L84 180" stroke={MARY} strokeWidth={2} fill="none" />
        </svg>
        <div>
          <Row k="Mary at" v={`${r.toFixed(2)} M`} />
          <Row k="Stretch, head to toe" v={`${fmt(t.radial)} g`} />
          <Row k="Squeeze, side to side" v={`${fmt(t.transverse)} g`} />
          <Row k="At the horizon" v={`${fmt(tidal(snap.geo.rh, lam, s.massSun).radial)} g`} />
          <Row k="Deadly (100 g) at" v={`${fmt(rKill)} M`} />
        </div>
      </div>
      <p className="alert">{rKill > snap.geo.rh
        ? <><b>Killed outside the horizon.</b> Around 10 M☉ the tides pass 100 g about {fmt(rKill * metersPerM(s.massSun) / 1000)} km out, far beyond this start point.</>
        : <><b>Horizon crossed unharmed.</b> Around 10⁸ M☉ the tides stay gentle until deep inside.</>}</p>
      <Seg label="Mass" value={s.massSun} onChange={(massSun) => settings.set({ massSun })} options={MASS_PRESETS.map((p) => ({ v: p.massSun, label: p.label }))} />
      <LineChart xLabel="radius r (M)" yLabel="Stretch over 2 m (g)" logY x={[0, 10]} y={[1e-10, 1e13]} xTicks={[0, 2, 4, 6, 8, 10]} yTicks={[1e-10, 1e-5, 1, 1e5, 1e10]} now={r}
        fmtY={(v) => (Number.isInteger(Math.log10(v)) ? `10${sup(Math.log10(v))}` : `${fmt(v)} g`)}
        vlines={[{ x: snap.geo.rh, label: 'horizon' }]} series={[{ name: '10 M☉', color: GREEN, pts: curve(10) }, { name: 'Sgr A*', color: MARY, pts: curve(4e6) }]} />
      <button className="wide" onClick={() => { lab.sim.reset(); lab.sim.dropMary() }}>Fall again</button>
      <p className="note">The figure is a cartoon scaled by the logarithm of the tidal force. The numbers are exact for a freely falling 2 m body.</p>
    </section>
  )
}
const sup = (n: number) => String(n).replace(/[-0-9]/g, (c) => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(c)])

function Photon() {
  const s = useSettings()
  const aim = (yaw: number) => {
    const l = lab.renderer?.look.john
    if (!l) return
    settings.set({ telescope: false, view: 'john' })
    Object.assign(l, { yaw, pitch: 0, fov: 80 })
  }
  return (
    <section className="card">
      <h3>Photon sphere, r = 3M <Badge kind="gr" /></h3>
      <p>John’s station hovers where light can circle the hole. Exactly half his sky is black, and a laser fired sideways (green) bends with the horizon, so to him the beam looks straight.</p>
      <div className="two">
        <button onClick={() => aim(Math.PI / 2)}>Look sideways</button>
        <button onClick={() => aim(0)}>Look at the hole</button>
        <button onClick={() => aim(Math.PI)}>Look out</button>
        <button className="primary" aria-pressed={s.telescope} onClick={() => {
          const l = lab.renderer?.look.john
          settings.set({ telescope: true, view: 'john' })
          if (l) Object.assign(l, { yaw: Math.PI / 2, pitch: 0, fov: 0.35 })
        }}>See yourself</button>
      </div>
      <p className="note">“See yourself” is a telescope with a 0.35° field. Light leaving the far side of the station travels once round the hole (about 33 M) and comes back. The orbit is unstable, so your own image is squashed about 500 times into a hairline; without magnification it is thinner than a pixel. Switch to Free orbit to see the ring from outside.</p>
    </section>
  )
}

function Lambda({ snap }: { snap: Snapshot }) {
  const s = useSettings()
  const g = snap.geo
  return (
    <section className="card">
      <h3>Cosmological constant <Badge kind="gr" /></h3>
      <p>f(r) = 1 − 2M/r − Λr²/3</p>
      <LamDial />
      <Row k="Spacetime" v={s.lamMilli < 0 ? 'Anti-de Sitter' : s.lamMilli > 0 ? 'de Sitter' : 'Flat at infinity'} />
      <Row k="Horizon r₊" v={`${fmt(g.rh, 4)} M`} />
      <Row k="Cosmological horizon" v={isFinite(g.rc) ? `${fmt(g.rc)} M` : 'none'} />
      <Row k="Stable disk" v={g.disk ? `${g.rin.toFixed(1)} to ${g.rout.toFixed(1)} M` : 'none'} />
      <p className="note">{s.lamMilli < 0
        ? 'Light reaches the AdS boundary in finite time and is reflected. The boundary is placed at 40M here, so you see repeated images of the hole in the sky.'
        : s.lamMilli > 0
          ? g.disk ? `Past r = ${fmt(g.rStatic)} M cosmic repulsion wins and nothing can orbit.` : 'Above ΛM² = 4/5625 no stable circular orbit exists anywhere, so the accretion disk is gone.'
          : 'Our universe is slightly de Sitter, but for real black holes ΛM² is far too small to notice.'}</p>
      <LightConeMap />
    </section>
  )
}
function LamDial() {
  const s = useSettings()
  return (
    <>
      <Slider label="Λ M² × 1000" value={s.lamMilli} min={-4} max={1.5} step={0.05} show={s.lamMilli.toFixed(2)} onChange={(lamMilli) => changeScenario({ lamMilli })} />
      <Seg label="Λ presets" value={s.lamMilli} onChange={(lamMilli) => changeScenario({ lamMilli })} options={[{ v: -3, label: 'AdS' }, { v: 0, label: 'Flat' }, { v: 0.5, label: 'de Sitter' }]} />
    </>
  )
}

const HYPOTHESES: { v: HorizonModel; name: string; kind: BadgeKind; text: string }[] = [
  { v: 'smooth', name: 'Smooth horizon', kind: 'gr', text: 'The equivalence principle holds. Mary notices nothing special at r = 2M.' },
  { v: 'firewall', name: 'AMPS firewall', kind: 'spec', text: 'If information escapes and late radiation is pure, the horizon may be a wall of high-energy quanta. Mary burns on contact.' },
  { v: 'fuzzball', name: 'String fuzzball', kind: 'spec', text: 'The hole is a horizon-sized tangle of strings and branes. There is no interior and no singularity.' },
  { v: 'hologram', name: 'AdS/CFT hologram', kind: 'spec', text: 'With Λ < 0, everything in the bulk is encoded in a quantum theory on the boundary. Choosing this sets Λ negative.' },
]

function FrontierTab() {
  const s = useSettings()
  const snap = useSnapshot()
  if (!snap) return null
  const kg = s.massSun * 1.98847e30
  const h = snap.hawking
  const pts = (f: (x: number) => number) => Array.from({ length: 101 }, (_, i): [number, number] => [i / 100, f(i / 100)])
  const choose = (v: HorizonModel) => {
    const lamMilli = v === 'hologram' ? Math.min(s.lamMilli, -3) : s.horizon === 'hologram' ? 0 : s.lamMilli
    const experiment = s.experiment === 'photon' || s.experiment === 'tether' ? 'none' : s.experiment
    changeScenario({ horizon: v, lamMilli, experiment, hawkingLapse: false })
    if (experiment !== s.experiment) resetLook()
  }
  return (
    <>
      <div className="key">
        <Badge kind="gr" /><span>tested by observation</span>
        <Badge kind="semi" /><span>well-motivated, never observed</span>
        <Badge kind="spec" /><span>open research, could be wrong</span>
      </div>
      <section className="card">
        <h3>Hawking radiation <Badge kind="semi" /></h3>
        <Row k={`Temperature, ${fmt(s.massSun, 3)} M☉`} v={`${fmt((1.227e23 / kg))} K`} />
        <Row k="Evaporation time" v={fmtTime(8.41e-17 * kg ** 3)} />
        <p className="note">Far colder than the cosmic background, so a real hole glows invisibly and is still growing. Only a tiny one shines.</p>
        <Toggle label="Micro black hole time-lapse" on={s.hawkingLapse} onChange={(on) => {
          settings.set({ hawkingLapse: on, view: on ? 'free' : s.view, paused: false })
          lab.sim.reset()
          const f = lab.renderer?.look.free
          if (f && on) Object.assign(f, { dist: 16, fov: 46 })
          else resetLook()
        }} />
        {s.hawkingLapse && <>
          <Row k="Mass" v={h.x < 1 ? `${fmt(h.kg)} kg` : 'evaporated'} />
          <Row k="Temperature" v={h.x < 1 ? `${fmt(h.T)} K` : 'n/a'} />
          <Row k="Real time left" v={h.x < 1 ? fmtTime(h.left) : '0'} />
          <button className="wide" onClick={() => lab.sim.reset()}>Replay</button>
        </>}
      </section>
      <section className="card">
        <h3>Page curve <Badge kind="semi" /></h3>
        <LineChart xLabel="time / evaporation time" yLabel="Entropy / initial entropy" x={[0, 1]} y={[0, 1.5]} xTicks={[0, 0.5, 1]} yTicks={[0, 0.5, 1, 1.5]}
          now={s.hawkingLapse ? h.x : undefined} vlines={[{ x: PAGE_TIME, label: 'Page time' }]}
          series={[
            { name: 'Hawking (information lost)', color: MARY, dash: true, pts: pts((x) => pageCurve(x).hawking) },
            { name: 'Black hole', color: GREEN, dash: true, pts: pts((x) => pageCurve(x).bh) },
            { name: 'Page (unitary)', color: JOHN, pts: pts((x) => pageCurve(x).page) },
          ]} />
        <p className="note">If quantum mechanics holds, the radiation’s entanglement entropy must turn over at {(PAGE_TIME * 100).toFixed(0)}% of the lifetime. {s.hawkingLapse ? '' : 'Start the time-lapse to follow it live.'}</p>
      </section>
      <section className="card">
        <h3>What is at the horizon?</h3>
        <div className="hyps">
          {HYPOTHESES.map((o) => (
            <button key={o.v} aria-pressed={s.horizon === o.v} onClick={() => choose(o.v)}>
              <b>{o.name}</b><Badge kind={o.kind} /><span>{o.text}</span>
            </button>
          ))}
        </div>
        {(s.horizon === 'firewall' || s.horizon === 'fuzzball') && <p className="note">Drawn as a hot static layer 1.5% above r₊ so there is something to see. From far away a real one would be redshifted to black.</p>}
        <button className="wide" onClick={() => { settings.set({ view: 'split', hawkingLapse: false }); lab.sim.reset(); lab.sim.dropMary() }}>Send Mary to find out</button>
      </section>
      {s.horizon === 'hologram' && s.lamMilli < 0 && (
        <section className="card">
          <h3>Boundary theory <Badge kind="spec" /></h3>
          <BoundaryMap />
          <p className="note">Mary as seen in the boundary theory: a tight lump of energy that spreads as she falls deeper, then blends into the thermal bath. Schematic, not a CFT calculation.</p>
        </section>
      )}
    </>
  )
}

function DisplayTab() {
  const s = useSettings()
  const snap = useSnapshot()
  return (
    <>
      <section className="card">
        <h3>Layout</h3>
        <LayoutPicker />
        <p className="note">Auto uses the touch layout when the primary pointer is coarse or the window is narrow, and the desktop layout for mouse and keyboard.</p>
        <h3>Quality</h3>
        <Seg<Quality> label="Quality" value={s.quality} onChange={(quality) => settings.set({ quality })} options={[{ v: 'auto', label: 'Auto' }, { v: 'high', label: 'Sharp' }, { v: 'ultra', label: 'Ultra' }]} />
        {snap && <Row k="Now" v={`${snap.fps.toFixed(0)} fps at ${(snap.scale * 100).toFixed(0)}% resolution`} />}
      </section>
      <section className="card">
        <h3>Accretion disk</h3>
        <Toggle label="Show disk" on={s.disk} onChange={(disk) => settings.set({ disk })} />
        <Slider label="Peak temperature" value={s.diskTemp} min={3000} max={15000} step={100} show={`${fmt(s.diskTemp, 4)} K`} onChange={(diskTemp) => settings.set({ diskTemp })} />
        <p className="note">Real disks around 10⁸ M☉ peak near 10⁵ K, mostly ultraviolet. Cooler values keep the color shift visible.</p>
      </section>
      <section className="card">
        <h3>Camera</h3>
        <Slider label="Exposure" value={s.exposure} min={0.2} max={4} step={0.05} show={s.exposure.toFixed(2)} onChange={(exposure) => settings.set({ exposure })} />
        <Slider label="Bloom" value={s.bloom} min={0} max={3} step={0.1} show={s.bloom.toFixed(1)} onChange={(bloom) => settings.set({ bloom })} />
        <Toggle label="Name labels" on={s.labels} onChange={(labels) => settings.set({ labels })} />
        <Toggle label="Ergosphere shell" on={s.showErgo} onChange={(showErgo) => settings.set({ showErgo })} />
        <Toggle label="Polar jets" on={s.showJets} onChange={(showJets) => settings.set({ showJets })} />
        <Toggle label="Cockpit interior" on={s.cockpit} onChange={(cockpit) => settings.set({ cockpit })} />
        <h4>Wavelength</h4>
        <Seg<Passband> label="Telescope" value={s.band} onChange={(band) => settings.set({ band })}
          options={[{ v: 'visible', label: 'Visible' }, { v: 'infrared', label: 'Infrared' }, { v: 'radio', label: 'Radio' }, { v: 'xray', label: 'X-ray' }]} />
        <p className="note">Mary’s camera adapts its exposure as light is shifted. Drag to look or orbit. Pinch or scroll to zoom. Sharp and Ultra raise the render resolution so the starfield stays crisp on Retina and phone screens.</p>
        <p className="note">Sky map: NASA/Goddard Space Flight Center Scientific Visualization Studio, Deep Star Maps 2020. Gaia DR2: ESA/Gaia/DPAC.</p>
      </section>
    </>
  )
}
