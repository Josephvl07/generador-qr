import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

async function openLibrary(page, count) {
  await page.goto('/')
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact: true }).fill('solo-local')
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  const link = page.getByRole('link', { name: 'Biblioteca' })
  await expect(link).toBeVisible()
  const rows = await page.evaluate(async size => {
    const session = await (await import('/src/lib/auth.ts')).getSession()
    const headers = { Authorization: 'Bearer ' + session.access_token }
    const seed = await fetch('/__test/seed?count=' + size, { method: 'POST', headers })
    if (!seed.ok) throw new Error('No se pudo preparar la biblioteca de prueba.')
    const response = await fetch('/__test/state', { headers })
    if (!response.ok) throw new Error('No se pudo consultar la biblioteca de prueba.')
    return (await response.json()).rows
  }, count)
  expect(rows).toHaveLength(count)
  await link.click()
  await expect(page.getByRole('heading', { name: 'Biblioteca', exact: true })).toBeVisible()
  await expect(page.locator('.library-item')).toHaveCount(Math.min(20, count))
  return rows
}

const fileName = row => row.storage_path.split('/').at(-1)
const background = row => row.background_name
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]

async function checkPng(download) {
  expect(await download.failure()).toBeNull()
  const bytes = await readFile(await download.path())
  expect([...bytes.subarray(0, 8)]).toEqual(pngSignature)
}

test('el scroll carga 20 + 1 imágenes con la misma fecha sin repetir ni saltar UUID', async ({ page }) => {
  const queries = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname === '/rest/v1/generations' && request.method() === 'GET') queries.push(url.searchParams)
  })
  const rows = await openLibrary(page, 21)
  expect(new Set(rows.map(row => row.created_at)).size).toBe(1)
  const names = page.locator('.library-item strong')
  await expect(names).toHaveText(rows.slice(0, 20).map(background))
  await expect(page.getByRole('button', { name: 'Cargar más' })).not.toBeInViewport()
  expect(queries.some(params => params.has('or'))).toBe(false)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(names).toHaveText(rows.map(background))
  await expect(page.getByRole('button', { name: 'Cargar más' })).toHaveCount(0)
  expect(queries.every(params => params.get('limit') === '20')).toBe(true)
  expect(queries.at(-1).get('or')).toContain('id.lt.' + rows[19].id)
})

test.describe('Filtros de Biblioteca', () => {
  // Los datos de prueba de las 12 UTC ya pertenecen al día siguiente en UTC+14.
  test.use({ timezoneId: 'Pacific/Kiritimati' })
  test('combina nivel y día local y reinicia el cursor al limpiar', async ({ page }) => {
    const rows = await openLibrary(page, 21)
    const names = page.locator('.library-item strong')
    const middle = rows.filter(row => row.level === 'Medio').map(background)
    const date = page.getByLabel('Fecha', { exact: true })
    const level = page.getByRole('combobox', { name: 'Nivel' })
    await level.selectOption('Medio')
    await expect(names).toHaveText(middle)
    await date.fill(rows[0].created_at.slice(0, 10))
    await expect(page.getByText('Sin coincidencias')).toBeVisible()
    const localDay = new Date(Date.parse(rows[0].created_at) + 14 * 3600_000).toISOString().slice(0, 10)
    await date.fill(localDay)
    await expect(names).toHaveText(middle)
    await page.getByRole('button', { name: 'Limpiar filtros' }).click()
    await expect(date).toHaveValue('')
    await expect(level).toHaveValue('')
    await expect(names).toHaveText(rows.slice(0, 20).map(background))
  })
})

test('Descargar todas recorre también las páginas no visibles y entrega PNG individuales', async ({ page }) => {
  const rows = await openLibrary(page, 21)
  const downloads = []
  page.on('download', download => downloads.push(download))
  await page.getByRole('button', { name: 'Descargar todas' }).click()
  await expect(page.getByRole('dialog')).toContainText('Proceso terminado · 21', { timeout: 20_000 })
  await expect.poll(() => downloads.length).toBe(rows.length)
  expect(downloads.map(download => download.suggestedFilename()).sort()).toEqual(rows.map(fileName).sort())
  await Promise.all(downloads.map(checkPng))
})

