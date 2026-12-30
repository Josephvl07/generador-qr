import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { crc32, inflateSync } from 'node:zlib'

const fixture = 'tests/fixtures/qr.png'
const decode = base64 => Buffer.from(base64, 'base64')

// Inspección independiente del código de producción. Comprueba CRC, longitud y EOF.
function chunks(png) {
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  const parts = []
  let offset = 8
  while (offset < png.length) {
    const end = offset + 8 + png.readUInt32BE(offset)
    expect(end + 4).toBeLessThanOrEqual(png.length)
    expect(crc32(png.subarray(offset + 4, end))).toBe(png.readUInt32BE(end))
    parts.push({ type: png.toString('ascii', offset + 4, offset + 8), data: png.subarray(offset + 8, end) })
    offset = end + 4
  }
  expect(offset).toBe(png.length)
  return parts
}

function chunk(type, data) {
  const result = Buffer.alloc(data.length + 12)
  result.writeUInt32BE(data.length)
  result.write(type, 4)
  data.copy(result, 8)
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4)
  return result
}

function checkPng(buffer) {
  const parts = chunks(buffer)
  expect(parts.map(p => p.type)).toEqual(['IHDR', 'IDAT', 'IEND'])
  expect(parts[0].data.length).toBe(13)
  expect(inflateSync(parts[1].data).length).toBeGreaterThan(0)
  expect(parts[2].data.length).toBe(0)
}

function checkJpeg(buffer) {
  expect(buffer.readUInt16BE()).toBe(0xffd8)
  let cursor = 2
  const markers = []
  while (cursor < buffer.length) {
    expect(buffer[cursor++]).toBe(0xff)
    const code = buffer[cursor++]
    markers.push(code)
    if (code === 0xd9) break
    expect([0xc0, 0xc1, 0xc2, 0xc4, 0xda, 0xdb, 0xdd]).toContain(code)
    cursor += buffer.readUInt16BE(cursor)
    if (code === 0xda) {
      for (;;) {
        cursor = buffer.indexOf(0xff, cursor)
        expect(cursor).toBeGreaterThanOrEqual(0)
        const next = buffer[cursor + 1]
        if (next && (next < 0xd0 || next > 0xd7)) break
        cursor += 2
      }
    }
  }
  expect(markers).toContain(0xda)
  expect(markers.at(-1)).toBe(0xd9)
  expect(cursor).toBe(buffer.length)
}

test('archivo histórico con EXIF, ubicación, fecha y varios IDAT conserva exactamente el flujo de píxeles', async ({ page }) => {
  await page.goto('/')
  const source = await readFile(fixture)
  const original = chunks(source)
  const image = Buffer.concat(original.filter(p => p.type === 'IDAT').map(p => p.data))
  const expected = Buffer.concat([source.subarray(0, 33), chunk('IDAT', image), chunk('IEND', Buffer.alloc(0))])
  const tagged = Buffer.concat([source.subarray(0, 33), chunk('eXIf', Buffer.from('Exif\0\0GPS')),
    chunk('tEXt', Buffer.from('Software\0prueba')), chunk('iTXt', Buffer.from('Ubicación\0\0\0\0\0Lima')),
    source.subarray(33, -12), chunk('tIME', Buffer.from([7, 232, 1, 4, 12, 30, 0])), source.subarray(-12)])
  const result = await page.evaluate(async input => {
    const { cleanPng } = await import('/src/lib/clean.ts')
    const { openLibrary, localPng } = await import('/src/lib/batch-store.ts')
    const png = await (await fetch('data:image/png;base64,' + input)).blob()
    const owner = crypto.randomUUID()
    const db = await openLibrary(owner)
    await new Promise((resolve, reject) => {
      const tx = db.transaction('png', 'readwrite')
      tx.objectStore('png').put(png, 'legacy')
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
    db.close()
    const clean = await localPng(owner, 'legacy')
    const bytes = new Uint8Array(await clean.arrayBuffer())
    const original = new Uint8Array(await png.arrayBuffer())
    const invalid = [bytes.slice(0, -1), bytes.slice(), bytes.slice(), new Uint8Array([...bytes, 0])]
    invalid[1][8] = 0x7f
    invalid[2][41] ^= 1
    const denied = await Promise.allSettled(invalid.map(data => cleanPng(new Blob([data]))))
    return { clean: btoa(String.fromCharCode(...bytes)), source: btoa(String.fromCharCode(...original)),
      rejected: denied.every(r => r.status === 'rejected') }
  }, tagged.toString('base64'))
  expect(result.source).toBe(tagged.toString('base64'))
  expect(result.rejected).toBe(true)
  expect(decode(result.clean).equals(expected)).toBe(true)
  checkPng(decode(result.clean))
})

test('PNG individual y archivos reales del Worker pasan la auditoría antes de descargarse', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { exportPng, compose, loadImage } = await import('/src/lib/canvas.ts')
    const { verifyScan, prepareQr } = await import('/src/lib/qr.ts')
    const { openLibrary } = await import('/src/lib/batch-store.ts')
    const base64 = blob => new Promise(resolve => {
      const r = new FileReader()
      r.onload = () => resolve(r.result.split(',')[1])
      r.readAsDataURL(blob)
    })
    const file = async path => new File([await (await fetch(path)).blob()], path.split('/').at(-1))
    const background = await file('/tests/fixtures/costa.webp')
    const qr = await file('/tests/fixtures/qr.png')
    const sample = await exportPng(compose(await loadImage(background), prepareQr(await loadImage(qr))))
    const ownerId = crypto.randomUUID()
    const worker = new Worker('/src/lib/batch.worker.ts', { type: 'module' })
    const id = await new Promise((resolve, reject) => {
      worker.onerror = e => reject(Error(e.message))
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') worker.postMessage({ ownerId, backgrounds: [background], qr,
          batchId: crypto.randomUUID(), level: 'Conservador', height: 1080, count: 10, seed: 8675309 })
        if (data.type === 'progress') { worker.terminate(); resolve(data.item.id) }
        if (data.type === 'error') reject(Error(data.message))
      }
    })
    // Leer IndexedDB directamente para que la limpieza de las descargas no enmascare errores.
    const db = await openLibrary(ownerId)
    const read = store => new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).get(id)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const [png, { thumbnail }] = await Promise.all([read('png'), read('variants')])
    db.close()
    const image = await loadImage(png)
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    canvas.getContext('2d').drawImage(image, 0, 0)
    return { single: await base64(sample), batch: await base64(png), jpeg: await base64(thumbnail),
      readable: verifyScan(canvas).scan_ok, thumbnailWidth: (await loadImage(thumbnail)).naturalWidth }
  })
  checkPng(decode(result.single))
  checkPng(decode(result.batch))
  checkJpeg(decode(result.jpeg))
  expect(result.readable).toBe(true)
  expect(result.thumbnailWidth).toBe(320)
})

