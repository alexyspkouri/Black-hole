import { useEffect, useRef, useState } from 'react'
import { applyUrl, lab } from '../lab.ts'
import { net } from '../net/client.ts'
import { LabRenderer, type Pane } from '../render/Renderer.ts'
import { settings, snapshot, useSettings, useSnapshot } from '../sim/store.ts'
import { CockpitLayer } from './Cockpit.tsx'
import { HullCam } from './HullCam.tsx'
import { NavHud } from './NavHud.tsx'
import { TrajectoryLayer } from './TrajectoryLayer.tsx'
import { flightInput } from './flightInput.ts'
import { phoneLayout } from './touchFlight.ts'

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))

export function Viewport() {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const el = box.current!
    const cv = canvas.current!
    let r: LabRenderer
    try {
      r = new LabRenderer(cv, lab.sim)
    } catch (e) {
      setError(`WebGL2 could not start: ${(e as Error).message}`)
      return
    }
    lab.renderer = r
    applyUrl()
    ;(window as unknown as { __lab: unknown }).__lab = { lab, settings }
    const ro = new ResizeObserver(() => r.resize(el.clientWidth, el.clientHeight))
    ro.observe(el)
    r.resize(el.clientWidth, el.clientHeight)

    let raf = 0
    let last = performance.now()
    let lastSnap = 0
    const pool: HTMLDivElement[] = []
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const dt = (now - last) / 1000
      last = now
      lab.sim.step(Math.min(dt, 0.1))
      net.frame()
      r.render(dt)
      const sNow = settings.get()
      if (sNow.cockpit && !sNow.chase && sNow.view !== 'free') {
        r.look.john.yaw = 0
        r.look.john.pitch = 0
        el.querySelectorAll<HTMLElement>('.cockpit').forEach((node) => {
          const pane = node.classList.contains('mary') ? 'mary' : 'john'
          const look = r.look[pane]
          node.style.setProperty('--yaw', look.yaw.toFixed(3))
          node.style.setProperty('--pitch', look.pitch.toFixed(3))
        })
      }
      const ms = r.markers()
      ms.forEach((m, i) => {
        let d = pool[i]
        if (!d) {
          d = document.createElement('div')
          d.className = 'marker'
          d.append(document.createElement('i'), document.createElement('span'))
          labels.current!.append(d)
          pool[i] = d
        }
        d.style.display = ''
        d.className = m.bracket ? 'marker bracket' : 'marker'
        d.style.transform = `translate(${m.x.toFixed(1)}px, ${m.y.toFixed(1)}px)`
        ;(d.firstChild as HTMLElement).style.borderColor = m.color
        if (d.lastChild!.textContent !== m.label) d.lastChild!.textContent = m.label
      })
      for (let i = ms.length; i < pool.length; i++) pool[i].style.display = 'none'
      if (now - lastSnap > 110) {
        lastSnap = now
        snapshot.set({ s: lab.sim.snapshot(r.scale, r.fps) })
      }
    }
    let disposed = false
    void r.prepare().catch(() => undefined).then(() => {
      if (disposed) return
      const waitSky = () => {
        if (disposed) return
        if (!r.skyReady) {
          requestAnimationFrame(waitSky)
          return
        }
        setReady(true)
        last = performance.now()
        raf = requestAnimationFrame(frame)
      }
      waitSky()
    })
    const lost = (e: Event) => {
      e.preventDefault()
      setError('The graphics context was lost. Reload the page to continue.')
    }
    cv.addEventListener('webglcontextlost', lost)

    // --- gestures: one finger looks / orbits, two fingers (or wheel) zoom ---
    const pts = new Map<number, { x: number; y: number }>()
    let pane: Pane = 'free'
    let pinch = 0
    const paneAt = (x: number, y: number) =>
      r.panes().find((p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h)?.pane ?? r.panes()[0].pane
    const local = (e: PointerEvent | WheelEvent) => {
      const b = cv.getBoundingClientRect()
      return { x: e.clientX - b.left, y: e.clientY - b.top }
    }
    const zoom = (p: Pane, k: number) => {
      const l = r.look
      if (p === 'free') l.free.dist *= k
      else l[p].fov = clamp(l[p].fov * k, 0.2, 120)
    }
    const desktopSteer = () => !phoneLayout() && !flightInput.cursorFree && pane === 'john' && lab.sim.canPilot
    const down = (e: PointerEvent) => {
      const q = local(e)
      if (pts.size === 0) pane = paneAt(q.x, q.y)
      pts.set(e.pointerId, q)
      cv.setPointerCapture(e.pointerId)
      pinch = 0
      if (desktopSteer() && e.pointerType !== 'touch') {
        if (e.button === 0) flightInput.mouseBurn = true
        if (e.button === 2) flightInput.mouseBrake = true
        if (!document.pointerLockElement) cv.requestPointerLock()
      }
    }
    const move = (e: PointerEvent) => {
      const prev = pts.get(e.pointerId)
      if (!prev) {
        if (!phoneLayout() && !flightInput.cursorFree && e.pointerType === 'mouse' && lab.sim.canPilot) {
          const q = local(e)
          const span = Math.max(cv.clientWidth, cv.clientHeight) * 0.28
          if (document.pointerLockElement === cv) {
            flightInput.stickX = clamp(flightInput.stickX + e.movementX / span, -1, 1)
            flightInput.stickY = clamp(flightInput.stickY + e.movementY / span, -1, 1)
          } else {
            flightInput.stickX = clamp((q.x - cv.clientWidth / 2) / span, -1, 1)
            flightInput.stickY = clamp((q.y - cv.clientHeight / 2) / span, -1, 1)
          }
          if (Math.hypot(flightInput.stickX, flightInput.stickY) < 0.12) {
            flightInput.stickX = 0
            flightInput.stickY = 0
          }
        }
        return
      }
      const q = local(e)
      pts.set(e.pointerId, q)
      if (pts.size === 1) {
        const dx = q.x - prev.x
        const dy = q.y - prev.y
        if (pane === 'free') {
          const f = r.look.free
          f.az += dx * 0.005
          f.el = clamp(f.el + dy * 0.005, -1.5, 1.5)
        } else {
          const l = r.look[pane]
          const k = (Math.min(l.fov, 90) * Math.PI) / 180 / cv.clientHeight
          const s = settings.get()
          const steerHull = pane === 'john' && lab.sim.canPilot && !s.hawkingLapse
          if (desktopSteer() && e.pointerType === 'mouse') {
            const span = Math.max(cv.clientWidth, cv.clientHeight) * 0.28
            if (document.pointerLockElement === cv) {
              flightInput.stickX = clamp(flightInput.stickX + e.movementX / span, -1, 1)
              flightInput.stickY = clamp(flightInput.stickY + e.movementY / span, -1, 1)
            } else {
              flightInput.stickX = clamp((q.x - cv.clientWidth / 2) / span, -1, 1)
              flightInput.stickY = clamp((q.y - cv.clientHeight / 2) / span, -1, 1)
            }
            const mag = Math.hypot(flightInput.stickX, flightInput.stickY)
            if (mag < 0.12) { flightInput.stickX = 0; flightInput.stickY = 0 }
            l.yaw = 0
            l.pitch = 0
          } else if (steerHull) {
            // Drag turns the hull. The cockpit and chase camera stay locked to the nose.
            lab.sim.steer(-dx * k, dy * k)
            l.yaw = 0
            l.pitch = 0
          } else {
            l.yaw -= dx * k
            l.pitch = clamp(l.pitch + dy * k, -1.55, 1.55)
          }
        }
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()]
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        if (pinch > 0 && d > 0) zoom(pane, pinch / d)
        pinch = d
      }
    }
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId)
      pinch = 0
      if (e.button === 0) flightInput.mouseBurn = false
      if (e.button === 2) flightInput.mouseBrake = false
    }
    const menu = (e: Event) => e.preventDefault()
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const q = local(e)
      zoom(paneAt(q.x, q.y), Math.exp(clamp(e.deltaY, -120, 120) * 0.0012))
    }
    cv.addEventListener('pointerdown', down)
    cv.addEventListener('pointermove', move)
    cv.addEventListener('pointerup', up)
    cv.addEventListener('pointercancel', up)
    cv.addEventListener('contextmenu', menu)
    cv.addEventListener('wheel', wheel, { passive: false })
    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      ro.disconnect()
      r.dispose()
      lab.renderer = null
    }
  }, [])

  return (
    <div className="viewport" ref={box}>
      <canvas ref={canvas} aria-label="Ray-traced view of the black hole" />
      <div className="markers" ref={labels} />
      {ready && <TrajectoryLayer />}
      {ready && <CockpitLayer />}
      {ready && <HullCam />}
      {ready && <NavHud />}
      {ready && <PaneOverlays />}
      {!ready && !error && <div className="fatal loading"><b>Loading the sky</b><span>Compiling the ray tracer and loading the star map.</span><i className="loadBar" /></div>}
      {error && <div className="fatal">{error}</div>}
    </div>
  )
}

