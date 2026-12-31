import { test, expect } from '@playwright/test'
import { build, preview } from 'vite'
import { writeFile } from 'node:fs/promises'

test('la compilación reabre el generador sin red solo con la sesión ya autorizada', async ({ page, context }) => {
  test.setTimeout(60_000)
  const outDir = '.tmp/offline-test'
  await build({
    logLevel: 'error', build: { outDir },
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://auth.qr.test'),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('demo-local'),
    },
  })
  // Reproducir el worker anterior que atrapaba las navegaciones a /, incluido /#portadas.
  await writeFile(outDir+'/old.js', `
    self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
    self.addEventListener('fetch', event => {
      if (new URL(event.request.url).pathname === '/') event.respondWith(new Response('Versión anterior'))
    })
  `)
  await writeFile(outDir+'/old.html','<!doctype html><title>Instalación anterior</title>')
  const server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 5194, strictPort: true } })
  try {
    const user = { id: 'a6c8556a-b538-4374-8bff-27811d4b3b76', email: 'demo@qr.test', role: 'authenticated' }
    await page.route('https://auth.qr.test/**', async route => {
      if (route.request().url().includes('/qr_covers')) return route.fulfill({json:[]})
      if (route.request().url().includes('/qr-covers')) return route.fulfill({json:{added:0}})
      const isToken = route.request().url().includes('/auth/v1/token')
      await route.fulfill({ json: isToken ? {
        access_token: crypto.randomUUID(), token_type: 'bearer', refresh_token: crypto.randomUUID(),
        expires_in: 3600, user,
      } : [{ user_id: user.id }] })
    })
    const origin = 'http://127.0.0.1:5194'
    await page.goto(origin+'/old.html')
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/old.js')
      await navigator.serviceWorker.ready
    })
    await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.endsWith('/old.js'))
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
    await page.getByRole('link',{name:'Generador',exact:true}).click()
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Genera 20 imágenes con tu QR' })).toBeVisible()
    await page.goto(origin+'/portadas/')
    await expect(page.getByRole('heading',{name:'Portadas de afterlive'})).toBeVisible()
    await page.goto(origin+'/disenador/')
    await expect(page.getByRole('heading',{name:'Diseñador QR'})).toBeVisible()
    await page.getByRole('textbox',{name:'Enlace',exact:true}).fill('https://example.com/prueba')
    await expect(page.getByText('Lectura verificada',{exact:true})).toBeVisible()
    await page.getByRole('link',{name:'Generador',exact:true}).click()
    await expect(page.getByRole('button', { name: 'Seleccionar fondos' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Variados', exact: true }).click()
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
        usedPack: rows.some(r => r.asset_id.startsWith('pack-')) }
    }, user.id)
    expect(saved).toEqual({ size: 20, batches: 1, usedPack: true })
    await page.getByRole('button', { name: 'Usar mis fotos' }).click()
    await page.getByLabel('Archivos de fondo').setInputFiles(['src/assets/atardecer.webp', 'tests/fixtures/costa.webp'])
    await expect(page.getByRole('button', { name: 'Generar lote · 30 PNG' })).toBeEnabled()
    await page.evaluate(() => localStorage.removeItem('generador-qr:verified'))
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('Conéctate')
    await expect(page.getByText('Cerrar sesión')).toHaveCount(0)
  } finally { await server.close() }
})
