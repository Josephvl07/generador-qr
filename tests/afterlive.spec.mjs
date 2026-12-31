import { test, expect } from '@playwright/test'

const qr = 'tests/fixtures/qr.png'
const button = (page, name) => page.getByRole('button', { name, exact: true })
const upload = page => page.getByLabel('Archivo QR', { exact: true }).setInputFiles(qr)

// Solo imágenes sintéticas, con los UUID y posiciones del índice de prueba.
async function covers(page) {
  const images = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 810
    canvas.height = 1080
    const ctx = canvas.getContext('2d')
    return Array.from({ length: 59 }, (_, i) => {
      const hue = (i * 137) % 360
      const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height)
      gradient.addColorStop(0, 'hsl(' + hue + ', 55%, 68%)')
      gradient.addColorStop(1, 'hsl(' + (hue + 60) + ', 45%, 52%)')
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = '#fff6'
      ctx.beginPath()
      ctx.arc((i * 113) % 810, (i * 211) % 1080, 150 + (i % 6) * 24, 0, 2 * Math.PI)
      ctx.fill()
      return canvas.toDataURL('image/jpeg', .8).split(',')[1]
    })
  })
  return images.map((jpeg_base64, i) => ({
    id: '00000000-0000-0000-0000-' + String(i + 1).padStart(12, '0'),
    position: i + 1, state: 'available', favorite: false, jpeg_base64,
  }))
}

async function enter(page, withCovers = false, catalogSize = 59) {
  const traffic = { external: [], downloads: [], catalog: 0 }
  // Bloquear también la red de los workers. Cada prueba debe funcionar solo en localhost.
  await page.context().route(url => /^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1', route => {
    traffic.external.push(new URL(route.request().url()).hostname)
    return route.abort()
  })
  await page.goto('/')
  const data = withCovers ? await covers(page) : []
  const photos = withCovers ? Array.from({length:catalogSize}, (_,i) => ({
    ...data[i%data.length], position:i+1, id:'00000000-0000-0000-0000-'+String(i+1).padStart(12,'0'),
  })) : []
  await page.route('**/rest/v1/qr_covers*', async route => {
    const request = route.request()
    const params = new URL(request.url()).searchParams
    expect(request.headers().authorization).toMatch(/^Bearer /)
    if (request.method()==='PATCH') {
      const patch = request.postDataJSON()
      const {state, favorite} = patch
      const ids = params.get('id').slice(4,-1).split(',')
      const changed = photos.filter(row => ids.includes(row.id) && row.state!=='removed')
      expect(params.get('select')).toBe('id')
      if (favorite!==undefined) {
        expect(typeof favorite).toBe('boolean')
        expect(params.get('state')).toBe('eq.selected')
        expect(changed.every(row=>row.state==='selected')).toBe(true)
      } else if (state==='removed') {
        expect(params.get('state')).toBe('eq.trash')
        expect(changed.every(row=>row.state==='trash')).toBe(true)
      }
      for (const row of changed) {
        Object.assign(row,patch)
        if (row.state!=='selected') row.favorite = false
      }
      return route.fulfill({json:changed.map(({id})=>({id}))})
    }
    expect(request.method()).toBe('GET')
    expect(params.get('select')).toBe('id,position,state,favorite')
    traffic.catalog++
    const offset = Number(params.get('offset') ?? 0)
    const limit = Number(params.get('limit') ?? 1000)
    const rows = photos.slice(offset, offset + limit).map(({ id, position, state, favorite }) => ({ id, position, state, favorite }))
    return route.fulfill({ json: rows })
  })
  await page.route('**/functions/v1/qr-covers*', async route => {
    const request = route.request()
    expect(request.method()).toBe('POST')
    expect(request.headers().authorization).toMatch(/^Bearer /)
    const { ids, sync } = request.postDataJSON()
    if (sync === true) return route.fulfill({ json: { added: 0 } })
    expect(Array.isArray(ids) && ids.length > 0).toBe(true)
    const found = photos.filter(photo => ids.includes(photo.id)).map(({ id, jpeg_base64 }) => ({ id, jpeg_base64 }))
    expect(found).toHaveLength(ids.length)
    traffic.downloads.push(...ids)
    return route.fulfill({ json: { covers: found } })
  })
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact: true }).fill('solo-local')
  await button(page, 'Iniciar sesión').click()
  await expect(button(page, 'afterlive')).toHaveAttribute('aria-pressed', 'true')
  return { traffic, photos }
}

test('galería privada en móvil, selección entre páginas, restaurar y retirar del generador', async ({page})=>{
  test.setTimeout(80_000)
  await page.setViewportSize({width:360,height:800})
  const {photos,traffic} = await enter(page,true,2626)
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
  const { photos, traffic } = await enter(page, true)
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
      express: { collection: 'afterlive', onlyFavorites: true, maxConsecutive: 1, poolSize: 5 },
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
  const { traffic, photos } = await enter(page, true)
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
      express: { collection: 'afterlive', maxConsecutive: 1, poolSize: 5 },
    })
    return photos.filter(p => p.file?.type === 'image/jpeg' && p.file.size > 0).map(p => p.asset_id)
  })
  expect(new Set(cached).size).toBeGreaterThanOrEqual(20)
  expect(cached.every(asset => catalog.has(asset))).toBe(true)
  expect(traffic.downloads).toHaveLength(59)
  expect(traffic.external).toEqual([])
})

test('Paisajes genera 20 imágenes solo con las fotografías de paisajes y cielos del pack', async ({ page }) => {
  test.setTimeout(65_000)
  const { traffic } = await enter(page)
  await button(page, 'Paisajes').click()
  await expect(button(page, 'Paisajes')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, 'afterlive')).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('link',{name:'afterlive',exact:true}).click()
  await page.getByRole('link',{name:'Usar en el generador'}).click()
  await expect(button(page,'afterlive')).toHaveAttribute('aria-pressed','true')
  await button(page,'Paisajes').click()
  await upload(page)
  const rows = await results(page, 20)
  const allowed = await page.evaluate(async () => {
    const { pack } = await import('/src/lib/catalog.ts')
    return pack.filter(photo => ['paisajes','cielos'].includes(photo.categoria)).map(photo => photo.asset_id)
  })
  expect(new Set(rows.map(row => row.asset_id))).toEqual(new Set(allowed))
  expect(rows.every(row => row.asset_id.startsWith('pack-' + row.categoria + '-'))).toBe(true)
  expect(traffic.downloads).toEqual([])
  expect(traffic.external).toEqual([])
})

test('sin portadas afterlive avisa en pantalla y no genera con otra colección', async ({ page }) => {
  const { traffic } = await enter(page)
  await upload(page)
  await expect(page.getByRole('alert')).toContainText(/portadas|afterlive/i)
  await expect(button(page, 'afterlive')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.variant-tile')).toHaveCount(0)
  expect(traffic.catalog).toBeGreaterThan(0)
  expect(traffic.downloads).toEqual([])
  expect(traffic.external).toEqual([])
})
