# Event Horizon Lab: build report

Phases 1 to 4 of `SPEC.md` are implemented. The build is clean, and the physics and UI checks pass. Kerr spin (optional) is **not** implemented. Phase 5 (deployment, tuning on real phones) was out of scope and nothing was published.

## Run it

```powershell
cd C:\Users\alexy\Projects\EventHorizonLab
npm install          # only if node_modules is missing
npm run dev          # development server, prints its URL
npm run build        # tsc -b, then vite build → dist/
npm run preview      # serve the production build
npm test             # physics checks against closed-form results
npm run test:ui      # headless browser check; needs a dev server on port 5180 (npm run dev -- --port 5180)
npm run shots        # regenerate screenshots/ (same server requirement)
```

Scenarios can be opened by URL, e.g. `?exp=missile&fire=inside&view=split`, `?exp=lambda&lam=-3`, `?horizon=firewall&view=split`, `?lapse=1`.
Keys: Space pauses, 1 to 4 switch between John, Mary, Split and Free orbit.

## Results

| Check | Result |
|---|---|
| `npm run build` | Pass, 0 TypeScript errors, 0 Vite errors or warnings |
| Bundle | JS 842 kB (234 kB gzip), CSS 10.1 kB (3.0 kB gzip), HTML 1.0 kB |
| `npm run dev` on port 5180 | HTTP 200 with app HTML, no errors in the server output |
| `npm run preview` on port 5181 | HTTP 200, app loads and runs |
| `npm test` | All pass |
| `npm run test:ui` (against the production build) | 40 of 40 pass, no console errors |
| Headless Chrome screenshots | Rendered on the RTX 2060; `screenshots/preview.png` and others inspected by eye |

Both servers were stopped afterwards, by their own process IDs.

**Performance.** About 60 fps in headless Chrome on the RTX 2060 (viewport around 1050 × 900, Auto). Ultra ran at about 55 fps. The first visit waits for the graphics driver to compile the shader: 3 s to 14 s here, longest while other GPU work was running. A message is shown meanwhile, and later loads are nearly instant. **No real phone was tested**; phone layout and touch were checked only through Chrome's emulation.

## What was built

### Phase 1: ray-traced black hole
- WebGL2 fragment shader. RK4 null geodesics with adaptive steps, smaller near r = 3M and the horizon.
- Volumetric disk using the Novikov-Thorne (Page-Thorne) flux, circular-orbit emitters, exact frequency ratio g, g⁴ beaming, and blackbody color from a Planck/CIE table.
- Procedural stars and Milky Way in GLSL, Einstein ring, photon rings, ACES tone mapping, HDR bloom, FXAA, and supersampling over time while the camera is still.
- Auto / High / Ultra. Auto adapts resolution to frame time. Steps: 280 / 360 / 450 on desktop, 150 / 200 / 240 on mobile.

### Phase 2: John and Mary
- Mary's worldline is integrated in Gullstrand-Painlevé time with no singular step at r = 2M. Her camera uses her true 4-velocity, so aberration and Doppler shift are exact, inside and out.
- Moving objects are intersected at the retarded time along each ray. John therefore sees Mary slow, redden, dim and freeze as a direct result of the ray tracing.
- John, Mary, Split and Free orbit views. Split is side by side, or stacked on portrait phones.

### Phase 3: experiments
1. **Laser clocks**: arrival intervals, 1+z, pulse counts, spacetime diagram with light cones.
2. **Fishing line**: tension formula from the spec, stress gauge, snap, recoil and free fall. With 1 kg on 1 cm² at 10⁸ M☉: steel snaps at 2.555M, Kevlar at 2.250M, nanotube at 2.001M.
3. **Missile**: 0.5c to 0.99c or a laser, fired at 5M, at the horizon, or at 1.5M. Inside, r strictly decreases; the panel also compares the missile's remaining proper time with Mary's.
4. **Spaghettification**: stretch and squeeze in g over 2 m, body graphic, 10 vs 10⁸ M☉.
5. **Photon sphere**: station at 3M, circling laser, and a telescope view of your own light after one trip round the hole.
6. **Λ dial**: ΛM² from −0.004 to +0.0015, with both horizons and the stable-orbit range recomputed.

### Phase 4: frontier physics
- Badges: Established GR, Semiclassical quantum, Speculative quantum gravity.
- Hawking temperature and lifetime, evaporation time-lapse, live Page curve (turnover at 54% of the lifetime).
- Smooth horizon, AMPS firewall, fuzzball, and AdS/CFT hologram with a boundary map.

## Physics checks
`npm test` compares the code with known results, including:
- Infall proper time against the exact cycloid solution (relative error about 10⁻⁷).
- The shader's ray equation, run on the CPU, against a full 4D Gullstrand-Painlevé Hamiltonian integration for a ray starting **inside** the horizon (agreement better than 10⁻⁹).
- Light deflection to second order, the critical impact parameter √27 M, and the late-time redshift growth rate 1/4M.
- 0.5c, 0.9c and 0.99c outward missiles from three radii inside the horizon.

## Simplifications and differences from the spec
- **No Kerr spin**, so no frame dragging, ergosphere or D-shaped shadow.
- **Ray equation.** Rays use x″ = −3ML²x/r⁵ rather than the 4D Hamiltonian. This is the Cartesian form of the spec's Binet equation, exact for any Λ, with energy and Painlevé time carried separately.
- **AdS time coordinate.** The Painlevé river speed becomes imaginary far out when Λ < 0. A static time slice is used there.
- **AdS boundary** is a partly transparent mirror at 40M with at most two reflections. Sky brightness for Λ ≠ 0 is referenced to conserved energy, not to a specific distant emitter.
- **Clock ticks** are in units of M (default 2M), not 1.0 s. One second would be far too short or too long at the two masses. Real times are shown next to them.
- **Object sizes** are hugely exaggerated. Their surfaces are lit artistically, then shifted by the exact g. Laser pulses are drawn as visible glowing blobs.
- **One radial line.** John's station, Mary, probe, missile and pulses share one line. John's camera sits 5° off it, while his numeric readouts use the exact radial formulas.
- **Disk** turbulence is procedural noise, not fluid simulation. Its default peak is 5,400 K; a real 10⁸ M☉ disk would be near 10⁵ K. For Λ ≠ 0 the flux profile is the Λ = 0 one rescaled to the new inner edge.
- **Cable** ignores its own weight and elastic waves. The recoil speed is illustrative.
- **Mary's exposure** adapts to where she looks; otherwise the view inside is mostly white or black.
- **Hawking time-lapse** starts at about 9 × 10¹⁹ kg. Color follows the true temperature, but brightness is compressed. Lifetimes use the photon-only formula. Unruh radiation has no separate readout.
- **Firewall and fuzzball** are drawn as hot static layers 1.5% above the horizon, with invented textures. A real one would look black from far away.
- **Boundary map** is schematic, not a CFT calculation.
- The thinnest photon ring can still show a few bright specks at lower quality or while the camera moves.
