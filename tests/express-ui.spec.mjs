import { test, expect } from '@playwright/test'

async function enter(page) {
  await page.goto('/')
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact: true }).fill('solo-local')
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  await expect(page.getByRole('heading', { name: 'Genera 20 imágenes con tu QR' })).toBeVisible()
}

test('volver a automático conserva el QR y los fondos manuales sin iniciar otra tanda en móvil', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await enter(page)
  await expect(page.getByRole('switch', { name: 'Modo Express' })).toHaveCount(0)
  await expect(page.getByLabel('Variantes por lote')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Seleccionar fondos' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Usar mis fotos' }).click()
  await page.getByLabel('Archivos de fondo').setInputFiles(['src/assets/atardecer.webp', 'tests/fixtures/costa.webp'])
  await page.getByLabel('Archivo QR', { exact: true }).setInputFiles('tests/fixtures/qr.png')
  await expect(page.getByRole('button', { name: 'Generar lote · 30 PNG' })).toBeEnabled()
  await page.getByRole('button', { name: 'Automático', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Genera 20 imágenes con tu QR' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Seleccionar fondos' })).toHaveCount(0)
  await expect(page.getByRole('progressbar')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
  await page.getByRole('button', { name: 'Prueba individual' }).click()
  await expect(page.getByRole('button', { name: 'Generar prueba' })).toBeEnabled()
  await page.getByRole('button', { name: 'Lote', exact: true }).click()
  await expect(page.locator('.variant-tile')).toHaveCount(0)
  await expect(page.getByText('2 de 5')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Generar lote · 30 PNG' })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
})

test('Ajustes conserva los valores por titular y permite volver a los predeterminados', async ({ page }) => {
  await enter(page)
  const settings = page.getByRole('link', { name: 'Ajustes' })
  const streak = page.getByLabel('Tandas consecutivas')
  const pool = page.getByLabel('Fondos candidatos')
  await settings.click()
  await expect(streak).toHaveValue('1')
  await expect(pool).toHaveValue('5')
  await streak.selectOption('3')
  await pool.selectOption('8')
  await page.reload()
  await expect(streak).toHaveValue('3')
  await expect(pool).toHaveValue('8')
  await page.getByRole('button', { name: 'Restablecer ajustes' }).click()
  await expect(streak).toHaveValue('1')
  await expect(pool).toHaveValue('5')
  await pool.selectOption('9')
  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible()

  // El mismo navegador inicia sesión con otro titular simulado.
  const other = crypto.randomUUID()
  await page.route('**/auth/v1/token*', async route => {
    const response = await route.fetch()
    const json = await response.json()
    json.user.id = other
    await route.fulfill({ response, json })
  })
  await page.route('**/rest/v1/qr_owner*', route => route.fulfill({ json: [{ user_id: other }] }))
  await enter(page)
  await settings.click()
  await expect(pool).toHaveValue('5')
})

test('el lote manual guarda solo el fondo seleccionado y permite recuperarlo en otro dispositivo', async ({ page, browser }) => {
  await enter(page)
  await page.getByRole('button', { name: 'Usar mis fotos' }).click()
  await page.getByLabel('Archivos de fondo').setInputFiles(['src/assets/atardecer.webp', 'tests/fixtures/costa.webp'])
  await page.getByRole('button', { name: 'Usar costa.webp' }).click()
  const save = page.getByRole('button', { name: 'Añadir a biblioteca' })
  await expect(save).toBeDisabled()
  await page.getByLabel('Categoría del fondo').selectOption('paisajes')
  const upload = page.waitForResponse(r => r.url().includes('/storage/v1/object/backgrounds/') && r.request().method() === 'POST')
  await save.click()
  expect((await upload).ok()).toBeTruthy()
  await expect(page.getByText('Guardado en Paisajes naturales')).toBeVisible()

  // Solo la sesión local de prueba pasa al navegador nuevo. No comparte IndexedDB.
  const second = await browser.newContext({ storageState: await page.context().storageState() })
  try {
    const other = await second.newPage()
    await other.goto(new URL('/', page.url()).href)
    await other.getByRole('button', { name: 'Usar mis fotos' }).click()
    await other.getByRole('button', { name: 'Mis fondos' }).click()
    await expect(other.getByLabel('Fondo guardado').locator('option')).toHaveText(['Paisajes naturales · costa.webp'])
    const download = other.waitForResponse(r => r.url().includes('/backgrounds/') && r.request().method() === 'GET')
    await other.getByRole('button', { name: 'Usar fondo' }).click()
    expect((await download).ok()).toBeTruthy()
    await expect(other.getByRole('button', { name: 'Usar costa.webp' })).toBeVisible()
    await expect(other.getByText('Guardado en Paisajes naturales')).toBeVisible()
    await expect(other.getByText('1 de 5')).toBeVisible()
  } finally { await second.close() }
})

test('las estadísticas agrupan las categorías, ordenan los fondos y caben en el móvil', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await enter(page)
  const samples = [
    ['Lago', 'paisajes', 5], ['Rosa', 'plantas', 7], ['Costa', 'paisajes', 3], ['Cielo', 'cielos', 1],
  ].map(([name, categoria, veces_usado]) => ({
    asset_id: crypto.randomUUID(), name, categoria, veces_usado, ultima_fecha: new Date().toISOString(),
  }))
  await page.route('**/rest/v1/asset_usage*', route => route.fulfill({ json: samples }))
  await page.getByRole('link', { name: 'Biblioteca' }).click()
  await page.getByText('Estadísticas de fondos').click()
  const ranking = page.locator('.usage-breakdown section')
  await expect(ranking.nth(0).locator('li')).toHaveText(['Rosa7 usos', 'Lago5 usos', 'Costa3 usos'])
  await expect(ranking.nth(1).locator('li')).toHaveText([
    'Paisajes naturales8 usos', 'Flores y plantas7 usos', 'Cielos y atardeceres1 uso',
  ])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})
