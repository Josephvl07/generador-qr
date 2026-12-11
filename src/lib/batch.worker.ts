import type { BatchJob, LocalVariant, WorkerEvent } from '../types/batch'
import { openLibrary, saveVariant } from './batch-store'
import { analyze, context, qrMasks, renderer } from './renderer'
import { LEVELS, mulberry32, parameters, selectVariant } from './variants'

const emit = (event: WorkerEvent) => self.postMessage(event)

async function withBitmap<T>(file: File, use: (image: ImageBitmap) => T) {
  const bitmap = await createImageBitmap(file)
  try { return use(bitmap) } finally { bitmap.close() }
}

async function generate(job: BatchJob) {
  const start = performance.now()
  const { backgrounds, level, height, count, batchId } = job
  if (!(level in LEVELS) || ![1080, 1920].includes(height) ||
      !Number.isInteger(count) || count < 10 || count > 20 || !backgrounds.length || backgrounds.length > 5) {
    throw new Error('Revisa el nivel, el formato y la cantidad del lote.')
  }
  const total = backgrounds.length * count
  const masks = await withBitmap(job.qr, qrMasks)
  const reference = job.reference ? await withBitmap(job.reference, analyze) : undefined
  const engine = renderer(height, level, masks, reference)
  const preview = context(320, Math.round(320 * height / 1080))
  preview.imageSmoothingQuality = 'high'
  const history: bigint[] = []
  const used = new Set<number>()
  const combinations = new Set<string>()
  const random = mulberry32(job.seed)
  function nextSeed() {
    for (;;) {
      const seed = Math.floor(random() * 4294967296)
      if (used.has(seed)) continue
      const p = parameters(seed, level)
      const signature = [p.zoom, p.angle, p.mirror, p.panX, p.panY, p.hue, p.saturation, p.lightness].join('/')
      if (combinations.has(signature)) continue
      used.add(seed)
      combinations.add(signature)
      return seed
    }
  }

  const db = await openLibrary(job.ownerId)
  try {
    for (const file of backgrounds) {
      const bitmap = await createImageBitmap(file)
      try {
        const style = analyze(bitmap)
        for (let i = 0; i < count; i++) {
          const choice = selectVariant(history, () => engine.render(bitmap, style, nextSeed()), engine.keep)
          const now = Date.now()
          const id = crypto.randomUUID()
          preview.drawImage(engine.canvas, 0, 0, preview.canvas.width, preview.canvas.height)
          const [png, thumbnail] = await Promise.all([
            engine.canvas.convertToBlob({ type: 'image/png' }),
            preview.canvas.convertToBlob({ type: 'image/jpeg', quality: .87 }),
          ])
          const item: LocalVariant = {
            owner_id: job.ownerId, pending_upload: true,
            ...choice, hash: choice.hash.toString(16).padStart(16, '0'),
            id, created_at: new Date(now).toISOString(), batchId, index: history.length + 1,
            level, width: 1080, height, background_name: file.name, storage_path: null, thumbnail,
            filename: `${id.slice(0, 5)}-${now}-${choice.seed}.png`,
          }
          await saveVariant(db, item, png)
          history.push(choice.hash)
          emit({ type: 'progress', item, total })
        }
      } finally { bitmap.close() }
    }
  } finally { db.close() }
  emit({ type: 'done', elapsed: performance.now() - start })
}

self.onmessage = ({ data }: MessageEvent<BatchJob>) => {
  generate(data).catch(error => {
    const message = error?.name === 'QuotaExceededError'
      ? 'No hay espacio suficiente en el dispositivo. Las imágenes anteriores siguen guardadas.'
      : error instanceof Error ? error.message : 'No se pudo completar el lote.'
    emit({ type: 'error', message })
  })
}
emit({ type: 'ready' })
