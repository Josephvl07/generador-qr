import { test, expect } from '@playwright/test'
import { serveCovers } from './covers-fixture.mjs'

const qr = 'tests/fixtures/qr.png'
const button = (page, name) => page.getByRole('button', { name, exact: true })
const upload = page => page.getByLabel('Archivo QR', { exact: true }).setInputFiles(qr)

async function enter(page, size = 0) {
  const external = []
  // Bloquear también la red de los workers. Cada prueba debe funcionar solo en localhost.
  await page.context().route(url => /^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1', route => {
    external.push(new URL(route.request().url()).hostname)
    return route.abort()
  })
  await page.goto('/')
  const { photos, traffic } = await serveCovers(page, size)
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact: true }).fill('solo-local')
  await button(page, 'Iniciar sesión').click()
  await expect(button(page, 'Subir QR y generar 20 imágenes')).toBeVisible()
  return { photos, traffic: Object.assign(traffic, { external }) }
}

test('galería privada en móvil, selección entre páginas, restaurar y retirar del generador', async ({page})=>{
  test.setTimeout(80_000)
  await page.setViewportSize({width:360,height:800})
  const {photos,traffic} = await enter(page,2626)
  const click = name=>button(page,name).click()
  const mark = number=>click('Marcar portada #'+number)
  const jump = async number=>{
    await page.getByLabel('Número de portada').fill('#'+number)
    await click('Ir')
  }
  const gallery = ()=>page.getByRole('navigation',{name:'Principal'}).getByRole('link',{name:'afterlive',exact:true}).click()
  const back = ()=>page.getByRole('link',{name:'Volver al generador'}).click()
  await gallery()
  await expect(page.getByRole('link',{name:'afterlive',exact:true})).toHaveAttribute('aria-current','page')
  await expect(button(page,'Todas')).toContainText('2626')
  await expect(page.locator('.cover-card img')).toHaveCount(24)
  expect(traffic.downloads.length).toBeLessThanOrEqual(25)
  await mark(1)
  for (const width of [1280,390,320]) {
    await page.setViewportSize({width,height:844})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width)
    if (process.env.QR_PREVIEW) await page.screenshot({path:test.info().outputPath('automatic-gallery-'+width+'.png')})
  }
  await click('Página siguiente')
  await mark(25)
  await jump(2626)
  await mark(2626)
  await click('Añadir a mi selección')
  await expect(button(page,'Elegidas')).toContainText('3')
  await click('Elegidas')
  await expect(page.locator('.cover-card')).toHaveCount(3)
  await mark(25)
  await click('Añadir a favoritas')
  await expect(button(page,'Favoritas')).toContainText('1')
  await mark(25)
  await click('Enviar a papelera')
  await click('Cancelar')
  expect(photos[24].state).toBe('selected')
  await click('Enviar a papelera')
  await click('Confirmar envío')
  await expect(button(page,'Papelera')).toContainText('1')
  await expect(button(page,'Favoritas')).toContainText('0')
  await click('Papelera')
  await expect(button(page,'Usar portada #25')).toHaveCount(0)
  await mark(25)
  await click('Restaurar')
  await expect(button(page,'Papelera')).toContainText('0')
  expect(photos[24].state).toBe('available')
  expect(photos[24].favorite).toBe(false)
  await click('Todas')
  await jump(25)
  await mark(25)
  await click('Enviar a papelera')
  await click('Confirmar envío')
  await expect(button(page,'Papelera')).toContainText('1')
  await click('Papelera')
  await mark(25)
  await click('Eliminar definitivamente')
  await expect(page.getByRole('dialog')).toContainText('AfterliveHub')
  await click('Confirmar eliminación')
  await expect(button(page,'Papelera')).toContainText('0')
  await page.reload()
  await expect(button(page,'Todas')).toContainText('2625')
  await expect(button(page,'Elegidas')).toContainText('2')
  expect(photos[24].state).toBe('removed')
  await back()
  await expect(page.getByText('2 portadas elegidas')).toBeVisible()
  await upload(page)
  const items = await results(page,20)
  expect(new Set(items.map(row=>row.asset_id))).toEqual(new Set([photos[0],photos[2625]].map(row=>'afterlive-'+row.id)))
  expect(traffic.external).toEqual([])
})

