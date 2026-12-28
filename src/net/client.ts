import { lab } from '../lab.ts'
import { settings } from '../sim/store.ts'
import { metersPerM, secondsPerM } from '../physics/units.ts'
import type { Vec3 } from '../physics/metric.ts'

export interface PeerShip {
  id: string
  callsign: string
  color: [number, number, number]
  pos: Vec3
  vel: Vec3
  forward: Vec3
  up: Vec3
  burn: number
  rcs: number
  legs: number
  landed: string | null
  tau: number
  clock: number
  seen: number
}

export interface RosterEntry {
  id: string
  callsign: string
  color: [number, number, number]
  landed: string | null
  clock: number
  tau: number
  pos: Vec3 | null
}

type Listener = () => void

const CALLSIGN_KEY = 'ehl-callsign'
const SESSION_KEY = 'ehl-session'

function defaultCallsign() {
  return `Pilot-${Math.floor(1000 + Math.random() * 9000)}`
}

export function loadCallsign() {
  const saved = localStorage.getItem(CALLSIGN_KEY)
  if (saved) return saved
  const made = defaultCallsign()
  localStorage.setItem(CALLSIGN_KEY, made)
  return made
}

export function saveCallsign(value: string) {
  localStorage.setItem(CALLSIGN_KEY, value.slice(0, 18))
}

class NetClient {
  mode: 'solo' | 'multi' = 'solo'
  status: 'idle' | 'connecting' | 'online' | 'error' = 'idle'
  error = ''
  room = ''
  selfId = ''
  roster: RosterEntry[] = []
  peers = new Map<string, PeerShip>()
  roomT = 0
  private roomWall = 0
  private ws: WebSocket | null = null
  private listeners = new Set<Listener>()
  private sendAt = 0
  private want: { callsign: string; room: string; lobby: 'open' | 'private'; create: boolean } | null = null
  private retry = 0
  private timer = 0

  subscribe = (fn: Listener) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  snapshot = () => `${this.mode}:${this.status}:${this.room}:${this.roster.length}:${this.error}`

  private emit() {
    this.listeners.forEach((fn) => fn())
  }

  estimatedT() {
    if (this.status !== 'online') return lab.sim.T
    return this.roomT + (performance.now() - this.roomWall) / 1000 / secondsPerM(settings.get().massSun)
  }

  connect(opts: { callsign: string; room: string; lobby: 'open' | 'private'; create: boolean }) {
    this.want = opts
    this.mode = 'multi'
    this.open()
  }

  disconnect() {
    this.want = null
    this.mode = 'solo'
    this.status = 'idle'
    this.room = ''
    this.peers.clear()
    this.roster = []
    lab.sim.peers = []
    window.clearTimeout(this.timer)
    this.ws?.close()
    this.ws = null
    settings.set({ multiplayer: false, paused: false })
    this.emit()
  }

  private open() {
    if (!this.want) return
    this.status = 'connecting'
    this.error = ''
    this.emit()
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${proto}://${location.host}/ws`)
    this.ws = ws
    ws.onopen = () => {
      const session = sessionStorage.getItem(SESSION_KEY) ?? ''
      ws.send(JSON.stringify({
        type: 'join',
        callsign: this.want?.callsign,
        room: this.want?.lobby === 'open' ? 'OPEN' : this.want?.room,
        lobby: this.want?.lobby,
        create: this.want?.create,
        session,
      }))
    }
    ws.onmessage = (event) => this.onMessage(String(event.data))
    ws.onclose = () => {
      if (!this.want) return
      this.status = 'connecting'
      this.emit()
      const wait = Math.min(4000, 400 * 2 ** this.retry++)
      this.timer = window.setTimeout(() => this.open(), wait)
    }
    ws.onerror = () => ws.close()
  }

  private onMessage(raw: string) {
    let msg: any
    try { msg = JSON.parse(raw) } catch { return }
    if (msg.type === 'error') {
      this.status = 'error'
      this.error = String(msg.message ?? 'Could not join')
      this.want = null
      this.ws?.close()
      this.emit()
      return
    }
    if (msg.type === 'welcome') {
      this.retry = 0
      this.status = 'online'
      this.selfId = msg.id
      this.room = msg.room
      this.roomT = msg.t
      this.roomWall = performance.now()
      sessionStorage.setItem(SESSION_KEY, msg.session)
      settings.set({
        multiplayer: true,
        massSun: 4.3e6,
        spin: 0,
        realtime: true,
        rate: 1,
        paused: false,
        experiment: 'none',
        view: 'john',
      })
      lab.sim.reset()
      lab.sim.syncCoordinateTime(msg.t)
      lab.sim.ship = { ...lab.sim.ship, tau: msg.t }
      lab.sim.placeMultiplayerSlot(msg.slot ?? 0)
      this.applyRoster(msg.players ?? [], msg.t)
      const first = this.roster[0]
      lab.sim.setTarget(first ? `peer:${first.id}` : 's2')
      history.replaceState(null, '', `${location.pathname}?room=${msg.room}`)
      this.emit()
      return
    }
    if (msg.type === 'roster') {
      this.roomT = msg.t
      this.roomWall = performance.now()
      this.applyRoster(msg.players ?? [], msg.t)
      this.emit()
      return
    }
    if (msg.type === 'state' && msg.player?.id && msg.player.id !== this.selfId) {
      this.roomT = msg.t
      this.roomWall = performance.now()
      this.ingest(msg.player)
    }
  }

