import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import jsQR from 'jsqr'
import qrcode from 'qrcode-generator'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const rotation = page => page.getByRole('switch', { name: 'Rotar estilos' })
const generate = page => button(page, 'Generar 20 imágenes')

test.beforeEach(async ({ page }) => {
  test.setTimeout(145_000)
  await page.context().route(url => /^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1',
    route => route.abort())
  await page.route('**/rest/v1/qr_covers*', route => route.fulfill({ json: [] }))
  await page.route('**/rest/v1/qr_styles*', route => route.fulfill({ json: [] }))
  await page.route('**/functions/v1/qr-covers*', route => route.fulfill({ json: { added: 0, covers: [] } }))
  await page.goto('/')
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact: true }).fill('solo-local')
  await button(page, 'Iniciar sesión').click()
  await page.getByRole('link', { name: 'Diseñador QR', exact: true }).first().click()
  await expect(page).toHaveURL(/#disenador$/)
  await expect(page.getByRole('heading', { name: 'Diseñador QR', exact: true })).toBeVisible()
  await expect(rotation(page)).toHaveAttribute('aria-checked', 'true')
})

async function uploaded(page) {
  return page.evaluate(async () => {
    const { getSession } = await import('/src/lib/auth.ts')
    const session = await getSession()
    const response = await fetch('/__test/state', { headers: { Authorization: 'Bearer ' + session.access_token } })
    if (!response.ok) throw new Error('No se pudo consultar la biblioteca de prueba.')
    return (await response.json()).rows
  })
}

async function batch(page) {
  await page.getByLabel('Fondos del diseñador').selectOption('landscape')
  await generate(page).click()
  await expect.poll(async () => (await uploaded(page)).length, {
    timeout: 110_000, intervals: [500, 1000, 2000],
  }).toBe(20)
  const cloud = await uploaded(page)
  const local = await page.evaluate(async () => {
    const { getSession } = await import('/src/lib/auth.ts')
    const { localVariants } = await import('/src/lib/batch-store.ts')
    const items = await localVariants((await getSession()).user.id)
    return items.map(({ id, batch_id, categoria, qr_link, qr_style, qr_colors, qr_readability, scan250, scan200 }) =>
      ({ id, batch_id, categoria, qr_link, qr_style, qr_colors, qr_readability, scan250, scan200 }))
  })
  expect(local).toHaveLength(20)
  expect(local[0].batch_id).toBeTruthy()
  expect(new Set(local.map(item => item.batch_id)).size).toBe(1)
  expect(new Set(local.map(item => item.id)).size).toBe(20)
  for (const item of local) {
    expect(['paisajes', 'cielos']).toContain(item.categoria)
    const remote = cloud.find(row => row.id === item.id)
    expect(remote?.batch_id).toBe(item.batch_id)
    for (const key of ['qr_link', 'qr_style', 'qr_colors', 'qr_readability']) {
      expect(remote[key] ?? null).toEqual(item[key] ?? null)
    }
  }
  await page.getByRole('link', { name: 'Biblioteca', exact: true }).click()
  await expect(page.locator('.library-item')).toHaveCount(20, { timeout: 15_000 })
  return local
}

