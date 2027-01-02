/** Correspondencia entre los módulos del código y los píxeles de la foto. */
import { ROLE } from './qr-code'
import { halve, shrink, type Luma, type Pixels } from './reader'

/** Centro en fracción del lienzo, lado en fracción del ancho y giro en grados. */
export type Spot = { x: number; y: number; side: number; angle: number }
/** La foto ya encuadrada y cómo se ve a los dos anchos en los que se comprueba la lectura. */
export type Scene = { photo: Pixels; half: Luma; views: Luma[] }

export const READ_WIDTHS = [250, 200]
/** Dos filas de celdas alrededor del código: la franja clara de los ojos y su transición. */
export const RING = 2
/** Radio de los puntos, en módulos. Casi se tocan, como una trama de imprenta. */
export const DOT = .46
const SUB = 3

export const clamp = (x: number, min: number, max: number) => x < min ? min : x > max ? max : x

export function prepare(photo: Pixels): Scene {
  const half = halve(photo)
  return { photo, half, views: READ_WIDTHS.map(width => shrink(half, width)) }
}

/** Conversión entre píxeles de salida y coordenadas de módulo, con giro. */
export function geometry(width: number, height: number, n: number, spot: Spot) {
  const unit = spot.side * width / n, cx = spot.x * width, cy = spot.y * height
  const a = spot.angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a), half = n / 2
  const reach = (half + RING) * unit * (Math.abs(cos) + Math.abs(sin))
  return {
    unit, du: cos / unit, dv: -sin / unit,
    u: (x: number, y: number) => ((x - cx) * cos + (y - cy) * sin) / unit + half,
    v: (x: number, y: number) => ((y - cy) * cos - (x - cx) * sin) / unit + half,
    x: (u: number, v: number) => cx + ((u - half) * cos - (v - half) * sin) * unit,
    y: (u: number, v: number) => cy + ((u - half) * sin + (v - half) * cos) * unit,
    /** Rectángulo que puede cambiar, en píxeles de una imagen `scale` veces menor. */
    box(scale: number, w: number, h: number) {
      return {
        x0: Math.max(0, Math.floor((cx - reach) / scale)), x1: Math.min(w, Math.ceil((cx + reach) / scale)),
        y0: Math.max(0, Math.floor((cy - reach) / scale)), y1: Math.min(h, Math.ceil((cy + reach) / scale)),
      }
    },
  }
}

/**
 * Una vista reducida. Cada píxel guarda qué celdas lo cubren y con qué peso. `spots` contiene cinco
 * puntos por celda: el centro, que es donde miran los lectores, y cuatro cercanos por si se desvían.
 */
export type View = {
  base: Float32Array; lit: Luma; box: { x0: number; y0: number; x1: number; y1: number }
  start: Int32Array; cell: Int16Array; weight: Float32Array; points: Int32Array
}
/** En el estilo de puntos, lo que rodea a un punto oscuro pertenece al módulo claro más cercano. */
type Dots = { dark: Uint8Array; role: Uint8Array }
export const dotted = (role: number) => role === ROLE.data || role === ROLE.timing || role === ROLE.format

export function createView(luma: Luma, photo: Pixels, n: number, spot: Spot, dots?: Dots): View {
  const map = geometry(photo.width, photo.height, n, spot), size = n + 2 * RING
  const scale = photo.width / luma.width, box = map.box(scale, luma.width, luma.height)
  const pixels = (box.x1 - box.x0) * (box.y1 - box.y0)
  const start = new Int32Array(pixels + 1), cell = new Int16Array(pixels * SUB * SUB), weight = new Float32Array(cell.length)
  let p = 0, k = 0
  for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) {
    const first = k
    for (let s = 0; s < SUB * SUB; s++) {
      const px = (x + (s % SUB + .5) / SUB) * scale, py = (y + (Math.floor(s / SUB) + .5) / SUB) * scale
      const u = map.u(px, py) + RING, v = map.v(px, py) + RING
      if (u < 0 || v < 0 || u >= size || v >= size) continue
      const i = Math.floor(u), j = Math.floor(v)
      let c = j * size + i
      if (dots?.dark[c] && dotted(dots.role[c])) {
        const du = u - i - .5, dv = v - j - .5
        if (du * du + dv * dv > DOT * DOT) {
          const side = c + (du < 0 ? -1 : 1), above = c + (dv < 0 ? -size : size), wide = Math.abs(du) > Math.abs(dv)
          const near = wide ? side : above, far = wide ? above : side
          if (!dots.dark[near]) c = near
          else if (!dots.dark[far]) c = far
          else continue
        }
      }
      let at = first
      while (at < k && cell[at] !== c) at++
      if (at === k) cell[k++] = c
      weight[at] += 1 / (SUB * SUB)
    }
    start[++p] = k
  }
  const points = new Int32Array(size * size * 5).fill(-1)
  for (let c = 0; c < size * size; c++) for (let s = 0; s < 5; s++) {
    const u = c % size - RING + .5 + (s ? (s & 1 ? -.22 : .22) : 0)
    const v = Math.floor(c / size) - RING + .5 + (s ? (s < 3 ? -.22 : .22) : 0)
    const x = Math.floor(map.x(u, v) / scale), y = Math.floor(map.y(u, v) / scale)
    if (x >= 0 && y >= 0 && x < luma.width && y < luma.height) points[c * 5 + s] = y * luma.width + x
  }
  return { base: luma.data, lit: { ...luma, data: luma.data.slice() }, box, start, cell, weight, points }
}

/** Luminancia media de la foto debajo de cada celda. */
export function levels({ base, lit, box, start, cell, weight }: View, count: number) {
  const level = new Float32Array(count), total = new Float32Array(count)
  for (let y = box.y0, p = 0; y < box.y1; y++) for (let i = y * lit.width + box.x0, end = i + box.x1 - box.x0; i < end; i++, p++) {
    for (let k = start[p]; k < start[p + 1]; k++) { level[cell[k]] += base[i] * weight[k]; total[cell[k]] += weight[k] }
  }
  for (let c = 0; c < count; c++) level[c] = total[c] ? Math.max(1, level[c] / total[c]) : 128
  return level
}

/** Media de cada celda con sus vecinas, en una ventana parecida a la del umbral del lector. */
export function blur(values: Float32Array, size: number, radius = 3) {
  const out = new Float32Array(values.length)
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let sum = 0, n = 0
    for (let y = Math.max(0, j - radius); y <= Math.min(size - 1, j + radius); y++) {
      for (let x = Math.max(0, i - radius); x <= Math.min(size - 1, i + radius); x++) { sum += values[y * size + x]; n++ }
    }
    out[j * size + i] = sum / n
  }
  return out
}
