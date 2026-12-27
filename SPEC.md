# Event Horizon Lab — 3D Photorealistic Black Hole & Spacetime Simulator
**Build Spec for Claude Code (Opus)**

## 1. Vision & Goals
Build a shareable, mobile- and desktop-friendly **3D photorealistic General Relativity simulator** in the browser where users can fly around, hover near, and fall *into* a black hole while running classic relativity thought experiments and switching live between observers (**John** outside vs. **Mary** falling in).

- **Visual bar:** *Interstellar* / Gargantua-grade realism — physically based curved-spacetime raymarching, Doppler-beamed relativistic accretion disk, true gravitational lensing of stars and Milky Way, photon rings, relativistic aberration, and ACES HDR bloom.
- **Physics bar:** Real horizon-penetrating General Relativity equations (no faked straight-line lensing, no coordinate crash at the event horizon).
- **Accessibility:** Runs at 60 fps on desktop and 30–60 fps on modern phones (Safari/Chrome) with touch controls and zero install; deploys as a static web app (Vercel / Cloudflare Pages / Netlify) with a shareable link.

---

## 2. Tech Stack
- **Frontend:** Vite + React + TypeScript
- **3D & Shaders:** Three.js with a full-screen custom **WebGL2 GLSL fragment shader** for curved-spacetime GPU raymarching, plus lightweight 3D HUD/marker projection and ACES Filmic tone mapping + selective bloom post-processing.
- **Adaptive Mobile Performance:**
  - Detect mobile/touch GPU and automatically scale render resolution (`0.65x–1.0x` DPR) and raymarch step budget (`120–240` steps on mobile, `250–450` on desktop) with a manual quality toggle (`Auto / High / Ultra`).
  - Touch controls: 1-finger drag to look/orbit, 2-finger pinch to zoom, compact collapsible experiment drawer so the 3D viewport stays front and center.

---

## 3. Core Physics Engine (General Relativity — No Coordinate Singularity)
General Relativity already contains Special Relativity locally, so **GR alone powers 100% of the realistic visuals and macroscopic thought experiments.**

### 3.1 Spacetime Metric & Horizon-Penetrating Coordinates
Use **Gullstrand–Painlevé ("river model") coordinates** $(T, r, \theta, \phi)$ for Schwarzschild–(Anti-)de Sitter spacetime (geometric units $G = c = 1$):

$$ds^2 = -f(r)\,dT^2 + 2\sqrt{1 - f(r)}\,dT\,dr + dr^2 + r^2\left(d\theta^2 + \sin^2\theta\,d\phi^2\right)$$

where:
$$f(r) = 1 - \frac{2M}{r} - \frac{\Lambda}{3}r^2$$

- **Why Gullstrand–Painlevé:** Space flows inward like a river at velocity $v_{\text{river}}(r) = -\sqrt{1 - f(r)}$. At the event horizon $r_+ = 2M$ (for $\Lambda = 0$), $v_{\text{river}} = -c$, yet the metric is **completely smooth and finite**! Mary's worldline and incoming light rays pass straight across $r = 2M$ without any division by zero.
- **Optional Spin Mode (Kerr Metric):** Support toggling black hole spin $a/M \in [0, 0.998]$ using **Doran / Kerr–Schild** horizon-penetrating coordinates to show frame-dragging, the ergosphere, and the asymmetric D-shaped shadow.
- **Black Hole Mass Scale Selector:**
  - *Stellar-mass* ($10\,M_\odot$): extreme tidal forces — spaghettification kills Mary *outside* the horizon.
  - *Supermassive / Gargantua-class* ($10^8\,M_\odot$): gentle horizon tides — Mary crosses $r = 2M$ feeling almost nothing, only getting torn apart much deeper inside.

