import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const shot = async (page, name, fullPage = false) => {
  if (process.env.QR_SCREENSHOTS !== '1') return
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: 'docs/fase-4/' + name + '.png', fullPage, animations: 'disabled' })
}

async function login(page, capture = false) {
  await page.setViewportSize({ width: 1360, height: 900 })
  await page.goto('/')
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact: true }).fill('solo-local')
  if (capture) await shot(page, '01-login')
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  await expect(page.getByRole('link', { name: 'Biblioteca' })).toBeVisible()
}

async function state(page) {
  return page.evaluate(async () => {
    const { getSession } = await import('/src/lib/auth.ts')
    const { localVariants } = await import('/src/lib/batch-store.ts')
    const session = await getSession()
    const api = await fetch('/__test/state', { headers: { Authorization: 'Bearer ' + session.access_token } })
    const local = (await localVariants(session.user.id)).map(v => ({
      id: v.id, pending: v.pending_upload, path: v.storage_path, seed: v.seed,
    }))
    return { ...await api.json(), local }
  })
}

// Interrumpir el Worker real tras N escrituras conserva el mínimo de 10 por fondo en la interfaz.
async function generateAndReopen(page, n) {
  await page.evaluate(async count => {
    const { getSession } = await import('/src/lib/auth.ts')
    const { user } = await getSession()
    const file = async url => new File([await (await fetch(url)).blob()], url.split('/').pop())
    const bg = await file('/tests/fixtures/costa.webp')
    const qr = await file('/tests/fixtures/qr.png')
    const worker = new Worker('/src/lib/batch.worker.ts', { type: 'module' })
    await new Promise((resolve, reject) => {
      worker.onerror = e => reject(Error(e.message))
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') worker.postMessage({
          backgrounds: [bg], qr, ownerId: user.id, batchId: crypto.randomUUID(),
          seed: 8675309, count: 10, height: 1080, level: 'Medio',
        })
        if (data.type === 'progress' && data.item.index === count) {
          worker.terminate()
          resolve()
        }
        if (data.type === 'error') reject(Error(data.message))
      }
    })
  }, n)
  const before = await state(page)
  expect(before.local).toHaveLength(n)
  expect(before.local.every(item => item.pending)).toBe(true)
  await page.reload()
  await expect(page.locator('.variant-tile')).toHaveCount(n)
}

test('tres variantes reales, subida secuencial, descarga idéntica y borrado de Storage y BD', async ({ page }) => {
  test.setTimeout(60_000)
  await login(page, true)
  await generateAndReopen(page, 3)
  await expect.poll(async () => (await state(page)).local.filter(item => item.pending).length).toBe(0)
  const before = await state(page)
  expect(before.rows).toHaveLength(3)
  expect(before.objects).toHaveLength(6)
  expect(before.uploads).toBe(6)
  expect(before.maxConcurrent).toBe(1)
  for (const row of before.rows) {
    expect(row.storage_path).toMatch(new RegExp('^' + row.owner_id + '/' + row.created_at.slice(0, 7) + '/[a-f0-9-]+[.]png$'))
    expect(before.objects).toContain(row.storage_path)
    expect(before.objects).toContain(row.storage_path.replace(/([^/]+)\.png$/, 'miniaturas/$1.jpg'))
    expect(before.local).toContainEqual({ id: row.id, seed: row.seed, pending: false, path: row.storage_path })
  }
  await page.getByRole('link', { name: 'Biblioteca' }).click()
  const tiles = page.locator('.library-item')
  await expect(tiles).toHaveCount(3)
  await expect(tiles.locator('img')).toHaveCount(3)
  await page.locator('.library-item img').evaluateAll(images => Promise.all(images.map(i => i.decode())))
  await shot(page, '04-biblioteca')
  await tiles.first().click()
  const download = page.getByRole('button', { name: 'Descargar PNG', exact: true })
  await expect(download).toBeEnabled()
  await page.locator('.library-full img').evaluate(img => img.decode())
  await shot(page, '05-detalle')
  const selected = before.rows[0]
  const event = page.waitForEvent('download')
  await download.click()
  const file = await event
  expect(file.suggestedFilename()).toBe(selected.storage_path.split('/').pop())
  const digest = await page.evaluate(async row => {
    const { localPng } = await import('/src/lib/batch-store.ts')
    const png = await localPng(row.owner_id, row.id)
    const bytes = await crypto.subtle.digest('SHA-256', await png.arrayBuffer())
    return [...new Uint8Array(bytes)]
  }, selected)
  expect([...createHash('sha256').update(await readFile(await file.path())).digest()]).toEqual(digest)
  await page.setViewportSize({ width: 390, height: 844 })
  await shot(page, '06-movil')
  await page.setViewportSize({ width: 1360, height: 900 })
  await page.getByRole('button', { name: 'Borrar', exact: true }).click()
  await shot(page, '07-confirmacion')
  expect((await state(page)).rows).toHaveLength(3)
  await page.getByRole('button', { name: 'Confirmar borrado' }).click()
  await expect(tiles).toHaveCount(2)
  await expect(page.locator('.variant-tile')).toHaveCount(2)
  await page.reload()
  await expect(tiles).toHaveCount(2)
  await expect(tiles.locator('img')).toHaveCount(2)
  const after = await state(page)
  expect(after.objects).toHaveLength(4)
  expect(after.objects.some(key => key.includes(String(selected.seed) + '.'))).toBe(false)
  expect(after.rows.map(row => row.id)).toEqual(before.rows.slice(1).map(row => row.id))
  await shot(page, '08-borrado')
})

