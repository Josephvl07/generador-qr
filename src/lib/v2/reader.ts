/**
 * Lector simulado. Reproduce cómo deciden los lectores si un punto es claro u oscuro: un umbral local
 * por bloques de 8 px. El motor lo consulta mientras compone para usar solo el contraste que necesita
 * cada zona. La lectura definitiva la hace después jsQR.
 *
 * Hay dos familias. jsQR y el ZXing clásico comparan con la media de la zona. ZXing-C++, que usan
 * muchas aplicaciones, compara con el punto medio entre lo más claro y lo más oscuro: ahí un destello
 * suelto basta para que los módulos claros de alrededor parezcan oscuros.
 */
const BLOCK = 8
/** Por debajo de este rango un bloque se considera liso y hereda el umbral de sus vecinos. */
const MIN_RANGE = 24

export type Pixels = { data: Uint8ClampedArray; width: number; height: number }
export type Luma = { data: Float32Array; width: number; height: number }

/** Luminancia a media resolución. Ahorra recorrer la foto completa una vez por cada ancho. */
export function halve({ data, width, height }: Pixels): Luma {
  const w = width >> 1, h = height >> 1, out = new Float32Array(w * h), row = width * 4
  for (let y = 0, o = 0; y < h; y++) for (let x = 0, i = y * 2 * row; x < w; x++, o++, i += 8) {
    const j = i + row
    out[o] = .05315 * (data[i] + data[i + 4] + data[j] + data[j + 4]) +
      .1788 * (data[i + 1] + data[i + 5] + data[j + 1] + data[j + 5]) +
      .01805 * (data[i + 2] + data[i + 6] + data[j + 2] + data[j + 6])
  }
  return { data: out, width: w, height: h }
}

/** Reducción por promedio de área. Equivale a mirar la imagen a ese ancho. */
export function shrink({ data, width, height }: Luma, target: number): Luma {
  const w = Math.min(target, width), h = Math.round(height * w / width)
  const columns = overlaps(width, w), rows = overlaps(height, h)
  const out = new Float32Array(w * h), line = new Float32Array(w * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < w; x++) {
    let sum = 0
    for (let k = columns.start[x]; k < columns.start[x + 1]; k++) sum += data[y * width + columns.index[k]] * columns.weight[k]
    line[y * w + x] = sum
  }
  for (let y = 0; y < h; y++) for (let k = rows.start[y]; k < rows.start[y + 1]; k++) {
    const from = rows.index[k] * w, weight = rows.weight[k]
    for (let x = 0; x < w; x++) out[y * w + x] += line[from + x] * weight
  }
  return { data: out, width: w, height: h }
}

function overlaps(from: number, to: number) {
  const index: number[] = [], weight: number[] = [], start = [0], step = from / to
  for (let i = 0; i < to; i++) {
    const a = i * step, b = Math.min(from, a + step)
    for (let j = Math.floor(a); j < b - 1e-6; j++) {
      index.push(j)
      weight.push((Math.min(j + 1, b) - Math.max(j, a)) / (b - a))
    }
    start.push(index.length)
  }
  return { index: Int32Array.from(index), weight: Float32Array.from(weight), start: Int32Array.from(start) }
}

/**
 * Umbral de cada bloque. Si se indica una zona, `update` recalcula solo lo que depende de ella: un
 * bloque liso hereda de los de arriba y de la izquierda, así que el resto no puede cambiar.
 */
export function localThreshold({ data, width, height }: Luma, zone = { x0: 0, y0: 0, x1: width, y1: height }) {
  const cols = Math.ceil(width / BLOCK), rows = Math.ceil(height / BLOCK)
  const points = new Float32Array(cols * rows), middles = new Float32Array(cols * rows)
  const mean = new Float32Array(cols * rows), middle = new Float32Array(cols * rows)
  function measure(x0: number, y0: number, x1: number, y1: number) {
    for (let by = y0; by < y1; by++) for (let bx = x0; bx < x1; bx++) {
      // Los bloques incompletos del borde se desplazan hacia dentro, como hace ZXing.
      const left = Math.min(bx * BLOCK, width - BLOCK), top = Math.min(by * BLOCK, height - BLOCK), b = by * cols + bx
      let sum = 0, min = 255, max = 0
      for (let y = top; y < top + BLOCK; y++) for (let i = y * width + left, end = i + BLOCK; i < end; i++) {
        const value = data[i]
        sum += value
        if (value < min) min = value
        if (value > max) max = value
      }
      points[b] = sum / (BLOCK * BLOCK)
      middles[b] = (min + max) / 2
      if (max - min > MIN_RANGE) continue
      middles[b] = 0
      points[b] = min / 2
      if (!bx || !by) continue
      const near = (points[b - cols] + 2 * points[b - 1] + points[b - cols - 1]) / 4
      if (min < near) points[b] = near
    }
  }
  function smooth(x0: number, y0: number, x1: number, y1: number) {
    for (let by = y0; by < y1; by++) for (let bx = x0; bx < x1; bx++) {
      const cx = Math.max(2, Math.min(cols - 3, bx)), cy = Math.max(2, Math.min(rows - 3, by))
      const b = by * cols + bx
      let sum = 0, sumMiddle = 2 * middles[b], n = middles[b] ? 2 : 0
      for (let y = cy - 2; y <= cy + 2; y++) for (let k = y * cols + cx - 2, end = k + 5; k < end; k++) {
        sum += points[k]
        sumMiddle += middles[k]
        if (middles[k]) n++
      }
      mean[b] = sum / 25
      middle[b] = n ? sumMiddle / n : mean[b]
    }
  }
  const x0 = Math.floor(zone.x0 / BLOCK), y0 = Math.floor(zone.y0 / BLOCK)
  const x1 = Math.min(cols, Math.ceil(zone.x1 / BLOCK)), y1 = Math.min(rows, Math.ceil(zone.y1 / BLOCK))
  // Los bloques de la orilla se promedian con los cinco últimos, aunque queden más lejos.
  const reach = (end: number, limit: number) => Math.max(Math.min(5, limit), Math.min(limit, end + 2))
  measure(0, 0, cols, rows)
  smooth(0, 0, cols, rows)
  return {
    cols, mean, middle,
    update() {
      // El último bloque, si está incompleto, comparte píxeles con el anterior.
      measure(Math.max(0, x0 - 1), Math.max(0, y0 - 1), reach(x1, cols), reach(y1, rows))
      smooth(x0, y0, x1, y1)
    },
  }
}
