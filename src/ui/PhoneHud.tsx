import { useEffect, useState, type PointerEvent } from 'react'
import { lab, setView } from '../lab.ts'
import { fmt } from '../physics/units.ts'
import { TARGETS } from '../sim/bodies.ts'
import { settings, useSettings, useSnapshot, type ViewMode } from '../sim/store.ts'
import { net } from '../net/client.ts'
import { BandBar, FlightBar, MassBar, Transport } from './App.tsx'
import { ModeBar } from './Lobby.tsx'
import { layoutPref, setLayoutPref, touchFlight, type LayoutPref } from './touchFlight.ts'

function hold(down: () => void, up: () => void) {
  return {
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      down()
    },
    onPointerUp: up,
    onPointerCancel: up,
  }
}

export function LayoutPicker() {
  const [pref, setPref] = useState<LayoutPref>(() => layoutPref())
  useEffect(() => {
    const sync = () => setPref(layoutPref())
    addEventListener('ehl-layout', sync)
    return () => removeEventListener('ehl-layout', sync)
  }, [])
  return (
    <div className="seg" role="group" aria-label="Layout">
      {(['auto', 'touch', 'desktop'] as const).map((v) => (
        <button key={v} aria-pressed={pref === v} onClick={() => { setLayoutPref(v); setPref(v) }}>
          {v === 'auto' ? 'Auto' : v === 'touch' ? 'Touch' : 'Desktop'}
        </button>
      ))}
    </div>
  )
}

export function PhoneHud({ sheet, onSheet }: { sheet: boolean; onSheet: (open: boolean) => void }) {
  const s = useSettings()
  const snap = useSnapshot()
  const [tip, setTip] = useState(() => localStorage.getItem('ehl-phone-tip') !== '1')
  const [telem, setTelem] = useState(false)
  const target = TARGETS.find((t) => t.id === lab.sim.targetId)?.label ?? lab.sim.targetId
  const mode = s.view === 'john' ? (s.chase ? 'Chase' : 'Cockpit') : s.view === 'mary' ? 'Mary' : s.view === 'split' ? 'Split' : 'Free'
  return (
    <>
      <header className="phoneTop">
        <span>{mode}</span>
        <label>
          <span className="sr">Target</span>
          <select value={lab.sim.targetId} onChange={(e) => lab.sim.setTarget(e.target.value)} aria-label="Target">
            {TARGETS.filter((t) => !(s.multiplayer && t.id === 'mary')).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            {net.roster.map((peer) => <option key={peer.id} value={`peer:${peer.id}`}>{peer.callsign}</option>)}
          </select>
        </label>
        <button className="gear" aria-label="Settings" aria-expanded={sheet} onClick={() => onSheet(!sheet)}>⚙</button>
      </header>
      {tip && (
        <div className="phoneTip">
          <span>Drag to steer. Hold Main to burn. The gear opens mass, view, and experiments.</span>
          <button onClick={() => { localStorage.setItem('ehl-phone-tip', '1'); setTip(false) }}>Got it</button>
        </div>
      )}
      {snap && lab.sim.canPilot && s.view !== 'mary' && !s.hawkingLapse && <PhonePad />}
      {snap && (
        <button className="telemStrip" aria-expanded={telem} onClick={() => setTelem(!telem)}>
          <span>r {snap.john.r.toFixed(2)} M</span>
          <span>v {fmt(snap.john.speed, 2)} c</span>
          <span>{fmt(snap.john.gForce, 2)} g</span>
          <span>ω {fmt(snap.john.omega, 2)}</span>
          {telem && <>
            <span>John {snap.john.status} · τ {snap.john.tau.toFixed(1)} M</span>
            {lab.sim.maryPresent && <span>Mary r {snap.mary.r.toFixed(2)} M · {snap.mary.status}</span>}
          </>}
        </button>
      )}
      <span hidden>{target}</span>
    </>
  )
}

function PhonePad() {
  const s = useSettings()
  const [throttle, setThrottle] = useState(touchFlight.throttle)
  useEffect(() => () => {
    touchFlight.burn = 0
    touchFlight.trans = [0, 0, 0]
    touchFlight.roll = 0
  }, [])
  const rcs = (x: number, y: number, z: number) => hold(
    () => { touchFlight.trans = [x, y, z] },
    () => { touchFlight.trans = [0, 0, 0] },
  )
  const roll = (v: number) => hold(
    () => { touchFlight.roll = v },
    () => { touchFlight.roll = 0 },
  )
  return (
    <div className="phonePad">
      <div className="rcsPad" aria-label="RCS translation">
        <button className="rcsUp" {...rcs(0, 1, 0)}>Up</button>
        <button className="rcsLeft" {...rcs(-1, 0, 0)}>Left</button>
        <button className="rcsRight" {...rcs(1, 0, 0)}>Right</button>
        <button className="rcsDown" {...rcs(0, -1, 0)}>Down</button>
        <button className="rcsFore" {...rcs(0, 0, 1)}>Fore</button>
        <button className="rcsAft" {...rcs(0, 0, -1)}>Aft</button>
        <button className="rollL" {...roll(-1)}>Roll−</button>
        <button className="rollR" {...roll(1)}>Roll+</button>
      </div>
      <div className="burnPad">
        <button className="mainBurn" {...hold(() => { touchFlight.burn = 1 }, () => { touchFlight.burn = 0 })}>Main</button>
        <label className="throttle">Throttle
          <input type="range" min={0.15} max={1} step={0.05} value={throttle} onChange={(e) => {
            const v = Number(e.target.value)
            setThrottle(v)
            touchFlight.throttle = v
          }} />
        </label>
        <div className="seg">
          <button aria-pressed={s.hoverAssist} onClick={() => settings.set({ hoverAssist: true })}>Hover</button>
          <button aria-pressed={!s.hoverAssist} onClick={() => settings.set({ hoverAssist: false })}>Coast</button>
        </div>
      </div>
    </div>
  )
}

export function PhoneSheet({ onClose, tab, setTab }: { onClose: () => void; tab: 'lab' | 'frontier' | 'view'; setTab: (tab: 'lab' | 'frontier' | 'view') => void }) {
  const s = useSettings()
  void tab
  void setTab
  return (
    <div className="phoneSheet" role="dialog" aria-label="Settings">
      <div className="phoneSheetBar">
        <b>Settings</b>
        <button onClick={onClose}>Close</button>
      </div>
      <ModeBar />
      <MassBar />
      <BandBar />
      <div className="seg" role="group" aria-label="Observer">
        {([
          ['john', 'John'],
          ['mary', 'Mary'],
          ['split', 'Split'],
          ['free', 'Free orbit'],
        ] as [ViewMode, string][]).map(([v, label]) => (
          <button key={v} aria-pressed={s.view === v} onClick={() => setView(v)}>{label}</button>
        ))}
      </div>
      <FlightBar />
      <Transport />
      <div className="layoutPick">
        <span>Layout</span>
        <LayoutPicker />
      </div>
      <p className="note">Main burns along the nose. Drag the view to steer. SAS holds a navball marker.</p>
    </div>
  )
}
