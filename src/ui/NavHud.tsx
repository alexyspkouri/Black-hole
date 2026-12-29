import { useEffect, useRef, useState } from 'react'
import { useTouchLayout } from './touchFlight.ts'
import { lab } from '../lab.ts'
import { add, dot, len, norm, scale, type Vec3 } from '../physics/metric.ts'
import { C, fmt } from '../physics/units.ts'
import { useSettings, useSnapshot } from '../sim/store.ts'
import type { SasMode } from '../sim/attitude.ts'
import { TARGETS } from '../sim/bodies.ts'
import { net } from '../net/client.ts'

const MARKS: { id: SasMode; label: string; color: string }[] = [
  { id: 'prograde', label: 'PG', color: '#f5d76e' },
  { id: 'retrograde', label: 'RG', color: '#f5d76e' },
  { id: 'radialOut', label: 'OUT', color: '#7ad0ff' },
  { id: 'radialIn', label: 'IN', color: '#7ad0ff' },
  { id: 'target', label: 'TGT', color: '#ff8d8d' },
  { id: 'intercept', label: 'INT', color: '#7dffb0' },
]

function project(dir: Vec3, fwd: Vec3, right: Vec3, up: Vec3) {
  const z = dot(dir, fwd)
  if (z < 0.05) return null
  return { x: dot(dir, right) / z, y: dot(dir, up) / z }
}