test.describe('Descargas móviles', () => {
  test.use({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
  })

  test('Web Share recibe un PNG por gesto y cancelar no descarga ni salta la imagen', async ({ page }) => {
    await page.addInitScript(() => {
      window.sharedFiles = []
      Object.defineProperties(navigator, {
        canShare: { value: ({ files }) => files?.length === 1 && files[0] instanceof File && files[0].type === 'image/png' },
        share: { value: async ({ files }) => {
          const [file] = files
          window.sharedFiles.push({
            count: files.length, name: file.name, type: file.type, active: navigator.userActivation.isActive,
            signature: [...new Uint8Array(await file.slice(0, 8).arrayBuffer())],
          })
          if (window.sharedFiles.length === 1 || window.sharedFiles.length === 3) {
            throw new DOMException('Cancelado por el usuario', 'AbortError')
          }
        } },
      })
    })
    const downloads = []
    page.on('download', download => downloads.push(download))
    const rows = await openLibrary(page, 2)
    const shares = () => page.evaluate(() => window.sharedFiles)
    const dialog = page.getByRole('dialog')
    await page.locator('.library-item').first().click()
    const save = dialog.getByRole('button', { name: 'Descargar PNG' })
    await expect(save).toBeEnabled()
    expect(await shares()).toEqual([])
    await save.click()
    await expect.poll(shares).toHaveLength(1)
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await save.click()
    await expect.poll(shares).toHaveLength(2)
    await dialog.getByRole('button', { name: 'Cerrar vista' }).click()
    await page.getByRole('button', { name: 'Descargar todas' }).click()
    const first = dialog.getByRole('button', { name: 'Guardar PNG 1' })
    await first.click()
    await expect.poll(shares).toHaveLength(3)
    await expect(first).toBeEnabled()
    await first.click()
    await dialog.getByRole('button', { name: 'Guardar PNG 2' }).click()
    await expect(dialog).toContainText('Proceso terminado · 2')
    expect(await shares()).toEqual([rows[0], rows[0], rows[0], rows[0], rows[1]].map(row => ({
      count: 1, name: fileName(row), type: 'image/png', active: true, signature: pngSignature,
    })))
    expect(downloads).toHaveLength(0)
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(390)
  })

  test('sin Web Share se descarga el original directamente', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperties(navigator, { share: { value: undefined }, canShare: { value: undefined } })
    })
    const [row] = await openLibrary(page, 1)
    await page.locator('.library-item').click()
    const promised = page.waitForEvent('download')
    await page.getByRole('dialog').getByRole('button', { name: 'Descargar PNG' }).click()
    const download = await promised
    expect(download.suggestedFilename()).toBe(fileName(row))
    await checkPng(download)
  })
})

test('las imágenes antiguas hechas con fondos predeterminados siguen en la Biblioteca, las estadísticas y la cola', async ({ page }) => {
  const used = [['Costa turquesa', 'paisajes', 3], ['Nubes de coral', 'cielos', 2], ['Acuarela 1K7', 'procedural', 1]]
  await page.route('**/rest/v1/asset_usage*', route => route.fulfill({ json: used.map(([name, categoria, veces_usado]) => ({
    asset_id: 'antiguo-' + categoria, name, categoria, veces_usado, ultima_fecha: '2026-12-28T12:00:00Z',
  })) }))
  await page.goto('/')
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact: true }).fill('solo-local')
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  const library = page.getByRole('link', { name: 'Biblioteca' })
  await expect(library).toBeVisible()
  const rows = await page.evaluate(async () => {
    const session = await (await import('/src/lib/auth.ts')).getSession()
    const seed = await fetch('/__test/seed?queue=1&count=7', { method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token } })
    if (!seed.ok) throw new Error('No se pudo preparar la biblioteca de prueba.')
    return (await seed.json()).rows
  })
  await library.click()
  const names = page.locator('.library-item strong')
  await expect(names).toHaveText(rows.map(background))
  await expect(page.locator('.library-item img')).toHaveCount(7)
  const dialog = page.getByRole('dialog')
  for (const [categoria, label] of [['paisajes', 'Paisajes naturales'], ['procedural', 'Fondos generados']]) {
    const row = rows.find(item => item.categoria === categoria)
    await page.locator('.library-item').filter({ hasText: background(row) }).click()
    await expect(dialog.getByAltText('Variante de ' + background(row))).toBeVisible()
    await expect(dialog.getByText(label, { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cerrar vista' }).click()
  }
  await page.getByRole('combobox', { name: 'Nivel' }).selectOption('Conservador')
  await expect(names).toHaveText(rows.filter(row => row.level === 'Conservador').map(background))
  await page.getByText('Estadísticas de fondos').click()
  await expect(page.locator('.usage-breakdown section').nth(1).locator('li'))
    .toHaveText(['Paisajes naturales3 usos', 'Cielos y atardeceres2 usos', 'Fondos generados1 uso'])
  await page.getByRole('button', { name: 'Cola de publicación' }).click()
  const next = page.locator('.queue-next .queue-current')
  await expect(next).toContainText('Paisajes naturales')
  await expect(next).toContainText('Fondo 01.jpg')
  await page.getByRole('button', { name: 'Consumir', exact: true }).click()
  await expect(next).toContainText('Texturas')
})
