// Headless Chrome/Edge screenshots over the DevTools protocol (no dependencies).
// Usage: node scripts/screenshot.mjs [baseUrl] [shot names...]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sleep, withBrowser } from './browser.mjs'

const base = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:5180/'
const only = process.argv.slice(3)
const SHOTS = [
  // name, query, width, height, simulation seconds to advance, scale, optional script
  ['preview', '', 1600, 900, 3],
  ['clocks-split', '?exp=clocks', 1600, 900, 22],
  ['clocks-inside', '?exp=clocks', 1600, 900, 36.5],
  ['mary-back', '?exp=tidal', 1400, 900, 36.6, 1, 'L.renderer.look.mary.yaw=Math.PI'],
  ['tether-snap', '?exp=tether', 1400, 900, 58],
  ['tether', '?exp=tether', 1400, 900, 20],
  ['missile-inside', '?exp=missile&fire=inside&view=split', 1400, 900, 38, 1, 'L.sim.armMissile()'],
  ['missile-out', '?exp=missile&fire=outside', 1400, 900, 44, 1, 'L.sim.armMissile()'],
  ['photon', '?exp=photon', 1400, 900, 3],
  ['photon-self', '?exp=photon&scope=1', 1400, 900, 3],
  ['photon-free', '?exp=photon&view=free', 1400, 900, 3],
  ['ads', '?exp=lambda&lam=-3', 1400, 900, 3],
  ['ds', '?exp=lambda&lam=1.2', 1400, 900, 3],
  ['firewall', '?horizon=firewall&view=split', 1400, 900, 40, 1, 'L.sim.dropMary()'],
  ['fuzzball', '?horizon=fuzzball', 1400, 900, 3],
  ['hologram', '?horizon=hologram&lam=-3', 1400, 900, 24, 1, 'L.sim.dropMary()'],
  ['lapse', '?lapse=1', 1400, 900, 33, 1, 'L.renderer.look.free.dist=16'],
  ['freeze', '?exp=clocks&view=john', 1400, 900, 75],
  ['frontier', '?lapse=1', 1400, 1100, 34.5, 1, "L.renderer.look.free.dist=16;[...document.querySelectorAll('.seg button')].find(b=>b.textContent==='Frontier').click()"],
  ['tidal-stellar', '?exp=tidal&mass=10', 1400, 1100, 30],
  ['phone-closed', '?exp=missile', 390, 844, 3, 1, "document.querySelector('.handle').click()"],
  ['phone', '', 390, 844, 3],
  ['phone-split', '?exp=clocks', 390, 844, 24],
]
mkdirSync('screenshots', { recursive: true })
let failed = 0
await withBrowser(async ({ send, js, logs, open }) => {
  for (const [name, query, w, h, seconds, scale = 1, script] of SHOTS) {
    if (only.length && !only.includes(name)) continue
    const mobile = w < 600
    const compile = await open(base + query, w, h, mobile)
    // Advance the simulation deterministically (M of time), then hold it still for the capture.
    await js(`(()=>{const {lab:L,settings:S}=window.__lab; L.renderer.lockScale=${mobile ? 1.5 : scale}; ${script ?? ''};
      const rate=S.get().rate; S.set({rate:1}); for(let t=0;t<${seconds};t+=0.02) L.sim.step(0.02); S.set({rate, paused:true});})()`)
    await sleep(800)
    const info = await js(`(()=>{const L=window.__lab.lab,g=L.renderer.gl.getContext();const x=g.getExtension('WEBGL_debug_renderer_info');
      return {fps:Math.round(L.renderer.fps),gpu:x&&g.getParameter(x.UNMASKED_RENDERER_WEBGL),err:g.getError(),T:L.sim.T,maryR:L.sim.maryR(L.sim.T)}})()`)
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join('screenshots', `${name}.png`), Buffer.from(data, 'base64'))
    if (logs.length) failed++
    console.log(name, `ready ${compile} ms`, JSON.stringify(info), logs.length ? '\n  ' + [...new Set(logs)].join('\n  ') : 'no console errors')
  }
})
process.exit(failed ? 1 : 0)
