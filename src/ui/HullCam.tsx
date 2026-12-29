import { useEffect, useRef } from 'react'
import { lab } from '../lab.ts'
import { settings, useSettings } from '../sim/store.ts'

const ORDER = ['off', 'aft', 'port', 'starboard'] as const

export function HullCam() {
  const s = useSettings()
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let raf = 0
    let last = 0
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (now - last < 180) return
      last = now
      const cv = canvas.current
      if (lab.renderer) lab.renderer.hullCanvas = cv
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  if (!s.cockpit || s.chase || s.view !== 'john' || s.hawkingLapse || !lab.sim.canPilot) return null
  const next = () => {
    const i = ORDER.indexOf(s.hullCam)
    settings.set({ hullCam: ORDER[(i + 1) % ORDER.length] })
  }
  return (
    <div className="hullCam">
      <button onClick={next}>{s.hullCam === 'off' ? 'Hull cam' : s.hullCam === 'aft' ? 'Aft cam' : s.hullCam === 'port' ? 'Port cam' : 'Starboard cam'}</button>
      {s.hullCam !== 'off' && <canvas ref={canvas} width={280} height={158} aria-label="Hull camera" />}
    </div>
  )
}
