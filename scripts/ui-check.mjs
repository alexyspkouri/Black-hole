// Drives the real UI in headless Chrome: every experiment, tab and toggle, plus physics outcomes and touch gestures.
// Usage: node scripts/ui-check.mjs [baseUrl]   (dev or preview server must be running)
import { sleep, withBrowser } from './browser.mjs'

const base = process.argv[2] ?? 'http://localhost:5180/'
let failed = 0
const check = (name, ok, info = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`)
}
await withBrowser(async ({ send, js, logs, open }) => {
  await open(base, 1400, 900, false)
  await js('window.__lab.settings.set({ realtime: false, rate: 1.5, massSun: 1e8 })')
  await js('window.__lab.lab.sim.reset()')
  const click = (text, scope = 'body') => js(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(scope)}+' button')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(text)})&&!b.disabled);b?.click();return !!b})()`)
  const adv = (s) => js(`(()=>{const L=window.__lab.lab;for(let t=0;t<${s};t+=0.02)L.sim.step(0.02/window.__lab.settings.get().rate)})()`)
  const snap = (e) => js(`(()=>{const L=window.__lab.lab;const s=L.sim.snapshot(1,60);return ${e}})()`)

  for (const v of ['John', 'Mary', 'Split', 'Free orbit']) check(`view ${v}`, await click(v, 'header'))
  await click('Drop Mary'); await adv(36.3)
  check('Mary is inside while John still sees her outside', await snap('s.mary.r < 2 && s.seen.r > 2'), await snap('s.mary.r.toFixed(2)+" vs "+s.seen.r.toFixed(2)'))
  await adv(60)
  check('John: image frozen above horizon, huge redshift', await snap('s.seen.r > s.geo.rh && s.seen.r - s.geo.rh < 1e-3 && s.seen.onePlusZ > 1e3'), await snap('s.seen.onePlusZ.toExponential(1)'))

  check('laser clocks', await click('Laser clocks')); await adv(36.4)
  check('intervals stretch', await snap('s.clocks.johnInterval > 2.5 && s.clocks.maryInterval > 2.5'), await snap('s.clocks.johnInterval.toFixed(2)+" / "+s.clocks.maryInterval.toFixed(2)'))
  check('a John pulse is caught inside r+', await js('window.__lab.lab.sim.pulses.some(p=>p.from==="john"&&p.arriveR&&p.arriveR<2)'))
  check('no post-horizon Mary pulse arrives', await js('(()=>{const s=window.__lab.lab.sim;const q=s.pulses.filter(p=>p.from==="mary"&&p.r[0]<s.rh);return q.every(p=>p.arriveT===null)})()'))

  for (const m of ['Steel', 'Kevlar', 'Nanotube']) {
    await click('Fishing line'); await click(m); await adv(110)
    check(`${m} cable snaps`, await snap('s.tether.snapped'), 'at r = ' + await snap('s.tether.snapR.toFixed(4)'))
  }
  for (const [p, dec] of [['Outside', false], ['At 2M', true], ['Inside', true]]) {
    await click('Outward missile'); await click(p, 'aside'); await sleep(50); await click('Drop Mary and fire', 'aside'); await adv(38)
    check(`missile ${p}: r ${dec ? 'only decreases' : 'rises'}`, await snap(`s.missile && s.missile.decreasing === ${dec}`), await snap('s.missile?.status'))
  }
  await click('Spaghettification'); await click('10 M', 'aside'); await sleep(200)
  check('stellar mass tide message', await js('document.body.textContent.includes("Killed outside the horizon")'))
  check('photon sphere', await click('Photon sphere'))
  for (const b of ['Look at the hole', 'Look out', 'See yourself', 'Look sideways']) check(`  ${b}`, await click(b, 'aside'))
  await click('Cosmological'); await click('AdS', 'aside'); await sleep(250)
  check('AdS', await snap('s.geo.rh < 2 && s.geo.rc === Infinity'))
  await click('de Sitter', 'aside'); await sleep(250)
  check('de Sitter horizon', await snap('s.geo.rc > 50 && s.geo.rc < 100'))
  await click('Flat', 'aside')
  await click('Frontier', 'aside'); await sleep(150)
  for (const h of ['AMPS firewall', 'String fuzzball', 'AdS/CFT hologram', 'Smooth horizon']) {
    check(h, await click(h, 'aside')); await sleep(150)
    if (h.startsWith('AMPS')) { await click('Send Mary', 'aside'); await adv(40); check('  destroys Mary above r+', await snap('s.mary.status === "surface"')) }
    if (h.startsWith('AdS')) check('  boundary map shown, Λ < 0', await js('document.body.textContent.includes("Boundary theory") && window.__lab.settings.get().lamMilli < 0'))
  }
  await js('document.querySelector("aside input[role=switch]").click()'); await sleep(900)
  check('evaporation time-lapse runs', await js('window.__lab.lab.sim.lapse > 0.005'))
  await js('document.querySelector("aside input[role=switch]").click()')
  await click('Display', 'aside'); await sleep(100)
  for (const q of ['High', 'Ultra', 'Auto']) { check(`quality ${q}`, await click(q, 'aside')); await sleep(350); console.log('      ', await js('window.__lab.lab.renderer.scale.toFixed(2)+"x scale, "+window.__lab.lab.renderer.fps.toFixed(0)+" fps"')) }
  check('desktop: no console errors', logs.length === 0, logs.join('\n'))

  await open(base, 390, 844, true)
  const look = () => js('({...window.__lab.lab.renderer.look.free})')
  const touch = (type, pts) => send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })
  const l0 = await look()
  await touch('touchStart', [[200, 230]]); for (let i = 1; i <= 5; i++) await touch('touchMove', [[200 + 12 * i, 230]]); await touch('touchEnd', [])
  const l1 = await look()
  check('one-finger drag orbits', Math.abs(l1.az - l0.az) > 0.1)
  await touch('touchStart', [[170, 230], [230, 230]]); for (let i = 1; i <= 5; i++) await touch('touchMove', [[170 - 8 * i, 230], [230 + 8 * i, 230]]); await touch('touchEnd', [])
  const l2 = await look()
  check('two-finger pinch zooms in', l2.dist < l1.dist * 0.8, `${l1.dist.toFixed(1)} → ${l2.dist.toFixed(1)}`)
  check('no horizontal overflow on phone', await js('document.documentElement.scrollWidth <= innerWidth'))
  await js('document.querySelector(".handle").click()'); await sleep(200)
  check('drawer collapses', await js('document.querySelector(".panel").hidden && document.querySelector("canvas").clientHeight > 700'))
  check('phone: no console errors', logs.length === 0, logs.join('\n'))
})
console.log(failed ? `\n${failed} FAILED` : '\nUI check passed')
process.exit(failed ? 1 : 0)
