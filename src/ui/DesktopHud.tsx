import { useEffect, useState } from 'react'
import { lab } from '../lab.ts'
import { ACTIONS, keyLabel, loadControls } from './bindings.ts'
import { flightInput } from './flightInput.ts'
import { useTouchLayout } from './touchFlight.ts'

export function DesktopHud() {
  const phone = useTouchLayout()
  const [, setTick] = useState(0)
  useEffect(() => {
    const sync = () => setTick((n) => n + 1)
    addEventListener('ehl-flight', sync)
    const id = window.setInterval(sync, 200)
    if (!phone && localStorage.getItem('ehl-guide-seen') !== '1') {
      flightInput.guide = true
      localStorage.setItem('ehl-guide-seen', '1')
      window.setTimeout(() => { flightInput.guide = false; sync() }, 6000)
    }
    return () => {
      removeEventListener('ehl-flight', sync)
      clearInterval(id)
    }
  }, [phone])
  if (phone) return null
  const binds = loadControls().binds
  return (
    <>
      {!flightInput.cursorFree && (
        <div className="steerReticle" style={{ transform: `translate(${flightInput.stickX * 90}px, ${flightInput.stickY * 90}px)` }} aria-hidden="true">
          <i />
        </div>
      )}
      <div className="deskFlags">
        {flightInput.pad && <span>Controller</span>}
        {lab.sim.fineControl && <span>Fine</span>}
        {flightInput.cursorFree && <span>Cursor free</span>}
        {!flightInput.cursorFree && <span>Throttle {Math.round(flightInput.throttle * 100)}%</span>}
      </div>
      {flightInput.guide && (
        <div className="keyGuide" role="dialog" aria-label="Key guide">
          <b>Flight keys</b>
          {ACTIONS.map((a) => <span key={a.id}>{a.label}<b>{keyLabel(binds[a.id])}</b></span>)}
          <span>Mouse<b>steer, left burn, right brake</b></span>
        </div>
      )}
    </>
  )
}
