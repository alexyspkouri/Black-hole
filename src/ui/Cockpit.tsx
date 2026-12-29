import { fmt, tidal } from '../physics/units.ts'
import { lab } from '../lab.ts'
import { useSettings, useSnapshot, type Snapshot } from '../sim/store.ts'
import type { Pane } from '../render/Renderer.ts'

function caution(tide: number, inside: boolean) {
  if (inside || tide > 100) return 'red'
  if (tide > 1) return 'amber'
  return 'ok'
}

function ThrustBars({ snap }: { snap: Snapshot }) {
  const axis = lab.sim.johnJetState().axis
  const burn = Math.max(0, Math.min(1, snap.john.thrust / 0.42))
  const pos = lab.sim.johnPos
  const rn = Math.hypot(...pos) || 1
  const radial = (axis[0] * pos[0] + axis[1] * pos[1] + axis[2] * pos[2]) / rn
  const side = Math.hypot(axis[0] - (radial * pos[0]) / rn, axis[1] - (radial * pos[1]) / rn, axis[2] - (radial * pos[2]) / rn)
  const bars = [
    { k: 'OUT', v: Math.max(0, -radial) * burn },
    { k: 'IN', v: Math.max(0, radial) * burn },
    { k: 'SIDE', v: Math.abs(side) * burn },
    { k: 'MAIN', v: burn },
  ]
  return (
    <div className="thrustBars" aria-label="Directional thrusters">
      {bars.map((b) => (
        <div key={b.k} className={b.v > 0.08 ? 'lit' : ''}>
          <span>{b.k}</span>
          <i style={{ height: `${Math.max(8, b.v * 100)}%` }} />
        </div>
      ))}
    </div>
  )
}

function JohnDash({ snap }: { snap: Snapshot }) {
  const near = snap.john.r < snap.geo.rh * 1.35
  return (
    <div className="cockpitDash johnDash">
      <div className="mfd">
        <span>RADIUS</span>
        <b>{snap.john.r.toFixed(2)} M</b>
      </div>
      <div className="mfd">
        <span>BETA</span>
        <b>{fmt(snap.john.speed, 2)} c</b>
      </div>
      <div className="mfd">
        <span>TAU</span>
        <b>{snap.john.tau.toFixed(1)}</b>
      </div>
      <div className="mfd">
        <span>STATE</span>
        <b>{snap.john.status}</b>
      </div>
      <ThrustBars snap={snap} />
      <div className={`annunc ${snap.john.inside || snap.john.ergo ? 'hot' : near ? 'warn' : ''}`}>
        {snap.john.inside ? 'HORIZON' : snap.john.ergo ? 'ERGOSPHERE' : near ? 'NEAR r₊' : 'NAV CLEAR'}
      </div>
    </div>
  )
}

function MaryDash({ snap }: { snap: Snapshot }) {
  const s = useSettings()
  const tide = tidal(Math.max(snap.mary.r, 0.05), s.lamMilli / 1000, s.massSun).radial
  const level = caution(tide, snap.mary.r < snap.geo.rh)
  const z = snap.johnSeenByMary.onePlusZ
  const comms = !isFinite(z) || z > 8
  return (
    <div className="cockpitDash maryDash">
      <div className="mfd">
        <span>RADIUS</span>
        <b>{snap.mary.r.toFixed(2)} M</b>
      </div>
      <div className="mfd">
        <span>TIDES</span>
        <b>{fmt(tide, 2)} g</b>
      </div>
      <div className={`annunc ${snap.mary.r < snap.geo.rh * 1.2 ? 'warn' : ''} ${snap.mary.r < snap.geo.rh ? 'hot' : ''}`}>
        {snap.mary.r < snap.geo.rh ? 'HORIZON CROSSED' : snap.mary.r < snap.geo.rh * 1.35 ? 'HORIZON NEAR' : 'HORIZON FAR'}
      </div>
      <div className={`annunc ${level === 'red' ? 'hot' : level === 'amber' ? 'warn' : ''}`}>
        {level === 'red' ? 'TIDAL RED' : level === 'amber' ? 'TIDAL G-LOAD' : 'G-LOAD NOMINAL'}
      </div>
      <div className={`annunc ${comms ? 'hot' : ''}`}>
        {comms ? 'COMMS LOSS' : `REDSHIFT ${fmt(z, 2)}`}
      </div>
    </div>
  )
}

