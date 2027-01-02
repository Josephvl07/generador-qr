/** Elige qué parte de la foto se ve y dónde encaja mejor el código. Cuanto menos haya que cambiarla, mejor. */
import type { Luma, Pixels } from './reader'
import { clamp, type Scene } from './grid'
import { HIGH, LOW } from './light'

/** Centro en fracción del lienzo y cuánto costaría camuflar ahí el código. */
export type Place = { x: number; y: number; cost: number }

/** Lo que suele contar algo en una foto: el detalle, que se mide aparte, y el color vivo. */
const vividness = (data: Uint8ClampedArray, i: number) =>
  .25 * (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]))

/** Tabla de sumas: la media de cualquier rectángulo cuesta cuatro lecturas. */
function averages(width: number, height: number, value: (i: number, x: number, y: number) => number) {
  const line = width + 1, sum = new Float64Array(line * (height + 1))
  for (let y = 0, i = 0; y < height; y++) for (let x = 0, row = 0; x < width; x++, i++) {
    row += value(i, x, y)
    sum[(y + 1) * line + x + 1] = sum[y * line + x + 1] + row
  }
  return (x0: number, y0: number, wide: number, tall = wide) => {
    const x1 = clamp(Math.round(x0 + wide), 1, width), y1 = clamp(Math.round(y0 + tall), 1, height)
    x0 = clamp(Math.round(x0), 0, x1 - 1)
    y0 = clamp(Math.round(y0), 0, y1 - 1)
    return (sum[y1 * line + x1] - sum[y0 * line + x1] - sum[y1 * line + x0] + sum[y0 * line + x0]) / ((x1 - x0) * (y1 - y0))
  }
}

/**
 * Recortar una portada vertical en cuadrado deja fuera casi la mitad. Devuelve hacia dónde mover el
 * encuadre, de -1 a 1, para conservar lo que destaca por su detalle o su color: una cara, un
 * rótulo, un objeto. `wide` y `tall` son la fracción de la foto que se verá.
 */
export function interest({ data, width, height }: Pixels) {
  const luma = Float32Array.from({ length: width * height }, (_, i) => .2126 * data[i * 4] + .7152 * data[i * 4 + 1] + .0722 * data[i * 4 + 2])
  const mean = averages(width, height, (i, x, y) => {
    const detail = Math.abs(luma[i] - luma[x ? i - 1 : i]) + Math.abs(luma[i] - luma[y ? i - width : i])
    return (detail + vividness(data, i * 4)) * (1 - ((x + .5) / width - .5) ** 2 - ((y + .5) / height - .5) ** 2)
  })
  return (wide: number, tall: number) => {
    let best = { x: 0, y: 0 }, most = 0
    for (let y = -1; y <= 1; y += .125) for (let x = -1; x <= 1; x += .125) {
      const value = mean((1 + x) / 2 * (1 - wide) * width, (1 + y) / 2 * (1 - tall) * height, wide * width, tall * height)
      if (value > most) { most = value; best = { x, y } }
    }
    return best
  }
}

/**
 * Recorre la foto y ordena los sitios de mejor a peor. Casi la mitad de los módulos puede seguir a
 * la foto; los ojos y la marca de orientación no, y por eso se valoran aparte. Se prefieren las zonas
 * lisas y se evita tapar el motivo: lo que destaca por su detalle o su color.
 */
export function places({ photo, views: [view] }: Scene, side: number, margin: number): Place[] {
  const { data, width, height }: Luma = view, scale = photo.width / width
  const mean = averages(width, height, i => data[i])
  const around = (x: number, y: number) => clamp(mean(x - 20, y - 20, 40), LOW + margin, HIGH - margin)
  // Sobre negro no cabe más sombra y hay que aclarar, que se nota más. Esas zonas cuentan algo peor.
  const hard = (limit: number) => 1 + .6 * clamp((70 - limit) / 50, 0, 1)
  const fixed = averages(width, height, (i, x, y) => {
    const limit = around(x, y)
    return hard(limit) * (Math.max(0, data[i] - limit + margin) + Math.max(0, limit + margin - data[i])) / 2
  })
  const free = averages(width, height, (i, x, y) => {
    const limit = around(x, y)
    return hard(limit) * Math.min(Math.max(0, data[i] - limit + margin), Math.max(0, limit + margin - data[i]))
  })
  const detail = averages(width, height, (i, x, y) =>
    Math.abs(data[i] - data[x ? i - 1 : i]) + Math.abs(data[i] - data[y ? i - width : i]))
  const vivid = averages(width, height, (_, x, y) =>
    vividness(photo.data, (Math.floor((y + .5) * scale) * photo.width + Math.floor((x + .5) * scale)) * 4))
  const usual = detail(0, 0, width, height) + vivid(0, 0, width, height) + 1
  const size = side * width, eye = size * 9 / 33, gap = width * .035, step = width * .03
  // En vertical, la interfaz de las historias tapa la parte alta y la baja.
  const tall = height > width * 1.4, top = tall ? height * .1 : gap, bottom = height - (tall ? height * .14 : gap)
  const result: Place[] = []
  for (let y = top; y + size <= bottom + .5; y += step) for (let x = gap; x + size <= width - gap + .5; x += step) {
    const far = size - eye
    // La marca de la cuarta esquina endereza el código: también conviene que caiga en una zona lisa.
    const eyes = Math.max(...[[x, y, eye], [x + far, y, eye], [x, y + far, eye], [x + size * .68, y + size * .68, size * .19]]
      .map(([a, b, c]) => fixed(a, b, c) + .6 * detail(a, b, c)))
    const inside = detail(x, y, size), subject = (inside + vivid(x, y, size)) / usual
    const cost = .55 * fixed(x, y, size) + .45 * free(x, y, size) + .5 * eyes + .55 * inside + 9 * subject
    result.push({ x: (x + size / 2) / width, y: (y + size / 2) / height, cost })
  }
  return result.sort((a, b) => a.cost - b.cost)
}