### 3.2 GPU Curved-Spacetime Raymarching (GLSL)
For every pixel on the active observer's camera:
1. Build the local orthonormal tetrad of the camera (accounting for the observer's 4-velocity $u^\mu$, including **relativistic aberration** and **Lorentz boost** as Mary accelerates inward!).
2. Integrate the null geodesic backward using **4th-order Runge–Kutta (RK4)** with adaptive step size (smaller steps near the photon sphere $r = 3M$ and horizon $r = 2M$):
   $$\frac{d^2 u}{d\phi^2} = 3Mu^2 - u \quad (u = 1/r)$$
   or full 4D Hamiltonian geodesic integration in Gullstrand–Painlevé coordinates so inside-horizon rays are exact.
3. **Frequency Shift (Redshift / Blueshift) & Intensity:**
   Compute the exact photon frequency ratio between emitter and observer:
   $$g = \frac{\nu_{\text{obs}}}{\nu_{\text{emit}}} = \frac{(k_\mu u^\mu)_{\text{obs}}}{(k_\mu u^\mu)_{\text{emit}}}$$
   Scale bolometric intensity by the relativistic Liouville invariant **$I_{\text{obs}} = g^4 I_{\text{emit}}$** and shift the emission temperature $T_{\text{obs}} = g\,T_{\text{emit}}$ through a physically based blackbody RGB lookup.
4. **Photorealistic Visual Layers:**
   - **Accretion Disk:** Volumetric equatorial slab ($r_{\text{ISCO}} = 6M$ to $r_{\text{out}} = 24M$, or tighter for spinning Kerr) with Novikov–Thorne radial temperature falloff $T(r) \propto r^{-3/4}$, multi-octave animated Keplerian shear noise, and strong $g^4$ Doppler beaming (bright blue-white approaching side, deep ember-red receding side).
   - **Lensed Starfield & Milky Way:** Procedural high-dynamic-range celestial sphere + Milky Way dust band sampled by the final asymptotic ray direction, producing true **Einstein rings** and bright **$n=1, 2$ photon rings**.
   - **3D Scene Objects:** Render John's station, Mary's probe/ship, fired missiles, laser pulses, and fishing line segments along their true curved worldlines (ray-marched or projected via null geodesic intersection).

### 3.3 Dual-Observer Sync (John vs. Mary)
- **Cameras:** Instant toggle between **John (External Hovering/Orbiting Observer)**, **Mary (Infalling Observer)**, **Split-Screen (John + Mary side by side)**, and **Free 3D Orbit**.
- **Exact Light-Time & Signal Sync:**
  - Track both proper times: $\tau_{\text{John}}$ and $\tau_{\text{Mary}}$.
  - **John's view of Mary:** As Mary approaches $r = 2M$, light rays she emits take longer and longer to climb out to John. John sees her ship slow down, her clock ticks stretch apart, her color shift deep red and dim ($g^4 \to 0$), and her image asymptotically freeze just above the horizon — he *never* sees her cross.
  - **Mary's view:** She crosses $r = 2M$ smoothly in finite proper time $\tau_{\text{Mary}}$. Looking back, she **still receives John's light rays** even inside the horizon! Because of relativistic aberration and gravitational shift, the outside universe warps into a shrinking, bright ring behind her as she approaches $r = 0$.

---

## 4. Interactive Thought Experiments (Game-Like Sandbox)
Each experiment can be triggered live from the HUD while watching from John's view, Mary's view, or Split-Screen:

1. **Synchronized Laser Clocks:**
   - John and Mary each emit a light pulse every `1.0 s` of their own proper time.
   - Displays live pulse-arrival interval, redshift factor $1 + z$, and a spacetime light-cone mini-map showing why John's pulses catch Mary inside the horizon while Mary's post-horizon pulses never escape.
2. **The Fishing Line / Tether Experiment:**
   - John lowers a probe on a cable from his safe radius toward $r = 2M$.
   - Computes exact local static tension:
     $$T_{\text{local}}(r) = \frac{m\,M}{r^2 \sqrt{1 - 2M/r}}$$
   - Displays a live **Cable Stress Gauge** (compared against steel, Kevlar, and carbon nanotube tensile limits). As the probe nears $r = 2M$, tension diverges to infinity and the line visibly **snaps** — showing why you can never "dip a camera inside and pull it back out."
3. **Mary Fires a Missile (Outside, At, and Inside the Horizon):**
   - Mary aims straight *outward* (away from the singularity) and fires a rocket/missile (configurable speed $0.5c \to 0.99c$, or a laser pulse).
   - **Outside $r > 2M$:** Escapes to John if above escape velocity, or arcs back.
   - **Inside $r < 2M$:** Even at $0.99c$ aimed straight outward, the tilted light cones force the missile's radius $r$ to **strictly decrease** toward $r = 0$. Both Mary and the missile hit the singularity (actually, trying to fire rockets inside the horizon can even *shorten* Mary's remaining proper time compared to free-fall!).
