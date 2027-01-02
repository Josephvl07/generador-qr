/** Pinta el código en la foto a resolución completa con las curvas de tono ya calculadas. */
import type { QrCode } from './qr-code'
import { DOT, RING, clamp, dotted, geometry, type Scene, type Spot } from './grid'
import { MAX_GAIN, ROOF, glow, shade, type Look, type Relight } from './light'
import type { Pixels } from './reader'

/** Solo se devuelve el rectángulo que cambia. El resto de la foto no se copia ni se toca. */
export type Patch = Pixels & { x: number; y: number }

/** Ancho del paso de luz a sombra, en píxeles. Ni recortado a tijera ni desenfocado. */
const FEATHER = 2.6
const TINTS = 12

/** Math.hypot es varias veces más lento y aquí se llama por píxel. */
const length = (x: number, y: number) => Math.sqrt(x * x + y * y)

/**
 * Distancia al borde del módulo, en módulos y positiva hacia dentro. `h`, `v` y `d` indican si el
 * vecino horizontal, el vertical y el diagonal tienen el tono contrario.
 */
function inside(dx: number, dy: number, r: number, dark: number, h: boolean, v: boolean, d: boolean) {
  if (h && v) {
    // Dos módulos claros que se tocan en diagonal quedan unidos. Los oscuros se redondean.
    if (!dark && !d) return Math.min(dy < r ? length(dx + r, r - dy) - r : dx, dx < r ? length(dy + r, r - dx) - r : dy)
    return dx < r && dy < r ? r - length(r - dx, r - dy) : Math.min(dx, dy)
  }
  return h ? dx : v ? dy : d ? length(dx + r, dy + r) - r : 1
}

/** Extiende las curvas de un tono sobre las celdas del otro para interpolar sin escalones. */
function extend(values: Float32Array, { size, dark, need }: Relight, tone: number, rest: number) {
  const own = (c: number) => dark[c] === tone && need[c] > 0
  return values.map((value, c) => {
    if (own(c)) return value
    const i = c % size, j = Math.floor(c / size)
    if (i < RING || j < RING || i >= size - RING || j >= size - RING) return rest
    let sum = 0, weight = 0
    for (let y = j - 1; y <= j + 1; y++) for (let x = i - 1; x <= i + 1; x++) {
      if (!own(y * size + x)) continue
      const w = x === i || y === j ? 1 : .5
      sum += values[y * size + x] * w
      weight += w
    }
    return weight ? sum / weight : rest
  })
}

/** Color de la luz en cada zona, normalizado a luminancia 1. Tiñe lo que se aclara o se oscurece. */
function ambient({ data, width }: Pixels, x0: number, y0: number, w: number, h: number) {
  const zones = new Float32Array(TINTS * TINTS * 3), mean = [0, 0, 0]
  for (let z = 0; z < TINTS * TINTS; z++) for (let k = 0; k < 36; k++) {
    const x = x0 + Math.floor((z % TINTS + (k % 6 + .5) / 6) * w / TINTS)
    const y = y0 + Math.floor((Math.floor(z / TINTS) + (Math.floor(k / 6) + .5) / 6) * h / TINTS)
    for (let a = 0; a < 3; a++) {
      const value = data[(y * width + x) * 4 + a]
      zones[z * 3 + a] += value / 36
      mean[a] += value / 36 / TINTS / TINTS
    }
  }
  for (let z = 0; z < zones.length; z += 3) {
    // En una zona casi negra no hay color propio y manda el del conjunto.
    const [r, g, b] = [0, 1, 2].map(a => zones[z + a] + mean[a] * .6 + 6), y = .2126 * r + .7152 * g + .0722 * b
    const soft = [r, g, b].map(value => Math.min(1.7, .35 + .65 * value / y))
    const fix = .2126 * soft[0] + .7152 * soft[1] + .0722 * soft[2]
    for (let a = 0; a < 3; a++) zones[z + a] = soft[a] / fix
  }
  return zones
}

/** Interpola entre cuatro valores vecinos: `right` y `down` son los saltos hasta ellos. */
function mix(field: Float32Array, c: number, right: number, down: number, tu: number, tv: number) {
  return (field[c] * (1 - tu) + field[c + right] * tu) * (1 - tv) + (field[c + down] * (1 - tu) + field[c + down + right] * tu) * tv
}