  private applyRoster(players: any[], t: number) {
    this.roster = players.filter((p) => p.id !== this.selfId).map((p) => ({
      id: p.id,
      callsign: p.callsign,
      color: p.color,
      landed: p.landed ?? null,
      clock: p.clock ?? 1,
      tau: p.tau ?? 0,
      pos: p.pos ?? null,
    }))
    const live = new Set(this.roster.map((p) => p.id))
    for (const id of [...this.peers.keys()]) if (!live.has(id)) this.peers.delete(id)
    for (const entry of this.roster) {
      if (!entry.pos || this.peers.has(entry.id)) continue
      this.peers.set(entry.id, {
        id: entry.id,
        callsign: entry.callsign,
        color: entry.color,
        pos: entry.pos,
        vel: [0, 0, 0],
        forward: [0, 0, 1],
        up: [0, 1, 0],
        burn: 0,
        rcs: 0,
        legs: entry.landed ? 1 : 0,
        landed: entry.landed,
        tau: entry.tau,
        clock: entry.clock,
        seen: t,
      })
    }
    this.publishPeers()
  }

  private ingest(player: any) {
    const state = player.state
    if (!state) return
    this.peers.set(player.id, {
      id: player.id,
      callsign: player.callsign,
      color: player.color,
      pos: state.p,
      vel: state.v,
      forward: state.f,
      up: state.u,
      burn: state.burn,
      rcs: state.rcs,
      legs: state.legs,
      landed: state.landed,
      tau: state.tau,
      clock: state.clock,
      seen: performance.now(),
    })
    this.publishPeers()
  }

  private publishPeers() {
    const now = performance.now()
    // Coordinate velocity is dx/dT, and the room clock advances by dt / secondsPerM.
    lab.sim.peers = [...this.peers.values()].map((peer) => {
      const ageSec = Math.min(0.4, Math.max(0, (now - peer.seen) / 1000))
      const dTg = ageSec / secondsPerM(4.3e6)
      return {
        ...peer,
        pos: [
          peer.pos[0] + peer.vel[0] * dTg,
          peer.pos[1] + peer.vel[1] * dTg,
          peer.pos[2] + peer.vel[2] * dTg,
        ] as Vec3,
      }
    })
  }

  frame() {
    if (this.mode !== 'multi' || this.status !== 'online') return
    const sim = lab.sim
    const want = this.estimatedT()
    if (Math.abs(sim.T - want) > 0.05) sim.syncCoordinateTime(want)
    else sim.syncCoordinateTime(sim.T + (want - sim.T) * 0.08)
    this.publishPeers()
    const now = performance.now()
    if (now - this.sendAt < 50 || this.ws?.readyState !== WebSocket.OPEN) return
    this.sendAt = now
    const u = sim.ship.u
    const u0 = Math.max(u[0], 0.2)
    this.ws.send(JSON.stringify({
      type: 'state',
      p: sim.johnPos,
      v: [u[1] / u0, u[2] / u0, u[3] / u0],
      f: sim.attitude.forward,
      u: sim.attitude.up,
      burn: sim.mainBurn,
      rcs: Math.min(1, Math.hypot(...sim.rcsTrans)),
      legs: sim.legs,
      landed: sim.landed ? sim.surfaceReadout()?.name ?? 'surface' : null,
      tau: sim.ship.tau,
      clock: 1 / u0,
    }))
  }
}

export const net = new NetClient()

export function peerRangeM(peer: PeerShip) {
  const rel = [
    peer.pos[0] - lab.sim.johnPos[0],
    peer.pos[1] - lab.sim.johnPos[1],
    peer.pos[2] - lab.sim.johnPos[2],
  ]
  return Math.hypot(...rel) * metersPerM(settings.get().massSun)
}

export function locationLabel(peer: { landed: string | null; pos: Vec3 | null }) {
  if (peer.landed) return `Landed on ${peer.landed}`
  if (!peer.pos) return 'Joining'
  let best = ''
  let bestM = Infinity
  const meters = metersPerM(settings.get().massSun)
  for (const body of lab.sim.bodyList()) {
    const d = Math.hypot(peer.pos[0] - body.pos[0], peer.pos[1] - body.pos[1], peer.pos[2] - body.pos[2]) * meters
    if (d < bestM) {
      bestM = d
      best = body.spec.name
    }
  }
  return best && bestM < 2.5e8 ? `Near ${best}` : 'Orbiting Sgr A*'
}
