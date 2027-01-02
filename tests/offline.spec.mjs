import { test, expect } from '@playwright/test'
import { build, preview } from 'vite'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { serveCovers } from './covers-fixture.mjs'

const outDir = '.tmp/offline-test'
const origin = 'http://127.0.0.1:5194'
const user = { id: 'a6c8556a-b538-4374-8bff-27811d4b3b76', email: 'demo@qr.test', role: 'authenticated' }
let server

test.beforeAll(async () => {
  test.setTimeout(60_000)
  await build({
    logLevel: 'error', build: { outDir },
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://auth.qr.test'),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('demo-local'),
    },
  })
  // El fragmento no llega al worker. La copia antigua de / también responde a /#generador.
  await writeFile(outDir+'/old.js', `
    self.addEventListener('install', event => event.waitUntil((async () => {
      const cache = await caches.open('generador-qr-static-legacy')
      await cache.put('/', new Response('<h1>Versión anterior</h1><button>Generar lote · 15 PNG</button>', {
        headers:{ 'Content-Type':'text/html; charset=utf-8' }
      }))
    })()))
    self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
    self.addEventListener('fetch', event => {
      const url = new URL(event.request.url)
      if (url.origin === location.origin && url.pathname === '/') {
        event.respondWith(caches.open('generador-qr-static-legacy').then(async cache =>
          (await cache.match('/')) || fetch(event.request)))
      }
    })
  `)
  await writeFile(outDir+'/old.html','<!doctype html><title>Instalación anterior</title>')
  server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 5194, strictPort: true } })
})
test.afterAll(async () => { await server?.close() })

test.beforeEach(async ({ page }) => {
    await page.route('https://auth.qr.test/**', async route => {
      if (route.request().url().includes('/qr_covers')) return route.fulfill({json:[]})
      if (route.request().url().includes('/qr-covers')) return route.fulfill({json:{added:0}})
      const isToken = route.request().url().includes('/auth/v1/token')
      await route.fulfill({ json: isToken ? {
        access_token: crypto.randomUUID(), token_type: 'bearer', refresh_token: crypto.randomUUID(),
        expires_in: 3600, user,
      } : [{ user_id: user.id }] })
    })
    await page.goto(origin+'/old.html')
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/old.js')
      await navigator.serviceWorker.ready
    })
    await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.endsWith('/old.js'))
})