test('una caída de red deja el PNG pendiente tras dos reintentos y reabrir lo recupera', async ({ page }) => {
  await login(page)
  let attempts = 0
  const uploads = '**/storage/v1/object/images/**'
  await page.route(uploads, route => { attempts++; return route.abort('internetdisconnected') })
  await generateAndReopen(page, 1)
  await expect(page.locator('.sync-status')).toContainText('Subida pausada')
  expect(attempts).toBe(3)
  const failed = await state(page)
  expect(failed.rows).toHaveLength(0)
  expect(failed.local[0].pending).toBe(true)
  await shot(page, '03-pendiente')
  await page.unroute(uploads)
  await page.reload()
  await expect.poll(async () => (await state(page)).rows.length).toBe(1)
  const result = await state(page)
  expect(result.local[0]).toMatchObject({ pending: false, id: failed.local[0].id })
  expect(result.objects).toHaveLength(2)
})

test('un lote en línea empieza a subir mientras sigue generando y no bloquea la navegación', async ({ page }) => {
  test.setTimeout(90_000)
  await login(page)
  await page.getByRole('button', { name: 'Usar mis fotos' }).click()
  await page.getByLabel('Variantes por fondo').selectOption('10')
  await page.getByLabel('Archivos de fondo').setInputFiles(['src/assets/atardecer.webp', 'tests/fixtures/costa.webp'])
  await page.getByLabel('Archivo QR', { exact: true }).setInputFiles('tests/fixtures/qr.png')
  const button = page.getByRole('button', { name: 'Generar lote · 20 PNG' })
  await expect(button).toBeEnabled()
  const started = page.waitForRequest(req => req.url().includes('/storage/v1/object/images/') && req.method() === 'POST')
  await button.click()
  await started
  expect(await page.locator('.variant-tile').count()).toBeLessThan(20)
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot(page, '02-generacion', true)
  await page.getByRole('link', { name: 'Biblioteca' }).click()
  await expect(page.locator('.library-item')).toHaveCount(20, { timeout: 65_000 })
  const result = await state(page)
  expect(result.maxConcurrent).toBe(1)
  expect(result.uploads).toBe(40)
  expect(result.local.filter(item => item.pending)).toHaveLength(0)
  await page.locator('.library-item img').first().waitFor()
  await shot(page, '09-lote')
})

test('un rechazo 401 de la biblioteca oculta el contenido privado y vuelve al login', async ({ page }) => {
  await login(page)
  await page.route('**/rest/v1/generations*', route => route.fulfill({ status: 401, json: { message: 'JWT expired' } }))
  await page.getByRole('link', { name: 'Biblioteca' }).click()
  await expect(page.getByRole('heading', { name: 'Bienvenido' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('Tu sesión caducó')
  await expect(page.getByRole('link', { name: 'Biblioteca' })).toHaveCount(0)
})
