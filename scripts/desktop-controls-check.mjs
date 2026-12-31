import { mkdirSync, writeFileSync } from 'node:fs'
import { sleep, withBrowser } from './browser.mjs'

const base = process.argv[2] ?? 'http://127.0.0.1:5173/'
mkdirSync('/opt/cursor/artifacts', { recursive: true })
let failed = 0
const check = (name, ok, info = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`)
}

await withBrowser(async ({ send, js, open }) => {
  const shot = async (name) => {
    const pic = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(`/opt/cursor/artifacts/${name}`, Buffer.from(pic.data, 'base64'))
  }
  await open(base, 1280, 800, false)
  await js(`localStorage.setItem('ehl-layout', 'desktop'); localStorage.removeItem('ehl-controls'); localStorage.setItem('ehl-guide-seen', '1')`)
  await open(base, 1280, 800, false)
  const desk = await js(`({phone: document.querySelector('.app')?.classList.contains('phoneHud'), pad: !!document.querySelector('.thrustPad'), reticle: !!document.querySelector('.steerReticle')})`)
  check('desktop layout is active', !desk?.phone && desk?.pad && desk?.reticle, JSON.stringify(desk))

  const before = await js(`window.__lab.lab.sim.attitude.forward.slice()`)
  await js(`(() => {
    const cv = document.querySelector('.viewport canvas')
    const r = cv.getBoundingClientRect()
    cv.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', pointerId: 1, clientX: r.left + r.width * 0.78, clientY: r.top + r.height * 0.5 }))
  })()`)
  await sleep(400)
  const after = await js(`window.__lab.lab.sim.attitude.forward.slice()`)
  const moved = before && after && Math.hypot(after[0] - before[0], after[1] - before[1], after[2] - before[2]) > 0.01
  check('mouse steering turns the nose', !!moved, JSON.stringify({ before, after }))

  await js(`document.querySelector('.viewport canvas').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 0 }))`)
  await sleep(80)
  const burn = await js(`window.__lab.lab.sim.mainBurn`)
  await js(`document.querySelector('.viewport canvas').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse', button: 0 }))`)
  check('left click holds the main engine', burn > 0, String(burn))

  await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyS', key: 's', windowsVirtualKeyCode: 83 })
  await sleep(250)
  const pitched = await js(`Math.abs(window.__lab.lab.sim.rcsRot.pitch)`)
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyS', key: 's', windowsVirtualKeyCode: 83 })
  check('KSP pitch key commands rotation', pitched > 0, String(pitched))

  await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'CapsLock', key: 'CapsLock', windowsVirtualKeyCode: 20 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'CapsLock', key: 'CapsLock', windowsVirtualKeyCode: 20 })
  await sleep(80)
  const fine = await js(`window.__lab.lab.sim.fineControl && document.body.innerText.includes('Fine')`)
  check('Caps Lock toggles fine control', !!fine)

  await js(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Display')?.click()`)
  await sleep(100)
  await js(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Classic')?.click()`)
  const classic = await js(`JSON.parse(localStorage.getItem('ehl-controls')).preset`)
  check('Classic preset saves', classic === 'classic', String(classic))

  await js(`[...document.querySelectorAll('.bindList button')].find((b) => b.textContent.includes('Pitch up'))?.click()`)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyU', key: 'u', windowsVirtualKeyCode: 85 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyU', key: 'u', windowsVirtualKeyCode: 85 })
  await sleep(80)
  const rebound = await js(`JSON.parse(localStorage.getItem('ehl-controls'))`)
  check('rebinding saves a custom pitch key', rebound?.preset === 'custom' && rebound?.binds?.pitchUp === 'KeyU', JSON.stringify(rebound?.binds?.pitchUp))
  await shot('desktop-controls.png')

  await js(`localStorage.setItem('ehl-layout', 'auto')`)
  await open(base, 390, 844, true)
  const phone = await js(`({phone: document.querySelector('.app')?.classList.contains('phoneHud'), main: !!document.querySelector('.mainBurn'), pad: !!document.querySelector('.thrustPad'), reticle: !!document.querySelector('.steerReticle')})`)
  check('phone layout stays the touch HUD', !!phone?.phone && !!phone?.main && !phone?.pad && !phone?.reticle, JSON.stringify(phone))
  await shot('phone-controls-unchanged.png')
  await js(`localStorage.setItem('ehl-layout', 'auto')`)
})

console.log(failed ? `\n${failed} check(s) FAILED` : '\nDesktop control checks passed')
process.exit(failed ? 1 : 0)
