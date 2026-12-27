// Planck spectrum → CIE 1931 (Wyman et al. 2013 analytic fit) → linear sRGB chromaticity.
const lobe = (x: number, a: number, m: number, s1: number, s2: number) => {
  const t = (x - m) * (x < m ? s1 : s2)
  return a * Math.exp(-0.5 * t * t)
}
const X = (l: number) => lobe(l, 0.362, 442, 0.0624, 0.0374) + lobe(l, 1.056, 599.8, 0.0264, 0.0323) + lobe(l, -0.065, 501.1, 0.049, 0.0382)
const Y = (l: number) => lobe(l, 0.821, 568.8, 0.0213, 0.0247) + lobe(l, 0.286, 530.9, 0.0613, 0.0322)
const Z = (l: number) => lobe(l, 1.217, 437, 0.0845, 0.0278) + lobe(l, 0.681, 459, 0.0385, 0.0725)

/** Log-spaced table from 500 K to 100 000 K, each colour normalised to max = 1. */
export function blackbodyTable(n = 512): Float32Array {
  const out = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) {
    const T = 500 * Math.pow(200, (i + 0.5) / n)
    let x = 0
    let y = 0
    let z = 0
    for (let l = 380; l <= 780; l += 5) {
      const b = Math.pow(l / 560, -5) / (Math.exp(1.4387769e7 / (l * T)) - 1)
      x += b * X(l)
      y += b * Y(l)
      z += b * Z(l)
    }
    const rgb = [
      3.2406 * x - 1.5372 * y - 0.4986 * z,
      -0.9689 * x + 1.8758 * y + 0.0415 * z,
      0.0557 * x - 0.204 * y + 1.057 * z,
    ].map((c) => Math.max(c, 0))
    const m = Math.max(...rgb) || 1
    out.set([rgb[0] / m, rgb[1] / m, rgb[2] / m, 1], i * 4)
  }
  return out
}
