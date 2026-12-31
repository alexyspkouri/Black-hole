import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Camera, ClampToEdgeWrapping, DataTexture, FloatType, GLSL3, HalfFloatType, LinearFilter,
  LinearMipmapLinearFilter, Matrix3, Mesh, NearestFilter, NoBlending, RawShaderMaterial, RedFormat, RepeatWrapping, RGBAFormat, Scene,
  SRGBColorSpace, Texture, TextureLoader, UnsignedByteType, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget, type IUniform,
} from 'three'
import bhFrag from './shaders/blackhole.frag.glsl?raw'
import { accumFrag, compositeFrag, downFrag, fullscreenVert, noiseBakeFrag, upFrag } from './shaders/post.ts'
import { blackbodyTable } from './blackbody.ts'
import { add, cross, fOf, imageDirection, norm, scale, unaberrate, type Vec3 } from '../physics/metric.ts'
import { buildTetrad, localSpeed, staticVelocity } from '../physics/kerr.ts'
import { metersPerM, tidal } from '../physics/units.ts'
import { AXIS, SIDE, UP, WALL, johnWorldPos, type SimObject, type Simulation } from '../sim/Simulation.ts'
import { settings, type Settings } from '../sim/store.ts'

const MAX_OBJ = 16
const ROW_W = 512
const DEG = Math.PI / 180

export type Pane = 'john' | 'mary' | 'free'
export interface ViewCamera {
  pos: Vec3
  right: Vec3
  up: Vec3
  fwd: Vec3
  e: number
  ur: number
  fov: number
}
export interface PaneRect {
  pane: Pane
  /** CSS pixels, origin top-left. */
  x: number
  y: number
  w: number
  h: number
}
export interface Marker {
  id: string
  label: string
  color: string
  x: number
  y: number
  bracket?: boolean
}

/** User-controlled look state, mutated by the gesture handler. */
export class Look {
  free = { az: 62 * DEG, el: 7.5 * DEG, dist: 34, fov: 46 }
  john = { yaw: 0, pitch: 0, fov: 62 }
  mary = { yaw: 0, pitch: 0, fov: 88 }
}

const isMobile = () => matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600

function rotate(fwd: Vec3, right: Vec3, up: Vec3, yaw: number, pitch: number) {
  const mix = (a: Vec3, b: Vec3, c: number, s: number): Vec3 => [a[0] * c + b[0] * s, a[1] * c + b[1] * s, a[2] * c + b[2] * s]
  const f1 = mix(fwd, right, Math.cos(yaw), Math.sin(yaw))
  const r1 = mix(right, fwd, Math.cos(yaw), -Math.sin(yaw))
  return { fwd: mix(f1, up, Math.cos(pitch), Math.sin(pitch)), up: mix(up, f1, Math.cos(pitch), -Math.sin(pitch)), right: r1 }
}

export class LabRenderer {
  readonly gl: WebGLRenderer
  readonly look = new Look()
  hullFeed: 'aft' | 'port' | 'starboard' | null = null
  skyReady = false
  hullCanvas: HTMLCanvasElement | null = null
  private hullTarget: WebGLRenderTarget | null = null
  private hullAt = 0
  readonly mobile = isMobile()
  scale = 1
  fps = 60
  private johnExposure = 1
  private sim: Simulation
  private cam = new Camera()
  private scene = new Scene()
  private mesh: Mesh
  private bh: RawShaderMaterial
  private down: RawShaderMaterial
  private up: RawShaderMaterial
  private comp: RawShaderMaterial
  private hdr: WebGLRenderTarget
  private accum: RawShaderMaterial
  private hist: [WebGLRenderTarget, WebGLRenderTarget]
  private camKeys: string[] = []
  private still = [0, 0]
  private frame = 0
  private lastT = 0
  private mips: WebGLRenderTarget[] = []
  private noise: WebGLRenderTarget
  private rows: DataTexture
  private rowData = new Float32Array(ROW_W * MAX_OBJ)
  private rowKeys: string[] = []
  private css = { w: 1, h: 1 }
  private clock = 0
  private slow = 0
  private fast = 0
  private dirCache = new Map<string, Vec3 | null>()
  private robin = 0
  /** Fixed render scale for automated screenshots. */
  lockScale = 0

  constructor(canvas: HTMLCanvasElement, sim: Simulation) {
    this.sim = sim
    this.gl = new WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' })
    this.gl.autoClear = false
    this.gl.setPixelRatio(1)
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    this.mesh = new Mesh(geo)
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)

