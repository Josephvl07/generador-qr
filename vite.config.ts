import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Solo la aplicación estática. Nunca intercepta peticiones a Auth, Postgres o Storage.
const offline: Plugin = {
  name: 'generador-qr-offline',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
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
  event.waitUntil(caches.open(name).then(cache => cache.addAll(paths)))
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('generador-qr-static-') && key !== name) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== location.origin) return
  const path = url.pathname === '/index.html' ? '/' : url.pathname
  if (!paths.includes(path)) return
  event.respondWith((async () => {
    const cached = await (await caches.open(name)).match(path)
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
