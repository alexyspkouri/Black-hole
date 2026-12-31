import { lab, setView } from '../lab.ts'
import { TARGETS } from '../sim/bodies.ts'
import type { SasMode } from '../sim/attitude.ts'
import { settings } from '../sim/store.ts'
import { loadControls, type Action } from './bindings.ts'
import { touchFlight } from './touchFlight.ts'
import { phoneLayout } from './touchFlight.ts'

const SAS: SasMode[] = ['free', 'prograde', 'retrograde', 'radialIn', 'radialOut', 'target', 'intercept']

export const flightInput = {
  throttle: 0,
  cursorFree: false,
  guide: false,
  pad: false,
  stickX: 0,
  stickY: 0,
  mouseBurn: false,
  mouseBrake: false,
}

const held = new Set<string>()
let started = false

function down(action: Action) {
  return held.has(loadControls().binds[action])
}

function cycleSas() {
  const i = SAS.indexOf(lab.sim.sas)
  lab.sim.setSas(SAS[(i + 1) % SAS.length])
}

function cycleTarget() {
  const ids = TARGETS.map((t) => t.id)
  const i = Math.max(0, ids.indexOf(lab.sim.targetId as typeof ids[number]))
  lab.sim.setTarget(ids[(i + 1) % ids.length])
}

export function applyFlightInput() {
  const s = settings.get()
  const pilot = lab.sim.canPilot && (s.view === 'john' || s.view === 'free' || s.view === 'split')
  const save = loadControls()
  const classic = save.preset === 'classic'
  if (down('throttleFull')) flightInput.throttle = 1
  if (down('throttleCut')) flightInput.throttle = 0
  if (!classic) {
    if (down('throttleUp')) flightInput.throttle = Math.min(1, flightInput.throttle + 0.02)
    if (down('throttleDown')) flightInput.throttle = Math.max(0, flightInput.throttle - 0.02)
  }
  const pad = navigator.getGamepads?.()[0]
  flightInput.pad = !!pad
  let padThrottle = 0
  let padBrake = 0
  let padPitch = 0
  let padYaw = 0
  let padRoll = 0
  let padTrans: [number, number, number] = [0, 0, 0]
  if (pad) {
    const dz = (v: number) => (Math.abs(v) < 0.18 ? 0 : v)
    padYaw = dz(pad.axes[0] ?? 0) * save.stickSens
    padPitch = -dz(pad.axes[1] ?? 0) * save.stickSens
    const rx = dz(pad.axes[2] ?? 0)
    const ry = dz(pad.axes[3] ?? 0)
    padTrans = [rx || (pad.buttons[15]?.pressed ? 1 : 0) - (pad.buttons[14]?.pressed ? 1 : 0), -ry || (pad.buttons[12]?.pressed ? 1 : 0) - (pad.buttons[13]?.pressed ? 1 : 0), 0]
    padThrottle = pad.buttons[7]?.value ?? 0
    padBrake = pad.buttons[6]?.value ?? 0
    if (pad.buttons[4]?.pressed) padRoll -= 1
    if (pad.buttons[5]?.pressed) padRoll += 1
  }
  const keyPitch = (down('pitchUp') ? 1 : 0) - (down('pitchDown') ? 1 : 0)
  const keyYaw = (down('yawRight') ? 1 : 0) - (down('yawLeft') ? 1 : 0)
  const keyRoll = (down('rollRight') ? 1 : 0) - (down('rollLeft') ? 1 : 0)
  const mousePitch = flightInput.cursorFree || phoneLayout() ? 0 : -flightInput.stickY * save.mouseSens
  const mouseYaw = flightInput.cursorFree || phoneLayout() ? 0 : flightInput.stickX * save.mouseSens
  const touchBurn = touchFlight.burn > 0
  const holdBurn = down('burn') || (classic && down('throttleUp')) || flightInput.mouseBurn
  const cruise = classic ? 0 : flightInput.throttle
  const burn = Math.max(holdBurn ? 1 : 0, cruise, padThrottle, touchBurn ? touchFlight.throttle : 0)
  if (pilot) {
    lab.sim.setMainBurn(burn)
    lab.sim.setBrake(down('brake') || (classic && down('throttleDown')) || flightInput.mouseBrake || padBrake > 0.2 ? 1 : 0)
    const keyTrans: [number, number, number] = [
      (down('rcsRight') ? 1 : 0) - (down('rcsLeft') ? 1 : 0),
      (down('rcsUp') ? 1 : 0) - (down('rcsDown') ? 1 : 0),
      (down('rcsFore') ? 1 : 0) - (down('rcsAft') ? 1 : 0),
    ]
    const trans = keyTrans.some((v) => v !== 0) ? keyTrans : padTrans.some((v) => v !== 0) ? padTrans : touchFlight.trans
    lab.sim.setRcsTrans(trans)
    lab.sim.setRcsRot(
      keyPitch || padPitch || mousePitch || touchFlight.pitch,
      keyYaw || padYaw || mouseYaw || touchFlight.yaw,
      keyRoll || padRoll || touchFlight.roll,
    )
  } else {
    lab.sim.setMainBurn(0)
    lab.sim.setRcsTrans([0, 0, 0])
    lab.sim.setRcsRot(0, 0, 0)
  }
  const look = lab.renderer?.look
  if (look && s.view === 'free') {
    look.free.az += keyYaw * 0.04
    if (down('rollLeft')) look.free.el = Math.max(-1.5, look.free.el - 0.03)
    if (down('rollRight')) look.free.el = Math.min(1.5, look.free.el + 0.03)
  }
}

