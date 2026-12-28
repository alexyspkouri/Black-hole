import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist')
const port = Number(process.env.PORT || 8787)
const MASS_SUN = 4.3e6
const G = 6.6743e-11
const C = 2.99792458e8
const MSUN = 1.98847e30
const SECONDS_PER_M = (G * MASS_SUN * MSUN) / C ** 3
const METERS_PER_M = (G * MASS_SUN * MSUN) / C ** 2
const NEAR_M = 50_000
const MAX_PLAYERS = 32
const OPEN_ROOM = 'OPEN'
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const COLORS = [
  [0.35, 0.72, 1],
  [1, 0.55, 0.28],
  [0.45, 0.9, 0.55],
  [0.95, 0.45, 0.85],
  [0.95, 0.85, 0.35],
  [0.55, 0.7, 1],
  [1, 0.4, 0.4],
  [0.4, 0.9, 0.9],
]

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

/** @type {Map<string, Room>} */
const rooms = new Map()

function roomTime(room) {
  return (Date.now() - room.started) / 1000 / SECONDS_PER_M
}

function makeCode() {
  let code = ''
  for (let i = 0; i < 4; i++) code += ALPHABET[Math.floor(Math.random() * ALPHABET.length)]
  return code === OPEN_ROOM || rooms.has(code) ? makeCode() : code
}

function cleanCallsign(value) {
  const text = String(value ?? '').replace(/[^\w \-]/g, '').trim().slice(0, 18)
  return text || `Pilot-${Math.floor(1000 + Math.random() * 9000)}`
}

function cleanRoom(value) {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4)
}

function getRoom(code, create) {
  const existing = rooms.get(code)
  if (existing) return existing
  if (!create) return null
  const room = { code, started: Date.now(), players: new Map(), nextSlot: 0 }
  rooms.set(code, room)
  return room
}

function send(ws, payload) {
  if (ws.readyState === 1) ws.send(JSON.stringify(payload))
}

function publicPlayer(player) {
  return {
    id: player.id,
    callsign: player.callsign,
    color: player.color,
    slot: player.slot,
    state: player.state,
  }
}

function roster(room) {
  return [...room.players.values()].filter((p) => p.connected).map((p) => ({
    id: p.id,
    callsign: p.callsign,
    color: p.color,
    landed: p.state?.landed ?? null,
    clock: p.state?.clock ?? 1,
    tau: p.state?.tau ?? 0,
    pos: p.state?.p ?? null,
  }))
}

function broadcastRoster(room) {
  const payload = { type: 'roster', t: roomTime(room), players: roster(room) }
  for (const player of room.players.values()) if (player.connected) send(player.ws, payload)
}

function distanceM(a, b) {
  if (!a?.p || !b?.p) return Infinity
  const dx = a.p[0] - b.p[0]
  const dy = a.p[1] - b.p[1]
  const dz = a.p[2] - b.p[2]
  return Math.hypot(dx, dy, dz) * METERS_PER_M
}

function relayState(room, from) {
  const now = Date.now()
  for (const player of room.players.values()) {
    if (!player.connected || player.id === from.id) continue
    const near = distanceM(from.state, player.state) < NEAR_M
    const minGap = near ? 50 : 280
    const last = player.sentAt.get(from.id) ?? 0
    if (now - last < minGap) continue
    player.sentAt.set(from.id, now)
    send(player.ws, { type: 'state', t: roomTime(room), player: publicPlayer(from) })
  }
}

function dropRoom(room) {
  const live = [...room.players.values()].some((p) => p.connected || Date.now() - p.seen < 20000)
  if (!live) rooms.delete(room.code)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, rooms: rooms.size }))
      return
    }
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '')
    if (path === '/' || path === '') path = '/index.html'
    const file = join(dist, path)
    if (!file.startsWith(dist)) {
      res.writeHead(403)
      res.end('forbidden')
      return
    }
    try {
      const body = await readFile(file)
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' })
      res.end(body)
    } catch {
      const body = await readFile(join(dist, 'index.html'))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(body)
    }
  } catch {
    res.writeHead(500)
    res.end('server error')
  }
})

