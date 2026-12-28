import { useEffect, useState, useSyncExternalStore } from 'react'
import { loadCallsign, locationLabel, net, saveCallsign } from '../net/client.ts'
import { lab } from '../lab.ts'
import { fmt, secondsPerM } from '../physics/units.ts'
import { settings, useSettings } from '../sim/store.ts'

export function ModeBar() {
  const snap = useSyncExternalStore(net.subscribe, net.snapshot)
  const mode = snap.split(':')[0]
  const [lobby, setLobby] = useState(false)
  return (
    <div className="modeBar">
      <div className="seg" role="group" aria-label="Lab mode">
        <button aria-pressed={mode === 'solo'} onClick={() => { net.disconnect(); setLobby(false) }}>Solo Lab</button>
        <button aria-pressed={mode === 'multi'} onClick={() => setLobby(true)}>Multiplayer</button>
      </div>
      {lobby && mode !== 'multi' && <Lobby onClose={() => setLobby(false)} />}
      {mode === 'multi' && <RoomChip />}
    </div>
  )
}

function Lobby({ onClose }: { onClose: () => void }) {
  const params = new URLSearchParams(location.search)
  const linked = (params.get('room') ?? '').toUpperCase()
  const [callsign, setCallsign] = useState(loadCallsign)
  const [room, setRoom] = useState(linked && linked !== 'OPEN' ? linked : '')
  const [kind, setKind] = useState<'open' | 'private'>(linked && linked !== 'OPEN' ? 'private' : 'open')
  const status = useSyncExternalStore(net.subscribe, net.snapshot).split(':')[1]
  const error = net.error
  useEffect(() => {
    if (linked) setKind(linked === 'OPEN' ? 'open' : 'private')
  }, [linked])
  const join = (create: boolean) => {
    saveCallsign(callsign)
    net.connect({ callsign, room: room.toUpperCase(), lobby: kind, create })
  }
  return (
    <div className="lobby" role="dialog" aria-label="Multiplayer lobby">
      <b>Join a room</b>
      <label>Callsign
        <input value={callsign} maxLength={18} onChange={(e) => setCallsign(e.target.value)} />
      </label>
      <div className="seg" role="group" aria-label="Lobby type">
        <button aria-pressed={kind === 'open'} onClick={() => setKind('open')}>Open lobby</button>
        <button aria-pressed={kind === 'private'} onClick={() => setKind('private')}>Private room</button>
      </div>
      {kind === 'private' && (
        <label>Room code
          <input value={room} maxLength={4} onChange={(e) => setRoom(e.target.value.toUpperCase())} placeholder="AB12" />
        </label>
      )}
      <div className="lobbyActions">
        {kind === 'private' && <button className="primary" onClick={() => join(true)}>Create room</button>}
        <button className="primary" onClick={() => join(kind === 'open')}>{kind === 'open' ? 'Enter open lobby' : 'Join room'}</button>
        <button onClick={onClose}>Cancel</button>
      </div>
      {status === 'connecting' && <span>Connecting…</span>}
      {status === 'error' && <span className="warn">{error}</span>}
    </div>
  )
}

function RoomChip() {
  const status = useSyncExternalStore(net.subscribe, net.snapshot).split(':')[1]
  const [copied, setCopied] = useState(false)
  const share = `${location.origin}${location.pathname}?room=${net.room}`
  return (
    <div className="roomChip">
      <span>{status === 'online' ? `Room ${net.room}` : 'Reconnecting…'}</span>
      <button onClick={async () => {
        await navigator.clipboard?.writeText(share)
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1200)
      }}>{copied ? 'Copied' : 'Copy link'}</button>
    </div>
  )
}

export function Roster() {
  const s = useSettings()
  const mode = useSyncExternalStore(net.subscribe, net.snapshot).split(':')[0]
  const [open, setOpen] = useState(true)
  useSyncExternalStore(net.subscribe, () => net.roster.map((p) => `${p.id}:${p.tau}:${p.clock}`).join('|'))
  if (!s.multiplayer || mode !== 'multi') return null
  const roomSeconds = net.estimatedT() * secondsPerM(settings.get().massSun)
  return (
    <div className="roster">
      <button onClick={() => setOpen(!open)}>{open ? 'Hide roster' : 'Room roster'}</button>
      {open && (
        <div className="rosterList">
          {net.roster.length === 0 && <span>No other pilots yet</span>}
          {net.roster.map((peer) => {
            const live = net.peers.get(peer.id)
            const tau = (live?.tau ?? peer.tau) * secondsPerM(4.3e6)
            const clock = live?.clock ?? peer.clock
            return (
              <button key={peer.id} className="rosterRow" onClick={() => lab.sim.setTarget(`peer:${peer.id}`)}>
                <b style={{ color: `rgb(${peer.color.map((c) => Math.round(c * 255)).join(',')})` }}>{peer.callsign}</b>
                <span>{locationLabel({ landed: live?.landed ?? peer.landed, pos: live?.pos ?? peer.pos })}</span>
                <span>dτ/dt {fmt(clock, 3)}</span>
                <span>Δτ {fmt(tau - roomSeconds, 3)} s</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