    const mat = (fragmentShader: string, uniforms: Record<string, IUniform>) =>
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: fullscreenVert, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending })

    this.noise = new WebGLRenderTarget(512, 512, { type: UnsignedByteType, depthBuffer: false, wrapS: RepeatWrapping, wrapT: RepeatWrapping, minFilter: LinearFilter, magFilter: LinearFilter })
    const bake = mat(noiseBakeFrag, {})
    this.pass(bake, this.noise)
    bake.dispose()

    const bb = new DataTexture(blackbodyTable(), 512, 1, RGBAFormat, FloatType)
    // Half-float would need manual packing; nearest sampling of 512 log-spaced entries is smooth enough.
    bb.minFilter = bb.magFilter = NearestFilter
    bb.wrapS = bb.wrapT = ClampToEdgeWrapping
    bb.needsUpdate = true
    this.rows = new DataTexture(this.rowData, ROW_W, MAX_OBJ, RedFormat, FloatType)
    this.rows.minFilter = this.rows.magFilter = NearestFilter
    this.rows.needsUpdate = true

    const v4s = () => Array.from({ length: MAX_OBJ }, () => new Vector4())
    this.bh = mat(bhFrag, {
      uView: { value: new Vector4() }, uCamPos: { value: new Vector3() }, uCamBasis: { value: new Matrix3() }, uTanFov: { value: 1 },
      uObs: { value: new Vector2() }, uM: { value: 1 }, uLam: { value: 0 }, uRh: { value: 2 }, uT: { value: 0 }, uClock: { value: 0 }, uJitter: { value: new Vector3() }, uGain: { value: 1 },
      uSteps: { value: 300 }, uKappa: { value: 0.06 }, uRSky: { value: 80 }, uWall: { value: 1e9 }, uSkyGain: { value: 1 },
      uSkyMap: { value: null }, uSkyReady: { value: 0 },
      uDiskOn: { value: 1 }, uRin: { value: 6 }, uRout: { value: 24 }, uDiskTemp: { value: 6500 }, uDiskNorm: { value: 1 }, uDiskGain: { value: 1 },
      uDiskSamples: { value: 5 }, uNoise: { value: this.noise.texture }, uBB: { value: bb },
      uObjCount: { value: 0 }, uObjT: { value: v4s() }, uObjP: { value: v4s() }, uJet: { value: v4s() }, uRows: { value: this.rows },
      uAxis: { value: new Vector3(...AXIS) }, uSide: { value: new Vector3(...SIDE) }, uUp: { value: new Vector3(...UP) },
      uSelfSkip: { value: 2 }, uCable: { value: new Vector2(0, -1) }, uCableBreak: { value: 0 }, uLoop: { value: 0 },
      uHorizonMode: { value: 0 }, uHawking: { value: new Vector2() }, uHolo: { value: new Vector2(0, 0.2) },
      uSpin: { value: 0 }, uBand: { value: 0 }, uStretch: { value: 1 }, uJets: { value: 1 }, uErgo: { value: 0 },
      uJohn3D: { value: 0 }, uJohnPos: { value: new Vector3() }, uBeta: { value: new Vector3() },
      uTetT: { value: new Vector4(1, 0, 0, 0) }, uTetR: { value: new Vector4(0, 1, 0, 0) },
      uTetU: { value: new Vector4(0, 0, 1, 0) }, uTetF: { value: new Vector4(0, 0, 0, 1) },
      uTrueScale: { value: 1 }, uShipHalf: { value: 1e-6 }, uDrawJohn: { value: 0 }, uDrawMary: { value: 0 }, uMainBurn: { value: 0 },
      uRcs: { value: new Vector3() },
      uJohnRel: { value: new Vector3() }, uMaryRel: { value: new Vector3() },
      uJohnFwd: { value: new Vector3(0, 0, 1) }, uJohnUp: { value: new Vector3(0, 1, 0) },
      uMaryFwd: { value: new Vector3(0, 0, 1) }, uMaryUp: { value: new Vector3(0, 1, 0) },
      uBodyCount: { value: 0 },
      uBodyRel: { value: Array.from({ length: 5 }, () => new Vector3()) },
      uBodyRad: { value: Array.from({ length: 5 }, () => new Vector4()) },
      uBodyCol: { value: Array.from({ length: 5 }, () => new Vector3()) },
      uBodyVel: { value: Array.from({ length: 5 }, () => new Vector4()) },
      uLegs: { value: 0 }, uDust: { value: 0 }, uMeter: { value: 1 }, uAglM: { value: 1e9 },
      uPeerCount: { value: 0 },
      uPeerRel: { value: Array.from({ length: 8 }, () => new Vector3()) },
      uPeerFwd: { value: Array.from({ length: 8 }, () => new Vector3(0, 0, 1)) },
      uPeerUp: { value: Array.from({ length: 8 }, () => new Vector3(0, 1, 0)) },
      uPeerFx: { value: Array.from({ length: 8 }, () => new Vector4()) },
    })
    this.down = mat(downFrag, { tSrc: { value: null }, uTexel: { value: new Vector2() }, uFirst: { value: 0 } })
    this.up = mat(upFrag, { tSrc: { value: null }, uTexel: { value: new Vector2() }, uGain: { value: 1 } })
    this.up.blending = AdditiveBlending
    this.comp = mat(compositeFrag, {
      tScene: { value: null }, tBloom: { value: null }, uTexel: { value: new Vector2() }, uExposure: { value: 1 }, uBloom: { value: 1 },
      uTime: { value: 0 }, uFade: { value: new Vector4() }, uSplit: { value: new Vector3() },
    })
    this.hdr = this.target(1, 1)
    this.hist = [this.target(1, 1), this.target(1, 1)]
    this.accum = mat(accumFrag, { tSrc: { value: null }, tHist: { value: null }, uBlend: { value: new Vector3(1, 1, 0) } })
    // Peak of the Novikov-Thorne flux, for normalisation
    let peak = 0
    for (let r = 6.01; r < 30; r += 0.01) peak = Math.max(peak, ntFlux(r))
    this.bh.uniforms.uDiskNorm.value = 1 / peak
    this.scale = this.mobile ? Math.min(window.devicePixelRatio || 1, 1.5) : 1
    const blank = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, RGBAFormat, UnsignedByteType)
    blank.needsUpdate = true
    this.bh.uniforms.uSkyMap.value = blank
    this.skyBlank = blank
    this.loadSky()
  }

  private skyBlank: DataTexture | null = null
  private skyTex: Texture | null = null

  private bindSky(tex: Texture) {
    tex.colorSpace = SRGBColorSpace
    tex.flipY = false
    tex.wrapS = RepeatWrapping
    tex.wrapT = ClampToEdgeWrapping
    tex.minFilter = LinearMipmapLinearFilter
    tex.magFilter = LinearFilter
    tex.generateMipmaps = true
    tex.anisotropy = Math.min(8, this.gl.capabilities.getMaxAnisotropy())
    tex.needsUpdate = true
    this.skyTex?.dispose()
    this.skyTex = tex
    this.bh.uniforms.uSkyMap.value = tex
    this.bh.uniforms.uSkyReady.value = 1
    this.skyReady = true
  }

  private loadSky() {
    const loader = new TextureLoader()
    const use = (url: string, next?: () => void) => {
      loader.load(url, (tex) => {
        this.bindSky(tex)
        next?.()
      }, undefined, () => {
        if (url.endsWith('.webp')) use(url.replace('.webp', '.jpg'), next)
        else this.skyReady = true
      })
    }
    use('/starmap_2020_4k.webp', () => {
      if (this.mobile || this.gl.capabilities.maxTextureSize < 8192) return
      use('/starmap_2020_8k.webp')
    })
  }

  private target(w: number, h: number) {
    return new WebGLRenderTarget(w, h, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false })
  }

  private pass(m: RawShaderMaterial, rt: WebGLRenderTarget | null) {
    this.mesh.material = m
    this.gl.setRenderTarget(rt)
    this.gl.render(this.scene, this.cam)
  }

  /** Compile the ray marcher off the main thread where the browser allows it. */
  async prepare() {
    this.mesh.material = this.bh
    await this.gl.compileAsync(this.scene, this.cam)
  }

  resize(w: number, h: number) {
    this.css = { w: Math.max(w, 1), h: Math.max(h, 1) }
  }

  dispose() {
    this.hdr.dispose()
    this.hullTarget?.dispose()
    this.hist.forEach((h) => h.dispose())
    this.mips.forEach((m) => m.dispose())
    this.noise.dispose()
    this.skyTex?.dispose()
    this.skyBlank?.dispose()
    this.gl.dispose()
  }

  panes(): PaneRect[] {
    const { w, h } = this.css
    const v = settings.get().view
    if (v !== 'split') return [{ pane: v, x: 0, y: 0, w, h }]
    if (w >= h) return [{ pane: 'john', x: 0, y: 0, w: w / 2, h }, { pane: 'mary', x: w / 2, y: 0, w: w / 2, h }]
    return [{ pane: 'john', x: 0, y: 0, w, h: h / 2 }, { pane: 'mary', x: 0, y: h / 2, w, h: h / 2 }]
  }

  camera(pane: Pane): ViewCamera {
    const { sim, look } = this
    const g = sim.geo
    if (pane === 'free') {
      const l = look.free
      const max = Math.min(g.lam < 0 ? WALL * 0.93 : 60, sim.rc * 0.93)
      l.dist = Math.max(sim.rh * 1.08, Math.min(l.dist, max))
      const pos: Vec3 = scale([Math.cos(l.el) * Math.cos(l.az), Math.sin(l.el), Math.cos(l.el) * Math.sin(l.az)], l.dist)
      const M = settings.get().hawkingLapse ? sim.lapseMass : 1
      const fwd = norm(scale(pos, -1))
      const right = norm(cross(fwd, [0, 1, 0]))
      return { pos, fwd, right, up: cross(right, fwd), e: Math.sqrt(Math.max(fOf(l.dist, { M, lam: g.lam }), 1e-4)), ur: 0, fov: l.fov }
    }
    const photon = settings.get().experiment === 'photon'
    let pos: Vec3
    let e: number
    let ur = 0
    if (pane === 'john') {
      pos = johnWorldPos(sim, photon)
      e = sim.canPilot ? Math.max(sim.john.e, 0.2) : Math.sqrt(Math.max(fOf(sim.rJ, g), 1e-6))
      ur = sim.canPilot ? sim.john.ur : 0
    } else {
      pos = sim.maryWorld()
      ;({ e, ur } = sim.maryU(sim.T))
    }
    const flying = pane === 'john' && sim.canPilot
    if (flying && this.hullFeed) {
      const half = sim.shipHalf()
      const rightShip = norm(cross(sim.attitude.forward, sim.attitude.up))
      if (this.hullFeed === 'aft') {
        pos = add(add(sim.johnPos, sim.attitude.forward, -half * 5.2), sim.attitude.up, -half * 1.1)
        const fwd = norm(add(scale(sim.attitude.forward, -1), sim.attitude.up, -0.28))
        const right = norm(cross(fwd, sim.attitude.up))
        return { pos, fwd, right, up: cross(right, fwd), e, ur, fov: 68 }
      }
      const side = this.hullFeed === 'port' ? -1 : 1
      pos = add(sim.johnPos, rightShip, side * half * 1.8)
      const fwd = scale(rightShip, side)
      const right = norm(cross(fwd, sim.attitude.up))
      return { pos, fwd, right, up: cross(right, fwd), e, ur, fov: 72 }
    }
    const chase = flying && settings.get().chase
    if (chase) {
      const m = metersPerM(settings.get().massSun)
      const rightShip = norm(cross(sim.attitude.forward, sim.attitude.up))
      // Behind, above, and a little to the side so the 50 m hull reads as a Starship rather than a rear disk.
      pos = add(add(add(sim.johnPos, sim.attitude.forward, -108 / m), sim.attitude.up, 34 / m), rightShip, 46 / m)
    }
    const f0 = flying ? sim.attitude.forward : norm(scale(pos, -1))
    const r0 = flying ? norm(cross(f0, sim.attitude.up)) : norm(cross(f0, [0, 1, 0]))
    const up0 = flying ? norm(cross(r0, f0)) : cross(r0, f0)
    const l = look[pane]
    if (flying && settings.get().cockpit && !chase) {
      l.yaw = 0
      l.pitch = 0
    }
    if (chase) {
      // Look slightly under the hull so the ship sits in the open upper frame, with the nose and sky ahead.
      const m = metersPerM(settings.get().massSun)
      const aim = add(add(sim.johnPos, sim.attitude.forward, 6 / m), sim.attitude.up, -22 / m)
      const fwd = norm(add(aim, pos, -1))
      const right = norm(cross(fwd, sim.attitude.up))
      return { pos, fwd, right, up: cross(right, fwd), e, ur, fov: Math.min(l.fov, 36) }
    }
    const shake = this.cockpitShake(pane)
    const b = rotate(f0, r0, up0, l.yaw + shake.yaw, l.pitch + shake.pitch)
    return { pos, ...b, e, ur, fov: l.fov }
  }

  /** John's camera eases exposure with speed and the Doppler shift in the look direction. */
  private johnGain(c: ViewCamera) {
    const sim = this.sim
    const speed = sim.canPilot ? localSpeed(sim.johnVelocity(), sim.johnPos, 1, settings.get().spin).v : Math.min(0.95, Math.abs(c.ur) / Math.max(c.e, 0.2))
    const vel = sim.canPilot ? sim.johnVelocity() : [1, c.ur, 0, 0]
    const vhat: Vec3 = [vel[1], vel[2], vel[3]]
    const vn = Math.hypot(...vhat) || 1
    const mu = (c.fwd[0] * vhat[0] + c.fwd[1] * vhat[1] + c.fwd[2] * vhat[2]) / vn
    const doppler = Math.sqrt(Math.max(1 - speed * speed, 0.04)) / Math.max(1 - speed * mu, 0.08)
    const target = Math.min(Math.max(1 / Math.pow(Math.max(doppler, 0.35), 1.35), 0.16), 1.35)
    this.johnExposure += (target - this.johnExposure) * 0.08
    return this.johnExposure
  }

  private markerBeta(pane: Pane, c: ViewCamera): Vec3 {
    const s = settings.get()
    if (pane === 'mary') return scale(norm(c.pos), Math.max(-0.95, Math.min(0.95, c.ur / Math.max(c.e, 0.2))))
    if (pane === 'john' && this.sim.canPilot) {
      const sp = localSpeed(this.sim.johnVelocity(), this.sim.johnPos, 1, s.spin)
      const v: Vec3 = [this.sim.johnVelocity()[1], this.sim.johnVelocity()[2], this.sim.johnVelocity()[3]]
      const n = Math.hypot(...v) || 1
      return scale(v, Math.min(sp.v, 0.95) / n)
    }
    return [0, 0, 0]
  }

  private cockpitShake(pane: Pane) {
    const s = settings.get()
    if (!s.cockpit || s.chase || pane === 'free' || pane === 'john' || s.hawkingLapse) return { yaw: 0, pitch: 0 }
    const t = this.clock
    let amp = 0
    if (pane === 'mary') {
      const tide = tidal(Math.max(this.sim.maryR(this.sim.T), 0.05), this.sim.geo.lam, s.massSun).radial
      amp += Math.min(0.014, Math.max(0, Math.log10(Math.max(tide, 1e-4)) - 0.2) * 0.003)
    }
    if (amp < 1e-4) return { yaw: 0, pitch: 0 }
    return { yaw: Math.sin(t * 37.0) * amp, pitch: Math.cos(t * 29.0) * amp * 0.7 }
  }

  private uploadObjects(objs: SimObject[]) {
    const u = this.bh.uniforms
    let dirty = false
    objs.slice(0, MAX_OBJ).forEach((o, i) => {
      const jet = o.id === 'john' ? this.sim.johnJetState() : { throttle: 0, axis: [0, 0, 0] as [number, number, number] }
      ;(u.uJet.value as Vector4[])[i].set(jet.throttle, jet.axis[0], jet.axis[1], jet.axis[2])
      ;(u.uObjT.value as Vector4[])[i].set(o.T0, o.T1, o.type, o.radius)
      if (this.rowKeys[i] !== o.key) {
        this.rowKeys[i] = o.key
        for (let j = 0; j < ROW_W; j++) this.rowData[i * ROW_W + j] = o.at(o.T0 + ((o.T1 - o.T0) * j) / (ROW_W - 1))
        dirty = true
      }
    })
    u.uObjCount.value = Math.min(objs.length, MAX_OBJ)
    if (dirty) this.rows.needsUpdate = true
  }

  private adapt(dt: number, s: Settings) {
    this.fps += (1 / Math.max(dt, 1e-3) - this.fps) * 0.05
    if (this.lockScale) {
      this.scale = this.lockScale
      return
    }
    const dpr = window.devicePixelRatio || 1
    const spin = (s.spin ?? 0) > 0.001 && s.lamMilli === 0
    if (s.quality === 'high') this.scale = this.mobile ? Math.min(dpr, 2) : Math.min(Math.max(dpr, 1.25), 2)
    else if (s.quality === 'ultra') this.scale = Math.min(Math.max(dpr, 1.5), this.mobile ? 2.5 : 3)
    else {
      const hi = Math.min(dpr, this.mobile ? 2 : 1.75) * (spin ? 0.85 : 1)
      const lo = this.mobile ? Math.min(dpr, 1.25) : 1
      if (dt > 0.25) {
        this.scale = Math.max(lo, this.scale * 0.75)
        return
      }
      if (dt > 1 / 45) this.slow++
      else this.slow = Math.max(0, this.slow - 1)
      if (dt < 1 / 56) this.fast++
      else this.fast = Math.max(0, this.fast - 2)
      if (this.slow > 14) {
        this.scale *= 0.87
        this.slow = this.fast = 0
      } else if (this.fast > 150) {
        this.scale *= 1.07
        this.slow = this.fast = 0
      }
      this.scale = Math.max(lo, Math.min(this.scale, hi))
    }
  }

  private quality(s: Settings) {
    const m = this.mobile
    if (s.quality === 'ultra') return { steps: m ? 240 : 450, kappa: m ? 0.05 : 0.035, disk: m ? 5 : 8 }
    if (s.quality === 'high') return { steps: m ? 200 : 360, kappa: m ? 0.06 : 0.045, disk: m ? 4 : 6 }
    const spin = (settings.get().spin ?? 0) > 0.001
    if (spin) return { steps: m ? 72 : 128, kappa: m ? 0.12 : 0.09, disk: m ? 2 : 3 }
    return { steps: m ? 150 : 280, kappa: m ? 0.085 : 0.06, disk: m ? 3 : 5 }
  }

  render(dt: number) {
    const s = settings.get()
    const sim = this.sim
    this.adapt(dt, s)
    if (!s.paused) this.clock += dt
    const W = Math.max(2, Math.round(this.css.w * this.scale))
    const H = Math.max(2, Math.round(this.css.h * this.scale))
    if (this.hdr.width !== W || this.hdr.height !== H) {
      this.hdr.setSize(W, H)
      this.hist.forEach((h) => h.setSize(W, H))
      this.camKeys = []
      this.gl.setSize(W, H, false)
      this.mips.forEach((m) => m.dispose())
      this.mips = []
      let w = W
      let h = H
      for (let i = 0; i < 6 && Math.min(w, h) > 12; i++) {
        w = Math.max(1, w >> 1)
        h = Math.max(1, h >> 1)
        this.mips.push(this.target(w, h))
      }
    }

    const objs = sim.objects().slice(0, MAX_OBJ)
    this.uploadObjects(objs)
    const u = this.bh.uniforms
    const g = sim.geo
    const lapse = s.hawkingLapse
    const m = lapse ? Math.max(sim.lapseMass, 1e-3) : 1
    const q = this.quality(s)
    u.uM.value = m
    u.uLam.value = lapse ? 0 : g.lam
    u.uRh.value = lapse ? 2 * m : sim.rh
    u.uT.value = sim.T
    u.uClock.value = this.clock
    u.uSteps.value = q.steps
    u.uKappa.value = q.kappa * (!lapse && g.lam < 0 ? 0.6 : 1)
    u.uDiskSamples.value = q.disk
    u.uWall.value = !lapse && g.lam < 0 ? WALL : 1e9
    u.uDiskOn.value = s.disk && sim.band && !lapse ? 1 : 0
    if (sim.band) {
      u.uRin.value = sim.band.rin
      u.uRout.value = sim.band.rout
    }
    u.uDiskTemp.value = s.diskTemp
    u.uDiskGain.value = s.spin > 0.001 && s.lamMilli === 0 ? 1.55 : 1.15
    u.uSpin.value = s.lamMilli === 0 ? s.spin : 0
    if (u.uSpin.value > 0.001 && s.quality === 'auto') this.scale = Math.min(this.scale, this.mobile ? Math.min(window.devicePixelRatio || 1, 1.35) : 1.15)
    u.uBand.value = s.band === 'infrared' ? 1 : s.band === 'radio' ? 2 : s.band === 'xray' ? 3 : 0
    const tide = tidal(Math.max(sim.maryR(sim.T), 0.08), g.lam, s.massSun).radial
    u.uStretch.value = 1 + Math.max(0, Math.min(2.4, Math.log10(Math.max(tide, 1e-8)) / 5))
    u.uJets.value = s.showJets ? 1 : 0
    u.uErgo.value = s.showErgo ? 1 : 0
    u.uJohn3D.value = sim.canPilot ? 1 : 0
    ;(u.uJohnPos.value as Vector3).set(...sim.johnPos)
    u.uHorizonMode.value = lapse ? 0 : s.horizon === 'firewall' ? 1 : s.horizon === 'fuzzball' ? 2 : 0
    const Th = 1400 / m
    ;(u.uHawking.value as Vector2).set(Th, lapse && sim.lapse < 1 ? Math.min(0.35 * Math.pow(Th / 1400, 1.35), 40) : 0)
    const probe = objs.findIndex((o) => o.id === 'probe')
    ;(u.uCable.value as Vector2).set(sim.rJ, probe)
    u.uCableBreak.value = sim.cableBreak
    u.uLoop.value = s.experiment === 'photon' && !s.telescope && !lapse ? 1 : 0
    ;(u.uHolo.value as Vector2).set(s.horizon === 'hologram' && g.lam < 0 ? 1 : 0, this.holoWidth())

    this.hdr.scissorTest = true
    const panes = this.panes()
    const sx = W / this.css.w
    const sy = H / this.css.h
    this.frame = (this.frame + 1) % 4096
    const jump = Math.abs(sim.T - this.lastT) > 0.6
    this.lastT = sim.T
    panes.forEach((p, pi) => {
      const c = this.camera(p.pane)
      // A camera that holds still is supersampled over time with sub-pixel jitter.
      const key = JSON.stringify([p, c, s.horizon, s.lamMilli, s.experiment, s.disk, s.diskTemp, s.telescope, s.quality, lapse, sim.epoch])
      this.still[pi] = this.camKeys[pi] === key && !jump ? this.still[pi] + 1 : 0
      this.camKeys[pi] = key
      const st = this.still[pi] > 0 ? 1 : 0
      ;(u.uJitter.value as Vector3).set(st * (halton(this.frame, 2) - 0.5), st * (halton(this.frame, 3) - 0.5), (this.frame * 0.61803) % 1)
      const vx = Math.round(p.x * sx)
      const vy = Math.round((this.css.h - p.y - p.h) * sy)
      const vw = Math.round(p.w * sx)
      const vh = Math.round(p.h * sy)
      this.hdr.viewport.set(vx, vy, vw, vh)
      this.hdr.scissor.set(vx, vy, vw, vh)
      ;(u.uView.value as Vector4).set(vx, vy, vw, vh)
      ;(u.uCamPos.value as Vector3).set(...c.pos)
      ;(u.uCamBasis.value as Matrix3).set(c.right[0], c.up[0], c.fwd[0], c.right[1], c.up[1], c.fwd[1], c.right[2], c.up[2], c.fwd[2])
      ;(u.uObs.value as Vector2).set(c.e, c.ur)
      const spinOn = (s.lamMilli === 0 ? s.spin : 0) > 0.001
      if (spinOn) {
        const vel = p.pane === 'mary'
          ? staticVelocity(c.pos, 1, s.spin)
          : p.pane === 'john'
            ? sim.johnVelocity()
            : staticVelocity(c.pos, 1, s.spin)
        const tet = p.pane === 'john' ? sim.johnTetrad(c.right, c.up, c.fwd) : buildTetrad(c.pos, vel, c.right, c.up, c.fwd, 1, s.spin)
        ;(u.uTetT.value as Vector4).set(...tet.et)
        ;(u.uTetR.value as Vector4).set(...tet.er)
        ;(u.uTetU.value as Vector4).set(...tet.eu)
        ;(u.uTetF.value as Vector4).set(...tet.ef)
      }
      const beta = p.pane === 'mary'
        ? scale(norm(c.pos), Math.max(-0.95, Math.min(0.95, c.ur / Math.max(c.e, 0.2))))
        : p.pane === 'john' && sim.canPilot
          ? (() => {
              const sp = localSpeed(sim.johnVelocity(), sim.johnPos, 1, s.spin)
              const v: Vec3 = [sim.johnVelocity()[1], sim.johnVelocity()[2], sim.johnVelocity()[3]]
              const n = Math.hypot(...v) || 1
              return scale(v, Math.min(sp.v, 0.95) / n) 
            })()
          : ([0, 0, 0] as Vec3)
      ;(u.uBeta.value as Vector3).set(...beta)
      const mary = sim.maryWorld()
      const johnRel: Vec3 = [sim.johnPos[0] - c.pos[0], sim.johnPos[1] - c.pos[1], sim.johnPos[2] - c.pos[2]]
      const maryRel: Vec3 = [mary[0] - c.pos[0], mary[1] - c.pos[1], mary[2] - c.pos[2]]
      const range = sim.shipMeshRange()
      u.uShipHalf.value = sim.shipHalf()
      u.uTrueScale.value = s.hawkingLapse ? 0 : 1
      const chase = p.pane === 'john' && sim.canPilot && s.chase
      u.uDrawJohn.value = (p.pane !== 'john' || chase) && Math.hypot(...johnRel) < range ? 1 : 0
      u.uDrawMary.value = p.pane !== 'mary' && sim.maryPresent && Math.hypot(...maryRel) < range ? 1 : 0
      u.uMainBurn.value = sim.mainBurn
      ;(u.uRcs.value as Vector3).set(...sim.rcsTrans)
      ;(u.uJohnRel.value as Vector3).set(...johnRel)
      ;(u.uMaryRel.value as Vector3).set(...maryRel)
      ;(u.uJohnFwd.value as Vector3).set(...sim.attitude.forward)
      ;(u.uJohnUp.value as Vector3).set(...sim.attitude.up)
      ;(u.uMaryFwd.value as Vector3).set(...sim.maryAttitude.forward)
      ;(u.uMaryUp.value as Vector3).set(...sim.maryAttitude.up)
      u.uTanFov.value = tanFov(c.fov, p)
      u.uRSky.value = Math.max(180, Math.hypot(...c.pos) * 1.6)
      const bodies = sim.bodyList()
      u.uBodyCount.value = s.experiment === 'none' && !lapse ? Math.min(5, bodies.length) : 0
      bodies.slice(0, 5).forEach((body, i) => {
        ;(u.uBodyRel.value as Vector3[])[i].set(body.pos[0] - c.pos[0], body.pos[1] - c.pos[1], body.pos[2] - c.pos[2])
        ;(u.uBodyRad.value as Vector4[])[i].set(body.radius, body.relief, body.spec.seed, body.spec.ice ? 1 : 0)
        ;(u.uBodyCol.value as Vector3[])[i].set(...body.spec.color)
        const spin = body.spec.kind === 'star' ? -1 : body.spec.ice ? sim.T * 0.015 : sim.T * 0.021
        ;(u.uBodyVel.value as Vector4[])[i].set(body.vel[0], body.vel[1], body.vel[2], spin)
      })
      u.uLegs.value = sim.legs
      u.uMeter.value = metersPerM(s.massSun)
      u.uAglM.value = sim.surfaceReadout()?.aglM ?? 1e9
      const surf = sim.surfaceReadout()
      u.uDust.value = surf && (sim.mainBurn > 0.05 || sim.landed) && surf.aglM < 800 ? Math.min(1, sim.mainBurn + (sim.landed ? 0.15 : 0)) : 0
      const peerRange = sim.shipMeshRange()
      const nearPeers = sim.peers
        .map((peer) => ({ peer, dist: Math.hypot(peer.pos[0] - c.pos[0], peer.pos[1] - c.pos[1], peer.pos[2] - c.pos[2]) }))
        .filter((item) => item.dist < peerRange)
        .sort((a, b) => a.dist - b.dist)
        .slice(0, 8)
      u.uPeerCount.value = nearPeers.length
      nearPeers.forEach((item, i) => {
        const peer = item.peer
        ;(u.uPeerRel.value as Vector3[])[i].set(peer.pos[0] - c.pos[0], peer.pos[1] - c.pos[1], peer.pos[2] - c.pos[2])
        ;(u.uPeerFwd.value as Vector3[])[i].set(...peer.forward)
        ;(u.uPeerUp.value as Vector3[])[i].set(...peer.up)
        ;(u.uPeerFx.value as Vector4[])[i].set(peer.burn, peer.rcs, peer.legs, peer.color[2] > peer.color[0] ? 1 : 0)
      })
      const own = p.pane === 'mary' ? 'mary' : p.pane === 'john' ? 'john' : ''
      objs.forEach((o, i) => (u.uObjP.value as Vector4[])[i].set(o.e, o.before ? 1 : 0, o.after ? 1 : 0, o.id === own || (o.id === 'pulse' && own && o.type === (own === 'mary' ? 4 : 5)) ? 1 : 0))
      // Mary never sees her own hull; John at 3M sees his once light has gone round the hole.
      u.uSelfSkip.value = p.pane === 'mary' ? 1e9 : 2
      u.uGain.value = p.pane === 'mary' ? maryGain(c) : p.pane === 'john' ? this.johnGain(c) : 1
      u.uHorizonMode.value = Math.hypot(...c.pos) < sim.rh ? 0 : u.uHorizonMode.value
      this.pass(this.bh, this.hdr)
    })
    this.hdr.viewport.set(0, 0, W, H)
    this.hdr.scissorTest = false

    // Average more frames while paused, when nothing in the scene can smear.
    const w = (n: number) => Math.max(1 / (n + 1), s.paused ? 0.02 : 0.14)
    const au = this.accum.uniforms
    au.tSrc.value = this.hdr.texture
    au.tHist.value = this.hist[0].texture
    ;(au.uBlend.value as Vector3).set(w(this.still[0]), w(this.still[1]), panes.length < 2 ? 0 : this.css.w >= this.css.h ? 1 : 2)
    this.pass(this.accum, this.hist[1])
    this.hist.reverse()
    const hdr = this.hist[0]

    let src: WebGLRenderTarget = hdr
    this.mips.forEach((mip, i) => {
      this.down.uniforms.tSrc.value = src.texture
      ;(this.down.uniforms.uTexel.value as Vector2).set(1 / src.width, 1 / src.height)
      this.down.uniforms.uFirst.value = i === 0 ? 1 : 0
      this.pass(this.down, mip)
      src = mip
    })
    for (let i = this.mips.length - 1; i > 0; i--) {
      const a = this.mips[i]
      this.up.uniforms.tSrc.value = a.texture
      ;(this.up.uniforms.uTexel.value as Vector2).set(1 / a.width, 1 / a.height)
      this.up.uniforms.uGain.value = 0.8
      this.pass(this.up, this.mips[i - 1])
    }
    const cu = this.comp.uniforms
    cu.tScene.value = hdr.texture
    cu.tBloom.value = this.mips[0]?.texture ?? hdr.texture
    ;(cu.uTexel.value as Vector2).set(1 / W, 1 / H)
    cu.uExposure.value = s.exposure
    cu.uBloom.value = s.bloom * 0.16
    ;(cu.uSplit.value as Vector3).set(panes.length < 2 ? 0 : this.css.w >= this.css.h ? 1 : 2, W, H)
    const [fa, wa] = this.fade(panes[0].pane)
    const [fb, wb] = panes[1] ? this.fade(panes[1].pane) : [0, 0]
    ;(cu.uFade.value as Vector4).set(fa, wa, fb, wb)
    this.pass(this.comp, null)
    if (this.hullCanvas && settings.get().hullCam !== 'off' && performance.now() - this.hullAt > 180) {
      this.hullAt = performance.now()
      this.drawHullFeed(this.hullCanvas)
    }
  }

  /** Low-rate hull camera for the cockpit picture-in-picture. */
  drawHullFeed(canvas: HTMLCanvasElement) {
    const mode = settings.get().hullCam
    if (mode === 'off' || !this.sim.canPilot) return
    this.hullFeed = mode
    const cam = this.camera('john')
    this.hullFeed = null
    const u = this.bh.uniforms
    const W = canvas.width
    const H = canvas.height
    if (!this.hullTarget || this.hullTarget.width !== W || this.hullTarget.height !== H) {
      this.hullTarget?.dispose()
      this.hullTarget = new WebGLRenderTarget(W, H, { type: UnsignedByteType, format: RGBAFormat, depthBuffer: false })
    }
    const target = this.hullTarget
    const prevSteps = u.uSteps.value
    u.uSteps.value = this.mobile ? 48 : 80
    ;(u.uView.value as Vector4).set(0, 0, W, H)
    ;(u.uCamPos.value as Vector3).set(...cam.pos)
    ;(u.uCamBasis.value as Matrix3).set(cam.right[0], cam.up[0], cam.fwd[0], cam.right[1], cam.up[1], cam.fwd[1], cam.right[2], cam.up[2], cam.fwd[2])
    ;(u.uObs.value as Vector2).set(cam.e, cam.ur)
    u.uTanFov.value = Math.tan((cam.fov * Math.PI) / 360)
    const johnRel: Vec3 = [this.sim.johnPos[0] - cam.pos[0], this.sim.johnPos[1] - cam.pos[1], this.sim.johnPos[2] - cam.pos[2]]
    u.uDrawJohn.value = 1
    ;(u.uJohnRel.value as Vector3).set(...johnRel)
    this.mesh.material = this.bh
    this.gl.setRenderTarget(target)
    this.gl.setViewport(0, 0, W, H)
    this.gl.render(this.scene, this.cam)
    const pixels = new Uint8Array(W * H * 4)
    this.gl.readRenderTargetPixels(target, 0, 0, W, H, pixels)
    this.gl.setRenderTarget(null)
    u.uSteps.value = prevSteps
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const image = ctx.createImageData(W, H)
    for (let y = 0; y < H; y++) {
      const src = (H - 1 - y) * W * 4
      image.data.set(pixels.subarray(src, src + W * 4), y * W * 4)
    }
    ctx.putImageData(image, 0, 0)
  }

  /** CFT excitation width: UV/IR relation (deeper = more spread out), then thermalised. */
  private holoWidth() {
    const r = this.sim.maryR(this.sim.T)
    return 0.16 + 1.5 * Math.pow(Math.max(0, 1 - r / this.sim.r0), 1.6)
  }

  private fade(pane: Pane): [number, number] {
    const { sim } = this
    if (settings.get().hawkingLapse) {
      const d = Math.abs(sim.lapse - 1)
      return d < 0.02 ? [1 - d / 0.02, 1] : [0, 0]
    }
    const p = sim.path
    if (pane !== 'mary' || !p || (p.end !== 'singularity' && p.end !== 'surface')) return [0, 0]
    const left = p.T[p.T.length - 1] - sim.T
    if (p.end === 'surface') return left > 0.6 ? [0, 0] : left > 0 ? [1 - left / 0.6, 1] : [1, Math.max(0, 1 + left / 3)]
    return left < 0.12 ? [Math.min(1, 1 - left / 0.12), 0] : [0, 0]
  }

  /** Screen positions of objects, using the actual lensed, light-delayed primary image. */
  markers(): (Marker & { pane: Pane })[] {
    const s = settings.get()
    if (!s.labels || s.hawkingLapse) return []
    const { sim } = this
    const out: (Marker & { pane: Pane })[] = []
    const objs = sim.objects().filter((o) => o.id !== 'pulse')
    const bodies = s.experiment === 'none' ? sim.bodyList() : []
    let k = 0
    this.robin++
    for (const p of this.panes()) {
      const c = this.camera(p.pane)
      if (p.pane === 'john' && s.experiment === 'photon') continue
      for (const o of objs) {
        if (o.id === p.pane) continue
        const key = p.pane + o.id
        let d: Vec3 | null | undefined
        const slot = k++
        if (!this.dirCache.has(key) || (slot + this.robin) % 3 === 0) {
          const vis = (T: number) => (T >= o.T0 || o.before) && (T <= o.T1 || o.after)
          const fresh = vis(sim.T) || o.id === 'mary' || o.id === 'john'
            ? imageDirection(c.pos, sim.T, c.e, c.ur, (T) => (vis(T) || o.id === 'mary' || o.id === 'john' ? o.worldAt(T) : null), sim.geo)
            : null
          this.dirCache.set(key, fresh)
        }
        d = this.dirCache.get(key)
        if (!d) continue
        const beta = this.markerBeta(p.pane, c)
        d = unaberrate(d, beta)
        const z = d[0] * c.fwd[0] + d[1] * c.fwd[1] + d[2] * c.fwd[2]
        if (z < 0.05) continue
        const t = tanFov(c.fov, p)
        const px = (d[0] * c.right[0] + d[1] * c.right[1] + d[2] * c.right[2]) / z / t
        const py = (d[0] * c.up[0] + d[1] * c.up[1] + d[2] * c.up[2]) / z / t
        const x = p.x + p.w / 2 + (px * p.h) / 2
        const y = p.y + p.h / 2 - (py * p.h) / 2
        if (x < p.x + 8 || x > p.x + p.w - 8 || y < p.y + 8 || y > p.y + p.h - 8) continue
        const base = LABELS[o.id as keyof typeof LABELS]
        const craft = o.id === 'john' || o.id === 'mary'
        let label = base.label
        if (craft && (p.pane === 'john' || p.pane === 'mary' || p.pane === 'free')) {
          const read = sim.targetReadout()
          const range = read.meters < 1000 ? `${read.meters.toFixed(0)} m` : read.meters < 1e7 ? `${(read.meters / 1000).toFixed(2)} km` : `${(read.meters / read.rs).toFixed(3)} r_s`
          if ((p.pane === 'john' && o.id === 'mary') || (p.pane === 'mary' && o.id === 'john') || p.pane === 'free')
            label = `${base.label} · ${range}`
        }
        out.push({ pane: p.pane, id: key, x, y, label, color: base.color, bracket: craft })
      }
      for (const peer of sim.peers) {
        const rel: Vec3 = [peer.pos[0] - c.pos[0], peer.pos[1] - c.pos[1], peer.pos[2] - c.pos[2]]
        const dist = Math.hypot(...rel) || 1
        let d: Vec3 = [rel[0] / dist, rel[1] / dist, rel[2] / dist]
        d = unaberrate(d, this.markerBeta(p.pane, c))
        const z = d[0] * c.fwd[0] + d[1] * c.fwd[1] + d[2] * c.fwd[2]
        if (z < 0.05) continue
        const t = tanFov(c.fov, p)
        const px = (d[0] * c.right[0] + d[1] * c.right[1] + d[2] * c.right[2]) / z / t
        const py = (d[0] * c.up[0] + d[1] * c.up[1] + d[2] * c.up[2]) / z / t
        const x = p.x + p.w / 2 + (px * p.h) / 2
        const y = p.y + p.h / 2 - (py * p.h) / 2
        if (x < p.x + 8 || x > p.x + p.w - 8 || y < p.y + 8 || y > p.y + p.h - 8) continue
        const meters = dist * metersPerM(s.massSun)
        const rangeLabel = meters < 1000 ? `${meters.toFixed(0)} m` : meters < 1e7 ? `${(meters / 1000).toFixed(2)} km` : `${(meters / (2 * metersPerM(s.massSun))).toFixed(3)} r_s`
        const selected = sim.targetId === `peer:${peer.id}`
        out.push({
          pane: p.pane,
          id: `${p.pane}-peer-${peer.id}`,
          x, y,
          label: `${peer.callsign} · ${rangeLabel} · dτ/dt ${peer.clock.toFixed(3)}`,
          color: selected ? '#ffe08a' : '#9ad7ff',
          bracket: true,
        })
      }
      for (const body of bodies) {
        const rel: Vec3 = [body.pos[0] - c.pos[0], body.pos[1] - c.pos[1], body.pos[2] - c.pos[2]]
        const dist = Math.hypot(...rel) || 1
        let d: Vec3 = [rel[0] / dist, rel[1] / dist, rel[2] / dist]
        d = unaberrate(d, this.markerBeta(p.pane, c))
        const z = d[0] * c.fwd[0] + d[1] * c.fwd[1] + d[2] * c.fwd[2]
        if (z < 0.05) continue
        const t = tanFov(c.fov, p)
        const px = (d[0] * c.right[0] + d[1] * c.right[1] + d[2] * c.right[2]) / z / t
        const py = (d[0] * c.up[0] + d[1] * c.up[1] + d[2] * c.up[2]) / z / t
        const x = p.x + p.w / 2 + (px * p.h) / 2
        const y = p.y + p.h / 2 - (py * p.h) / 2
        if (x < p.x + 8 || x > p.x + p.w - 8 || y < p.y + 8 || y > p.y + p.h - 8) continue
        const selected = sim.targetId === body.spec.id
        out.push({ pane: p.pane, id: p.pane + body.spec.id, x, y, label: body.spec.name, color: selected ? '#ffe08a' : '#d5deea', bracket: selected })
      }
    }
    return out
  }
}

