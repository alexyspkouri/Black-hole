import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { lab } from '../lab.ts'
import { fOf, nullSlope } from '../physics/metric.ts'
import { fmt } from '../physics/units.ts'
import { settings, useSnapshot } from '../sim/store.ts'

export const JOHN = '#3987e5'
export const MARY = '#d95926'
export const GREEN = '#199e70'
const INK = '#c9ced8'
const MUTED = '#8790a0'
const GRID = '#1f2530'

export function Legend({ items }: { items: { name: string; color: string; dash?: boolean }[] }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.name}>
          <i style={{ background: i.dash ? `repeating-linear-gradient(90deg, ${i.color} 0 4px, transparent 4px 7px)` : i.color }} />
          {i.name}
        </span>
      ))}
    </div>
  )
}

interface Series {
  name: string
  color: string
  pts: [number, number][]
  dash?: boolean
}
/** Small line chart with crosshair tooltip. */
export function LineChart(p: {
  series: Series[]
  x: [number, number]
  y: [number, number]
  logY?: boolean
  xLabel: string
  yLabel: string
  yTicks: number[]
  xTicks: number[]
  vlines?: { x: number; label: string }[]
  now?: number
  fmtY?: (v: number) => string
}) {
  const W = 300
  const H = 168
  const m = { l: 42, r: 10, t: 20, b: 30 }
  const [hx, setHx] = useState<number | null>(null)
  const sx = (x: number) => m.l + ((x - p.x[0]) / (p.x[1] - p.x[0])) * (W - m.l - m.r)
  const ty = (y: number) => (p.logY ? Math.log10(Math.max(y, 1e-30)) : y)
  const sy = (y: number) => {
    const t = (ty(y) - ty(p.y[0])) / (ty(p.y[1]) - ty(p.y[0]))
    return H - m.b - Math.max(-0.02, Math.min(1.02, t)) * (H - m.t - m.b)
  }
  const f = p.fmtY ?? ((v: number) => fmt(v, 2))
  const at = (s: Series, x: number) => {
    const i = s.pts.findIndex((q) => q[0] >= x)
    if (i <= 0) return s.pts[Math.max(i, 0)][1]
    const [a, b] = [s.pts[i - 1], s.pts[i]]
    return a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1])
  }
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const b = e.currentTarget.getBoundingClientRect()
    const x = p.x[0] + ((((e.clientX - b.left) / b.width) * W - m.l) / (W - m.l - m.r)) * (p.x[1] - p.x[0])
    setHx(x >= p.x[0] && x <= p.x[1] ? x : null)
  }
  return (
    <div className="chart">
      {p.series.length > 1 && <Legend items={p.series} />}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${p.yLabel} against ${p.xLabel}`} onPointerMove={onMove} onPointerLeave={() => setHx(null)}>
        {p.yTicks.map((y) => (
          <g key={y}>
            <line x1={m.l} x2={W - m.r} y1={sy(y)} y2={sy(y)} stroke={GRID} />
            <text x={m.l - 5} y={sy(y) + 3} textAnchor="end">{f(y)}</text>
          </g>
        ))}
        {p.xTicks.map((x) => <text key={x} x={sx(x)} y={H - m.b + 12} textAnchor="middle">{fmt(x, 3)}</text>)}
        <text x={(W + m.l) / 2} y={H - 4} textAnchor="middle">{p.xLabel}</text>
        <text x={4} y={9}>{p.yLabel}</text>
        {p.vlines?.map((v) => (
          <g key={v.label}>
            <line x1={sx(v.x)} x2={sx(v.x)} y1={m.t} y2={H - m.b} stroke={MUTED} strokeDasharray="3 3" />
            <text x={sx(v.x) + 4} y={m.t + 8}>{v.label}</text>
          </g>
        ))}
        {p.series.map((s) => (
          <path key={s.name} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dash ? '5 4' : undefined} strokeLinejoin="round"
            d={s.pts.map((q, i) => `${i ? 'L' : 'M'}${sx(q[0]).toFixed(1)},${sy(q[1]).toFixed(1)}`).join('')} />
        ))}
        {p.now !== undefined && p.now >= p.x[0] && p.now <= p.x[1] && p.series.map((s) => (
          <circle key={s.name} cx={sx(p.now!)} cy={sy(at(s, p.now!))} r={4.5} fill={s.color} stroke="#0b0d12" strokeWidth={2} />
        ))}
        {hx !== null && <line x1={sx(hx)} x2={sx(hx)} y1={m.t} y2={H - m.b} stroke={INK} strokeOpacity={0.6} />}
      </svg>
      {hx !== null && (
        <div className="tip" style={sx(hx) > W / 2 ? { left: 48 } : { right: 12 }}>
          <b>{p.xLabel}: {fmt(hx, 3)}</b>
          {p.series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}: {f(at(s, hx))}</span>)}
        </div>
      )}
    </div>
  )
}

function useCanvas(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, dep: unknown) {
  const ref = useRef<HTMLCanvasElement>(null)
  const fn = useRef(draw)
  fn.current = draw
  useEffect(() => {
    const cv = ref.current!
    const d = Math.min(window.devicePixelRatio || 1, 2)
    if (cv.width !== w * d || cv.height !== h * d) {
      cv.width = w * d
      cv.height = h * d
    }
    const c = cv.getContext('2d')!
    c.setTransform(d, 0, 0, d, 0, 0)
    c.clearRect(0, 0, w, h)
    c.font = '10px system-ui, sans-serif'
    fn.current(c)
  }, [dep, w, h])
  return ref
}

/** Spacetime diagram in Painlevé coordinates: r across, T up. */
export function LightConeMap() {
  const snap = useSnapshot()
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null)
  const W = 300
  const H = 280
  const m = { l: 34, r: 8, t: 8, b: 28 }
  const rMax = lab.sim.rJ + 1
  const span = 42
  const T = snap?.T ?? 0
  const t0 = Math.max(0, T - span * 0.72)
  const X = (r: number) => m.l + (r / rMax) * (W - m.l - m.r)
  const Y = (t: number) => H - m.b - ((t - t0) / span) * (H - m.t - m.b)
  const ref = useCanvas(W, H, (c) => {
    const sim = lab.sim
    c.save()
    c.beginPath()
    c.rect(m.l, m.t, W - m.l - m.r, H - m.t - m.b)
    c.clip()
    c.fillStyle = '#05060a'
    c.fillRect(m.l, m.t, X(sim.rh) - m.l, H)
    c.strokeStyle = GRID
    for (let r = 2; r < rMax; r += 2) line(c, X(r), m.t, X(r), H - m.b)
    const path = (Ts: ArrayLike<number>, rs: ArrayLike<number>, color: string, w: number, until = Infinity) => {
      c.strokeStyle = color
      c.lineWidth = w
      c.beginPath()
      let on = false
      for (let i = 0; i < Ts.length; i++) {
        if (Ts[i] > until) break
        if (Ts[i] < t0 - 1 || Ts[i] > t0 + span + 1) continue
        if (on) c.lineTo(X(rs[i]), Y(Ts[i]))
        else c.moveTo(X(rs[i]), Y(Ts[i]))
        on = true
      }
      c.stroke()
    }
    c.globalAlpha = 0.75
    if (settings.get().experiment === 'clocks') for (const p of sim.pulses) if (p.T0 <= T) path(p.T, p.r, p.from === 'john' ? JOHN : MARY, 1, T)
    c.globalAlpha = 1
    // light cones
    c.lineWidth = 1.2
    for (const [i, r] of [1, 2, 4.5, 8, 12].entries()) {
      if (r > rMax) continue
      const tc = t0 + (i % 2 ? 5 : 1.5)
      const s = 2
      const a = nullSlope(r, 1, sim.geo) * s
      const b = nullSlope(r, -1, sim.geo) * s
      c.fillStyle = 'rgba(232,193,90,.22)'
      c.strokeStyle = '#e8c15a'
      c.beginPath()
      c.moveTo(X(r + a), Y(tc + s))
      c.lineTo(X(r), Y(tc))
      c.lineTo(X(Math.max(r + b, -1)), Y(tc + s))
      c.fill()
      c.stroke()
    }
    c.lineWidth = 2
    c.strokeStyle = JOHN
    line(c, X(sim.rJ), Y(t0), X(sim.rJ), Y(T))
    const st = sim.path ? sim.Tdrop : T
    if (sim.maryPresent) {
      c.strokeStyle = MARY
      line(c, X(sim.r0), Y(t0), X(sim.r0), Y(st))
      if (sim.path) path(sim.path.T, sim.path.r, MARY, 2, T)
    }
    if (sim.missile) path(sim.missile.T, sim.missile.r, GREEN, 2, T)
    c.setLineDash([4, 3])
    c.strokeStyle = INK
    c.lineWidth = 1
    line(c, X(sim.rh), m.t, X(sim.rh), H - m.b)
    c.setLineDash([])
    c.strokeStyle = 'rgba(201,206,216,.3)'
    line(c, m.l, Y(T), W, Y(T))
    c.restore()
    c.fillStyle = MUTED
    c.textAlign = 'center'
    for (let r = 0; r < rMax; r += 4) c.fillText(String(r), X(r), H - m.b + 12)
    c.fillText('radius r (M)', (W + m.l) / 2, H - 4)
    c.fillStyle = INK
    c.textAlign = 'left'
    c.fillText('horizon', X(sim.rh) + 4, m.t + 10)
    c.fillStyle = MUTED
    c.textAlign = 'right'
    for (let t = Math.ceil(t0 / 10) * 10; t < t0 + span; t += 10) c.fillText(String(t), m.l - 4, Y(t) + 3)
    c.save()
    c.translate(9, H / 2)
    c.rotate(-Math.PI / 2)
    c.textAlign = 'center'
    c.fillText('time T (M)', 0, 0)
    c.restore()
  }, snap)
  const hr = hover && ((hover.x * W - m.l) / (W - m.l - m.r)) * rMax
  const v = hr && hr > 0.05 ? nullSlope(hr, 1, lab.sim.geo) : null
  return (
    <div className="chart">
      <Legend items={[{ name: 'John', color: JOHN }, { name: 'Mary', color: MARY }, ...(lab.sim.missile ? [{ name: 'Missile', color: GREEN }] : []), { name: 'Light cones', color: '#e8c15a' }]} />
      <canvas ref={ref} style={{ aspectRatio: `${W}/${H}` }} role="img" aria-label="Spacetime diagram with worldlines, light pulses and light cones"
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect()
          setHover({ x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height })
        }}
        onPointerLeave={() => setHover(null)} />
      {hr !== null && v !== null && hr < rMax && (
        <div className="tip" style={hover!.x > 0.5 ? { left: 48 } : { right: 12 }}>
          <b>r = {fmt(hr, 3)} M</b>
          <span>Outward light: dr/dT = {v.toFixed(2)}</span>
          <span>Inward light: dr/dT = {nullSlope(hr, -1, lab.sim.geo).toFixed(2)}</span>
          <span>f(r) = {fOf(hr, lab.sim.geo).toFixed(2)}</span>
        </div>
      )}
    </div>
  )
}
function line(c: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
  c.beginPath()
  c.moveTo(x0, y0)
  c.lineTo(x1, y1)
  c.stroke()
}

/** Schematic boundary energy density on the CFT sphere (azimuthal projection). */
export function BoundaryMap() {
  const snap = useSnapshot()
  const W = 300
  const H = 190
  const ref = useCanvas(W, H, (c) => {
    if (!snap) return
    const depth = Math.max(0, 1 - snap.mary.r / lab.sim.r0)
    const sig = 0.16 + 1.5 * depth ** 1.6
    const thermal = Math.min(1, Math.max(0, (snap.geo.rh + 1.5 - snap.mary.r) / 2.5))
    const R = 84
    const cx = W / 2
    const cy = H / 2
    const cell = 4
    for (let y = -R; y < R; y += cell)
      for (let x = -R; x < R; x += cell) {
        const rr = Math.hypot(x + cell / 2, y + cell / 2) / R
        if (rr > 1) continue
        const th = rr * Math.PI
        const local = Math.exp((-th * th) / (2 * sig * sig)) / (1 + 2.2 * sig)
        const wob = 0.5 + 0.5 * Math.sin(x * 0.31 + snap.T * 1.7) * Math.sin(y * 0.27 - snap.T * 1.3)
        const v = Math.min(1, local * (1 - 0.6 * thermal) + thermal * (0.3 + 0.12 * wob))
        // sequential single-hue ramp, dark → light blue
        c.fillStyle = `rgb(${Math.round(12 + 170 * v * v)},${Math.round(22 + 190 * v)},${Math.round(42 + 205 * Math.sqrt(v))})`
        c.fillRect(cx + x, cy + y, cell - 0.5, cell - 0.5)
      }
    c.strokeStyle = MUTED
    c.beginPath()
    c.arc(cx, cy, R + 2, 0, 7)
    c.stroke()
    c.fillStyle = INK
    c.fillText(thermal > 0.95 ? 'thermalised' : thermal > 0 ? 'scrambling' : 'localised', 8, 14)
    c.fillStyle = MUTED
    c.fillText('energy', W - 44, 14)
    for (let i = 0; i < 40; i++) {
      const v = i / 39
      c.fillStyle = `rgb(${Math.round(12 + 170 * v * v)},${Math.round(22 + 190 * v)},${Math.round(42 + 205 * Math.sqrt(v))})`
      c.fillRect(W - 24, 80 - i * 1.4 + 0, 8, 1.6)
    }
    c.fillStyle = MUTED
    c.fillText('high', W - 26, 20 + 0)
    c.fillText('low', W - 24, 94)
  }, snap)
  return <div className="chart"><canvas ref={ref} style={{ aspectRatio: `${W}/${H}` }} role="img" aria-label="Boundary energy density map" /></div>
}
