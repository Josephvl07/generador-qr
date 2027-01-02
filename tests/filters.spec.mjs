import { test, expect } from '@playwright/test'

test('Agresivo y Extreme se adaptan a la exposición y Extreme deja ver más textura', async ({ page }) => {
  await page.goto('/')
  const pairs = await page.evaluate(async () => {
    const { context, renderer, qrMasks, analyze } = await import('/src/lib/renderer.ts')
    const qr = await createImageBitmap(await (await fetch('/tests/fixtures/qr.png')).blob())
    const masks = qrMasks(qr)
    qr.close()
    const engines = ['Agresivo', 'Extreme'].map(level => renderer(1080, level, masks))
    const bg = context(1080)
    return ['#06050e', '#66403b', '#849786', '#dfbdc4', '#f2f3f4'].map(fill => {
      bg.fillStyle = fill
      bg.fillRect(0, 0, 1080, 1080)
      const palette = analyze(bg.canvas)
      return engines.map(engine => {
        const { scan250, scan200, center: [x, y], qrSize, opacity } = engine.render(bg.canvas, palette, 7)
        engine.keep()
        // Medir contraste real en la imagen final, sin inferirlo solo por la opacidad solicitada.
        const w = Math.round(qrSize * .66)
        const { data } = engine.canvas.getContext('2d').getImageData(x - w/2, y - w/2, w, w)
        const values = []
        for (let i = 0; i < data.length; i += 16) values.push(data[i+1])
        values.sort((a,b) => a-b)
        const contrast = values[Math.floor(values.length * .9)] - values[Math.floor(values.length * .1)]
        return { scan250, scan200, opacity, qrSize, contrast }
      })
    })
  })
  for (const [aggressive, extreme] of pairs) {
    expect(aggressive.scan250 && aggressive.scan200).toBe(true)
    expect(extreme.scan250 && extreme.scan200).toBe(true)
    expect(aggressive.qrSize / 1.18 / 1080).toBeGreaterThan(.37)
    expect(aggressive.qrSize / 1.18 / 1080).toBeLessThan(.41)
    expect(extreme.qrSize).toBeLessThan(aggressive.qrSize)
    expect(extreme.opacity).toBeLessThan(aggressive.opacity)
    expect(extreme.contrast).toBeLessThan(aggressive.contrast)
  }
})

test('la zona silenciosa de los seis estilos conserva la foto sin alterar el PNG independiente', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { context, renderer, analyze } = await import('/src/lib/renderer.ts')
    const { drawDesign, DEFAULT_DESIGN, STYLES } = await import('/src/lib/qr-design.ts')
    const url = 'https://example.test/demo'
    const bg = context(1080)
    bg.fillStyle = '#849786'
    bg.fillRect(0, 0, 1080, 1080)
    const palette = analyze(bg.canvas)
    const engines = ['Agresivo', 'Extreme'].map(level => renderer(1080, level))
    const errors = []
    for (const style of STYLES) {
      const design = { url, ...await drawDesign(url, style, DEFAULT_DESIGN) }
      for (const engine of engines) {
        const { scan_ok, center: [x,y], qrSize } = engine.render(bg.canvas, palette, 7, design)
        engine.keep()
        const pixel = delta => engine.canvas.getContext('2d').getImageData(x + delta * qrSize, y, 1, 1).data
        const margin = pixel(.47), outside = pixel(.53)
        if (!scan_ok || margin.some((val, i) => Math.abs(val - outside[i]) > 15)) errors.push(style)
      }
      const original = design.canvas.getContext('2d').getImageData(2, 2, 1, 1).data
      if (!original.every(val => val === 255)) errors.push(style)
    }
    return errors
  })
  expect(result).toEqual([])
})

test('las franjas de alto contraste activan la recuperación de lectura', async ({ page }) => {
  await page.goto('/')
  const results = await page.evaluate(async () => {
    const { context, renderer, qrMasks, analyze } = await import('/src/lib/renderer.ts')
    const qr = await createImageBitmap(await (await fetch('/tests/fixtures/qr.png')).blob())
    const masks = qrMasks(qr)
    qr.close()
    const bg = context(1080)
    for (let x=0; x<1080; x+=40) {
      bg.fillStyle = x%80 ? '#160c23' : '#dfd1fe'
      bg.fillRect(x, 0, 40, 1080)
    }
    return ['Agresivo', 'Extreme'].map(level => {
      const { scan_ok, scanRetries } = renderer(1080, level, masks).render(bg.canvas, analyze(bg.canvas), 2)
      return { scan_ok, scanRetries }
    })
  })
  for (const check of results) {
    expect(check.scan_ok).toBe(true)
    expect(check.scanRetries).toBeGreaterThan(0)
    expect(check.scanRetries).toBeLessThanOrEqual(3)
  }
})