function PaneOverlays() {
  const s = useSettings()
  const snap = useSnapshot()
  if (!snap) return null
  const showMary = (s.view === 'mary' || s.view === 'split') && !s.hawkingLapse
  const st = snap.mary.status
  const end =
    st === 'singularity' ? ['Singularity reached', 'Mary’s worldline ends here. No signal, no rocket and no choice of direction avoids it.']
    : st === 'surface' ? s.horizon === 'firewall'
        ? ['Incinerated at the firewall', 'Hypothesis: the horizon is a curtain of high-energy quanta.']
        : ['Absorbed by the fuzzball', 'Hypothesis: there is no interior, only string microstates.']
    : null
  return (
    <>
      {s.view === 'split' && (
        <div className="paneNames">
          <span>John, hovering at r = {snap.rJohn} M</span>
          <span>Mary, {st === 'hovering' ? 'waiting' : 'free fall'}</span>
        </div>
      )}
      {showMary && end && (
        <div className={`ending ${s.view === 'split' ? 'half' : ''}`}>
          <b>{end[0]}</b>
          <p>{end[1]}</p>
        </div>
      )}
      {showMary && st === 'inside' && <div className={`crossing ${s.view === 'split' ? 'half' : ''}`}>Inside the horizon</div>}
    </>
  )
}