export function NavHud() {
  const s = useSettings()
  const snap = useSnapshot()
  const ball = useRef<HTMLCanvasElement>(null)
  const hits = useRef<{ id: SasMode; x: number; y: number }[]>([])
  const phone = useTouchLayout()
  const [wide, setWide] = useState(false)
  useEffect(() => {
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const cv = ball.current
      const sim = lab.sim
      if (!cv || !sim.canPilot) return
      const ctx = cv.getContext('2d')
      if (!ctx) return
      const w = cv.width
      const h = cv.height
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = '#0b1220'
      ctx.beginPath()
      ctx.arc(w / 2, h / 2, w * 0.46, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = '#8aa0b8'
      ctx.stroke()
      const att = sim.attitude
      const up = att.up
      const right = norm([
        att.forward[1] * att.up[2] - att.forward[2] * att.up[1],
        att.forward[2] * att.up[0] - att.forward[0] * att.up[2],
        att.forward[0] * att.up[1] - att.forward[1] * att.up[0],
      ])
      const vel: Vec3 = [sim.ship.u[1], sim.ship.u[2], sim.ship.u[3]]
      const dirs: Record<string, Vec3 | null> = {
        prograde: len(vel) > 1e-5 ? norm(vel) : null,
        retrograde: len(vel) > 1e-5 ? scale(norm(vel), -1) : null,
        radialOut: norm(sim.johnPos),
        radialIn: scale(norm(sim.johnPos), -1),
        target: norm(add(sim.targetWorld(), sim.johnPos, -1)),
        intercept: sim.intercept?.burnDir ?? null,
      }
      hits.current = []
      const bh = scale(norm(sim.johnPos), -1)
      const rNow = Math.max(sim.rJ, sim.rh * 1.001)
      const f = Math.max(1 - 2 / rNow, 1e-4)
      const sinA = Math.min(1, (Math.sqrt(27) / rNow) * Math.sqrt(f))
      const alpha = Math.max(Math.asin(sinA), 0.16)
      const warn = Math.max(0, Math.min(1, (3.35 - rNow) / Math.max(3.35 - sim.rh, 0.2)))
      const ballR = w * 0.46
      const img = ctx.getImageData(0, 0, w, h)
      const px = img.data
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const dx = x + 0.5 - w / 2
          const dy = y + 0.5 - h / 2
          if (dx * dx + dy * dy > ballR * ballR) continue
          const sx = dx / (w * 0.38)
          const sy = -dy / (h * 0.38)
          const dir = norm(add(add(att.forward, right, sx), att.up, sy))
          const ang = Math.acos(Math.max(-1, Math.min(1, dot(dir, bh))))
          if (ang > alpha) continue
          const i = (y * w + x) * 4
          const rim = ang > alpha - 0.045
          if (rim) {
            px[i] = 255
            px[i + 1] = Math.round(168 - 80 * warn)
            px[i + 2] = Math.round(64 - 28 * warn)
          } else {
            px[i] = 0
            px[i + 1] = 0
            px[i + 2] = 0
          }
          px[i + 3] = 255
        }
      }
      ctx.putImageData(img, 0, 0)
      const bhZ = dot(bh, att.forward)
      let bhX = w / 2
      let bhY = h / 2
      if (bhZ >= 0.05) {
        const p = project(bh, att.forward, right, att.up)!
        bhX = w / 2 + p.x * w * 0.38
        bhY = h / 2 - p.y * h * 0.38
      } else {
        const rx = dot(bh, right)
        const ry = dot(bh, up)
        const n = Math.hypot(rx, ry) || 1
        bhX = w / 2 + (rx / n) * w * 0.38
        bhY = h / 2 - (ry / n) * h * 0.38
      }
      ctx.beginPath()
      ctx.arc(bhX, bhY, 7, 0, Math.PI * 2)
      ctx.fillStyle = '#000'
      ctx.fill()
      ctx.lineWidth = 2.5
      ctx.strokeStyle = warn > 0.45 ? '#ff5a32' : '#ffb347'
      ctx.stroke()
      ctx.fillStyle = '#ffe7b0'
      ctx.font = 'bold 9px sans-serif'
      ctx.fillText('BH', Math.min(w - 18, bhX + 9), bhY + 3)
      for (const m of MARKS) {
        const d = dirs[m.id]
        if (!d) continue
        const p = project(d, att.forward, right, att.up)
        if (!p) continue
        const x = w / 2 + p.x * w * 0.38
        const y = h / 2 - p.y * h * 0.38
        hits.current.push({ id: m.id, x: x / w, y: y / h })
        ctx.fillStyle = m.color
        ctx.beginPath()
        ctx.arc(x, y, 5, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#e7eaf0'
        ctx.font = '10px sans-serif'
        ctx.fillText(m.label, x + 7, y + 3)
      }
      ctx.strokeStyle = '#d7e4f5'
      ctx.beginPath()
      ctx.moveTo(w / 2 - 8, h / 2)
      ctx.lineTo(w / 2 + 8, h / 2)
      ctx.moveTo(w / 2, h / 2 - 8)
      ctx.lineTo(w / 2, h / 2 + 8)
      ctx.stroke()
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  if (!snap || !lab.sim.canPilot || s.view === 'mary' || s.hawkingLapse) return null
  const read = lab.sim.targetReadout()
  const rangeLabel = read.meters < 1000 ? `${fmt(read.meters, 3)} m` : read.meters < 1e7 ? `${fmt(read.meters / 1000, 3)} km` : `${fmt(read.meters / read.rs, 3)} r_s`
  const closeMs = read.closing * C
  const surface = lab.sim.surfaceReadout()
  void snap
  return (
    <div className={`navHud ${phone ? 'phoneNav' : ''} ${wide ? 'wideNav' : ''}`}>
      {!phone && <label className="targetPick">Target
        <select value={lab.sim.targetId} onChange={(e) => lab.sim.setTarget(e.target.value)}>
          {TARGETS.filter((t) => !(s.multiplayer && t.id === 'mary')).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          {net.roster.map((peer) => <option key={peer.id} value={`peer:${peer.id}`}>{peer.callsign}</option>)}
        </select>
      </label>}
      <canvas ref={ball} className="navball" width={148} height={148} aria-label="Navball"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          const x = (e.clientX - box.left) / box.width
          const y = (e.clientY - box.top) / box.height
          let best: SasMode | null = null
          let bestD = 0.12
          for (const h of hits.current) {
            const d = Math.hypot(h.x - x, h.y - y)
            if (d < bestD) { bestD = d; best = h.id }
          }
          if (best) lab.sim.setSas(best)
          if (phone) setWide((v) => !v)
        }} />
      <div className="sasRow">
        {MARKS.map((m) => (
          <button key={m.id} aria-pressed={lab.sim.sas === m.id} onClick={() => lab.sim.setSas(m.id)}>{m.label}</button>
        ))}
        {phone && <button aria-pressed={lab.sim.sas === 'radialIn'} onClick={() => lab.sim.setSas('radialIn')}>BH</button>}
        <button aria-pressed={lab.sim.sas === 'free'} onClick={() => lab.sim.setSas('free')}>Free</button>
      </div>
      {surface && (!phone || wide) && (
        <div className="targetRead surfaceRead">
          <span>{surface.landed ? 'LANDED' : 'Surface'} · {surface.name}</span>
          <span>AGL {surface.aglM < 1000 ? `${fmt(surface.aglM, 3)} m` : `${fmt(surface.aglM / 1000, 3)} km`}</span>
          <span>vertical {fmt(surface.verticalMs, 3)} m/s</span>
          <span>horizontal {fmt(surface.horizontalMs, 3)} m/s</span>
          <span>gravity {fmt(surface.g, 3)} m/s²</span>
          <span>surface clock {fmt(surface.clock, 3)} × distant</span>
          <button aria-pressed={lab.sim.legsWanted || surface.legs > 0.5} onClick={() => lab.sim.setLegs(!lab.sim.legsWanted)}>
            {surface.legs > 0.5 ? 'Legs down' : 'Landing legs'}
          </button>
        </div>
      )}
      {(!phone || wide) && <div className="targetRead">
        <span>Target {read.name}</span>
        <b>{rangeLabel}</b>
        <span>{fmt(read.meters / read.rs, 4)} r_s</span>
        {lab.sim.intercept && <>
          <span>INT Δv {fmt(lab.sim.intercept.dvMs, 3)} m/s</span>
          <span>{lab.sim.intercept.burnTime > lab.sim.intercept.tofSeconds ? `impulse · ${fmt(lab.sim.intercept.burnTime, 3)} s` : `burn ${fmt(lab.sim.intercept.burnTime, 3)} s`}</span>
          <span>intercept {fmt(lab.sim.intercept.tofSeconds, 3)} s</span>
          <span>closest {lab.sim.intercept.closestM < 1000 ? `${fmt(lab.sim.intercept.closestM, 3)} m` : `${fmt(lab.sim.intercept.closestM / 1000, 3)} km`}</span>
          <button onClick={() => { lab.sim.setSas('intercept'); lab.sim.applyInterceptBurn() }}>Intercept burn</button>
        </>}
        <span>closing {fmt(closeMs, 3)} m/s</span>
        <span className="wideOnly">speed {fmt(read.speed * C, 3)} m/s</span>
        <span className="wideOnly">target clock / yours {fmt(read.clock, 3)}</span>
        <button onClick={() => lab.sim.quickApproach()}>Quick approach</button>
        {!s.multiplayer && <button onClick={() => {
          lab.sim.placeFormation()
          lab.sim.setTarget('mary')
          const look = lab.renderer?.look.john
          if (look) { look.yaw = 0; look.pitch = 0 }
        }}>Formation</button>}
      </div>}
    </div>
  )
}
