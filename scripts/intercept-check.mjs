// Desktop and phone checks for the intercept solver and the aft hull camera.
import { mkdirSync, writeFileSync } from 'node:fs'
import { sleep, withBrowser } from './browser.mjs'

const base = process.argv[2] ?? 'http://127.0.0.1:5173/'
const out = '/opt/cursor/artifacts'
mkdirSync(out, { recursive: true })
let failed = 0
const check = (name, ok, info = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`)
}

await withBrowser(async ({ send, js, open }) => {
  const shot = async (name) => {
    const pic = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(`${out}/${name}`, Buffer.from(pic.data, 'base64'))
  }

  await open(base, 1280, 800, false)
  await js(`window.__lab.settings.set({ paused: true, cockpit: true, chase: false, view: 'john', experiment: 'none' })`)
  await js(`window.__lab.lab.sim.setTarget('periastron'); window.__lab.lab.sim.solveIntercept()`)
  await sleep(400)
  const desk = await js(`(() => {
    const text = document.body.innerText
    const plan = window.__lab.lab.sim.intercept
    return { text: text.includes('INT') && text.includes('Δv') && text.includes('closest'), plan: plan && { closestM: plan.closestM, tof: plan.tof, dv: plan.dvMs } }
  })()`)
  check('desktop shows intercept telemetry', !!desk?.text && !!desk?.plan, JSON.stringify(desk?.plan ?? null))
  await js(`(() => {
    const L = window.__lab.lab.sim
    const a = L.intercept.arc[0]
    const b = L.intercept.arc[6]
    const dir = [b[0]-a[0], b[1]-a[1], b[2]-a[2]]
    const n = Math.hypot(...dir) || 1
    L.attitude = { forward: [dir[0]/n, dir[1]/n, dir[2]/n], up: [0, 1, 0] }
  })()`)
  await sleep(300)
  const arcPixels = await js(`(() => {
    const cv = document.querySelector('canvas.trajectory')
    const pix = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data
    let painted = 0
    for (let i = 3; i < pix.length; i += 16) if (pix[i] > 20) painted++
    return painted
  })()`)
  check('desktop draws the predicted trajectory arc', arcPixels > 30, String(arcPixels))
  await shot('intercept-desktop.png')

  const flown = await js(`(async () => {
    const mod = await import('/src/physics/kerr.ts')
    const metric = await import('/src/physics/metric.ts')
    const units = await import('/src/physics/units.ts')
    const L = window.__lab.lab.sim
    L.setTarget('periastron')
    L.solveIntercept()
    const plan = L.intercept
    L.applyInterceptBurn()
    let closest = Infinity
    const tEnd = L.ship.t + plan.tof
    let guard = 0
    while (L.ship.t < tEnd - 1e-6 && guard++ < 12000) {
      const u0 = Math.max(L.ship.u[0], 0.2)
      const remain = tEnd - L.ship.t
      L.ship = mod.stepShip3(L.ship, [0,0,0], Math.min(plan.tof / 2500, remain) / u0, 1, L.geo.a ?? 0)
      L.T = L.ship.t
      L.johnPos = L.ship.pos
      const miss = metric.len(metric.add(L.ship.pos, L.predictTarget(L.T), -1)) * units.metersPerM(window.__lab.settings.get().massSun)
      if (miss < closest) closest = miss
    }
    return { closest, predicted: plan.closestM, within: closest <= plan.closestM * 1.08 + 80 }
  })()`)
  check('INT burn toward Periastron stays within the predicted closest approach', !!flown?.within, JSON.stringify(flown))

  await js(`(() => {
    const L = window.__lab.lab.sim
    L.setTarget('periastron')
    L.placeAboveSurface(180)
    const body = L.targetBody()
    const rel = [L.johnPos[0]-body.pos[0], L.johnPos[1]-body.pos[1], L.johnPos[2]-body.pos[2]]
    const n = Math.hypot(...rel) || 1
    const up = [rel[0]/n, rel[1]/n, rel[2]/n]
    L.attitude = { forward: up, up: Math.abs(up[1]) < 0.9 ? [0,1,0] : [1,0,0] }
    L.setSas('retrograde')
    window.__lab.settings.set({ hullCam: 'aft', paused: true, cockpit: true, chase: false })
  })()`)
  await sleep(1200)
  const aft = await js(`(() => {
    const cv = document.querySelector('.hullCam canvas')
    if (!cv) return { ok: false, reason: 'no canvas' }
    const ctx = cv.getContext('2d')
    const pix = ctx.getImageData(0, 0, cv.width, cv.height).data
    let lit = 0, ground = 0
    for (let i = 0; i < pix.length; i += 16) {
      const r = pix[i], g = pix[i+1], b = pix[i+2]
      if (r + g + b > 40) lit++
      if (r + g + b > 70 && Math.abs(r - b) > 8) ground++
    }
    return { ok: lit > 80 && ground > 20, lit, ground, w: cv.width, h: cv.height }
  })()`)
  check('aft camera shows the ground on a retrograde descent', !!aft?.ok, JSON.stringify(aft))
  await shot('aft-camera-desktop.png')

  await open(base, 390, 844, true)
  await js(`window.__lab.settings.set({ paused: true, cockpit: true, chase: false, view: 'john' })`)
  await js(`window.__lab.lab.sim.setTarget('periastron'); window.__lab.lab.sim.solveIntercept(); window.__lab.settings.set({ hullCam: 'aft' })`)
  await sleep(800)
  const phone = await js(`(() => {
    const text = document.body.innerText
    const cam = document.querySelector('.hullCam')
    const box = cam?.getBoundingClientRect()
    return { telemetry: text.includes('INT') && text.includes('closest'), cam: !!box && box.width > 40 && box.right <= 390 && box.left >= 0 }
  })()`)
  check('phone shows intercept readout and hull camera', !!phone?.telemetry && !!phone?.cam, JSON.stringify(phone))
  await shot('intercept-phone.png')
})

console.log(failed ? `\n${failed} check(s) FAILED` : '\nIntercept and hull-camera checks passed')
process.exit(failed ? 1 : 0)
