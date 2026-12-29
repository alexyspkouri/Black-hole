import { useEffect, useRef } from 'react'
import { lab } from '../lab.ts'
import { useSettings } from '../sim/store.ts'
import type { Vec3 } from '../physics/metric.ts'

function project(point: Vec3, cam: { pos: Vec3; fwd: Vec3; right: Vec3; up: Vec3; fov: number }, w: number, h: number) {
  const rel: Vec3 = [point[0] - cam.pos[0], point[1] - cam.pos[1], point[2] - cam.pos[2]]
  const z = rel[0] * cam.fwd[0] + rel[1] * cam.fwd[1] + rel[2] * cam.fwd[2]
  if (z < 1e-6) return null
  const t0 = Math.tan((Math.min(cam.fov, 120) * Math.PI) / 360)
  const aspect = w / Math.max(h, 1)
  const t = aspect < 1.35 ? t0 * Math.min(1.35 / aspect, 2.8) : t0
  const px = (rel[0] * cam.right[0] + rel[1] * cam.right[1] + rel[2] * cam.right[2]) / z / t
  const py = (rel[0] * cam.up[0] + rel[1] * cam.up[1] + rel[2] * cam.up[2]) / z / t
  return { x: w / 2 + (px * h) / 2, y: h / 2 - (py * h) / 2 }
}

function stroke(ctx: CanvasRenderingContext2D, pts: Vec3[], cam: { pos: Vec3; fwd: Vec3; right: Vec3; up: Vec3; fov: number }, w: number, h: number, color: string) {
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(2, h / 280)
  ctx.beginPath()
  let drawing = false
  for (const p of pts) {
    const s = project(p, cam, w, h)
    if (!s) { drawing = false; continue }
    if (!drawing) { ctx.moveTo(s.x, s.y); drawing = true }
    else ctx.lineTo(s.x, s.y)
  }
  ctx.stroke()
}

export function TrajectoryLayer() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const s = useSettings()
  useEffect(() => {
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const cv = canvas.current
      const renderer = lab.renderer
      if (!cv || !renderer || s.view === 'mary') return
      const parent = cv.parentElement
      if (!parent) return
      const w = parent.clientWidth
      const h = parent.clientHeight
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h }
      const ctx = cv.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, w, h)
      const plan = lab.sim.intercept
      if (!plan || !lab.sim.canPilot) return
      const cam = renderer.camera(s.view === 'free' ? 'free' : 'john')
      stroke(ctx, plan.coast, cam, w, h, 'rgba(122, 208, 255, 0.9)')
      stroke(ctx, plan.arc, cam, w, h, 'rgba(255, 176, 72, 0.95)')
      const ghost = project(plan.arrival, cam, w, h)
      if (ghost) {
        ctx.strokeStyle = '#7dffb0'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(ghost.x, ghost.y, 9, 0, Math.PI * 2)
        ctx.stroke()
        ctx.fillStyle = '#d8ffe8'
        ctx.font = '12px sans-serif'
        ctx.fillText('INT', ghost.x + 12, ghost.y - 8)
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [s.view])
  if (!lab.sim.canPilot || s.hawkingLapse) return null
  return <canvas ref={canvas} className="trajectory" aria-hidden="true" />
}