4. **Spaghettification / Tidal Force Experiment:**
   - Live radial stretching $\Delta a_r = \frac{2GM}{r^3}\Delta L$ and transverse compression $\Delta a_\perp = -\frac{GM}{r^3}\Delta L$ across a 2-meter human body (in $g$'s).
   - Toggle between $10\,M_\odot$ and $10^8\,M_\odot$ to feel the dramatic difference at the horizon.
5. **Photon Sphere & Self-Seeing Orbit ($r = 3M$):**
   - Park near $r = 3M$ where light orbits in circles — look sideways and see lensed multiple images of your own ship / laser beam wrapping all the way around the black hole.
6. **Cosmological Constant $\Lambda$ Dial (AdS vs. Flat vs. de Sitter):**
   - Sweep $\Lambda$ negative (AdS confining box where outgoing light bounces back from the boundary) or positive (our accelerating de Sitter cosmos with an outer cosmological horizon $r_c$).

---

## 5. Layer 2: Quantum Mechanics & String Theory ("Frontier Physics" Toggles)
Keep a clear UI badge separating **Established Relativity (GR)** from **Semiclassical Quantum** and **Speculative Quantum Gravity Hypotheses** so users always know what is proven vs. open research:

1. **Semiclassical QFT Mode (Hawking Radiation & Unruh Glow):**
   - Real Hawking temperature $T_H = \frac{\hbar c^3}{8\pi G M k_B}$ and evaporation timescale readout, plus a "Micro Black Hole / Time-Lapse" toggle to visually watch Hawking glow brighten as the black hole shrinks.
   - Live **Page Curve** mini-graph showing entanglement entropy rising and turning over as Hawking radiation carries information out.
2. **Horizon Hypothesis Selector (What happens to Mary at $r = 2M$?):**
   - **Smooth Horizon (Standard GR):** Equivalence principle holds; Mary crosses uneventfully.
   - **AMPS Firewall (Information Paradox Hypothesis):** A searing curtain of ultra-high-energy quanta at $r = 2M$ incinerates Mary on contact.
   - **String Theory Fuzzball:** No empty interior or singularity — Mary encounters a dense, glowing horizon-sized surface of string/brane microstates at $r = 2M$.
   - **AdS/CFT Hologram Mode (when $\Lambda < 0$):** Shows a live 2D boundary CFT map where Mary falling deeper into the bulk appears as a localized excitation spreading and thermalizing on the boundary.

---

## 6. Phased Implementation Plan for Claude Code (Opus)
1. **Phase 1 — Photorealistic 3D Black Hole Shader:** Set up Vite + React + TS + Three.js, build the GLSL RK4 curved-spacetime raymarcher, volumetric Doppler-beamed accretion disk, lensed Milky Way starfield, ACES bloom, and mobile adaptive quality.
2. **Phase 2 — Horizon-Penetrating Dual Observers:** Implement Gullstrand–Painlevé worldline integration for John & Mary, exact redshift/aberration camera transforms, and live `[John | Mary | Split-Screen | Free Orbit]` switching.
3. **Phase 3 — Thought Experiment Toolkit:** Add Laser Clocks, Fishing Line (with tensile stress & snap physics), Outward Missile Launch (outside vs. inside horizon), Tidal Force / Mass-Scale toggle, and Photon Sphere preset.
4. **Phase 4 — AdS/dS $\Lambda$ Mode & Quantum/String Theory Frontier Toggles:** Add $\Lambda$ background switching, Hawking radiation time-lapse, Page curve HUD, and the Smooth / Firewall / Fuzzball / AdS-CFT toggles.
5. **Phase 5 — Polish & Deploy:** Tune mobile touch UX, verify 30–60 fps on phones, and build production bundle ready for Vercel / Cloudflare Pages sharing.