const LABELS = {
  john: { label: 'John', color: '#3987e5' },
  mary: { label: 'Mary', color: '#d95926' },
  missile: { label: 'Missile', color: '#199e70' },
  probe: { label: 'Probe', color: '#e8c15a' },
}

/** FOV applies to the shorter screen axis up to a point, so portrait phones still frame the disk. */
function tanFov(fov: number, p: { w: number; h: number }) {
  const t = Math.tan((fov * DEG) / 2)
  const a = p.w / p.h
  return a < 1.35 ? t * Math.min(1.35 / a, 2.8) : t
}

/** Mary's camera adapts its exposure to the Doppler shift in the direction she looks. */
function maryGain(c: ViewCamera) {
  const nr = (c.fwd[0] * c.pos[0] + c.fwd[1] * c.pos[1] + c.fwd[2] * c.pos[2]) / Math.hypot(...c.pos)
  return Math.min(Math.max(Math.pow(Math.max(c.e - nr * c.ur, 0.3), 2.5), 0.12), 12)
}

function halton(i: number, b: number) {
  let f = 1
  let r = 0
  for (let k = i + 1; k > 0; k = Math.floor(k / b)) {
    f /= b
    r += f * (k % b)
  }
  return r
}

function ntFlux(rb: number) {
  const x = Math.sqrt(rb)
  const s3 = Math.sqrt(3)
  const s6 = Math.sqrt(6)
  const br = x - s6 + 0.5 * s3 * Math.log(((x + s3) * (s6 - s3)) / ((x - s3) * (s6 + s3)))
  return Math.max(br, 0) / ((rb - 3) * rb * rb * x)
}