test('la compilación solo incluye la foto de la pantalla de acceso', async () => {
  const photos = (await readdir(outDir+'/assets')).filter(name => /\.(avif|gif|jpe?g|png|webp)$/i.test(name))
  expect(photos).toEqual([expect.stringMatching(/^atardecer-.+\.webp$/)])
  // El modo sin red tampoco debe guardar otras imágenes en el dispositivo.
  const worker = await readFile(outDir+'/offline.js','utf8')
  expect(worker.match(/[^/"]+\.(?:avif|gif|jpe?g|png|webp)/gi)).toEqual(photos)
})

test('en escritorio /generador/ supera la caché de 15 imágenes y vuelve a abrir con la sesión sin red', async ({ page, context }) => {
  await page.setViewportSize({width:1920,height:945})
  // GitHub Pages requiere el archivo físico, aunque Vite pueda aplicar una redirección de SPA.
  expect(await readFile(outDir+'/generador/index.html','utf8')).toEqual(await readFile(outDir+'/index.html','utf8'))
  await page.goto(origin+'/#generador')
  await expect(page.getByRole('button',{name:'Generar lote · 15 PNG'})).toBeVisible()
  await page.goto(origin+'/generador/')
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await page.getByLabel('Correo electrónico').fill(user.email)
  await page.getByLabel('Contraseña', { exact:true }).fill('solo-local')
  await page.getByRole('button',{name:'Iniciar sesión'}).click()
  const button = name=>page.getByRole('button',{name,exact:true})
  async function currentGenerator() {
    await expect(page.getByRole('heading',{name:'Genera 20 imágenes con tu QR'})).toBeVisible()
    await expect(button('Subir QR y generar 20 imágenes')).toBeEnabled()
    await expect(button('Mis QR')).toBeEnabled()
    await expect(button('Agregar portada')).toBeVisible()
    await expect(button('Extreme')).toBeVisible()
    await expect(button('Generar lote · 15 PNG')).toHaveCount(0)
  }
  await currentGenerator()
  await button('Extreme').click()
  await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.endsWith('/offline.js'))
  await page.waitForFunction(async()=>(await navigator.serviceWorker.getRegistration())?.active?.state==='activated')
  await context.setOffline(true)
  await page.reload()
  await currentGenerator()
  await page.goto(origin+'/generador/')
  await currentGenerator()
  await expect(button('Extreme')).toHaveAttribute('aria-pressed','true')
  await expect(button('Cerrar sesión')).toBeVisible()
})

test('la compilación reabre el generador sin red solo con la sesión ya autorizada', async ({ page, context }) => {
    test.setTimeout(60_000)
    await serveCovers(page)
    await page.goto(origin+'/#portadas')
    await expect(page.locator('body')).toContainText('Versión anterior')
    await page.goto(origin+'/portadas/')
    await expect(page.getByText('Inicia sesión para ver tus portadas de afterlive.')).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)
    await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.endsWith('/offline.js'))
    await page.waitForFunction(async()=>(await navigator.serviceWorker.getRegistration())?.active?.state==='activated')
    await page.getByLabel('Correo electrónico').fill(user.email)
    await page.getByLabel('Contraseña', { exact: true }).fill('solo-local')
    await page.getByRole('button', { name: 'Iniciar sesión' }).click()
    await expect(page.getByText('Cerrar sesión')).toBeVisible()
    await expect(page.getByRole('heading',{name:'Portadas de afterlive'})).toBeVisible()
    await expect(page.getByRole('link',{name:'afterlive',exact:true})).toHaveAttribute('aria-current','page')
    // Las 24 portadas que enseña la galería quedan guardadas para generar sin conexión.
    await expect(page.locator('.cover-card img')).toHaveCount(24)
    await page.getByRole('link',{name:'Generador',exact:true}).click()
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Genera 20 imágenes con tu QR' })).toBeVisible()
    await page.goto(origin+'/portadas/')
    await expect(page.getByRole('heading',{name:'Portadas de afterlive'})).toBeVisible()
    await expect(page.locator('.cover-card img')).toHaveCount(24)
    await page.goto(origin+'/v2/')
    await expect(page.getByRole('heading',{name:'Camufla tu QR en la portada'})).toBeVisible()
    await page.locator('.v2').getByLabel('Archivo QR', { exact: true }).setInputFiles('tests/fixtures/qr.png')
    await expect(page.locator('.v2-reading li')).toHaveText(['Se lee a 250 px','Se lee a 200 px'],{timeout:30_000})
    await expect(page.locator('.variant-tile')).toHaveCount(0)
    await page.goto(origin+'/disenador/')
    await expect(page.getByRole('heading',{name:'Diseñador QR'})).toBeVisible()
    await page.getByRole('textbox',{name:'Enlace',exact:true}).fill('https://example.com/prueba')
    await expect(page.getByText('Lectura verificada',{exact:true})).toBeVisible()
    await page.getByRole('link',{name:'Generador',exact:true}).click()
    await expect(page.getByRole('button', { name: 'Seleccionar fondos' })).toHaveCount(0)
    await expect(page.getByText('59 portadas disponibles')).toBeVisible()
    await page.getByLabel('Archivo QR', { exact: true }).setInputFiles('tests/fixtures/qr.png')
    await expect(page.locator('.variant-tile')).toHaveCount(20, { timeout: 40_000 })
    const saved = await page.evaluate(async owner => {
      const db = await new Promise(resolve => {
        const open = indexedDB.open('generador-qr-' + owner)
        open.onsuccess = () => resolve(open.result)
      })
      const history = db.transaction('history').objectStore('history').getAll()
      const rows = await new Promise(resolve => { history.onsuccess = () => resolve(history.result) })
      db.close()
      return { size: rows.length, batches: new Set(rows.map(r => r.batch_id)).size,
        covers: new Set(rows.map(r => r.asset_id).filter(id => id.startsWith('afterlive-'))).size }
    }, user.id)
    expect(saved).toEqual({ size: 20, batches: 1, covers: 20 })
    await page.getByRole('button', { name: 'Usar mis fotos' }).click()
    await page.getByLabel('Archivos de fondo').setInputFiles(['src/assets/atardecer.webp', 'tests/fixtures/costa.webp'])
    await expect(page.getByRole('button', { name: 'Generar lote · 30 PNG' })).toBeEnabled()
    await page.evaluate(() => localStorage.removeItem('generador-qr:verified'))
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('Conéctate')
    await expect(page.getByText('Cerrar sesión')).toHaveCount(0)
})
