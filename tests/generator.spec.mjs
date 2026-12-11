import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'

// QR sintético «Generador QR», generado con la biblioteca de qrcode-terminal
// (versión 3, nivel H, matriz de 29 × 29 y celdas de 20 px). Márgenes asimétricos.
const fixture = 'tests/fixtures/qr.png'
const photo = 'src/assets/atardecer.webp'

async function login(page) {
  await page.goto('/')
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact: true }).fill('solo-local')
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  await page.getByRole('button', { name: 'Prueba individual' }).click()
  await expect(page.getByRole('heading', { name: 'Composición de prueba' })).toBeVisible()
}

async function solidPng(page, name, width, height, color) {
  const data = await page.evaluate(({ width, height, color }) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = color
    ctx.fillRect(0, 0, width, height)
    return canvas.toDataURL().split(',')[1]
  }, { width, height, color })
  return { name, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') }
}

test('prepareQr recorta el margen irregular y reconstruye cuatro bordes blancos del 9 %', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { prepareQr } = await import('/src/lib/qr.ts')
    const { loadImage } = await import('/src/lib/canvas.ts')
    const qr = prepareQr(await loadImage('/tests/fixtures/qr.png'))
    const { width, height } = qr
    const { data } = qr.getContext('2d').getImageData(0, 0, width, height)
    const margin = Math.round(580 * 0.09)
    let solid = true
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (x >= margin && x < width - margin && y >= margin && y < height - margin) continue
        const i = (y * width + x) * 4
        if (data[i] + data[i + 1] + data[i + 2] + data[i + 3] !== 1020) solid = false
      }
    }
    const first = data[(margin * width + margin) * 4]
    return { width, height, solid, first }
  })
  expect(result).toEqual({ width: 684, height: 684, solid: true, first: 0 })
})

test('fetch con CORS crea una imagen blob exportable y rechaza el origen sin permiso', async ({ page }) => {
  const body = await readFile(fixture)
  // Otro puerto es un origen diferente. Evita que el interceptor de pruebas añada CORS.
  const images = createServer((req, res) => {
    if (req.url === '/permitida') res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Content-Type', 'image/png')
    res.end(body)
  })
  await new Promise(resolve => images.listen(0, '127.0.0.1', resolve))
  try {
    await page.goto('/')
    const result = await page.evaluate(async origin => {
      const { loadImage, surface, exportPng } = await import('/src/lib/canvas.ts')
      const image = await loadImage(origin + '/permitida')
      const ctx = surface(image.naturalWidth, image.naturalHeight)
      ctx.drawImage(image, 0, 0)
      const png = await exportPng(ctx.canvas)
      let blocked = false
      try { await loadImage(origin + '/bloqueada') } catch { blocked = true }
      return { local: image.src.startsWith('blob:'), type: png.type, content: png.size > 0, blocked }
    }, 'http://127.0.0.1:' + images.address().port)
    expect(result).toEqual({ local: true, type: 'image/png', content: true, blocked: true })
  } finally {
    images.close()
  }
})

test('compose centra y recorta a 1080, invierte por luminancia y jsQR lee ambas polaridades', async ({ page }) => {
  await page.goto('/')
  const results = await page.evaluate(async () => {
    const { surface, compose, exportPng, loadImage } = await import('/src/lib/canvas.ts')
    const { prepareQr, verifyScan } = await import('/src/lib/qr.ts')
    const qr = prepareQr(await loadImage('/tests/fixtures/qr.png'))
    const values = []
    for (const dark of [false, true]) {
      const bg = surface(1480, 1080)
      bg.fillStyle = '#ff0000'
      bg.fillRect(0, 0, 1480, 1080)
      bg.fillStyle = dark ? '#252525' : '#efefef'
      bg.fillRect(200, 0, 1080, 1080)
      bg.fillStyle = '#00ff00'
      bg.fillRect(200, 0, 1, 1080)
      const image = await loadImage(await exportPng(bg.canvas))
      const canvas = compose(image, qr)
      const ctx = canvas.getContext('2d')
      const sample = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3)
      values.push({
        size: [canvas.width, canvas.height], edge: sample(0, 0),
        outside: [sample(242, 540)[0], sample(837, 540)[0]],
        border: [sample(243, 243)[0], sample(836, 836)[0]],
        ink: sample(290, 290)[0], scan: verifyScan(canvas),
      })
    }
    return values
  })
  const base = { size: [1080, 1080], edge: [0, 255, 0], scan: { scan_ok: true, retryDistance: 0 } }
  expect(results).toEqual([
    { ...base, outside: [239, 239], border: [255, 255], ink: 0 },
    { ...base, outside: [37, 37], border: [0, 0], ink: 255 },
  ])
})