function Frame({ pane }: { pane: 'john' | 'mary' }) {
  const john = pane === 'john'
  return (
    <svg className="cockpitFrame" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`${pane}-metal`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={john ? '#3a4250' : '#4a3a30'} />
          <stop offset="0.45" stopColor={john ? '#1a1f28' : '#241c18'} />
          <stop offset="1" stopColor={john ? '#0c0f14' : '#120e0c'} />
        </linearGradient>
        <linearGradient id={`${pane}-bevel`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="rgba(255,255,255,0.28)" />
          <stop offset="0.4" stopColor="rgba(255,255,255,0.04)" />
          <stop offset="1" stopColor="rgba(0,0,0,0.45)" />
        </linearGradient>
      </defs>
      <path className="hull" fill={`url(#${pane}-metal)`} d={john
        ? 'M0 0 H100 V16 C76 8 60 6 50 6 C40 6 24 8 0 16 Z'
        : 'M0 0 H100 V13 C74 6 60 4.5 50 4.5 C40 4.5 26 6 0 13 Z'} />
      <path className="hull" fill={`url(#${pane}-metal)`} d={john ? 'M0 0 L16 0 L24 100 L0 100 Z' : 'M0 0 L13 0 L20 100 L0 100 Z'} />
      <path className="hull" fill={`url(#${pane}-metal)`} d={john ? 'M100 0 L84 0 L76 100 L100 100 Z' : 'M100 0 L87 0 L80 100 L100 100 Z'} />
      <path className="coaming" fill={`url(#${pane}-metal)`} d="M0 74 C16 68 34 66 50 66 C66 66 84 68 100 74 V100 H0 Z" />
      <path className="bevel" fill={`url(#${pane}-bevel)`} d={john ? 'M16 0 L18.2 0 L26 100 L23.2 100 Z' : 'M13 0 L14.6 0 L21.4 100 L19.2 100 Z'} />
      <path className="bevel" fill={`url(#${pane}-bevel)`} d={john ? 'M82 0 L84 0 L76.8 100 L74 100 Z' : 'M85.4 0 L87 0 L80.8 100 L78.6 100 Z'} />
      <path className="seam" d={john ? 'M18 15 C34 10 66 10 82 15' : 'M15 12 C34 7 66 7 85 12'} />
      <path className="seam" d="M8 78 H92" />
      {john && <path className="rail" d="M22 4.5 H78" />}
      {!john && <>
        <path className="rib" d="M0 28 H12" />
        <path className="rib" d="M88 28 H100" />
        <path className="rib" d="M0 46 H14" />
        <path className="rib" d="M86 46 H100" />
      </>}
      {[18, 32, 50, 68, 82].map((x) => <circle key={x} className="fastener" cx={x} cy={john ? 9 : 7.5} r="0.55" />)}
      {[22, 40, 60, 78].map((x) => <circle key={`d${x}`} className="fastener" cx={x} cy="72" r="0.45" />)}
    </svg>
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
      <div className="cockpitShade" />
      {pane === 'john' && <div className="hudReticle" />}
      <Frame pane={pane} />
      {pane === 'john' ? <JohnDash snap={snap} /> : <MaryDash snap={snap} />}
    </div>
  )
}

export function CockpitLayer() {
  const s = useSettings()
  const snap = useSnapshot()
  if (!s.cockpit || s.chase || s.hawkingLapse || s.view === 'free' || !snap) return null
  const panes = lab.renderer?.panes() ?? []
  return (
    <div className="cockpitLayer" aria-hidden="true">
      {panes.map((p) => <CockpitPane key={p.pane} pane={p.pane} rect={p} />)}
    </div>
  )
}
