// The Vento mark for account and security emails, as a PNG on the navy band: the same geometry as
// apps/web/src/components/logo.tsx (V from 24,22 to 50,78 to 76,22, stroke 13 with round ends; dot
// at 50,27, radius 9, on a 100-unit grid) and its colours, drawn at twice the shown size with 4×4
// samples per pixel so the edges are smooth. Made once, a few KB.
import { pngFromPixels } from '../storage/png.ts'

type Rgb = [number, number, number]

const NAVY: Rgb = [14, 22, 48]
const V: Rgb = [109, 100, 244]
const DOT: Rgb = [94, 196, 234]

// Distance from point p to the segment a–b.
function toSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

function colourAt(x: number, y: number): Rgb {
  if (Math.hypot(x - 50, y - 27) <= 9) return DOT
  const d = Math.min(toSegment(x, y, 24, 22, 50, 78), toSegment(x, y, 50, 78, 76, 22))
  return d <= 6.5 ? V : NAVY
}

export const VENTO_MARK_SIZE = 56
const SAMPLES = 4

export function ventoMarkPng(size = VENTO_MARK_SIZE): Uint8Array {
  const scale = 100 / size
  return pngFromPixels(size, size, (px, py) => {
    let r = 0
    let g = 0
    let b = 0
    for (let sy = 0; sy < SAMPLES; sy++) {
      for (let sx = 0; sx < SAMPLES; sx++) {
        const c = colourAt((px + (sx + 0.5) / SAMPLES) * scale, (py + (sy + 0.5) / SAMPLES) * scale)
        r += c[0]
        g += c[1]
        b += c[2]
      }
    }
    const n = SAMPLES * SAMPLES
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)] as Rgb
  })
}

let cached: Uint8Array | null = null
export const ventoMark = (): Uint8Array => {
  cached ??= ventoMarkPng()
  return cached
}
