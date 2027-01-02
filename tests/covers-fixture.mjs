import { expect } from '@playwright/test'
import { readdir } from 'node:fs/promises'

// Solo imágenes sintéticas, con los UUID y posiciones del índice de prueba.
export async function syntheticCovers(page) {
  return page.evaluate(() => {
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
}

// Las diez fotos de prueba, en JPEG, para lo que depende del contenido de la portada.
export async function photoCovers(page) {
  const names = (await readdir(new URL('./fixtures/fotos/', import.meta.url))).sort()
  return page.evaluate(names => Promise.all(names.map(async name => {
    const image = await createImageBitmap(await (await fetch('/tests/fixtures/fotos/' + name)).blob())
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    canvas.getContext('2d').drawImage(image, 0, 0)
    return canvas.toDataURL('image/jpeg', .9).split(',')[1]
  })), names)
}

// Portadas simuladas de afterlive. Hay que servirlas antes de iniciar sesión,
// porque el generador lee el catálogo en cuanto se abre.
export async function serveCovers(page, size = 59, source = syntheticCovers) {
  const traffic = { downloads: [], catalog: 0 }
  const images = size ? await source(page) : []
  const photos = Array.from({ length: size }, (_, i) => ({
    id: '00000000-0000-0000-0000-' + String(i + 1).padStart(12, '0'),
    position: i + 1, state: 'available', favorite: false, jpeg_base64: images[i % images.length],
  }))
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
  return { photos, traffic }
}
