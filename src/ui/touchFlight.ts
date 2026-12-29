import { useEffect, useState } from 'react'


/** Touch flight inputs. The keyboard loop merges these so a held finger is not cleared every frame. */
export const touchFlight = {
  burn: 0,
  throttle: 1,
  trans: [0, 0, 0] as [number, number, number],
  pitch: 0,
  yaw: 0,
  roll: 0,
}

export type LayoutPref = 'auto' | 'touch' | 'desktop'

const KEY = 'ehl-layout'
const listeners = new Set<() => void>()

export function layoutPref(): LayoutPref {
  const saved = localStorage.getItem(KEY)
  return saved === 'touch' || saved === 'desktop' ? saved : 'auto'
}

export function setLayoutPref(pref: LayoutPref) {
  localStorage.setItem(KEY, pref)
  listeners.forEach((fn) => fn())
  dispatchEvent(new Event('ehl-layout'))
}

/** Touch layout from the primary pointer and viewport, never from the user-agent string. */
export function phoneLayout() {
  const pref = layoutPref()
  if (pref === 'touch') return true
  if (pref === 'desktop') return false
  const coarse = matchMedia('(pointer: coarse)').matches || matchMedia('(hover: none)').matches
  const narrow = matchMedia('(max-width: 900px)').matches
  return coarse || narrow
}

export function useTouchLayout() {
  const [touch, setTouch] = useState(() => phoneLayout())
  useEffect(() => {
    const sync = () => setTouch(phoneLayout())
    const queries = ['(pointer: coarse)', '(hover: none)', '(max-width: 900px)'].map((q) => matchMedia(q))
    queries.forEach((mq) => mq.addEventListener('change', sync))
    addEventListener('resize', sync)
    addEventListener('orientationchange', sync)
    listeners.add(sync)
    sync()
    return () => {
      queries.forEach((mq) => mq.removeEventListener('change', sync))
      removeEventListener('resize', sync)
      removeEventListener('orientationchange', sync)
      listeners.delete(sync)
    }
  }, [])
  return touch
}