export function paint({ photo }: Scene, code: QrCode, spot: Spot, look: Look, cells: Relight): Patch {
  const { size, dark, role, room } = cells, { data: src, width, height } = photo
  const map = geometry(width, height, code.size, spot), box = map.box(1, width, height)
  // Coordenadas pares: la comprobación trabaja con la foto a media resolución.
  const x0 = box.x0 & ~1, y0 = box.y0 & ~1
  const w = Math.min(width, box.x1 + 1 & ~1) - x0, h = Math.min(height, box.y1 + 1 & ~1) - y0
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    const from = ((y0 + y) * width + x0) * 4
    out.set(src.subarray(from, from + w * 4), y * w * 4)
  }
  const shadeGain = extend(cells.gain, cells, 1, 1), shadeLimit = extend(cells.limit, cells, 1, 260)
  const glowGain = extend(cells.gain, cells, 0, 1), glowLift = extend(cells.lift, cells, 0, 0)
  const glowLimit = extend(cells.limit, cells, 0, -20), glowRoof = extend(cells.roof, cells, 0, ROOF), tints = ambient(photo, x0, y0, w, h)
  const dots = look.style === 'puntos', carved = look.style === 'relieve', r = look.round
  // En el estilo de puntos solo son macizos los ojos y las marcas de alineación.
  const solid = dots ? dark.map((value, c) => value && !dotted(role[c]) ? 1 : 0) : dark
  const tone = (i: number, j: number) => i < 0 || j < 0 || i >= size || j >= size ? 0 : solid[j * size + i]

  for (let y = 0; y < h; y++) {
    let u = map.u(x0 + .5, y0 + y + .5) + RING, v = map.v(x0 + .5, y0 + y + .5) + RING
    for (let x = 0, p = y * w * 4; x < w; x++, p += 4, u += map.du, v += map.dv) {
      if (u < 0 || v < 0 || u >= size || v >= size) continue
      const i = Math.floor(u), j = Math.floor(v), cell = j * size + i, fu = u - i, fv = v - j, own = solid[cell]
      const sx = fu < .5 ? -1 : 1, sy = fv < .5 ? -1 : 1, dx = fu < .5 ? fu : 1 - fu, dy = fv < .5 ? fv : 1 - fv
      const nh = tone(i + sx, j) !== own, nv = tone(i, j + sy) !== own
      // `cover` vale 1 en la sombra y 0 en la luz.
      let cover = clamp(.5 + inside(dx, dy, r, own, nh, nv, tone(i + sx, j + sy) !== own) * map.unit / FEATHER, 0, 1)
      cover *= cover * (3 - 2 * cover)
      if (!own) cover = 1 - cover
      if (dark[cell] && !own) cover = Math.max(cover, clamp(.5 + (DOT - length(fu - .5, fv - .5)) * map.unit / FEATHER, 0, 1))

      // `out` todavía contiene la foto original en este punto.
      let R = out[p], G = out[p + 1], B = out[p + 2]
      const Y = Math.max(.5, .2126 * R + .7152 * G + .0722 * B)
      const gu = clamp(u - .5, 0, size - 1.001), gv = clamp(v - .5, 0, size - 1.001)
      const a = Math.floor(gu), b = Math.floor(gv), c = b * size + a, tu = gu - a, tv = gv - b
      let target = 0
      if (cover > 0) target += cover * shade(Y, mix(shadeGain, c, 1, size, tu, tv), mix(shadeLimit, c, 1, size, tu, tv), room)
      if (cover < 1) {
        target += (1 - cover) * glow(Y, mix(glowGain, c, 1, size, tu, tv), mix(glowLift, c, 1, size, tu, tv),
          mix(glowLimit, c, 1, size, tu, tv), mix(glowRoof, c, 1, size, tu, tv), room)
      }
      if (carved) {
        // Luz desde arriba a la izquierda: una pared en sombra y un canto que brilla.
        const reach = own ? .2 : .12, force = own ? 1 : .45
        let edge = 0
        if (nh && dx < reach) edge += force * sx * (1 - dx / reach) ** 2
        if (nv && dy < reach) edge += force * sy * (1 - dy / reach) ** 2
        if (edge) target = clamp(target + edge * (10 + .09 * target), 0, 254)
      }
      if (Math.abs(target - Y) < .25) continue

      const high = Math.max(R, G, B), low = Math.min(R, G, B)
      const tx = clamp((x + .5) / w * TINTS - .5, 0, TINTS - 1.001), ty = clamp((y + .5) / h * TINTS - .5, 0, TINTS - 1.001)
      const zx = Math.floor(tx), zy = Math.floor(ty), z = (zy * TINTS + zx) * 3, qx = tx - zx, qy = ty - zy
      const tr = mix(tints, z, 3, TINTS * 3, qx, qy), tg = mix(tints, z + 1, 3, TINTS * 3, qx, qy), tb = mix(tints, z + 2, 3, TINTS * 3, qx, qy)
      if (target < Y) {
        // Una sombra real gana saturación; sin esto el marrón o la piel se ven grises. Sobre blanco
        // o gris toma el color de alrededor.
        const scale = target / Y, rich = 1 + .6 * (1 - scale), dull = 1 - (high - low) / Math.max(1, high)
        const cast = .45 * dull * dull * Math.min(1, (1 - scale) * 4) * target
        R = target + (R * scale - target) * rich + cast * (tr - 1)
        G = target + (G * scale - target) * rich + cast * (tg - 1)
        B = target + (B * scale - target) * rich + cast * (tb - 1)
        const least = Math.min(R, G, B)
        if (least < 0) {
          const keep = target / (target - least)
          R = target + (R - target) * keep; G = target + (G - target) * keep; B = target + (B - target) * keep
        }
      } else {
        // Primero se multiplica, que conserva la textura. Lo que falte se suma con el color del ambiente.
        const scale = Math.min(target / Y, MAX_GAIN, Math.max(1, 236 / high)), add = target - scale * Y
        R = R * scale + add * tr; G = G * scale + add * tg; B = B * scale + add * tb
      }
      const top = Math.max(R, G, B)
      if (top > 255) {
        // Al llegar al tope se pierde saturación, no luz. Así el valor medido es el que se pinta.
        const light = .2126 * R + .7152 * G + .0722 * B, keep = light >= 255 ? 0 : (255 - light) / (top - light)
        R = light + (R - light) * keep; G = light + (G - light) * keep; B = light + (B - light) * keep
      }
      out[p] = R + .5
      out[p + 1] = G + .5
      out[p + 2] = B + .5
    }
  }
  return { x: x0, y: y0, width: w, height: h, data: out }
}
