import { test, expect } from '@playwright/test'
import { photoCovers, serveCovers } from './covers-fixture.mjs'

const qr = 'tests/fixtures/qr.png'
const v2 = page => page.locator('.v2')
const button = (page, name) => v2(page).getByRole('button', { name, exact: true })
/** Dónde está el código en la pantalla. */
const frame = page => page.locator('.v2-frame').boundingBox()
const settled = page => expect(page.locator('.v2-photo')).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 })
const readable = page => expect(page.locator('.v2-reading li')).toHaveText(['Se lee a 250 px', 'Se lee a 200 px'], { timeout: 30_000 })

async function login(page, covers = 10) {
  page.setDefaultTimeout(15_000)
  await page.goto('/')
  const served = await serveCovers(page, covers, photoCovers)
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact: true }).fill('solo-local')
  await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click()
  await page.getByRole('link', { name: 'V2', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Camufla tu QR en la portada' })).toBeVisible()
  return served
}

async function upload(page) {
  await v2(page).getByLabel('Archivo QR', { exact: true }).setInputFiles(qr)
  await readable(page)
  await settled(page)
}

/** Lo guardado en este dispositivo y en la nube. */
const saved = page => page.evaluate(async () => {
  const { getSession } = await import('/src/lib/auth.ts'), { localVariants } = await import('/src/lib/batch-store.ts')
  const session = await getSession()
  const cloud = await (await fetch('/__test/state', { headers: { Authorization: 'Bearer ' + session.access_token } })).json()
  const local = await localVariants(session.user.id)
  return { rows: cloud.rows, local: local.map(({ id, params_key, batchId, index, scan250, scan200 }) => ({ id, params_key, batchId, index, scan250, scan200 })) }
})

/** ¿Son los píxeles de la vista previa los mismos que los del PNG guardado? Devuelve cuántos cambian. */
const different = (page, id) => page.evaluate(async id => {
  const { getSession } = await import('/src/lib/auth.ts'), { localPng } = await import('/src/lib/batch-store.ts')
  const pixels = async source => {
    const image = await createImageBitmap(source), ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')
    ctx.drawImage(image, 0, 0)
    return ctx.getImageData(0, 0, image.width, image.height).data
  }
  const [shown, png] = [await pixels(document.querySelector('.v2-photo > canvas')), await pixels(await localPng((await getSession()).user.id, id))]
  return shown.length === png.length ? shown.reduce((sum, value, i) => sum + +(value !== png[i]), 0) : -1
}, id)

/** De los PNG guardados, cuántos llevan el mismo contenido que el QR y cuántos lee el verificador del Original. */
const independent = page => page.evaluate(async () => {
  const { getSession } = await import('/src/lib/auth.ts'), { localPng, localVariants } = await import('/src/lib/batch-store.ts')
  const { readPayload } = await import('/src/lib/v2/payload.ts'), { verifyScan } = await import('/src/lib/qr.ts')
  const owner = (await getSession()).user.id, source = await createImageBitmap(await (await fetch('/tests/fixtures/qr.png')).blob())
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')
  const load = image => {
    canvas.width = image.width
    canvas.height = image.height
    ctx.drawImage(image, 0, 0)
    return ctx.getImageData(0, 0, image.width, image.height)
  }
  const expected = String(readPayload(load(source))), out = { same: 0, scans: 0 }
  for (const { id } of await localVariants(owner)) {
    out.same += +(String(readPayload(load(await createImageBitmap(await localPng(owner, id))))) === expected)
    out.scans += +verifyScan(canvas).scan_ok
  }
  return out
})

test('V2 · convive con el Original y el Diseñador y comparte el QR sin generar nada por su cuenta', async ({ page }) => {
  const { traffic } = await login(page)
  const tabs = page.getByRole('group', { name: 'Versión del generador' }).getByRole('link')
  await expect(tabs).toHaveText(['Original', 'V2', 'Diseñador QR'])
  await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'page')
  await expect(v2(page).getByText('Sube tu QR para verlo camuflado en esta portada.')).toBeVisible()
  await expect(button(page, 'Generar 20 imágenes')).toBeDisabled()
  // Solo se descargan la portada que se ve y la siguiente, no las diez.
  expect(new Set(traffic.downloads).size).toBeLessThanOrEqual(2)
  await upload(page)
  await expect(page.locator('.variant-tile')).toHaveCount(0)
  await expect(button(page, 'Generar 20 imágenes')).toBeEnabled()

  await tabs.nth(0).click()
  await expect(page.getByRole('heading', { name: 'Genera 20 imágenes con tu QR' })).toBeVisible()
  await expect(v2(page)).toBeHidden()
  await expect(page.getByText('qr.png', { exact: true }).filter({ visible: true })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Generar 20 imágenes', exact: true })).toBeEnabled()
  await expect(page.locator('.variant-tile')).toHaveCount(0)
  await tabs.nth(2).click()
  await expect(page.getByRole('heading', { name: 'Diseñador QR', exact: true })).toBeVisible()
  await tabs.nth(1).click()
  await settled(page)
  // La galería de portadas vuelve a la pestaña de la que se salió.
  await v2(page).getByRole('button', { name: 'Portada individual' }).click()
  await expect(page.getByRole('link', { name: 'Volver a V2' })).toBeVisible()
  await page.getByRole('button', { name: 'Usar portada #3', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Camufla tu QR en la portada' })).toBeVisible()
  await expect(v2(page).locator('.v2-cover')).toHaveText('Portada #3')
  await expect(button(page, 'Portada siguiente')).toHaveCount(0)
  await settled(page)
  await readable(page)
  // El aspecto elegido se recuerda en este dispositivo.
  await button(page, 'Al límite').click()
  await button(page, 'Relieve').click()
  await page.reload()
  await expect(button(page, 'Al límite')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, 'Relieve')).toHaveAttribute('aria-pressed', 'true')
})

test('V2 · mueve y agranda el código y guarda exactamente la imagen que enseña', async ({ page }) => {
  test.setTimeout(90_000)
  await login(page)
  await upload(page)
  const before = await frame(page), middle = box => [box.x + box.width / 2, box.y + box.height / 2]
  await page.mouse.move(...middle(before))
  await page.mouse.down()
  await page.mouse.move(before.x + before.width / 2 - 30, before.y + before.height / 2 + 35, { steps: 5 })
  await page.mouse.up()
  await settled(page)
  const moved = await frame(page)
  expect(moved.x - before.x).toBeCloseTo(-30, 0)
  expect(moved.y - before.y).toBeCloseTo(35, 0)

  // La esquina cambia el tamaño sin mover el centro.
  await page.mouse.move(moved.x + moved.width, moved.y + moved.height)
  await page.mouse.down()
  await page.mouse.move(moved.x + moved.width + 15, moved.y + moved.height + 15, { steps: 4 })
  await page.mouse.up()
  await settled(page)
  const larger = await frame(page)
  expect(larger.width).toBeGreaterThan(moved.width + 20)
  expect(middle(larger)[0]).toBeCloseTo(middle(moved)[0], 0)
  await readable(page)

  // «Ver sin QR» enseña la misma foto con el mismo encuadre.
  await button(page, 'Ver sin QR').click()
  await expect.poll(() => page.evaluate(() => {
    const [made, clean] = [...document.querySelectorAll('.v2-photo > canvas')].map(canvas => canvas.getContext('2d').getImageData(0, 0, 1080, 1080).data)
    let changed = 0
    for (let i = 0; i < made.length; i += 4) changed += +(made[i] !== clean[i])
    return changed / (made.length / 4)
  })).toBeLessThan(.7)
  await button(page, 'Ver con QR').click()

  await button(page, 'Guardar solo esta imagen').click()
  await expect(button(page, 'Guardada en tu Biblioteca')).toBeDisabled()
  await expect(page.locator('.variant-tile')).toHaveCount(1)
  await expect.poll(async () => (await saved(page)).rows.length).toBe(1)
  const first = await saved(page), [row] = first.rows
  expect(await different(page, row.id)).toBe(0)
  // La base de datos recibe uno de los niveles que ya admite, y la receta en el campo de siempre.
  expect(row).toMatchObject({ level: 'Medio', scan_ok: true, width: 1080, height: 1080, categoria: 'afterlive', background_name: 'Portada #1' })
  expect(row.params_key).toMatch(/^v2\.elc0\.[-\da-z.]+\.[\da-f]{6}$/)
  expect(JSON.stringify(row)).not.toContain('qr.test')

  // Mover el código permite guardar otra, en el mismo grupo.
  await page.locator('.v2-frame').focus()
  await page.keyboard.press('Shift+ArrowRight')
  await settled(page)
  await button(page, 'Guardar solo esta imagen').click()
  await expect(page.locator('.variant-tile')).toHaveCount(2)
  const { local } = await saved(page)
  expect(new Set(local.map(item => item.batchId)).size).toBe(1)
  expect(local.map(item => item.index).sort()).toEqual([1, 2])
  expect(await independent(page)).toEqual({ same: 2, scans: 2 })
})

test('V2 · teclado, propuestas, estilos, formato vertical y encuadre', async ({ page }) => {
  test.setTimeout(90_000)
  await login(page)
  await upload(page)
  const before = await frame(page), look = () => page.locator('.v2-photo > canvas').first().evaluate(canvas => canvas.toDataURL('image/jpeg', .5))
  await page.locator('.v2-frame').focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Shift+ArrowDown')
  await settled(page)
  const moved = await frame(page), { width } = await page.locator('.v2-photo').boundingBox()
  expect((moved.x - before.x) / width).toBeCloseTo(.01, 2)
  expect((moved.y - before.y) / width).toBeCloseTo(.05, 2)

  await button(page, 'Cambiar de sitio').click()
  await expect.poll(async () => Math.abs((await frame(page)).x - moved.x) + Math.abs((await frame(page)).y - moved.y)).toBeGreaterThan(5)
  await settled(page)
  let previous = await look()
  for (const name of ['Otra propuesta', 'Al límite', 'Relieve', 'Puntos']) {
    await button(page, name).click()
    await settled(page)
    await readable(page)
    const image = await look()
    expect(image).not.toBe(previous)
    previous = image
  }
  await button(page, 'Vertical 1080 × 1920 px').click()
  await settled(page)
  await readable(page)
  const tall = await page.locator('.v2-photo').boundingBox()
  expect(tall.height / tall.width).toBeCloseTo(1920 / 1080, 1)
  expect(await page.locator('.v2-photo > canvas').first().evaluate(canvas => [canvas.width, canvas.height])).toEqual([1080, 1920])

  // Mover la portada cambia lo que se ve, no dónde está el código.
  await v2(page).getByText('Ajustes finos').click()
  const spot = await frame(page), slider = page.getByRole('slider', { name: 'Mover la portada a los lados' })
  previous = await look()
  await slider.fill(Number(await slider.inputValue()) > 0 ? '-1' : '1')
  await settled(page)
  const same = await frame(page)
  expect([same.x, same.y]).toEqual([spot.x, spot.y])
  expect(await look()).not.toBe(previous)
  // La prueba en pequeño se hace al tamaño real de cada lectura.
  await v2(page).getByText('Ver cómo se lee en pequeño').click()
  await expect(page.locator('.v2-sample h3')).toHaveText(['A 250 píxeles de ancho', 'A 200 píxeles de ancho'])
  expect(await page.locator('.v2-sample canvas').evaluateAll(all => all.map(canvas => [canvas.width, canvas.clientWidth]))).toEqual([[250, 250], [200, 200]])
})

test('V2 · genera 20 imágenes legibles, la Biblioteca las distingue y «Ajustar en V2» reabre una idéntica', async ({ page }) => {
  test.setTimeout(150_000)
  await login(page)
  // Desde aquí las filas pasan por el esquema y los permisos reales de PostgreSQL.
  expect(await page.evaluate(async () => {
    const session = await (await import('/src/lib/auth.ts')).getSession()
    return (await fetch('/__test/seed?queue=1&count=0', { method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token } })).status
  })).toBe(200)
  await upload(page)
  await button(page, 'Al límite').click()
  await settled(page)
  await button(page, 'Generar 20 imágenes').click()
  await expect(page.getByText('20 imágenes listas')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('.variant-tile')).toHaveCount(20)
  expect(await independent(page)).toEqual({ same: 20, scans: 20 })
  await expect.poll(async () => (await saved(page)).rows.length, { timeout: 30_000 }).toBe(20)
  const { rows, local } = await saved(page)
  expect(local.every(item => item.scan250 && item.scan200)).toBe(true)
  expect(rows.every(row => row.level === 'Extreme' && row.params_key.startsWith('v2.llc') && !row.low_diversity)).toBe(true)
  // Dos veces cada una de las diez portadas y ninguna combinación repetida.
  const uses = Object.values(Object.groupBy(rows, row => row.asset_id)).map(group => group.length)
  expect(uses).toEqual(Array(10).fill(2))
  expect(new Set(rows.map(row => row.params_key)).size).toBe(20)

  await page.getByRole('button', { name: 'Abrir variante 1', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Imagen 1 · V2 · Al límite' })).toBeVisible()
  await page.getByRole('button', { name: 'Cerrar vista' }).click()

  await page.getByRole('link', { name: 'Biblioteca', exact: true }).click()
  const items = page.locator('.library-item'), level = page.getByRole('combobox', { name: 'Nivel' })
  await expect(items).toHaveCount(20)
  await level.selectOption({ label: 'Extreme' })
  await expect(items).toHaveCount(0)
  await level.selectOption({ label: 'V2 · Seguro' })
  await expect(items).toHaveCount(0)
  await level.selectOption({ label: 'V2 · Al límite' })
  await expect(items).toHaveCount(20)
  await expect(items.first()).toContainText('V2 · Al límite')
  // La cola las admite, las nombra igual y alterna las portadas.
  await expect(page.locator('.queue-counts')).toContainText('20 variantes disponibles')
  await page.getByRole('button', { name: 'Cola de publicación' }).click()
  const next = page.locator('.queue-next .queue-current')
  await expect(next).toContainText('V2 · Al límite')
  const used = await next.locator('strong').innerText()
  await page.getByRole('button', { name: 'Consumir', exact: true }).click()
  await expect(page.locator('.queue-counts')).toContainText('19 variantes disponibles en cola, 1 consumida hoy')
  await expect(next.locator('strong')).not.toHaveText(used)

  const name = await items.first().locator('strong').innerText()
  await items.first().click()
  await page.getByRole('button', { name: 'Ajustar en V2' }).click()
  await expect(page.getByRole('heading', { name: 'Camufla tu QR en la portada' })).toBeVisible()
  await expect(v2(page).locator('.v2-cover')).toHaveText(name)
  await readable(page)
  await settled(page)
  await expect(button(page, 'Guardada en tu Biblioteca')).toBeDisabled()
  expect(await different(page, rows[0].id)).toBe(0)
  // Retocarla crea una imagen nueva y conserva la anterior.
  await button(page, 'Seguro').click()
  await settled(page)
  await button(page, 'Guardar solo esta imagen').click()
  await expect.poll(async () => (await saved(page)).rows.length).toBe(21)
  expect((await saved(page)).rows.some(row => row.id === rows[0].id)).toBe(true)
})

test('V2 · con una sola portada, en vertical, salen 20 imágenes distintas y legibles', async ({ page }) => {
  test.setTimeout(120_000)
  const { photos } = await login(page, 2)
  await upload(page)
  await v2(page).getByRole('button', { name: 'Portada individual' }).click()
  await page.getByRole('button', { name: 'Usar portada #2', exact: true }).click()
  await button(page, 'Vertical 1080 × 1920 px').click()
  await settled(page)
  await button(page, 'Generar 20 imágenes').click()
  await expect(page.getByText('20 imágenes listas')).toBeVisible({ timeout: 90_000 })
  expect(await independent(page)).toEqual({ same: 20, scans: 20 })
  const { local } = await saved(page)
  expect(new Set(local.map(item => item.params_key)).size).toBe(20)
  // Si la portada se fue a la papelera, lo explica y no abre nada a medias.
  photos[1].state = 'trash'
  await page.getByRole('link', { name: 'afterlive', exact: true }).click()
  await page.getByRole('link', { name: 'Generador', exact: true }).click()
  await page.getByRole('link', { name: 'V2', exact: true }).click()
  await page.locator('.variant-tile').first().click()
  await page.getByRole('button', { name: 'Ajustar en V2' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('La portada de esta imagen ya no está disponible')
})

test('V2 · explica qué hacer si el archivo no contiene un QR', async ({ page }) => {
  await login(page)
  const plain = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(400, 400), ctx = canvas.getContext('2d')
    ctx.fillStyle = '#8ab'
    ctx.fillRect(0, 0, 400, 400)
    return Array.from(new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()))
  })
  await v2(page).getByLabel('Archivo QR', { exact: true }).setInputFiles({ name: 'liso.png', mimeType: 'image/png', buffer: Buffer.from(plain) })
  await expect(v2(page).getByRole('alert')).toContainText('No se encontró un QR en esa imagen')
  await expect(button(page, 'Generar 20 imágenes')).toBeDisabled()
  await upload(page)
  await expect(v2(page).getByRole('alert')).toHaveCount(0)
})

test('V2 · la receta guardada se recupera exacta y no contiene el QR', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { levelName, markOf, pack, unpack } = await import('/src/lib/v2/key.ts'), { tidy } = await import('/src/lib/v2/recipe.ts')
    const mark = await markOf(new TextEncoder().encode('https://qr.test/demo')), out = []
    for (const level of ['limite', 'equilibrado', 'seguro']) for (const style of ['luz', 'relieve', 'puntos']) for (const height of [1080, 1920]) {
      const recipe = tidy({ engine: 2, level, style, height, round: .35, frame: { zoom: 1.2345, x: -.98765, y: .4321, mirror: style === 'luz' },
        spot: { x: .41239, y: .61238, side: .512345, angle: -7.5 } })
      const key = pack(recipe, mark)
      out.push(JSON.stringify(unpack(key)) === JSON.stringify(recipe) && key.length < 60)
    }
    const key = 'v2.llc0.6.xq.2k.-rf.27v.3lv.3w9.0.de0c1d'
    return { out, names: [levelName({ level: 'Extreme', params_key: key }), levelName({ level: 'Extreme', params_key: 'Extreme:1080' }), levelName({ level: 'Medio' })],
      wrong: ['', null, 'v2', 'v2.zzc0.6.xq.2k.-rf.27v.3lv.3w9.0.de0c1d', key + '.1'].map(value => unpack(value) === undefined) }
  })
  expect(result.out).toEqual(Array(18).fill(true))
  expect(result.names).toEqual(['V2 · Al límite', 'Extreme', 'Medio'])
  expect(result.wrong).toEqual(Array(5).fill(true))
})

