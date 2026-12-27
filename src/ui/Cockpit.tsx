import { fmt, tidal } from '../physics/units.ts'
import { lab } from '../lab.ts'
import { useSettings, useSnapshot, type Snapshot } from '../sim/store.ts'
import type { Pane } from '../render/Renderer.ts'

function caution(tide: number, inside: boolean) {
  if (inside || tide > 100) return 'red'
  if (tide > 1) return 'amber'
  return 'ok'
}

function JohnDash({ snap }: { snap: Snapshot }) {
  const burn = Math.max(0, Math.min(1, Math.abs(snap.john.thrust) / 0.42))
  const near = snap.john.r < snap.geo.rh * 1.35
  return (
    <div className="cockpitDash">
      <div className="gaugeBlock">
        <span>r/M</span>
        <b>{snap.john.r.toFixed(2)}</b>
      </div>
      <div className="gaugeBlock">
        <span>v/c</span>
        <b>{fmt(snap.john.speed, 2)}</b>
      </div>
      <div className="gaugeBlock">
        <span>τ</span>
        <b>{snap.john.tau.toFixed(1)}</b>
      </div>
      <div className="burnMeter" aria-label="Thruster burn">
        <span>BURN</span>
        <i style={{ width: `${burn * 100}%` }} />
      </div>
      <div className={`annunc ${snap.john.inside || snap.john.ergo ? 'hot' : near ? 'warn' : ''}`}>
        {snap.john.inside ? 'HORIZON' : snap.john.ergo ? 'ERGOSPHERE' : near ? 'NEAR r₊' : 'CLEAR'}
      </div>
    </div>
  )
}

function MaryDash({ snap }: { snap: Snapshot }) {
  const s = useSettings()
  const tide = tidal(Math.max(snap.mary.r, 0.05), s.lamMilli / 1000, s.massSun).radial
  const level = caution(tide, snap.mary.r < snap.geo.rh)
  return (
    <div className="cockpitDash">
      <div className="gaugeBlock">
        <span>r/M</span>
        <b>{snap.mary.r.toFixed(2)}</b>
      </div>
      <div className="gaugeBlock">
        <span>v/c</span>
        <b>{fmt(snap.mary.speed, 2)}</b>
      </div>
      <div className="gaugeBlock">
        <span>τ</span>
        <b>{snap.mary.tau.toFixed(1)}</b>
      </div>
      <div className="gaugeBlock">
        <span>TIDES</span>
        <b>{fmt(tide, 2)} g</b>
      </div>
      <div className={`annunc ${level === 'red' ? 'hot' : level === 'amber' ? 'warn' : ''}`}>
        {snap.mary.r < snap.geo.rh ? 'CROSSED r₊' : level === 'red' ? 'TIDAL RED' : level === 'amber' ? 'TIDAL CAUTION' : 'CABIN NOMINAL'}
      </div>
    </div>
  )
}

function CockpitPane({ pane, rect }: { pane: Pane; rect: { x: number; y: number; w: number; h: number } }) {
  const snap = useSnapshot()
  const s = useSettings()
  if (!snap || pane === 'free') return null
  const look = lab.renderer?.look[pane]
  const yaw = look?.yaw ?? 0
  const pitch = look?.pitch ?? 0
  const tide = pane === 'mary' ? tidal(Math.max(snap.mary.r, 0.05), s.lamMilli / 1000, s.massSun).radial : 0
  const warn = pane === 'mary' ? caution(tide, snap.mary.r < snap.geo.rh) : 'ok'
  const burn = pane === 'john' ? Math.max(0, Math.min(1, Math.abs(snap.john.thrust) / 0.42)) : 0
  const exhaust = pane === 'john' ? lab.sim.johnJetState().axis : [0, 0, 0]
  return (
    <div
      className={`cockpit ${pane} ${warn}`}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.w,
        height: rect.h,
        ['--yaw' as string]: yaw.toFixed(3),
        ['--pitch' as string]: pitch.toFixed(3),
        ['--burn' as string]: burn.toFixed(3),
        ['--ex' as string]: exhaust[0].toFixed(3),
        ['--ey' as string]: exhaust[1].toFixed(3),
      }}
    >
      <div className="cockpitGlass" />
      <svg className="cockpitFrame" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path className="strut" d={pane === 'john'
          ? 'M0 0 H100 V18 C78 10 62 8 50 8 C38 8 22 10 0 18 Z'
          : 'M0 0 H100 V14 C76 7 60 5 50 5 C40 5 24 7 0 14 Z'} />
        <path className="strut" d={pane === 'john'
          ? 'M0 0 L14 0 L22 100 L0 100 Z'
          : 'M0 0 L11 0 L18 100 L0 100 Z'} />
        <path className="strut" d={pane === 'john'
          ? 'M100 0 L86 0 L78 100 L100 100 Z'
          : 'M100 0 L89 0 L82 100 L100 100 Z'} />
        <path className="strut dashPlate" d="M0 78 C18 72 34 70 50 70 C66 70 82 72 100 78 V100 H0 Z" />
        <path className="trim" d={pane === 'john' ? 'M18 16 C34 11 66 11 82 16' : 'M16 12 C34 8 66 8 84 12'} />
      </svg>
      {pane === 'john' ? <JohnDash snap={snap} /> : <MaryDash snap={snap} />}
    </div>
  )
}

export function CockpitLayer() {
  const s = useSettings()
  const snap = useSnapshot()
  if (!s.cockpit || s.hawkingLapse || s.view === 'free' || !snap) return null
  const panes = lab.renderer?.panes() ?? []
  return (
    <div className="cockpitLayer" aria-hidden="true">
      {panes.map((p) => <CockpitPane key={p.pane} pane={p.pane} rect={p} />)}
    </div>
  )
}