test('guarda y recupera el enlace, descarga el QR y registra una tanda de estilos rotados', async ({ page }) => {
  const url = 'https://example.com/%2f?utm_source=Prueba#Parte2'
  const field = page.getByRole('textbox', { name: 'Enlace', exact: true })
  const name = page.getByLabel('Nombre', { exact: true })
  await field.fill(url)
  await name.fill('Mi perfil')
  await button(page, 'Guardar enlace').click()
  await expect(page.getByText('Enlace guardado en este dispositivo.')).toBeVisible()
  await page.reload()
  await page.getByRole('combobox', { name: 'Enlaces guardados' }).selectOption(url)
  await expect(field).toHaveValue(url)
  await expect(name).toHaveValue('Mi perfil')
  const choices = page.getByRole('group', { name: 'Estilo del QR',exact:true }).getByRole('button')
  await expect(choices).toHaveCount(6)
  await button(page, 'Puntos').click()
  await expect(page.getByText('Lectura verificada', { exact: true })).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Descargar QR').click()])
  expect(download.suggestedFilename()).toBe('qr-dots.png')
  const bytes = await readFile(await download.path())
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  const link = await page.evaluate(async data => {
    const { extractUrl } = await import('/src/lib/qr-design.ts')
    const png = Uint8Array.from(atob(data), c => c.charCodeAt(0))
    return extractUrl(new File([png], 'qr.png', { type: 'image/png' }))
  }, bytes.toString('base64'))
  expect(link).toBe(url)
  expect(await uploaded(page)).toHaveLength(0)
  const rows = await batch(page)
  expect(new Set(rows.map(row => row.qr_style))).toEqual(new Set(['classic', 'rounded', 'dots', 'diamond', 'gradient', 'combo']))
  const hash = createHash('sha256').update(url).digest('hex')
  for (const row of rows) {
    expect(row.qr_link).toBe(hash)
    for (const color of ['foreground', 'background', 'accent']) expect(row.qr_colors[color]).toMatch(/^#[a-f0-9]{6}$/i)
    expect(['ok', 'risky']).toContain(row.qr_readability)
  }
})

async function textQr(page, text) {
  const qr = qrcode(0, 'H')
  qr.addData(text, 'Byte')
  qr.make()
  const n = qr.getModuleCount()
  const modules = Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => qr.isDark(y, x)))
  const data = await page.evaluate(matrix => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = (matrix.length + 8) * 16
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#000'
    matrix.forEach((row, y) => row.forEach((dark, x) => {
      if (dark) ctx.fillRect((x + 4) * 16, (y + 4) * 16, 16, 16)
    }))
    return canvas.toDataURL().split(',')[1]
  }, modules)
  return { name: 'texto.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') }
}

test('lee el enlace de un QR clásico y lo descarga en puntos sin cambiar el destino',async ({page})=>{
  const url='https://example.com/Perfil?a=x%2Fy&v=1#prueba'
  await button(page,'Desde imagen').click()
  await page.getByLabel('Archivo QR para diseñar').setInputFiles(await textQr(page,url))
  await expect(page.locator('.designer-detected')).toHaveText(url)
  await button(page,'Puntos').click()
  await expect(page.getByText('Lectura verificada',{exact:true})).toBeVisible()
  const [download]=await Promise.all([page.waitForEvent('download'),button(page,'Descargar QR').click()])
  expect(download.suggestedFilename()).toBe('qr-dots.png')
  const file=await readFile(await download.path())
  const decoded=await page.evaluate(async data=>{
    const {extractUrl}=await import('/src/lib/qr-design.ts')
    return extractUrl(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'dots.png',{type:'image/png'}))
  },file.toString('base64'))
  expect(decoded).toBe(url)
})

test('un PNG sin enlace conserva su texto y no registra un diseño con la rotación desactivada', async ({ page }) => {
  const message = 'TEXTO DE PRUEBA'
  await button(page, 'Desde imagen').click()
  await page.getByLabel('Archivo QR para diseñar').setInputFiles(await textQr(page, message))
  await expect(page.getByText(/No se encontró un enlace válido/)).toBeVisible()
  await expect(generate(page)).toBeDisabled()
  await rotation(page).click()
  await expect(rotation(page)).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText('Lectura verificada', { exact: true })).toBeVisible()
  const rows = await batch(page)
  for (const row of rows) {
    for (const key of ['qr_link', 'qr_style', 'qr_colors', 'qr_readability']) expect(row[key] ?? null).toBeNull()
  }
  const sample = rows.find(row => row.scan250) ?? rows.find(row => row.scan200)
  expect(sample).toBeDefined()
  const { data, width, height } = await page.evaluate(async item => {
    const { getSession } = await import('/src/lib/auth.ts')
    const { localPng } = await import('/src/lib/batch-store.ts')
    const png = await localPng((await getSession()).user.id, item.id)
    const image = await createImageBitmap(png)
    const width = item.scan250 ? 250 : 200
    const height = Math.round(width * image.height / image.width)
    const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, width, height)
    image.close()
    return { width, height, data: Array.from(ctx.getImageData(0, 0, width, height).data) }
  }, sample)
  expect(jsQR(new Uint8ClampedArray(data), width, height)?.data).toBe(message)
})