test('JPEG elimina las 16 clases APP y comentarios sin recodificar ni aceptar segmentos truncados', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { cleanJpeg } = await import('/src/lib/clean.ts')
    const ctx = new OffscreenCanvas(120, 120).getContext('2d')
    ctx.fillStyle = '#ccc'
    ctx.fillRect(0, 0, 120, 120)
    const source = await ctx.canvas.convertToBlob({ type: 'image/jpeg' })
    const markers = Array.from({ length: 16 }, (_, i) => Uint8Array.of(0xff, 0xe0 + i, 0, 5, 71, 80, 83))
    const augmented = new Blob([source.slice(0, 2), ...markers, source.slice(2, -2),
      Uint8Array.of(0xff, 0xfe, 0, 5, 65, 66, 67), source.slice(-2)])
    const encode = async blob => btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())))
    const corrupted = new Blob([source.slice(0, 2), Uint8Array.of(0xff, 0xe1, 0xff, 0xff), source.slice(2)])
    const denied = await Promise.allSettled([corrupted, source.slice(0, -2)].map(cleanJpeg))
    return { original: await encode(await cleanJpeg(source)), result: await encode(await cleanJpeg(augmented)),
      rejected: denied.every(r => r.status === 'rejected') }
  })
  expect(result.result).toBe(result.original)
  expect(result.rejected).toBe(true)
  checkJpeg(decode(result.result))
})

test('Biblioteca limpia un PNG antiguo con pHYs tanto al descargarlo como al descargar todas', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact: true }).fill('solo-local')
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  const library = page.getByRole('link', { name: 'Biblioteca' })
  await expect(library).toBeVisible()
  await page.evaluate(async () => {
    const { getSession } = await import('/src/lib/auth.ts')
    const headers = { Authorization: 'Bearer ' + (await getSession()).access_token }
    await fetch('/__test/seed?count=1', { method: 'POST', headers })
  })
  await library.click()
  await page.locator('.library-item').first().click()
  const original = chunks(await readFile(fixture))
  expect(original.some(p => p.type === 'pHYs')).toBe(true)
  const payload = Buffer.concat(original.filter(p => p.type === 'IDAT').map(p => p.data))
  for (const name of ['Descargar PNG', 'Descargar todas']) {
    const promised = page.waitForEvent('download')
    await page.getByRole('button', { name, exact: true }).click()
    const file = await promised
    const bytes = await readFile(await file.path())
    checkPng(bytes)
    expect(chunks(bytes)[1].data.equals(payload)).toBe(true)
    if (name === 'Descargar PNG') await page.getByRole('button', { name: 'Cerrar vista' }).click()
  }
})
