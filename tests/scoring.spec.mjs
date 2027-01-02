import { expect, test } from '@playwright/test'
import { syntheticCovers } from './covers-fixture.mjs'

test('Express puntúa la región del QR y excluye fondos oscuros densos en Medio', async ({ page }) => {
  await page.goto('/')
  const scores = await page.evaluate(async () => {
    const { scoreBackground, chooseCandidate } = await import('/src/lib/express.ts')
    const { context } = await import('/src/lib/renderer.ts')
    const { parameters } = await import('/src/lib/variants.ts')
    let seed = 0
    while (Math.abs(parameters(seed, 'Medio').panX) > .05) seed++
    const source = context(1080)
    function checker(color1, color2) {
      source.fillStyle = color1
      source.fillRect(0, 0, 1080, 1080)
      source.fillStyle = color2
      for (let y = 0; y < 1080; y += 7) {
        for (let x = y % 14; x < 1080; x += 14) source.fillRect(x, y, 7, 7)
      }
      return scoreBackground(source.canvas, 'Medio', 1080, seed)
    }
    const dark = checker('#000', '#505050')
    const busy = checker('#555', '#ddd')
    const good = checker('#999', '#999')
    const wide = context(3240, 1080)
    wide.fillStyle = '#111'
    wide.fillRect(0, 0, 3240, 1080)
    wide.fillStyle = '#999'
    wide.fillRect(1080, 0, 1080, 1080)
    const center = scoreBackground(wide.canvas, 'Medio', 1920, seed)
    const chosen = chooseCandidate([{ asset_id: 'oscuro', score: dark }], [], new Map(),
      { maxConsecutive: 1, poolSize: 5 }, () => .2, Date.now())
    return { dark, busy, good, center, noMatch: !chosen }
  })
  expect(scores.dark).toBe(0)
  expect(scores.noMatch).toBe(true)
  expect(scores.good).toBeGreaterThan(.9)
  expect(scores.good).toBeGreaterThan(scores.busy * 2)
  expect(scores.center).toBeGreaterThan(.9)
})

test('Express respeta el descanso, el uso reciente, el uso en el lote y el tamaño del grupo', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { chooseCandidate } = await import('/src/lib/express.ts')
    const now = Date.UTC(2026, 5, 20)
    const photos = [1, .72, .61, .55].map((score, i) => ({ asset_id: String(i), score }))
    const first = { asset_id: '0', veces_usado: 9, ultima_fecha: new Date(now).toISOString(), consecutive: 1 }
    function pick(usage, maxConsecutive = 1, poolSize = 1, draw = .1, counts = new Map()) {
      return chooseCandidate(photos, usage, counts, { maxConsecutive, poolSize }, () => draw, now)?.asset_id
    }
    const old = { ...first, ultima_fecha: new Date(now - 30 * 86_400_000).toISOString() }
    return {
      rested: pick([old]), allowed: pick([old], 2), recent: pick([first], 2),
      consecutive: pick([{ ...old, consecutive: 2 }], 2),
      lastInPool: pick([], 1, 2, .999), firstInPool: pick([], 1, 2, 0),
      withinBatch: pick([], 1, 1, .1, new Map([['0', 1]])),
    }
  })
  expect(result).toEqual({
    rested: '1', allowed: '0', recent: '1', consecutive: '1',
    lastInPool: '1', firstInPool: '0', withinBatch: '1',
  })
})

test('Express repite el resultado con la misma semilla y se lee con el QR al 55 % sobre portadas y fotos reales', async ({ page }) => {
  await page.goto('/')
  const covers = (await syntheticCovers(page)).filter((_, i) => i % 15 === 0).map(jpeg => 'data:image/jpeg;base64,' + jpeg)
  const photos = ['costa-turquesa', 'nubes-de-coral'].map(name => '/tests/fixtures/fotos/' + name + '.webp')
  const samples = await page.evaluate(async sources => {
    const { renderer, qrMasks, analyze } = await import('/src/lib/renderer.ts')
    const { placement, parameters } = await import('/src/lib/variants.ts')
    const load = async source => createImageBitmap(await (await fetch(source)).blob())
    const qr = await load('/tests/fixtures/qr.png')
    const masks = qrMasks(qr)
    qr.close()
    const engine = renderer(1080, 'Medio', masks)
    let seed = 0
    while (placement(parameters(seed, 'Medio'), 'Medio', 1080, 0).side !== 594) seed++
    const samples = []
    for (const source of sources) {
      const background = await load(source)
      const sample = engine.render(background, analyze(background), seed)
      samples.push({ side: sample.qrSize, hash: String(sample.hash), scan: sample.scan250 && sample.scan200 })
      background.close()
    }
    return samples
  }, [...covers, ...photos, covers[0]])
  for (const item of samples) expect(item).toMatchObject({ side: 594, scan: true })
  expect(samples[0].hash).toBe(samples.at(-1).hash)
  expect(new Set(samples.map(item => item.hash)).size).toBe(6)
})
