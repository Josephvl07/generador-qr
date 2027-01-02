// Laboratorio del motor V2. Vite solo compila index.html para producción, así que esta página
// no se publica: se abre con `npm run dev` en /tests/laboratorio.html.
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/dm-sans'
import '../src/styles.css'
import { Laboratory } from '../src/components/v2/Laboratory'
import { downloadPng } from '../src/lib/download'
import { connect } from '../src/lib/v2/client'
import { readPayload } from '../src/lib/v2/payload'
import { createCanvas } from '../src/lib/v2/render'

const files = import.meta.glob<string>('./fixtures/{costa,fotos/*}.webp', { eager: true, query: '?url', import: 'default' })
const photos = Object.entries(files).map(([path, url]) => {
  const name = path.split('/').at(-1)!.replace('.webp', '').replaceAll('-', ' ')
  return { name: name[0].toUpperCase() + name.slice(1), url }
})
const engine = connect(new Worker(new URL('../src/lib/v2/session.worker.ts', import.meta.url), { type: 'module' }))

const bitmap = await createImageBitmap(await (await fetch('/tests/fixtures/qr.png')).blob())
const ctx = createCanvas(bitmap.width, bitmap.height)
ctx.drawImage(bitmap, 0, 0)
const payload = readPayload(ctx.getImageData(0, 0, bitmap.width, bitmap.height))!

const save = (png: Blob) => downloadPng(new File([png], 'qr-v2.png', { type: 'image/png' }))
createRoot(document.getElementById('root')!).render(<Laboratory engine={engine} photos={photos} payload={payload} onSave={save} />)
