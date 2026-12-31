import { useEffect, useState } from 'react'
import { ACTIONS, keyLabel, loadControls, presetBinds, saveControls, type Action, type ControlSave, type PresetId } from './bindings.ts'
import { beginRebind } from './flightInput.ts'

export function ControlsPanel() {
  const [save, setSave] = useState<ControlSave>(() => loadControls())
  const [wait, setWait] = useState<Action | null>(null)
  useEffect(() => {
    const sync = () => setSave(loadControls())
    addEventListener('ehl-controls', sync)
    return () => removeEventListener('ehl-controls', sync)
  }, [])
  const write = (next: ControlSave) => {
    saveControls(next)
    setSave(next)
  }
  return (
    <section className="card">
      <h3>Controls</h3>
      <div className="seg" role="group" aria-label="Control preset">
        {(['ksp', 'classic', 'custom'] as PresetId[]).map((preset) => (
          <button key={preset} aria-pressed={save.preset === preset} onClick={() => write({ ...save, preset, binds: presetBinds(preset, save.binds) })}>
            {preset === 'ksp' ? 'KSP' : preset === 'classic' ? 'Classic' : 'Custom'}
          </button>
        ))}
      </div>
      <label className="slider"><span>Mouse sensitivity<b>{save.mouseSens.toFixed(2)}</b></span>
        <input type="range" min={0.3} max={2.5} step={0.05} value={save.mouseSens} onChange={(e) => write({ ...save, mouseSens: Number(e.target.value) })} />
      </label>
      <label className="slider"><span>Stick sensitivity<b>{save.stickSens.toFixed(2)}</b></span>
        <input type="range" min={0.3} max={2.5} step={0.05} value={save.stickSens} onChange={(e) => write({ ...save, stickSens: Number(e.target.value) })} />
      </label>
      <div className="bindList">
        {ACTIONS.map((action) => (
          <button key={action.id} onClick={() => {
            setWait(action.id)
            beginRebind((code) => {
              write({ ...save, preset: 'custom', binds: { ...save.binds, [action.id]: code } })
              setWait(null)
            })
          }}>
            <span>{action.label}</span>
            <b>{wait === action.id ? 'Press a key' : keyLabel(save.binds[action.id])}</b>
          </button>
        ))}
      </div>
    </section>
  )
}