async function results(page, total) {
  await expect(button(page, 'Generar otras 20')).toBeEnabled({ timeout: 55_000 })
  await expect(page.locator('.variant-tile')).toHaveCount(20)
  const rows = await page.evaluate(async () => {
    const { getSession } = await import('/src/lib/auth.ts')
    const { localVariants } = await import('/src/lib/batch-store.ts')
    const items = await localVariants((await getSession()).user.id)
    return items.map(({ batchId, index, asset_id, categoria }) => ({ batchId, index, asset_id, categoria }))
  })
  expect(rows).toHaveLength(total)
  return rows
}

test('favoritas persistentes, filtro y lote con una portada individual sin cambiar las elegidas', async ({ page }) => {
  test.setTimeout(85_000)
  const { photos, traffic } = await enter(page, 59)
  const click = name => button(page, name).click()
  const mark = number => click('Marcar portada #' + number)
  const selected = () => photos.filter(row => row.state === 'selected').map(row => row.position)
  const favorites = () => photos.filter(row => row.favorite).map(row => row.position)
  const nav = page.getByRole('navigation', { name: 'Principal' })
  await nav.getByRole('link', { name: 'afterlive', exact: true }).click()
  await mark(1)
  await expect(button(page, 'Añadir a favoritas')).toHaveCount(0)
  await mark(2)
  await mark(3)
  await mark(4)
  await click('Añadir a mi selección')
  await expect(button(page, 'Elegidas')).toContainText('4')
  await click('Elegidas')
  await click('Marcar página')
  await click('Añadir a favoritas')
  await expect(button(page, 'Favoritas')).toContainText('4')
  await page.reload()
  await expect(button(page, 'Favoritas')).toContainText('4')
  await click('Favoritas')
  await expect(page.locator('.cover-card .cover-star')).toHaveCount(4)
  await expect(button(page, 'Usar portada #2')).toBeVisible()
  await mark(2)
  await click('Quitar de favoritas')
  await expect(button(page, 'Favoritas')).toContainText('3')
  await expect(button(page, 'Marcar portada #2')).toHaveCount(0)
  await mark(4)
  await click('Sacar de mi selección')
  await expect(button(page, 'Favoritas')).toContainText('2')
  expect(photos[3].state).toBe('available')
  await click('Elegidas')
  await expect(button(page, 'Marcar portada #2')).toBeVisible()
  await expect(page.locator('.cover-card')).toHaveCount(3)
  expect(selected()).toEqual([1, 2, 3])
  expect(favorites()).toEqual([1, 3])

  await nav.getByRole('link', { name: 'Generador', exact: true }).click()
  await click('Solo favoritas')
  await expect(button(page, 'Solo favoritas')).toHaveAttribute('aria-pressed', 'true')
  await nav.getByRole('link', { name: 'afterlive', exact: true }).click()
  await expect(button(page, 'Favoritas')).toContainText('2')
  await nav.getByRole('link', { name: 'Generador', exact: true }).click()
  await expect(button(page, 'Solo favoritas')).toHaveAttribute('aria-pressed', 'true')
  const assets = await page.evaluate(async () => {
    const { getSession } = await import('/src/lib/auth.ts')
    const { prepareAssets } = await import('/src/lib/assets.ts')
    const { photos } = await prepareAssets({
      ownerId: (await getSession()).user.id, backgrounds: [], count: 20,
      express: { onlyFavorites: true, maxConsecutive: 1, poolSize: 5 },
    })
    return photos.map(row => row.asset_id)
  })
  expect(new Set(assets)).toEqual(new Set([photos[0], photos[2]].map(row => 'afterlive-' + row.id)))
  await click('Portada individual')
  await expect(button(page, 'Todas')).toHaveAttribute('aria-pressed', 'true')
  await click('Página siguiente')
  await click('Usar portada #25')
  await expect(page).toHaveURL(/#generador$/)
  await expect(page.getByText('Portada #25', { exact: true })).toBeVisible()
  await upload(page)
  const items = await results(page, 20)
  expect(items.every(row => row.asset_id === 'afterlive-' + photos[24].id)).toBe(true)
  expect(photos[24].state).toBe('available')
  expect(selected()).toEqual([1, 2, 3])
  expect(favorites()).toEqual([1, 3])
  expect(traffic.external).toEqual([])
})

test('afterlive por defecto, un QR para 60 imágenes, rotación de 59 portadas y caché sin red', async ({ page, context }) => {
  test.setTimeout(185_000)
  const { traffic, photos } = await enter(page, 59)
  const catalog = new Set(photos.map(photo => 'afterlive-' + photo.id))
  expect(catalog.size).toBe(59)
  const used = new Set()
  const batches = new Set()
  await upload(page)
  for (let round = 1; round <= 3; round++) {
    if (round > 1) {
      await button(page, 'Generar otras 20').click()
      await expect(button(page, 'Generar otras 20')).not.toBeVisible()
    }
    const rows = await results(page, round * 20)
    const current = rows.filter(row => !batches.has(row.batchId)).sort((a, b) => a.index - b.index)
    expect(current).toHaveLength(20)
    expect(new Set(current.map(row => row.batchId)).size).toBe(1)
    expect(new Set(current.map(row => row.asset_id)).size).toBe(20)
    batches.add(current[0].batchId)
    for (const entry of current) {
      expect(entry.categoria).toBe('afterlive')
      expect(catalog.has(entry.asset_id)).toBe(true)
      if (used.size < 59) expect(used.has(entry.asset_id)).toBe(false)
      used.add(entry.asset_id)
    }
    expect(traffic.catalog).toBeGreaterThan(0)
    expect(new Set(traffic.downloads).size).toBe(traffic.downloads.length)
  }
  expect(used).toEqual(catalog)
  expect(traffic.downloads).toHaveLength(59)
  // Preparar la tanda siguiente sin volver a renderizar otros 20 PNG ni acceder al servicio.
  await page.evaluate(async () => { await import('/src/lib/assets.ts') })
  await context.setOffline(true)
  const cached = await page.evaluate(async () => {
    const { getSession } = await import('/src/lib/auth.ts')
    const { prepareAssets } = await import('/src/lib/assets.ts')
    const { photos } = await prepareAssets({
      ownerId: (await getSession()).user.id, backgrounds: [], count: 20,
      express: { maxConsecutive: 1, poolSize: 5 },
    })
    return photos.filter(p => p.file?.type === 'image/jpeg' && p.file.size > 0).map(p => p.asset_id)
  })
  expect(new Set(cached).size).toBeGreaterThanOrEqual(20)
  expect(cached.every(asset => catalog.has(asset))).toBe(true)
  expect(traffic.downloads).toHaveLength(59)
  expect(traffic.external).toEqual([])
})

// Las fotos incluidas en la app dejaron de ser una opción. Quedan solo las portadas.
const retired = /paisajes|variados/i

test('Original y Diseñador solo ofrecen portadas de afterlive en móvil y escritorio', async ({ page }) => {
  test.setTimeout(60_000)
  const { traffic } = await enter(page, 59)
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 })
    for (const screen of ['Original', 'Diseñador QR']) {
      await page.getByRole('link', { name: screen, exact: true }).click()
      const modes = page.getByRole('group', { name: 'Portadas para el lote' })
      await expect(modes.getByRole('button')).toHaveText(['Todas', 'Portada individual', 'Agregar portada'])
      await expect(button(page, 'Todas')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByText(/^59 portadas/).filter({ visible: true })).toHaveCount(1)
      await expect(page.getByRole('link', { name: 'Elegir portadas' })).toBeVisible()
      // Las dos pantallas siguen montadas. Revisar también la que está oculta.
      await expect(page.getByText(retired)).toHaveCount(0)
      expect((await page.locator('option').allTextContents()).filter(text => retired.test(text))).toEqual([])
      await expect(page.getByLabel(/^Fondos (automáticos|del diseñador)$/)).toHaveCount(0)
      await expect(page.locator('select').filter({ visible: true })).toHaveCount(screen === 'Original' ? 0 : 2)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  }
  expect(traffic.external).toEqual([])
})

