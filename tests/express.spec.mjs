import { test, expect } from '@playwright/test'
import { serveCovers } from './covers-fixture.mjs'

async function state(page) {
  return page.evaluate(async () => {
    const { getSession } = await import('/src/lib/auth.ts')
    const token = (await getSession()).access_token
    return (await fetch('/__test/state', { headers: { Authorization: 'Bearer ' + token } })).json()
  })
}

test('un solo QR genera tres tandas de 20 con descanso, estadísticas y colisión de nombre antes de subir', async ({ page }) => {
  test.setTimeout(210_000)
  let conflict, lostResponse = false
  await page.route('**/rest/v1/asset_history*', async route => {
    if (route.request().method() !== 'POST' || conflict) return route.continue()
    conflict = route.request().postDataJSON().filename
    await route.fulfill({ status: 409, json: { code: '23505', message: 'asset_history_filename_key' } })
  })
  await page.route('**/rest/v1/generations*', async route => {
    if (route.request().method() !== 'POST' || lostResponse) return route.continue()
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    lostResponse = true
    await route.fulfill({ status: 503, json: { message: 'Respuesta perdida tras confirmar la fila' } })
  })
  await serveCovers(page)
  await page.goto('/')
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact: true }).fill('solo-local')
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  await expect(page.getByRole('heading', { name: 'Genera 20 imágenes con tu QR' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Seleccionar fondos' })).toHaveCount(0)
  await page.getByLabel('Archivo QR', { exact: true }).setInputFiles('tests/fixtures/qr.png')
  let previous = new Set()
  for (let round = 1; round <= 3; round++) {
    if (round > 1) await page.getByRole('button', { name: 'Generar otras 20' }).click()
    await expect.poll(async () => (await state(page)).rows.length, { timeout: 60_000 }).toBe(20 * round)
    const { rows, history, usage, objects, uploads } = await state(page)
    const current = rows.slice(0, 20)
    expect(new Set(rows.map(r => r.batch_id)).size).toBe(round)
    expect(new Set(current.map(r => r.batch_id)).size).toBe(1)
    expect(current.every(r => r.level === 'Medio' && r.categoria && r.params_key && !previous.has(r.asset_id))).toBe(true)
    previous = new Set(current.map(r => r.asset_id))
    expect(current.every(r => r.categoria === 'afterlive' && r.asset_id.startsWith('afterlive-'))).toBe(true)
    expect(current.some(r => r.scan_ok)).toBe(true)
    expect(history.length).toBe(rows.length)
    expect(usage.reduce((total, u) => total + u.veces_usado, 0)).toBe(rows.length)
    const names = rows.map(r => r.storage_path.split('/').at(-1))
    expect(names.every(n => /^[0-9a-f]{5}-\d{13}-\d+\.png$/.test(n))).toBe(true)
    expect(new Set(names).size).toBe(rows.length)
    expect(new Set(rows.map(r => r.asset_id + '/' + r.params_key)).size).toBe(rows.length)
    expect(conflict).toBeTruthy()
    expect(objects.some(path => path.endsWith('/' + conflict))).toBe(false)
    expect(objects.length).toBe(rows.length * 2)
    expect(lostResponse).toBe(true)
    expect(uploads).toBe(rows.length * 2)
    await expect(page.locator('.variant-tile')).toHaveCount(20)
    await expect(page.getByRole('button', { name: 'Generar otras 20' })).toBeEnabled()
  }
})

test('al borrar un PNG y repetir semilla se conserva la reserva y se elige otra geometría o paleta', async ({ page }) => {
  await page.goto('/')
  const results = await page.evaluate(async () => {
    const { generate } = await import('/src/lib/batch-engine.ts')
    const { finishLocal, localHistory } = await import('/src/lib/batch-store.ts')
    const file = async name => new File([await (await fetch('/tests/fixtures/' + name)).blob()], name)
    const ownerId = crypto.randomUUID()
    const job = { ownerId, count: 1, level: 'Medio', height: 1080, seed: 44,
      backgrounds: [await file('costa.webp')], qr: await file('qr.png') }
    for (let i = 0; i < 2; i++) {
      let id
      await generate({ ...job, batchId: crypto.randomUUID() }, e => { if (e.item) id = e.item.id })
      await finishLocal(ownerId, id, null)
    }
    return localHistory(ownerId)
  })
  expect(results.length).toBe(2)
  expect(results[0].asset_id).toBe(results[1].asset_id)
  expect(results[0].params_key).not.toBe(results[1].params_key)
})