for (const theme of ['light', 'dark']) test.describe(`móvil, tema ${theme}`, () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true, colorScheme: theme })
  test('V2 · cabe en un móvil y el código solo se mueve después de tocarlo', async ({ page }) => {
    await login(page)
    await upload(page)
    for (const summary of await page.locator('.v2-details summary').all()) await summary.tap()
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 780 })
      const small = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - innerWidth,
        tabs: [...document.querySelectorAll('.version-tabs a')].map(tab => Math.round(tab.getBoundingClientRect().top)),
        low: [...document.querySelectorAll('.v2-work button, .v2-work summary, .v2-frame span')].filter(element => element.offsetParent && element.getBoundingClientRect().height < 44)
          .map(element => element.textContent || element.className),
      }))
      expect(small.overflow).toBe(0)
      expect(new Set(small.tabs).size).toBe(1)
      expect(small.low).toEqual([])
    }
    await page.setViewportSize({ width: 360, height: 780 })
    await page.locator('.v2-photo').evaluate(photo => photo.scrollIntoView({ block: 'center' }))
    const touch = await page.context().newCDPSession(page)
    const swipe = async (dx, dy) => {
      const { x, y, width, height } = await frame(page), from = { x: x + width / 2, y: y + height / 2 }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
      for (let i = 1; i <= 6; i++) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + dx * i / 6, y: from.y + dy * i / 6 }] })
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await settled(page)
    }
    const place = () => page.locator('.v2-frame').evaluate(element => [element.style.left, element.style.top])
    const before = await place()
    await swipe(0, -90)
    expect(await place()).toEqual(before)
    await page.locator('.v2-frame').tap()
    await expect(page.locator('.v2-frame')).toHaveAttribute('data-selected', 'true')
    const scroll = await page.evaluate(() => scrollY)
    await swipe(12, 30)
    expect(await place()).not.toEqual(before)
    expect(await page.evaluate(() => scrollY)).toBe(scroll)
    // Al tocar fuera, el código vuelve a quedar fijo.
    await page.locator('.v2-cover p').tap()
    await expect(page.locator('.v2-frame')).toHaveAttribute('data-selected', 'false')

    // En la ficha de la imagen, la ✕ sigue en la fila del título aunque el nombre sea largo.
    await button(page, 'Guardar solo esta imagen').tap()
    await page.getByRole('button', { name: 'Abrir variante 1', exact: true }).tap()
    const card = page.getByRole('dialog')
    await expect(card.getByRole('button', { name: 'Ajustar en V2' })).toBeEnabled()
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 780 })
      const title = await card.getByRole('heading').boundingBox(), close = await card.getByRole('button', { name: 'Cerrar vista' }).boundingBox()
      expect(close.x).toBeGreaterThanOrEqual(title.x + title.width)
      expect(close.y + close.height / 2).toBeLessThan(title.y + title.height)
    }
  })
})
