export type Action =
  | 'pitchUp' | 'pitchDown' | 'yawLeft' | 'yawRight' | 'rollLeft' | 'rollRight'
  | 'throttleUp' | 'throttleDown' | 'throttleFull' | 'throttleCut'
  | 'rcsLeft' | 'rcsRight' | 'rcsUp' | 'rcsDown' | 'rcsFore' | 'rcsAft'
  | 'burn' | 'brake' | 'sas' | 'fine' | 'freeCursor' | 'guide' | 'pause'

export type PresetId = 'ksp' | 'classic' | 'custom'

export const ACTIONS: { id: Action; label: string }[] = [
  { id: 'pitchUp', label: 'Pitch up' },
  { id: 'pitchDown', label: 'Pitch down' },
  { id: 'yawLeft', label: 'Yaw left' },
  { id: 'yawRight', label: 'Yaw right' },
  { id: 'rollLeft', label: 'Roll left' },
  { id: 'rollRight', label: 'Roll right' },
  { id: 'throttleUp', label: 'Throttle up' },
  { id: 'throttleDown', label: 'Throttle down' },
  { id: 'throttleFull', label: 'Full throttle' },
  { id: 'throttleCut', label: 'Cut throttle' },
  { id: 'rcsLeft', label: 'RCS left' },
  { id: 'rcsRight', label: 'RCS right' },
  { id: 'rcsUp', label: 'RCS up' },
  { id: 'rcsDown', label: 'RCS down' },
  { id: 'rcsFore', label: 'RCS fore' },
  { id: 'rcsAft', label: 'RCS aft' },
  { id: 'burn', label: 'Main engine hold' },
  { id: 'brake', label: 'Brake / retro' },
  { id: 'sas', label: 'SAS cycle' },
  { id: 'fine', label: 'Fine control' },
  { id: 'freeCursor', label: 'Free cursor' },
  { id: 'guide', label: 'Key guide' },
  { id: 'pause', label: 'Pause' },
]

export const KSP: Record<Action, string> = {
  pitchUp: 'KeyS', pitchDown: 'KeyW', yawLeft: 'KeyA', yawRight: 'KeyD', rollLeft: 'KeyQ', rollRight: 'KeyE',
  throttleUp: 'ShiftLeft', throttleDown: 'ControlLeft', throttleFull: 'KeyZ', throttleCut: 'KeyX',
  rcsLeft: 'KeyJ', rcsRight: 'KeyL', rcsUp: 'KeyI', rcsDown: 'KeyK', rcsFore: 'KeyH', rcsAft: 'KeyN',
  burn: 'Space', brake: 'KeyB', sas: 'KeyT', fine: 'CapsLock', freeCursor: 'AltLeft', guide: 'F1', pause: 'KeyP',
}

export const CLASSIC: Record<Action, string> = {
  pitchUp: 'ArrowUp', pitchDown: 'ArrowDown', yawLeft: 'KeyA', yawRight: 'KeyD', rollLeft: 'KeyQ', rollRight: 'KeyE',
  throttleUp: 'KeyW', throttleDown: 'KeyS', throttleFull: 'Space', throttleCut: 'KeyX',
  rcsLeft: 'KeyJ', rcsRight: 'KeyL', rcsUp: 'KeyI', rcsDown: 'KeyK', rcsFore: 'KeyH', rcsAft: 'KeyN',
  burn: 'Space', brake: 'ShiftLeft', sas: 'KeyT', fine: 'CapsLock', freeCursor: 'AltLeft', guide: 'F1', pause: 'KeyP',
}

const KEY = 'ehl-controls'

export interface ControlSave {
  preset: PresetId
  binds: Record<Action, string>
  mouseSens: number
  stickSens: number
}

export function loadControls(): ControlSave {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null') as ControlSave | null
    if (raw?.binds && raw.preset) return { ...raw, mouseSens: raw.mouseSens ?? 1, stickSens: raw.stickSens ?? 1, binds: { ...KSP, ...raw.binds } }
  } catch { /* first visit */ }
  return { preset: 'ksp', binds: { ...KSP }, mouseSens: 1, stickSens: 1 }
}

export function saveControls(save: ControlSave) {
  localStorage.setItem(KEY, JSON.stringify(save))
  dispatchEvent(new Event('ehl-controls'))
}

export function presetBinds(preset: PresetId, custom: Record<Action, string>) {
  if (preset === 'classic') return { ...CLASSIC }
  if (preset === 'custom') return { ...custom }
  return { ...KSP }
}

export function keyLabel(code: string) {
  return code.replace('Key', '').replace('Left', '').replace('Right', '').replace('Arrow', '').replace('Digit', '')
}