test('una preferencia antigua de Paisajes o Variados abre el generador con portadas y sin errores', async ({ page }) => {
  test.setTimeout(75_000)
  const failures = []
  page.on('pageerror', error => failures.push(error.message))
  const { traffic } = await enter(page, 59)
  for (const old of ['landscape', 'mixed']) {
    await page.evaluate(async value => {
      const { getSession } = await import('/src/lib/auth.ts')
      localStorage.setItem('generador-qr:fondos:' + (await getSession()).user.id, value)
    }, old)
    await page.reload()
    await expect(page.getByText('59 portadas disponibles')).toBeVisible()
    await expect(button(page, 'Todas')).toHaveAttribute('aria-pressed', 'true')
    await expect(button(page, 'Agregar portada')).toBeVisible()
  }
  await upload(page)
  const rows = await results(page, 20)
  expect(rows.every(row => row.categoria === 'afterlive' && row.asset_id.startsWith('afterlive-'))).toBe(true)
  expect(new Set(rows.map(row => row.asset_id)).size).toBe(20)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(failures).toEqual([])
  expect(traffic.external).toEqual([])
})

test('desde Usar mis fotos, la galería vuelve al generador automático con las portadas', async ({ page }) => {
  await enter(page, 59)
  const gallery = page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'afterlive', exact: true })
  await gallery.click()
  await expect(page.getByRole('link', { name: 'Volver al generador' })).toBeVisible()
  await page.getByRole('link', { name: 'Volver al generador' }).click()
  await button(page, 'Usar mis fotos').click()
  await expect(button(page, 'Seleccionar fondos')).toBeVisible()
  await gallery.click()
  await page.getByRole('link', { name: 'Usar en el generador' }).click()
  await expect(button(page, 'Subir QR y generar 20 imágenes')).toBeVisible()
  await expect(button(page, 'Seleccionar fondos')).toHaveCount(0)
  await expect(page.getByText('59 portadas disponibles')).toBeVisible()
})

