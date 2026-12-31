import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.context().route(url => /^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1',
    route => route.abort())
  await page.goto('/')
})

test('veinte URL en cada uno de los seis estilos se leen a 512, 250 y 200 px', async ({ page }) => {
  test.setTimeout(90_000)
  const result = await page.evaluate(async () => {
    const { DEFAULT_DESIGN, drawDesign, STYLES } = await import('/src/lib/qr-design.ts')
    const urls = [
      'http://a.co', 'https://example.com', 'https://example.com/',
      'https://example.com/a?b=1&c=2#d', 'https://example.com/mañana/🌅',
      'https://example.com/%2f?utm_source=Prueba#Parte2',
      ...Array.from({ length: 14 }, (_, i) => 'https://ejemplo.test/foto/' + i + '?ref=' + 'x'.repeat(i * 2)),
    ]
    const failed = []
    let count = 0
    for (const url of urls) {
      for (const style of STYLES) {
        const result = await drawDesign(url, style, DEFAULT_DESIGN)
        const { scan512, scan250, scan200, readability, canvas } = result
        if (readability !== 'ok' || !scan512 || !scan250 || !scan200 ||
            canvas.width < 1024 || canvas.width !== canvas.height) {
          failed.push([style, url, scan512, scan250, scan200])
        }
        canvas.width = 0
        count++
      }
    }
    return { count, failed }
  })
  expect(result).toEqual({ count: 120, failed: [] })
})

test('extrae del PNG de puntos la URL UTF-8 exacta sin abrirla, también desde un Worker', async ({ page }) => {
  const url = 'https://Ejemplo.test/Música/%2f?icono=🎵&tema=Raíz#Perfil'
  const outbound = []
  page.on('request', request => {
    if (new URL(request.url()).hostname === 'ejemplo.test') outbound.push(request.url())
  })
  const result = await page.evaluate(async url => {
    const moduleUrl = new URL('/src/lib/qr-design.ts', location.href).href
    const script = new Blob([
      'import {drawDesign, DEFAULT_DESIGN, extractUrl} from ' + JSON.stringify(moduleUrl) + ';',
      'onmessage = async ({data}) => {',
      '  const {canvas, scan250} = await drawDesign(data, "dots", {...DEFAULT_DESIGN, eye: "dot"});',
      '  const file = new File([await canvas.convertToBlob()], "dots.png", {type:"image/png"});',
      '  postMessage({url: await extractUrl(file), scan250});',
      '}',
    ], { type: 'text/javascript' })
    const workerUrl = URL.createObjectURL(script)
    const worker = new Worker(workerUrl, { type: 'module' })
    try {
      return await new Promise((resolve, reject) => {
        worker.onmessage = e => resolve(e.data)
        worker.onerror = e => reject(new Error(e.message))
        worker.postMessage(url)
      })
    } finally {
      worker.terminate()
      URL.revokeObjectURL(workerUrl)
    }
  }, url)
  expect(result).toEqual({ url, scan250: true })
  expect(outbound).toEqual([])
})

test('mantiene un margen sólido, color, transparencia exterior y lectura con emoji o logo', async ({ page }) => {
  const rows = await page.evaluate(async () => {
    const { DEFAULT_DESIGN, drawDesign, extractUrl } = await import('/src/lib/qr-design.ts')
    const url = 'https://example.com/marca'
    const logo = new OffscreenCanvas(70, 40)
    const ctx = logo.getContext('2d')
    ctx.fillStyle = '#fb2360'
    ctx.fillRect(0, 0, 70, 40)
    const file = new File([await logo.convertToBlob()], 'logo.png', { type: 'image/png' })
    const options = { ...DEFAULT_DESIGN, foreground: '#132c51', background: '#fdf4ed' }
    const rows = []
    for (const extra of [{ emoji: '🌸', eye: 'round' }, { logo: file, eye: 'square' }]) {
      const { canvas, scan250 } = await drawDesign(url, 'rounded', { ...options, ...extra })
      const ctx = canvas.getContext('2d')
      const x = Math.floor(canvas.width / 2)
      const pixel = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data)
      const margin = Math.floor(canvas.width * .08)
      const encoded = new File([await canvas.convertToBlob()], 'qr.png', { type: 'image/png' })
      rows.push({ scan250, decoded: await extractUrl(encoded), edge: pixel(0, 0)[3],
        quiet: pixel(x, margin), ink: pixel(Math.floor(canvas.width * .19), Math.floor(canvas.width * .19)),
        logo: extra.logo && pixel(x, x) })
    }
    return rows
  })
  for (const row of rows) {
    expect(row.scan250).toBe(true)
    expect(row.decoded).toBe('https://example.com/marca')
    expect(row.edge).toBe(0)
    expect(row.quiet).toEqual([253, 244, 237, 255])
    expect(row.ink).toEqual([19, 44, 81, 255])
  }
  expect(rows[1].logo).toEqual([251, 35, 96, 255])
})

test('solo admite URL web válidas y exige contraste 4.5:1 en todo el gradiente', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { DEFAULT_DESIGN, contrastRatio, drawDesign, validateUrl } = await import('/src/lib/qr-design.ts')
    const invalid = ['', 'example.com', 'https://', 'https://a b', 'file:///foto', 'ftp://example.com']
    const accepted = invalid.filter(value => {
      try { validateUrl(value); return true } catch { return false }
    })
    const errors = []
    for (const [style, colors] of [
      ['classic', { foreground: '#ddd' }],
      ['gradient', { accent: '#eee' }],
      ['combo', { background: '#000', foreground: '#ff0000', accent: '#00ff00' }],
    ]) {
      try { await drawDesign('https://example.com', style, { ...DEFAULT_DESIGN, ...colors }) }
      catch (error) { errors.push(error.message) }
    }
    return { accepted, errors, ratio: contrastRatio(DEFAULT_DESIGN, false) }
  })
  expect(result.accepted).toEqual([])
  expect(result.ratio).toBe(21)
  expect(result.errors).toHaveLength(3)
  for (const message of result.errors) expect(message).toContain('4.5:1')
})
