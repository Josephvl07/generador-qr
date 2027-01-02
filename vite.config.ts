import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Solo la aplicación estática. Nunca intercepta peticiones a Auth, Postgres o Storage.
const offline: Plugin = {
  name: 'generador-qr-offline',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const html = bundle['index.html']
    if (html?.type !== 'asset') throw new Error('Falta el HTML de entrada de Generador QR.')
    const routes = ['generador', 'v2', 'portadas', 'disenador']
    for (const route of routes) {
      this.emitFile({ type:'asset', fileName:route+'/index.html', source:html.source })
    }
    const pages = ['/', '/index.html', ...routes.flatMap(route=>['/'+route,'/'+route+'/','/'+route+'/index.html'])]
    const assets = ['/marca.svg', ...Object.keys(bundle)
      .filter(path => path.startsWith('assets/')).map(path => '/' + path)]
    const entry = Object.keys(bundle).find(path => path.startsWith('assets/index-') && path.endsWith('.js'))
    this.emitFile({
      type: 'asset',
      fileName: 'offline.js',
      source: `
const name = ${JSON.stringify('generador-qr-static-' + entry)}
const paths = ${JSON.stringify(assets)}
const pages = ${JSON.stringify(pages)}
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name)
    await cache.addAll(paths.map(path => new Request(path, {cache:'reload'})))
    // Asociar los archivos a su propio HTML aunque la portada del CDN aún sea la anterior.
    await cache.put('/',new Response(${JSON.stringify(String(html.source))}, {
      headers: { 'Content-Type':'text/html; charset=utf-8' }
    }))
    await self.skipWaiting()
  })())
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Las pestañas ya abiertas pueden seguir pidiendo recursos de la versión anterior.
    const old = (await caches.keys()).filter(key => key.startsWith('generador-qr-static-') && key !== name)
    for (const key of old.slice(0,-1)) await caches.delete(key)
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== location.origin) return
  const page = pages.includes(url.pathname)
  const path = page ? '/' : url.pathname
  if (!page && !paths.includes(path) && !path.startsWith('/assets/')) return
  event.respondWith((async () => {
    if (page) {
      try {
        const live = await fetch(event.request, { cache:'no-store', signal:AbortSignal.timeout(5000) })
        if (live.ok) return live
      } catch { /* Abrir la última versión completa si el servidor no responde. */ }
    }
    const cached = page || paths.includes(path) ? await (await caches.open(name)).match(path) : await caches.match(path)
    return cached || fetch(event.request)
  })())
})
`,
    })
  },
}

export default defineConfig({
  base: '/',
  plugins: [react(), tailwindcss(), offline],
})
