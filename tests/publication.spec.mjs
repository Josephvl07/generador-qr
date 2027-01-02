import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { serveCovers } from './covers-fixture.mjs'

async function open(page, count) {
  await page.goto('/')
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact:true }).fill('solo-local')
  await page.getByRole('button', { name:'Iniciar sesión' }).click()
  const library = page.getByRole('link', { name:'Biblioteca' })
  await expect(library).toBeVisible()
  await page.evaluate(async n => {
    const session = await (await import('/src/lib/auth.ts')).getSession()
    const response = await fetch('/__test/seed?queue=1&count=' + n, {
      method:'POST', headers: { Authorization:'Bearer ' + session.access_token },
    })
    if (!response.ok) throw Error(await response.text())
  },count)
  await library.click()
  await expect(page.locator('.queue-counts')).toContainText(count + ' variantes disponibles')
  await page.getByRole('button',{ name:'Cola de publicación' }).click()
}

test('sesión de diez PNG limpios, recuperación tras recargar, consumo y nueva tanda Express', async ({ page }) => {
  test.setTimeout(85_000)
  await serveCovers(page)
  await open(page,10)
  const counts = page.locator('.queue-counts')
  await expect(page.getByRole('spinbutton',{ name:'Variantes por sesión' })).toHaveValue('10')
  await page.getByRole('button',{ name:'Preparar sesión' }).click()
  await expect(page.locator('.queue-files li')).toHaveCount(10,{timeout:10_000})
  await expect(counts).toContainText('0 variantes disponibles en cola, 0 consumidas hoy · 10 reservadas')
  const names = await page.locator('.queue-files li').allTextContents()
  await page.reload()
  await page.getByRole('button',{ name:'Cola de publicación' }).click()
  await expect(page.locator('.queue-files li')).toHaveText(names)
  const downloads = []
  page.on('download', item => downloads.push(item))
  await page.getByRole('button',{ name:'Descargar sesión' }).click()
  await expect.poll(() => downloads.length,{timeout:15_000}).toBe(10)
  for (const [i, download] of downloads.entries()) {
    const name = download.suggestedFilename()
    expect(name).toMatch(/^session-\d{13}-\d{2}\.png$/)
    expect(name).toBe(names[i])
    expect(name).toBe(names[0].slice(0,-6) + String(i+1).padStart(2,'0') + '.png')
    const bytes = await readFile(await download.path())
    const types = []
    let offset = 8
    while (offset < bytes.length) {
      types.push(bytes.toString('ascii',offset+4,offset+8))
      offset += 12 + bytes.readUInt32BE(offset)
    }
    expect(types).toEqual(['IHDR','IDAT','IEND'])
    expect(offset).toBe(bytes.length)
  }
  await page.getByLabel('Etiqueta de sesión').fill('Mi perfil')
  for (let i=1; i<=10; i++) {
    await page.getByRole('button',{ name:'Consumir en sesión' }).click()
    await expect(page.locator('.queue-files li')).toHaveCount(10-i)
    await expect(page.locator('.queue-chart li').last().locator('strong')).toHaveText(String(i))
    if (i===1) {
      await expect(page.getByText('Variante marcada como usada.')).toBeVisible()
      await page.getByText('Últimos consumos').click()
      await expect(page.locator('.queue-history')).toContainText('Mi perfil')
    }
  }
  await expect(counts).toContainText('0 variantes disponibles en cola, 10 consumidas hoy')
  await page.getByRole('link',{name:'Generador',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Genera 20 imágenes con tu QR'})).toBeVisible()
  await page.getByLabel('Archivo QR',{exact:true}).setInputFiles('tests/fixtures/qr.png')
  await expect(page.locator('.variant-tile')).toHaveCount(20,{timeout:40_000})
  await page.getByRole('link',{name:'Biblioteca'}).click()
  await expect(counts).toContainText('20 variantes disponibles en cola, 10 consumidas hoy',{timeout:20_000})
  await page.getByRole('button',{name:'Cola de publicación'}).click()
  // Todas las portadas comparten categoría. La cola sigue después de consumir una
  // y el resto de la tanda da para otra sesión de diez.
  const next = page.locator('.queue-next .queue-current')
  await expect(next.locator('p')).toHaveText('afterlive')
  const used = await next.locator('strong').textContent()
  await page.getByRole('button',{name:'Consumir',exact:true}).click()
  await expect(counts).toContainText('19 variantes disponibles en cola, 11 consumidas hoy')
  await expect(next.locator('p')).toHaveText('afterlive')
  await expect(next.locator('strong')).not.toHaveText(used)
  await expect(page.locator('.queue-upcoming button')).toHaveCount(4)
  await page.getByRole('button',{name:'Preparar sesión'}).click()
  await expect(page.locator('.queue-files li')).toHaveCount(10,{timeout:10_000})
  await expect(counts).toContainText('9 variantes disponibles en cola, 11 consumidas hoy · 10 reservadas')
  await page.getByRole('button',{name:'Consumir en sesión'}).click()
  await expect(page.locator('.queue-files li')).toHaveCount(9)
  await expect(page.getByRole('button',{name:'Consumir en sesión'})).toBeEnabled()
})

test('móvil, fallo binario sin reserva parcial, recomendación siguiente y compartir solo tras tocar', async ({page}) => {
  test.setTimeout(45_000)
  await page.setViewportSize({width:360,height:780})
  await page.addInitScript(() => {
    Object.defineProperty(navigator,'userAgent',{value:'Android Mobile'})
    window.shared = []
    Object.defineProperties(navigator,{
      canShare:{value:()=>true},
      share:{value:async ({files:[file]}) => {
        window.shared.push([file.name,navigator.userActivation.isActive])
        if (window.shared.length===1) throw new DOMException('Cancelar','AbortError')
      }},
    })
  })
  await open(page, 6)
  const consume=page.getByRole('button',{name:'Consumir',exact:true})
  const current=page.locator('.queue-current strong').first()
  await expect(current).toHaveText('Fondo 01.jpg')
  await consume.click()
  await expect(current).toHaveText('Fondo 02.jpg')
  await expect(page.locator('.queue-counts')).toContainText('5 variantes disponibles en cola, 1 consumida hoy')
  await page.getByLabel('Variantes por sesión').fill('2')
  await page.route('**/storage/v1/object/**/images/**/*.png',route => route.fulfill({
    body:'No es PNG',contentType:'image/png',
  }),{times:1})
  await page.getByRole('button',{name:'Preparar sesión'}).click()
  await expect(page.getByText(/No se pudo verificar el PNG/)).toBeVisible()
  await expect(page.locator('.queue-session')).toHaveCount(0)
  await page.getByRole('button',{name:'Preparar sesión'}).click()
  await expect(page.locator('.queue-files li')).toHaveCount(2)
  await page.getByRole('button',{name:'Descargar sesión'}).click()
  const first=page.getByRole('button',{name:'Guardar PNG 1 de 2'})
  await first.click()
  await first.click()
  await page.getByRole('button',{name:'Guardar PNG 2 de 2'}).click()
  const shared = await page.evaluate(()=>window.shared)
  expect(shared).toHaveLength(3)
  expect(shared[0]).toEqual(shared[1])
  expect(shared[2][0]).toMatch(/-02\.png$/)
  expect(shared.every(item=>item[1])).toBe(true)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360)
})
