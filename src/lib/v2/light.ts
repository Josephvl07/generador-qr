/**
 * Calcula cuánta luz o cuánta sombra necesita cada módulo para que un lector lo distinga.
 * No hay tinta ni capas: cada módulo lleva una curva de tono que se aplica a la propia foto.
 */
import { ROLE, type QrCode } from './qr-code'
import { RING, blur, clamp, createView, levels, type Scene, type Spot, type View } from './grid'
import { localThreshold } from './reader'

/** Ni negro ni blanco puros: por debajo y por encima la foto se vería quemada. */
export const LOW = 6, HIGH = 249
export const MAX_GAIN = 1.9
export const ROOF = 238
const ROUNDS = 24
/** Los ojos son lo primero que busca un lector. Con menos contraste se pierde el código entero. */
const EYE = 1.5, EYE_EXTRA = 4
/** Parte del margen que se exige con el umbral de la segunda familia de lectores. */
const SECOND = .6

export type Style = 'luz' | 'relieve' | 'puntos'
export type Look = {
  style: Style
  /** Niveles de luminancia, de 0 a 255, que separan cada módulo del umbral del lector. */
  margin: number
  /** Redondeo de las esquinas: 0 es un módulo recto y .5 uno circular. */
  round: number
}
/** Curva de tono de cada celda. La rejilla incluye la franja exterior. */
export type Relight = {
  size: number
  dark: Uint8Array
  role: Uint8Array
  /** Margen que debe alcanzar. Cero en las celdas que no se tocan. */
  need: Float32Array
  gain: Float32Array
  lift: Float32Array
  limit: Float32Array
  /** Tope de los brillos en los módulos claros. */
  roof: Float32Array
  room: number
}
export type Report = {
  /** Cambio medio de la foto bajo el código, en niveles de luminancia, y su reparto. */
  change: number; light: number; shade: number
  /** Margen del módulo más débil y proporción de módulos que no llegan al suyo. */
  weakest: number; short: number; rounds: number
}

/** Un destello suelto no se apaga: se acerca a este tope, como mucho tantos niveles por encima. */
const SPARK = 40

/** Acerca `d` a un tope sin llegar a él. Los detalles suaves pasan casi intactos. */
const ease = (d: number, room: number) => d * room / (d + room)

export function shade(y: number, gain: number, limit: number, room: number) {
  y *= gain
  return y > limit ? limit + ease(y - limit, room) : y
}

export function glow(y: number, gain: number, lift: number, limit: number, roof: number, room: number) {
  y = y * gain + lift
  if (y < limit) y = limit - ease(limit - y, room)
  return y > roof ? roof + ease(y - roof, Math.min(SPARK, 255 - roof)) : y
}

function createCells(code: QrCode, margin: number): Relight {
  const size = code.size + 2 * RING, count = size * size, last = code.size - 1
  const dark = new Uint8Array(count), role = new Uint8Array(count).fill(255), need = new Float32Array(count)
  const weight = { [ROLE.data]: 1, [ROLE.timing]: 1.1, [ROLE.format]: 1.1, [ROLE.alignment]: 1.3 } as Record<number, number>
  for (let j = 0; j <= last; j++) for (let i = 0; i <= last; i++) {
    const c = (j + RING) * size + i + RING, q = j * code.size + i, kind = code.role[q]
    dark[c] = code.dark[q]
    role[c] = kind
    need[c] = weight[kind] ? margin * weight[kind] : margin * EYE + EYE_EXTRA
  }
  // Los ojos también necesitan una franja clara por fuera. No se puede estrechar: con la mitad de luz,
  // ZXing pasa de leer 35 fotos de 36 a leer 19. El resto del borde no se toca, porque un marco
  // alrededor del código es lo que lo delata.
  for (let k = -1; k <= 8; k++) for (const [i, j] of [
    [k, -1], [-1, k], [last - k, -1], [last + 1, k], [-1, last - k], [k, last + 1],
  ]) {
    const c = (j + RING) * size + i + RING
    if (role[c] !== 255) continue
    role[c] = ROLE.separator
    need[c] = margin * (k > 7 ? .32 : .8)
  }
  return {
    size, dark, role, need, room: margin * .7,
    gain: new Float32Array(count).fill(1), lift: new Float32Array(count), limit: new Float32Array(count),
    roof: new Float32Array(count).fill(ROOF),
  }
}

/** Aplica las curvas a la foto reducida. Es lo que verá el lector. */
function project({ base, lit, box, start, cell, weight }: View, { dark, need, gain, lift, limit, roof, room }: Relight) {
  const row = box.x1 - box.x0
  for (let y = box.y0, p = 0; y < box.y1; y++) {
    for (let i = y * lit.width + box.x0, end = i + row; i < end; i++, p++) {
      const value = base[i]
      let sum = value
      for (let k = start[p]; k < start[p + 1]; k++) {
        const c = cell[k]
        if (!need[c]) continue
        sum += weight[k] * ((dark[c] ? shade(value, gain[c], limit[c], room) : glow(value, gain[c], lift[c], limit[c], roof[c], room)) - value)
      }
      lit.data[i] = sum
    }
  }
}

/**
 * Busca el menor cambio con el que todos los módulos quedan del lado correcto del umbral.
 *
 * Cada módulo tiene una presión que crece mientras le falta margen y cede cuando le sobra. Mueve su
 * propia luz y, repartida, la de sus vecinos: un módulo claro sobre blanco, que ya no puede subir,
 * consigue el margen oscureciendo un poco lo que tiene alrededor. Sobre tonos medios y claros se
 * prefiere la sombra, porque un brillo añadido se ve como un halo.
 */
