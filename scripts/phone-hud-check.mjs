// Phone HUD checks at the requested viewports, plus a desktop layout check.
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

const overlapScript = `(() => {
  const nodes = [...document.querySelectorAll('.phoneTop, .rcsPad, .burnPad, .navHud, .sasRow, .telemStrip, .hullCam, .phoneTip, .massBar, .bandBar, .flightBar, .thrustPad, .telemetry, footer')]
    .filter((el) => {
      const s = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 2 && r.height > 2
    })
  const boxes = nodes.map((el) => ({ name: el.className, r: el.getBoundingClientRect() }))
  const hits = []
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].r, b = boxes[j].r
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (w > 4 && h > 4 && !nodes[i].contains(nodes[j]) && !nodes[j].contains(nodes[i])) hits.push(boxes[i].name + ' x ' + boxes[j].name)
    }
  }
  const cx = innerWidth / 2, cy = innerHeight / 2
  const covering = boxes.filter((b) => cx >= b.r.left && cx <= b.r.right && cy >= b.r.top && cy <= b.r.bottom).map((b) => b.name)
  return { hits, covering, phone: document.querySelector('.app')?.classList.contains('phoneHud'), desktopPad: !!document.querySelector('.thrustPad'), mass: !!document.querySelector('.massBar') }
})()`

await withBrowser(async ({ send, js, open }) => {
  const shot = async (name) => {
    const pic = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(`${out}/${name}`, Buffer.from(pic.data, 'base64'))
  }

  for (const [w, h, name] of [[430, 932, 'phone-430'], [390, 844, 'phone-390'], [932, 430, 'phone-land']]) {
    await open(base, w, h, true)
    await js(`localStorage.setItem('ehl-layout', 'auto'); localStorage.setItem('ehl-phone-tip', '1')`)
    await open(base, w, h, true)
    const layout = await js(overlapScript)
    check(`${name} uses the touch layout`, !!layout?.phone, JSON.stringify(layout))
    check(`${name} has no overlapping HUD panels`, layout?.hits?.length === 0, JSON.stringify(layout?.hits))
    check(`${name} leaves the center of the view clear`, layout?.covering?.length === 0, JSON.stringify(layout?.covering))
    await shot(`${name}.png`)

    const burn = await js(`(() => {
      const btn = document.querySelector('.mainBurn')
      if (!btn) return { ok: false }
      const r = btn.getBoundingClientRect()
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: r.left + 8, clientY: r.top + 8 }))
      const selected = String(getSelection())
      return { burn: window.__lab.lab.sim.mainBurn, selected, userSelect: getComputedStyle(btn).userSelect }
    })()`)
    await sleep(80)
    const held = await js(`window.__lab.lab.sim.mainBurn`)
    await js(`document.querySelector('.mainBurn')?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }))`)
    check(`${name} Main hold burns without selecting text`, held > 0 && !burn?.selected, JSON.stringify({ burn, held }))

    await js(`document.querySelector('.gear')?.click()`)
    await sleep(200)
    const opened = await js(`!!document.querySelector('.phoneSheet') && !!document.querySelector('.phonePanel')`)
    await js(`[...document.querySelectorAll('.phoneSheet button')].find((b) => b.textContent === 'Close')?.click()`)
    await sleep(150)
    const closed = await js(`!document.querySelector('.phoneSheet')`)
    check(`${name} settings sheet opens and closes`, opened && closed, JSON.stringify({ opened, closed }))

    const sas = await js(`(() => {
      const ball = document.querySelector('.navball')
      const box = ball.getBoundingClientRect()
      ball.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }))
      const pg = [...document.querySelectorAll('.sasRow button')].find((b) => b.textContent === 'PG')
      pg?.click()
      return { sas: window.__lab.lab.sim.sas, widePending: true, pg: !!pg, ball: !!ball }
    })()`)
    await sleep(120)
    const wide = await js(`document.querySelector('.navHud')?.classList.contains('wideNav')`)
    check(`${name} navball and SAS markers respond`, sas?.sas === 'prograde' && wide && sas?.pg, JSON.stringify({ ...sas, wide }))
  }

  await open(base, 1280, 800, false)
  await js(`localStorage.setItem('ehl-layout', 'desktop')`)
  await open(base, 1280, 800, false)
  const desk = await js(overlapScript)
  check('desktop keeps the mouse layout', !desk?.phone && desk?.desktopPad && desk?.mass, JSON.stringify(desk))
  await shot('desktop-hud.png')

  await js(`localStorage.setItem('ehl-layout', 'touch')`)
  await open(base, 1280, 800, false)
  const forced = await js(`document.querySelector('.app')?.classList.contains('phoneHud')`)
  check('Layout Touch forces the touch HUD on a wide window', !!forced)
  await js(`localStorage.setItem('ehl-layout', 'desktop')`)
  await open(base, 390, 844, true)
  const forcedDesk = await js(`!document.querySelector('.app')?.classList.contains('phoneHud') && !!document.querySelector('.thrustPad')`)
  check('Layout Desktop forces the desktop HUD on a narrow window', !!forcedDesk)
  await js(`localStorage.setItem('ehl-layout', 'auto')`)
})

console.log(failed ? `\n${failed} check(s) FAILED` : '\nPhone HUD checks passed')
process.exit(failed ? 1 : 0)
