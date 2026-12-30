import { test, expect } from '@playwright/test'
import { writeFile } from 'node:fs/promises'

test('mulberry32, dHash de 64 bits, distancia y descarte limitado a cinco reintentos', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { mulberry32, dHash, hamming, selectVariant, blendFor } = await import('/src/lib/variants.ts')
    const a = mulberry32(123), b = mulberry32(123)
    const identical = Array.from({ length: 100 }, () => a() === b()).every(Boolean)
    const pixels = new Uint8ClampedArray(9 * 8 * 4)
    for (let i = 0; i < 72; i++) pixels.fill(255 - i % 9, i * 4, i * 4 + 4)
    const down = dHash(pixels)
    const distance = hamming(down, 0n)
    const next = selectVariant([0n], n => ({ hash: n === 2 ? 1023n : 511n, scan_ok: true }), () => {})
    let attempts = 0
    const low = selectVariant([0n, 1023n], () => {
      attempts++
      return { hash: 1n, scan_ok: true }
    }, () => {})
    return { identical, distance, low, next, attempts,
      blends: [79, 80, 170, 171].map(v => blendFor('Medio', v)),
      aggressive: [79, 125, 171].map(v => blendFor('Agresivo', v)) }
  })
  expect(result.identical).toBe(true)
  expect(result.distance).toBe(64)
  expect(result.next).toMatchObject({ low_diversity: false, min_hamming_distance: 10, diversityRetries: 2 })
  expect(result.low).toMatchObject({ low_diversity: true, min_hamming_distance: 1, diversityRetries: 5 })
  expect(result.attempts).toBe(6)
  expect(result.blends).toEqual(['normal', 'overlay', 'overlay', 'multiply'])
  expect(result.aggressive).toEqual(['normal', 'overlay', 'soft-light'])
})

for (const [height, level, photo] of [
  [1080, 'Medio', '/src/assets/atardecer.webp'],
  [1920, 'Agresivo', '/tests/fixtures/costa.webp'],
]) {
  test(`Worker · 15 variantes de 1080 × ${height}, lecturas y persistencia`, async ({ page }, testInfo) => {
    test.setTimeout(120_000)
    await page.goto('/')
    const run = await page.evaluate(async ({ photo, height, level }) => {
      const { localPng, localVariants } = await import('/src/lib/batch-store.ts')
      const { hamming, LEVELS, parameters } = await import('/src/lib/variants.ts')
      const file = async url => new File([await (await fetch(url)).blob()], url.split('/').pop())
      const bg = await file(photo)
      const qr = await file('/tests/fixtures/qr.png')
      const worker = new Worker('/src/lib/batch.worker.ts', { type: 'module' })
      const ownerId = crypto.randomUUID()
      const steps = []
      const elapsed = await new Promise((resolve, reject) => {
        worker.onerror = event => reject(Error(event.message))
        worker.onmessage = ({ data }) => {
          if (data.type === 'ready') {
            worker.postMessage({ ownerId, backgrounds: [bg], qr, batchId: 'test', level, height, count: 15, seed: 8675309 })
          }
          if (data.type === 'progress') steps.push(data.item.index)
          if (data.type === 'done') resolve(data.elapsed)
          if (data.type === 'error') reject(Error(data.message))
        }
      })
      worker.terminate()
      const items = (await localVariants(ownerId)).sort((a, b) => a.index - b.index)
      const minDistances = items.every((item, index) => {
        const ds = items.slice(0, index).map(other => hamming(BigInt('0x' + item.hash), BigInt('0x' + other.hash)))
        return (ds.length ? Math.min(...ds) : null) === item.min_hamming_distance &&
          item.low_diversity === (ds.length > 0 && Math.min(...ds) < 10)
      })
      const limits = LEVELS[level]
      const geometry = items.every(item => Math.abs(item.qrAngle) <= 3 &&
        item.qrSize >= 1080 * limits.min && item.qrSize <= 1080 * limits.max &&
        item.opacity >= limits.opacity[0] && item.opacity <= limits.opacity[1] &&
        (height === 1080 || (item.center[1] >= 640 && item.center[1] <= 1280)))
      const finalDistance = v => Math.min(...items.filter(other => other.id !== v.id)
        .map(other => hamming(BigInt('0x' + v.hash), BigInt('0x' + other.hash))))
      const score = v => finalDistance(v) + (parameters(v.seed, level).edge === -1 ? 3 : 0)
        - Math.abs(v.center[0] - 540) / 130 - (height === 1080 && v.center[1] < 510 ? 6 : 0)
      const sample = items.filter(v => v.scan200 && v.scan250 && v.min_hamming_distance >= 10 && finalDistance(v) >= 10)
        .sort((a, b) => score(b) - score(a))[0]
      if (!sample) throw Error('Faltan ejemplos con doble lectura: ' + JSON.stringify(items))
      const blob = await localPng(ownerId, sample.id)
      const bitmap = await createImageBitmap(blob)
      const raw = await new Promise(resolve => {
        const r = new FileReader()
        r.onload = () => resolve(r.result.split(',')[1])
        r.readAsDataURL(blob)
      })
      const { renderer, qrMasks, analyze } = await import('/src/lib/renderer.ts')
      const image = await createImageBitmap(bg)
      const engine = renderer(height, level, qrMasks(await createImageBitmap(qr)))
      const replica = engine.render(image, analyze(image), sample.seed)
      engine.keep()
      const digest = async f => {
        const bytes = await crypto.subtle.digest('SHA-256', await f.arrayBuffer())
        return new Uint8Array(bytes).join('-')
      }
      const { cleanPng } = await import('/src/lib/clean.ts')
      const deterministic = await digest(blob) === await digest(await engine.canvas.convertToBlob().then(cleanPng)) &&
        replica.hash.toString(16).padStart(16, '0') === sample.hash
      return {
        steps, elapsed, geometry, minDistances, deterministic, raw, sample, finalDistance: finalDistance(sample),
        size: [bitmap.width, bitmap.height], seeds: new Set(items.map(v => v.seed)).size,
        accepted: items.filter(v => v.scan_ok).length, both: items.filter(v => v.scan250 && v.scan200).length,
        low: items.filter(v => v.low_diversity).length,
        retries: items.reduce((sum, v) => sum + v.diversityRetries, 0),
      }
    }, { photo, height, level })
    const { raw, ...metrics } = run
    console.log(level, JSON.stringify(metrics))
    await writeFile(testInfo.outputPath(level + '.png'), Buffer.from(raw, 'base64'))
    await writeFile(testInfo.outputPath(level + '.json'), JSON.stringify(metrics, null, 2))
    expect(run.steps).toEqual(Array.from({ length: 15 }, (_, i) => i + 1))
    expect(run.seeds).toBe(15)
    expect(run.geometry).toBe(true)
    expect(run.minDistances).toBe(true)
    expect(run.deterministic).toBe(true)
    expect(run.accepted).toBe(15)
    expect(run.size).toEqual([1080, height])
    expect(run.elapsed).toBeLessThan(30_000)
  })
}