const wss = new WebSocketServer({ server, path: '/ws' })

wss.on('connection', (ws) => {
  /** @type {any} */
  let player = null
  /** @type {any} */
  let room = null
  ws.on('message', (raw) => {
    let msg
    try {
      msg = JSON.parse(String(raw))
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return
    if (msg.type === 'join') {
      const requested = cleanRoom(msg.room)
      const open = msg.lobby === 'open' || requested === OPEN_ROOM || requested === ''
      const code = open ? OPEN_ROOM : requested
      if (!open && code.length !== 4) {
        send(ws, { type: 'error', message: 'Room codes are 4 characters.' })
        return
      }
      room = getRoom(code, open || msg.create === true || code === OPEN_ROOM)
      if (!room) {
        send(ws, { type: 'error', message: 'No room with that code.' })
        return
      }
      const live = [...room.players.values()].filter((p) => p.connected).length
      const token = String(msg.session ?? '')
      const resumed = token ? [...room.players.values()].find((p) => p.session === token && !p.connected) : null
      if (!resumed && live >= MAX_PLAYERS) {
        send(ws, { type: 'error', message: 'That room is full.' })
        return
      }
      if (resumed) {
        player = resumed
        player.ws = ws
        player.connected = true
        player.callsign = cleanCallsign(msg.callsign || player.callsign)
      } else {
        const id = Math.random().toString(36).slice(2, 10)
        player = {
          id,
          session: token || Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2),
          callsign: cleanCallsign(msg.callsign),
          color: COLORS[room.nextSlot % COLORS.length],
          slot: room.nextSlot++,
          ws,
          connected: true,
          seen: Date.now(),
          state: null,
          sentAt: new Map(),
        }
        room.players.set(player.id, player)
      }
      player.seen = Date.now()
      send(ws, {
        type: 'welcome',
        id: player.id,
        session: player.session,
        room: room.code,
        slot: player.slot,
        color: player.color,
        t: roomTime(room),
        massSun: MASS_SUN,
        players: roster(room),
      })
      broadcastRoster(room)
      return
    }
    if (!player || !room || msg.type !== 'state') return
    const p = msg.p
    const v = msg.v
    if (!Array.isArray(p) || !Array.isArray(v) || p.length !== 3 || v.length !== 3) return
    if (![...p, ...v, msg.tau, msg.clock, msg.burn, msg.legs].every((n) => Number.isFinite(n))) return
    player.state = {
      p: p.map(Number),
      v: v.map(Number),
      f: Array.isArray(msg.f) ? msg.f.map(Number) : [0, 0, 1],
      u: Array.isArray(msg.u) ? msg.u.map(Number) : [0, 1, 0],
      burn: Math.max(0, Math.min(1, Number(msg.burn) || 0)),
      rcs: Math.max(0, Math.min(1, Number(msg.rcs) || 0)),
      legs: Math.max(0, Math.min(1, Number(msg.legs) || 0)),
      landed: typeof msg.landed === 'string' ? msg.landed.slice(0, 16) : null,
      tau: Number(msg.tau),
      clock: Math.max(0, Math.min(2, Number(msg.clock) || 1)),
    }
    player.seen = Date.now()
    relayState(room, player)
  })
  ws.on('close', () => {
    if (!player || !room) return
    player.connected = false
    player.seen = Date.now()
    broadcastRoster(room)
    dropRoom(room)
  })
})

setInterval(() => {
  const now = Date.now()
  for (const room of rooms.values()) {
    for (const player of room.players.values()) {
      if (!player.connected && now - player.seen > 20000) room.players.delete(player.id)
    }
    if (room.players.size === 0) rooms.delete(room.code)
    else broadcastRoster(room)
  }
}, 500)

server.listen(port, '0.0.0.0', () => {
  console.log(`event-horizon-lab listening on ${port}`)
})