export function startFlightInput() {
  if (started) return () => undefined
  started = true
  const onDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
    if (rebinding) {
      e.preventDefault()
      rebinding(e.code)
      rebinding = null
      return
    }
    const views: Record<string, 'john' | 'mary' | 'split' | 'free'> = { 1: 'john', 2: 'mary', 3: 'split', 4: 'free' }
    if (views[e.key] && !settings.get().hawkingLapse) setView(views[e.key])
    const binds = loadControls().binds
    if (e.code === binds.pause) settings.set({ paused: !settings.get().paused })
    if (e.code === binds.sas && !e.repeat) cycleSas()
    if (e.code === binds.fine && !e.repeat) lab.sim.setFineControl(!lab.sim.fineControl)
    if ((e.code === binds.freeCursor || e.code === 'KeyM') && !e.repeat) {
      flightInput.cursorFree = !flightInput.cursorFree
      if (flightInput.cursorFree) document.exitPointerLock()
    }
    if ((e.code === binds.guide || e.key === '?') && !e.repeat) flightInput.guide = !flightInput.guide
    if (e.code === 'Escape') {
      flightInput.cursorFree = true
      document.exitPointerLock()
    }
    if (['Space', 'ArrowUp', 'ArrowDown', 'ShiftLeft', 'ControlLeft', 'F1'].includes(e.code)) e.preventDefault()
    held.add(e.code)
    applyFlightInput()
    dispatchEvent(new Event('ehl-flight'))
  }
  const onUp = (e: KeyboardEvent) => {
    held.delete(e.code)
    applyFlightInput()
  }
  const buttons = new Map<number, boolean>()
  const pollPad = () => {
    const pad = navigator.getGamepads?.()[0]
    if (pad) {
      const edge = (i: number, fn: () => void) => {
        const now = !!pad.buttons[i]?.pressed
        if (now && !buttons.get(i)) fn()
        buttons.set(i, now)
      }
      edge(0, () => settings.set({ hoverAssist: !settings.get().hoverAssist }))
      edge(1, cycleSas)
      edge(2, cycleTarget)
      edge(3, () => settings.set({ chase: !settings.get().chase }))
      edge(9, () => dispatchEvent(new Event('ehl-menu')))
    }
    applyFlightInput()
    raf = requestAnimationFrame(pollPad)
  }
  let raf = requestAnimationFrame(pollPad)
  addEventListener('keydown', onDown)
  addEventListener('keyup', onUp)
  return () => {
    started = false
    cancelAnimationFrame(raf)
    removeEventListener('keydown', onDown)
    removeEventListener('keyup', onUp)
  }
}

let rebinding: ((code: string) => void) | null = null
export function beginRebind(done: (code: string) => void) {
  rebinding = done
}