test('sin portadas avisa con una acción disponible, no genera nada y el panel no muestra fotos de ejemplo', async ({ page }) => {
  const { traffic } = await enter(page)
  const cards = page.locator('.camouflage-preview')
  await expect(cards).toHaveCount(4)
  for (const fill of await cards.evaluateAll(items => items.map(item => getComputedStyle(item).backgroundImage))) {
    expect(fill).toContain('linear-gradient')
    expect(fill).not.toContain('url(')
  }
  await upload(page)
  const notice = page.getByRole('alert')
  await expect(notice).toContainText('Abre «Elegir portadas» y pulsa «Actualizar»')
  await expect(notice).not.toContainText(retired)
  await expect(page.locator('.variant-tile')).toHaveCount(0)
  expect(traffic.catalog).toBeGreaterThan(0)
  expect(traffic.downloads).toEqual([])
  await page.getByRole('link', { name: 'Elegir portadas' }).click()
  await expect(button(page, 'Actualizar')).toBeEnabled()
  await expect(button(page, 'Papelera')).toBeVisible()
  await page.getByRole('link', { name: 'Volver al generador' }).click()
  // La vista previa vacía solo enseña iconos y el QR que se acaba de subir.
  await button(page, 'Prueba individual').click()
  await expect(page.getByText('Tu imagen aparecerá aquí')).toBeVisible()
  const sources = await page.locator('main:visible img').evaluateAll(items => items.map(item => item.src))
  expect(sources.filter(src => !src.endsWith('/marca.svg') && !src.startsWith('blob:'))).toEqual([])
  expect(traffic.external).toEqual([])
})
