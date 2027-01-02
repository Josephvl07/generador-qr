import { luminance } from './canvas'
import { analyze, context, frame } from './renderer'
import { parameters, placement, type Height, type Level } from './variants'

export type Usage = {
  asset_id: string
  categoria: string
  veces_usado: number
  ultima_fecha: string
  consecutive: number
}

export type Candidate = { asset_id: string; categoria: string; name: string; score: number }
type Style = ReturnType<typeof analyze>
const styles = new WeakMap<ImageBitmap | OffscreenCanvas, Style>()
const n = 64
let tile: OffscreenCanvasRenderingContext2D | undefined

/** Evalúa el cuadrado del QR, incluidos sus márgenes, antes de suavizar el fondo. */
export function scoreBackground(image: ImageBitmap | OffscreenCanvas, level: Level, height: Height,
  seed: number, reference?: Style): number {
  const p = parameters(seed, level)
  const qr = placement(p, level, height, 0)
  const style = styles.get(image) ?? analyze(image)
  if (image instanceof ImageBitmap) styles.set(image, style)
  const { a, x, y, sw, sh, bias } = frame(image, p, style, height, reference)
  const ctx = tile ??= context(n)
  ctx.save()
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, n, n)
  // Transformación inversa del QR seguida del mismo recorte que aplica el renderer.
  ctx.translate(n / 2, n / 2)
  ctx.scale(n / qr.side, n / qr.side)
  ctx.rotate(-qr.angle)
  ctx.translate(540 - qr.x, height / 2 - qr.y)
  ctx.rotate(a)
  ctx.scale(p.mirror ? -1 : 1, 1)
  // Evitar que el reescalado borre el detalle fino que se quiere detectar.
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(image, x - sw / 2, y - sh / 2, sw, sh)
  ctx.restore()
  const pixels = ctx.getImageData(0, 0, n, n).data
  const row = new Float32Array(n)
  const blocks = new Float32Array(64)
  let sum = 0, variation = 0, margin = 0, marginSize = 0
  for (let j = 0, i = 0; j < n; j++) {
    for (let k = 0; k < n; k++, i += 4) {
      const light = luminance(pixels[i], pixels[i + 1], pixels[i + 2])
      const edge = ((k ? Math.abs(light - row[k - 1]) : 0) + (j ? Math.abs(light - row[k]) : 0)) / 2
      row[k] = light
      sum += light
      variation += edge
      blocks[(j >> 3) * 8 + (k >> 3)] += edge / 64
      if (Math.min(k, j, n - 1 - k, n - 1 - j) < 6) {
        margin += edge
        marginSize++
      }
    }
  }
  const mean = sum / (n * n)
  const light = Math.min(255, mean * (1 + p.lightness + bias))
  const detail = variation / (n * n)
  // En Medio se descartan las zonas oscuras antes de ordenar las candidatas.
  if ((level === 'Medio' && Math.min(mean, light) < 80) || (mean < 95 && detail > 12)) return 0
  const tolerance = level === 'Conservador' ? 22 : level === 'Medio' ? 16 : 11
  const smooth = blocks.filter(value => value <= tolerance).length / blocks.length
  const exposure = Math.max(.08, 1 - Math.max(0, 120 - light, light - 200) / 105)
  const texture = 1 / (1 + (.6 * detail + .4 * margin / marginSize) / tolerance)
  return exposure * (.35 + .65 * smooth) * texture
}

export function chooseCandidate(candidates: Candidate[], usage: Usage[], counts: Map<string, number>,
  settings: { maxConsecutive: number; poolSize: number }, random: () => number, now: number) {
  const byId = new Map(usage.map(u => [u.asset_id, u]))
  const ranked: { candidate: Candidate; weight: number }[] = []
  for (const candidate of candidates) {
    if (!(candidate.score > 0)) continue
    const id = candidate.asset_id
    const last = byId.get(id)
    if (last && last.consecutive >= settings.maxConsecutive) continue
    // El efecto del historial se divide por dos cada tres días.
    const age = last ? Math.max(0, now - Date.parse(last.ultima_fecha)) : Infinity
    const recent = last && Number.isFinite(age)
      ? Math.log2(1 + last.veces_usado) * 2 ** (-age / (3 * 86_400_000)) : 0
    const weight = candidate.score / (1 + recent * .35 + (counts.get(id) ?? 0) * 3)
    ranked.push({ candidate, weight })
  }
  const top = ranked.sort((a, b) => b.weight - a.weight).slice(0, Math.max(1, settings.poolSize))
  if (!top.length) return undefined
  let draw = random() * top.reduce((sum, item) => sum + item.weight, 0)
  for (const item of top) {
    draw -= item.weight
    if (draw <= 0) return item.candidate
  }
  return top.at(-1)!.candidate
}