test('valida tamaño, formato real del QR y límite de cinco fondos', async ({ page }) => {
  await login(page)
  const photos = page.getByLabel('Archivos de fondo')
  const code = page.getByLabel('Archivo QR', { exact: true })
  const generate = page.getByRole('button', { name: 'Generar prueba' })
  await photos.setInputFiles(await solidPng(page, 'chico.png', 1200, 1079, '#123456'))
  await expect(page.getByRole('alert')).toContainText('1080 px')
  await photos.setInputFiles(Array(6).fill(photo))
  await expect(page.getByRole('alert')).toContainText('hasta 5 fondos')
  await photos.setInputFiles(photo)
  await expect(page.getByText('1 de 5')).toBeVisible()
  await code.setInputFiles({ name: 'falso.png', mimeType: 'image/png', buffer: await readFile(photo) })
  await expect(page.getByRole('alert')).toContainText('debe ser un archivo PNG')
  await code.setInputFiles(await solidPng(page, 'corto.png', 299, 400, '#000'))
  await expect(page.getByRole('alert')).toContainText('300 px')
  await code.setInputFiles(await solidPng(page, 'vacio.png', 300, 300, '#fff'))
  await expect(page.getByRole('alert')).toContainText('vacío')
  await code.setInputFiles(fixture)
  await expect(page.getByText('Cambiar archivo')).toBeVisible()
  await expect(generate).toBeDisabled()
})

test('selección de fondo, descarga del PNG y nueva lectura del archivo sin conexión', async ({ page, context }, testInfo) => {
  await login(page)
  await context.setOffline(true)
  const uploads = []
  page.on('request', request => {
    if (request.method() !== 'GET' && request.url().startsWith('http')) uploads.push(request.url())
  })
  const light = await solidPng(page, 'claro.png', 1080, 1280, '#e8ead9')
  await page.getByLabel('Archivos de fondo').setInputFiles([
    { name: 'atardecer.webp', mimeType: 'image/webp', buffer: await readFile(photo) }, light,
  ])
  await page.getByLabel('Archivo QR', { exact: true }).setInputFiles(fixture)
  const generate = page.getByRole('button', { name: 'Generar prueba' })
  await generate.click()
  await expect(page.getByText('Legible', { exact: true })).toBeVisible()
  await expect(page.getByText('Descargada OK')).toHaveCount(0)
  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Descargar PNG' }).click()
  const download = await downloadEvent
  const path = testInfo.outputPath('prueba-1080.png')
  await download.saveAs(path)
  await expect(page.getByText('Descargada OK')).toBeVisible()
  const bytes = await readFile(path)
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1080, 1080])
  const decode = await page.evaluate(async encoded => {
    const { loadImage, surface } = await import('/src/lib/canvas.ts')
    const { verifyScan } = await import('/src/lib/qr.ts')
    const image = await loadImage('data:image/png;base64,' + encoded)
    const ctx = surface(image.naturalWidth)
    ctx.drawImage(image, 0, 0)
    return verifyScan(ctx.canvas)
  }, bytes.toString('base64'))
  expect(decode).toEqual({ scan_ok: true, retryDistance: 0 })
  await page.getByRole('button', { name: 'Usar claro.png' }).click()
  await expect(page.getByRole('link', { name: 'Descargar PNG' })).toHaveCount(0)
  await generate.click()
  await expect(page.getByText('Legible', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Quitar claro.png' }).click()
  await expect(generate).toBeDisabled()
  await expect(page.getByText('Legible', { exact: true })).toHaveCount(0)
  expect(uploads).toEqual([])
})

test('en celular acepta archivos arrastrados y muestra el fallo sin ocultar la descarga', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 680 })
  await login(page)
  const transfer = await page.evaluateHandle(async () => {
    const blob = await (await fetch('/src/assets/atardecer.webp')).blob()
    const items = new DataTransfer()
    for (const name of ['uno.webp', 'dos.webp']) items.items.add(new File([blob], name, { type: 'image/webp' }))
    return items
  })
  await page.getByRole('button', { name: 'Seleccionar fondos' }).dispatchEvent('drop', { dataTransfer: transfer })
  await transfer.dispose()
  await expect(page.getByText('2 de 5')).toBeVisible()
  await page.getByLabel('Archivo QR', { exact: true }).setInputFiles(await solidPng(page, 'negro.png', 300, 300, '#000'))
  await page.getByRole('button', { name: 'Generar prueba' }).click()
  await expect(page.getByText('Falló', { exact: true })).toBeVisible()
  await expect(page.getByText('Sin lectura hasta 325 px (+75 px)')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Descargar PNG' })).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
})
