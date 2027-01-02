import { expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'
import jsQR from 'jsqr'

const button = (page, name) => page.getByRole('button', { name, exact:true })
const upload = page => page.getByLabel('Archivo QR', { exact:true })
const generated = page => button(page, 'Generar 20 imágenes')

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact:true }).fill('solo-local')
  await button(page, 'Iniciar sesión').click()
  await expect(button(page, 'Subir QR y generar 20 imágenes')).toBeVisible()
})

async function png(page, name, url) {
  const data = await page.evaluate(async link => {
    const { drawDesign, DEFAULT_DESIGN } = await import('/src/lib/qr-design.ts')
    const { canvas } = await drawDesign(link, 'classic', DEFAULT_DESIGN)
    const file = await canvas.convertToBlob({ type:'image/png' })
    return [...new Uint8Array(await file.arrayBuffer())]
  }, url)
  return { name, mimeType:'image/png', buffer:Buffer.from(data) }
}

async function cloud(page) {
  return page.evaluate(async () => {
    const { getSession } = await import('/src/lib/auth.ts')
    const session = await getSession()
    const response = await fetch('/__test/state', { headers:{ Authorization:'Bearer ' + session.access_token } })
    const { qrImports, qrFiles } = await response.json()
    return { qrImports, qrFiles, owner:session.user.id }
  })
}

async function choose(page, name) {
  await button(page, 'Mis QR').click()
  const dialog = page.getByRole('dialog')
  await button(dialog, 'Usar ' + name).click()
  await expect(dialog).not.toBeVisible()
}

test('Mis QR conserva los PNG distintos de Original y Diseñador, incluso en un dispositivo nuevo', async ({ page, browser }) => {
  // El otro navegador recibe solo la sesión simulada de antes de importar los archivos.
  const storageState = await page.context().storageState()
  const firstLink = 'https://example.test/primero'
  const secondLink = 'https://example.test/segundo'
  const first = await png(page, 'primero.png', firstLink)
  const second = await png(page, 'segundo.png', secondLink)
  await button(page, 'Usar mis fotos').click()
  await upload(page).setInputFiles(first)
  await expect.poll(async () => (await cloud(page)).qrImports.length).toBe(1)
  await upload(page).setInputFiles({ ...first, name:'copia.png' })
  await expect(page.getByText('copia.png', { exact:true })).toBeVisible()
  await page.getByRole('link', { name:'Diseñador QR', exact:true }).click()
  await button(page, 'Desde imagen').click()
  await page.getByLabel('Archivo QR para diseñar').setInputFiles(second)
  await expect(page.locator('.designer-detected')).toHaveText(secondLink)
  await expect.poll(async () => (await cloud(page)).qrImports.length).toBe(2)
  const { qrImports, qrFiles, owner } = await cloud(page)
  expect(qrFiles).toHaveLength(2)
  for (const file of [first, second]) {
    const digest = createHash('sha256').update(file.buffer).digest('hex')
    expect(qrFiles).toContain(owner + '/' + digest + '.png')
    expect(qrImports).toContainEqual(expect.objectContaining({ digest, name:file.name, owner_id:owner }))
  }
  await page.reload()
  await button(page, 'Desde imagen').click()
  await choose(page, first.name)
  await expect(page.locator('.designer-detected')).toHaveText(firstLink)
  const other = await browser.newContext({ storageState, viewport:{ width:360, height:800 } })
  try {
    const mobile = await other.newPage()
    await mobile.goto(new URL('/', page.url()).href)
    await button(mobile, 'Paisajes').click()
    await choose(mobile, second.name)
    await expect(mobile.getByText(second.name, { exact:true })).toBeVisible()
    await expect(generated(mobile)).toBeEnabled()
    await expect(mobile.locator('.variant-tile')).toHaveCount(0)
    const decoded = await mobile.getByAltText('QR importado').evaluate(async image => {
      const { extractUrl } = await import('/src/lib/qr-design.ts')
      return extractUrl(await (await fetch(image.src)).blob())
    })
    expect(decoded).toBe(secondLink)
  } finally { await other.close() }
})

test('un QR importado sin red queda disponible y se sincroniza al volver la conexión', async ({ page, context }) => {
  const file = await png(page, 'sin-red.png', 'https://example.test/sin-red')
  await button(page, 'Prueba individual').click()
  await expect(upload(page)).toHaveCount(1)
  await context.setOffline(true)
  try {
    await upload(page).setInputFiles(file)
    await button(page, 'Quitar QR').click()
    await choose(page, file.name)
    await expect(page.getByText(file.name, { exact:true })).toBeVisible()
  } finally { await context.setOffline(false) }
  await expect.poll(async () => (await cloud(page)).qrImports.length).toBe(1)
  expect((await cloud(page)).qrFiles).toHaveLength(1)
})

test('una caída después de subir el PNG permite recuperar su registro al recargar', async ({ page }) => {
  const file = await png(page, 'pendiente.png', 'https://example.test/pendiente')
  const endpoint = '**/rest/v1/qr_imports*'
  await page.route(endpoint, route => route.request().method() === 'POST'
    ? route.fulfill({ status:503, json:{ message:'Sin servicio' } }) : route.continue())
  await button(page, 'Usar mis fotos').click()
  const failed = page.waitForResponse(r => r.url().includes('/rest/v1/qr_imports') && r.status() === 503)
  await upload(page).setInputFiles(file)
  await failed
  const pending = await cloud(page)
  expect(pending.qrFiles).toHaveLength(1)
  expect(pending.qrImports).toHaveLength(0)
  await page.unroute(endpoint)
  await page.reload()
  await expect.poll(async () => (await cloud(page)).qrImports.length).toBe(1)
  expect((await cloud(page)).qrFiles).toEqual(pending.qrFiles)
  await choose(page, file.name)
  await expect(generated(page)).toBeEnabled()
})

test('al entrar recupera un QR de texto de dos tandas antiguas, conserva su contenido y admite cambiar el nombre', async ({ page }) => {
  await page.evaluate(async () => {
    const { getSession } = await import('/src/lib/auth.ts')
    const session = await getSession()
    const response = await fetch('/__test/seed?legacy=1&count=3', {
      method:'POST', headers:{ Authorization:'Bearer ' + session.access_token },
    })
    if (!response.ok) throw new Error('Error de preparación del historial')
  })
  await expect.poll(async () => (await cloud(page)).qrImports.length,{timeout:15000}).toBe(1)
  await button(page, 'Mis QR').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name:/^Cambiar nombre de Recuperado/ }).click()
  await dialog.getByLabel('Nombre del QR', { exact:true }).fill('Mi primer QR')
  await button(dialog, 'Guardar nombre').click()
  await expect.poll(async () => (await cloud(page)).qrImports.map(row => row.name)).toEqual(['Mi primer QR'])
  await page.reload()
  await choose(page, 'Mi primer QR')
  const pixels = await page.getByAltText('QR importado').evaluate(async image => {
    await image.decode()
    const ctx = new OffscreenCanvas(300, 300).getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 300, 300)
    ctx.drawImage(image, 0, 0, 300, 300)
    return [...ctx.getImageData(0, 0, 300, 300).data]
  })
  expect(jsQR(new Uint8ClampedArray(pixels), 300, 300)?.data).toBe('Generador QR')
  expect((await cloud(page)).qrFiles).toHaveLength(1)
})
