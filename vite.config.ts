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
    this.emitFile({ type:'asset', fileName:'portadas/index.html', source:html.source })
    this.emitFile({ type:'asset', fileName:'disenador/index.html', source:html.source })
    const assets = ['/', '/marca.svg', ...Object.keys(bundle)
      .filter(path => path.startsWith('assets/')).map(path => '/' + path)]
    const entry = Object.keys(bundle).find(path => path.startsWith('assets/index-') && path.endsWith('.js'))
    this.emitFile({
      type: 'asset',
      fileName: 'offline.js',
      source: `
const name = ${JSON.stringify('generador-qr-static-' + entry)}
const paths = ${JSON.stringify(assets)}
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name)
    await cache.addAll(paths.map(path => new Request(path, {cache:'reload'})))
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
  const page = ['/', '/index.html', '/portadas', '/portadas/', '/portadas/index.html',
    '/disenador','/disenador/','/disenador/index.html'].includes(url.pathname)
  const path = page ? '/' : url.pathname
  if (!paths.includes(path) && !path.startsWith('/assets/')) return
  event.respondWith((async () => {
    if (page) {
      try {
        const live = await fetch(event.request, { cache:'no-store', signal:AbortSignal.timeout(5000) })
        if (live.ok) return live
      } catch { /* Abrir la última versión completa si el servidor no responde. */ }
    }
    const cached = paths.includes(path) ? await (await caches.open(name)).match(path) : await caches.match(path)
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