export function relight(scene: Scene, code: QrCode, spot: Spot, look: Look): { cells: Relight; report: Report } {
  const cells = createCells(code, look.margin), { size, dark, role, need, gain, lift, limit, roof } = cells
  const count = size * size, sign = (c: number) => dark[c] ? -1 : 1
  const level = levels(createView(scene.views[0], scene.photo, code.size, spot), count)
  const views = scene.views.map(luma => {
    const view = createView(luma, scene.photo, code.size, spot, look.style === 'puntos' ? cells : undefined)
    return { ...view, threshold: localThreshold(view.lit, view.box) }
  })
  const press = need.map(value => value * .8), pushed = new Float32Array(count)
  const loose = new Float32Array(count).fill(look.margin * .8)
  const margin = new Float32Array(count), second = new Float32Array(count), stray = new Float32Array(count)
  const goal = level.slice(), glare = new Float32Array(count)
  const middle = blur(level, size)
  const costUp = level.map(value => 1 + 6 * clamp((value - 60) / 60, 0, 1))
  const costDown = level.map(value => 1 + 1.5 * clamp((75 - value) / 50, 0, 1))

  function apply() {
    for (let c = 0; c < count; c++) pushed[c] = need[c] ? sign(c) * press[c] : 0
    const shared = blur(pushed, size)
    for (let c = 0; c < count; c++) {
      if (!need[c]) continue
      const force = pushed[c] - shared[c], value = level[c] + force / (force > 0 ? costUp[c] : costDown[c])
      if (dark[c]) {
        goal[c] = clamp(value, Math.min(level[c], LOW * .6), level[c])
        gain[c] = goal[c] / level[c]
        limit[c] = loose[c] > 0 ? Math.max(goal[c], middle[c] - need[c]) + loose[c] : Math.max(goal[c], middle[c] - need[c] + loose[c])
      } else {
        goal[c] = clamp(value, level[c], Math.max(level[c], HIGH))
        gain[c] = clamp(goal[c] / level[c], 1, MAX_GAIN)
        lift[c] = Math.max(0, goal[c] - gain[c] * level[c])
        limit[c] = loose[c] > 0 ? Math.max(0, Math.min(goal[c], middle[c] + need[c]) - loose[c]) : Math.min(goal[c], middle[c] + need[c] - loose[c])
      }
    }
  }

  function measure() {
    margin.fill(Infinity)
    second.fill(Infinity)
    stray.fill(Infinity)
    const seen = new Float32Array(count)
    for (const view of views) {
      project(view, cells)
      view.threshold.update()
      const { width, data } = view.lit, { points } = view, { cols, mean, middle: half } = view.threshold
      for (let c = 0; c < count; c++) {
        if (!need[c] || points[c * 5] < 0) continue
        const s = sign(c)
        let center = 0, sum = 0, n = 0, other = 0
        for (let k = 0; k < 5; k++) {
          const p = points[c * 5 + k]
          if (p < 0) continue
          const b = (Math.floor(p / width) >> 3) * cols + (p % width >> 3), t = mean[b], value = s * (data[p] - t)
          if (!k) { center = value; seen[c] += t / views.length }
          sum += value
          other += s * (data[p] - half[b])
          n++
          if (value < stray[c]) stray[c] = value
        }
        second[c] = Math.min(second[c], other / n)
        margin[c] = Math.min(margin[c], center, sum / n * 1.15)
      }
    }
    for (let c = 0; c < count; c++) if (margin[c] !== Infinity) middle[c] = seen[c]
  }

  let rounds = 0
  for (; rounds < ROUNDS; rounds++) {
    apply()
    measure()
    let worst = 0
    // Si solo falla la segunda familia por culpa de un destello cercano, se atenúa el destello.
    for (let c = 0; c < count; c++) glare[c] = margin[c] === Infinity || dark[c] ? 0 : Math.max(0, need[c] * SECOND - second[c])
    const dimmed = blur(glare, size)
    for (let c = 0; c < count; c++) if (need[c] && dimmed[c] > .2) roof[c] = Math.max(goal[c], middle[c] + need[c], roof[c] - 6 * dimmed[c] - 2)
    for (let c = 0; c < count; c++) {
      if (margin[c] === Infinity) continue
      const gap = Math.max(need[c] - margin[c], (need[c] * SECOND - second[c]) * .6), spare = need[c] * .5 - stray[c]
      if (gap > worst) worst = gap
      // Un detalle en contra, como el borde de un objeto que cruza el módulo, se comprime cada vez
      // más. Solo si no basta cambia el módulo entero.
      if (spare > 0) loose[c] = Math.max(-need[c] * 1.5, loose[c] - spare * .6)
      const push = loose[c] > 0 ? gap : Math.max(gap, spare * .7), cost = dark[c] ? costDown[c] : costUp[c]
      // Un módulo oscuro sobre una flor blanca, o uno claro sobre una silueta a contraluz, puede
      // necesitar recorrer casi toda la escala.
      const reach = Math.max(160, (dark[c] ? level[c] : HIGH - level[c]) * 1.4)
      press[c] = clamp(press[c] + push * (push > 0 ? .55 : .33) * (dark[c] ? 1 : 1.6), 0, reach * cost)
    }
    if (worst < 1.5) break
  }
  apply()
  measure()
  const report: Report = { change: 0, light: 0, shade: 0, weakest: Infinity, short: 0, rounds }
  let total = 0
  for (let c = 0; c < count; c++) {
    if (role[c] === 255 || margin[c] === Infinity) continue
    const delta = goal[c] - level[c]
    if (delta > 0) report.light += delta
    else report.shade -= delta
    report.weakest = Math.min(report.weakest, margin[c])
    if (margin[c] < need[c] * .7) report.short++
    total++
  }
  report.light /= total
  report.shade /= total
  report.short /= total
  report.change = report.light + report.shade
  return { cells, report }
}
