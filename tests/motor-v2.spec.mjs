import { test, expect } from '@playwright/test'

const photos = ['cafe-con-leche', 'calle-de-neon', 'costa-turquesa', 'flores-de-primavera', 'hormigon-en-relieve',
  'madera-natural', 'noria-azul', 'nubes-de-coral', 'pizza-artesanal', 'tela-de-sari']
const text = 'https://qr.test/demo'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => {
    window.bytes = value => new TextEncoder().encode(value)
    window.photo = async name => createImageBitmap(await (await fetch('/tests/fixtures/fotos/' + name + '.webp')).blob())
    /** Huella de todos los píxeles de una imagen o de un PNG. */
    window.sha = async source => {
      const image = await createImageBitmap(source), ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')
      ctx.drawImage(image, 0, 0)
      const hash = await crypto.subtle.digest('SHA-256', ctx.getImageData(0, 0, image.width, image.height).data)
      return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
    }
    /** Foto sintética de 1080 px de ancho a partir de una función de luminancia. */
    window.synthetic = async (height, tone) => {
      const { prepare } = await import('/src/lib/v2/engine.ts'), data = new Uint8ClampedArray(1080 * height * 4).fill(255)
      for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < 1080; x++, i += 4) data[i] = data[i + 1] = data[i + 2] = tone(x, y)
      return prepare({ data, width: 1080, height })
    }
  })
})

test('V2 · el QR que sigue a la foto lleva exactamente el mismo contenido', async ({ page }) => {
  const rows = await page.evaluate(async () => {
    const { encode, smallestVersion } = await import('/src/lib/v2/qr-code.ts'), { readPayload } = await import('/src/lib/v2/payload.ts')
    const draw = ({ dark, size }) => {
      const width = (size + 8) * 4, data = new Uint8ClampedArray(width * width * 4).fill(255)
      for (let y = 0; y < size * 4; y++) for (let x = 0; x < size * 4; x++) {
        if (dark[(y >> 2) * size + (x >> 2)]) data.fill(0, ((y + 16) * width + x + 16) * 4, ((y + 16) * width + x + 16) * 4 + 3)
      }
      return { data, width, height: width }
    }
    const rows = []
    for (const value of ['a', 'https://qr.test/demo', 'Ñandú, pingüino y café ☕', 'x'.repeat(120), 'z'.repeat(213)]) for (const ecl of ['M', 'L']) {
      const payload = bytes(value), least = smallestVersion(payload.length, ecl)
      for (const version of [least, Math.min(10, least + 1)]) {
        const n = 17 + 4 * version, wanted = Float32Array.from({ length: n * n }, (_, i) => Math.sin(i * 12.9898) * 43758.5453 % 1 * 40)
        const plain = encode(payload, version, ecl), tuned = encode(payload, version, ecl, wanted), read = readPayload(draw(tuned))
        const follows = code => wanted.reduce((sum, value, i) => sum + +(code.dark[i] ? value < 0 : value > 0), 0) / wanted.length
        rows.push({ same: !!read && read.length === payload.length && read.every((byte, i) => byte === payload[i]),
          roles: plain.role.every((role, i) => role === tuned.role[i]), plain: follows(plain), tuned: follows(tuned), chosen: tuned.chosen })
      }
    }
    return rows
  })
  for (const row of rows) {
    expect(row.same).toBe(true)
    expect(row.roles).toBe(true)
    if (row.chosen > 40) expect(row.tuned).toBeGreaterThan(row.plain)
  }
  expect(rows.some(row => row.chosen > 40)).toBe(true)
})

test('V2 · el código sin adaptar coincide con el de qrcode-generator', async ({ page }) => {
  const equal = await page.evaluate(async () => {
    const { encode } = await import('/src/lib/v2/qr-code.ts'), { createQr } = await import('/tests/qr-referencia.ts')
    return ['https://qr.test/demo', 'Ñandú ☕', 'y'.repeat(90)].map(value => {
      const payload = bytes(value)
      return [1, 3, 5, 7, 10].map(version => {
        const reference = createQr(payload, version, 'M')
        if (!reference) return true
        const own = encode(payload, version, 'M')
        // Si la máscara elegida coincide, tienen que coincidir todos los módulos.
        return reference.size === own.size && (reference.mask !== own.mask || reference.dark.every((value, i) => value === own.dark[i]))
      })
    }).flat()
  })
  expect(equal.every(Boolean)).toBe(true)
})

test('V2 · el umbral parcial es igual al completo', async ({ page }) => {
  const differences = await page.evaluate(async () => {
    const { localThreshold } = await import('/src/lib/v2/reader.ts'), { mulberry32 } = await import('/src/lib/variants.ts')
    const random = mulberry32(5), out = []
    for (const [width, height] of [[250, 250], [200, 356], [250, 444]]) for (let k = 0; k < 6; k++) {
      const data = Float32Array.from({ length: width * height }, () => 90 + random() * (k % 2 ? 20 : 120)), luma = { data, width, height }
      const x0 = Math.floor(random() * 120), y0 = Math.floor(random() * 120), zone = { x0, y0, x1: x0 + 90, y1: Math.min(height, y0 + 110) }
      const partial = localThreshold(luma, zone)
      for (let y = zone.y0; y < zone.y1; y++) for (let x = zone.x0; x < Math.min(width, zone.x1); x++) data[y * width + x] = random() * 255
      partial.update()
      const full = localThreshold(luma)
      let worst = 0
      for (let by = Math.floor(zone.y0 / 8); by < Math.ceil(zone.y1 / 8); by++) for (let bx = Math.floor(zone.x0 / 8); bx < Math.ceil(Math.min(width, zone.x1) / 8); bx++) {
        const b = by * full.cols + bx
        worst = Math.max(worst, Math.abs(partial.mean[b] - full.mean[b]), Math.abs(partial.middle[b] - full.middle[b]))
      }
      out.push(worst)
    }
    return out
  })
  for (const difference of differences) expect(difference).toBeLessThan(1e-3)
})

for (const height of [1080, 1920]) test(`V2 · se lee a 250 y a 200 px en diez fotos y tres niveles, 1080 × ${height}`, async ({ page }) => {
  test.setTimeout(120_000)
  const rows = await page.evaluate(async ({ photos, text, height }) => {
    const { createSession } = await import('/src/lib/v2/session.ts'), session = createSession(), rows = []
    for (const [index, name] of photos.entries()) {
      session.open(await photo(name))
      for (const level of height === 1080 ? ['limite', 'equilibrado', 'seguro'] : ['limite']) {
        const recipe = session.suggest(1000 + index, { engine: 2, height, style: 'luz', level, round: .3 }, text.length)
        const { readings, report, image } = await session.preview(recipe, bytes(text), false)
        image.close()
        rows.push({ name, level, widths: readings.map(r => r.width), ok: readings.map(r => r.ok), change: report.change })
      }
    }
    return rows
  }, { photos, text, height })
  for (const { name, level, widths, ok } of rows) {
    expect(widths).toEqual([250, 200])
    expect(ok, name + ' ' + level).toEqual([true, true])
  }
  // Más margen de lectura cuesta siempre más cambio en la foto.
  const mean = level => { const own = rows.filter(row => row.level === level); return own.reduce((sum, row) => sum + row.change, 0) / own.length }
  if (height === 1080) {
    expect(mean('limite')).toBeLessThan(mean('equilibrado'))
    expect(mean('equilibrado')).toBeLessThan(mean('seguro'))
  }
})

test('V2 · los tres estilos se leen y dan imágenes distintas', async ({ page }) => {
  const result = await page.evaluate(async text => {
    const { createSession } = await import('/src/lib/v2/session.ts'), session = createSession(), out = []
    session.open(await photo('nubes-de-coral'))
    const recipe = session.suggest(3, { engine: 2, height: 1080, style: 'luz', level: 'equilibrado', round: .3 }, text.length)
    for (const style of ['luz', 'relieve', 'puntos']) {
      const { readings, png } = await session.output({ ...recipe, style }, bytes(text))
      out.push({ ok: readings.every(r => r.ok), pixels: await sha(png) })
    }
    return out
  }, text)
  expect(result.every(row => row.ok)).toBe(true)
  expect(new Set(result.map(row => row.pixels)).size).toBe(3)
})

test('V2 · no hay halo: fuera del código y de la franja de sus ojos la foto queda intacta', async ({ page }) => {
  const rows = await page.evaluate(async ({ photos, text }) => {
    const { createCanvas, photograph, render } = await import('/src/lib/v2/render.ts'), { spotFor } = await import('/src/lib/v2/recipe.ts')
    const ctx = createCanvas(1080, 1080), rows = []
    for (const name of photos.slice(0, 5)) {
      const image = await photo(name), frame = { zoom: 1, x: 0, y: 0, mirror: false }, scene = photograph(ctx, image, { height: 1080, frame })
      const before = scene.photo.data.slice(), spot = spotFor(8, scene, 'equilibrado', text.length)
      const { code } = render(ctx, scene, bytes(text), { engine: 2, height: 1080, frame, spot, style: 'luz', level: 'equilibrado', round: .3 }, false)
      const after = ctx.getImageData(0, 0, 1080, 1080).data, unit = spot.side * 1080 / code.size, reach = spot.side * 540 + 2 * unit + 4
      let outside = 0, inside = 0
      for (let y = 0, i = 0; y < 1080; y++) for (let x = 0; x < 1080; x++, i += 4) {
        const changed = after[i] !== before[i] || after[i + 1] !== before[i + 1] || after[i + 2] !== before[i + 2]
        if (!changed) continue
        if (Math.abs(x + .5 - spot.x * 1080) > reach || Math.abs(y + .5 - spot.y * 1080) > reach) outside++
        else inside++
      }
      rows.push({ name, outside, inside })
      image.close()
    }
    return rows
  }, { photos, text })
  for (const { name, outside, inside } of rows) {
    expect(outside, name).toBe(0)
    expect(inside, name).toBeGreaterThan(10_000)
  }
})

test('V2 · el código conserva el tono y la textura de la foto', async ({ page }) => {
  const result = await page.evaluate(async text => {
    const { createCanvas, photograph, render } = await import('/src/lib/v2/render.ts'), { spotFor } = await import('/src/lib/v2/recipe.ts')
    const ctx = createCanvas(1080, 1080), image = await photo('madera-natural'), frame = { zoom: 1, x: 0, y: 0, mirror: false }
    const scene = photograph(ctx, image, { height: 1080, frame }), before = scene.photo.data.slice(), spot = spotFor(2, scene, 'equilibrado', text.length)
    const { code } = render(ctx, scene, bytes(text), { engine: 2, height: 1080, frame, spot, style: 'luz', level: 'equilibrado', round: .3 }, false)
    const after = ctx.getImageData(0, 0, 1080, 1080).data, unit = spot.side * 1080 / code.size
    const hue = (data, i) => Math.atan2(Math.sqrt(3) * (data[i + 1] - data[i + 2]), 2 * data[i] - data[i + 1] - data[i + 2]) * 180 / Math.PI
    const luma = (data, i) => .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2]
    let turn = 0, n = 0, product = 0, a = 0, b = 0
    // Dentro de cada módulo, sin sus bordes: ahí el cambio de luz es del código y no de la foto.
    for (let v = 0; v < code.size; v++) for (let u = 0; u < code.size; u++) for (let k = 0; k < 16; k++) {
      const x = Math.round((spot.x - spot.side / 2) * 1080 + (u + .3 + k % 4 * .12) * unit), y = Math.round((spot.y - spot.side / 2) * 1080 + (v + .3 + (k >> 2) * .12) * unit)
      const i = (y * 1080 + x) * 4, high = Math.max(before[i], before[i + 1], before[i + 2]), low = Math.min(before[i], before[i + 1], before[i + 2])
      if (high - low > 40) { turn += Math.abs((hue(after, i) - hue(before, i) + 540) % 360 - 180); n++ }
      const d = luma(before, i) - luma(before, i + 4), e = luma(after, i) - luma(after, i + 4)
      product += d * e; a += d * d; b += e * e
    }
    return { turn: turn / n, texture: product / Math.sqrt(a * b), detail: Math.sqrt(b / a) }
  }, text)
  expect(result.turn).toBeLessThan(5)
  expect(result.texture).toBeGreaterThan(.6)
  expect(result.detail).toBeGreaterThan(.5)
})

for (const height of [1080, 1920]) test(`V2 · la vista previa y el PNG son la misma imagen, 1080 × ${height}`, async ({ page }) => {
  const result = await page.evaluate(async ({ text, height }) => {
    const { connect } = await import('/src/lib/v2/client.ts')
    const engine = connect(new Worker('/src/lib/v2/session.worker.ts', { type: 'module' }))
    await engine.open(await photo('flores-de-primavera'))
    const draft = { engine: 2, height, style: 'relieve', level: 'limite', round: .2 }, recipe = await engine.suggest(21, draft, text.length)
    // Mover el código mientras se guarda no puede cambiar lo que se guarda.
    const moved = { ...recipe, spot: { ...recipe.spot, x: recipe.spot.x + .05 } }
    const [preview, output, other] = await Promise.all([engine.preview(recipe, bytes(text), true), engine.output(recipe, bytes(text)), engine.preview(moved, bytes(text), false)])
    const again = await engine.suggest(21, draft, text.length)
    const read = ({ readings }) => readings.map(({ width, ok }) => [width, ok])
    return { size: [preview.image.width, preview.image.height], preview: await sha(preview.image), png: await sha(output.png),
      other: await sha(other.image), repeats: JSON.stringify(again) === JSON.stringify(recipe), readings: [read(preview), read(output)] }
  }, { text, height })
  expect(result.size).toEqual([1080, height])
  expect(result.png).toBe(result.preview)
  expect(result.other).not.toBe(result.preview)
  expect(result.repeats).toBe(true)
  expect(result.readings[1]).toEqual(result.readings[0])
})

test('V2 · posición, tamaño y giro manuales se respetan', async ({ page }) => {
  const rows = await page.evaluate(async text => {
    const { compose } = await import('/src/lib/v2/engine.ts'), { finished } = await import('/src/lib/v2/verify.ts'), { shrink } = await import('/src/lib/v2/reader.ts')
    const { locate } = await import('/tests/qr-referencia.ts'), rows = []
    for (const [height, spot] of [
      [1080, { x: .5, y: .5, side: .5, angle: 0 }], [1080, { x: .3, y: .68, side: .46, angle: 0 }], [1080, { x: .6, y: .45, side: .7, angle: 12 }],
      [1920, { x: .42, y: .3, side: .62, angle: -8 }],
    ]) {
      const scene = await synthetic(height, (x, y) => 150 + 20 * Math.sin(x / 90) * Math.cos(y / 70))
      const { code, patch, readings, spot: used } = compose(scene, bytes(text), spot, { style: 'luz', margin: 20, round: .3 }, false)
      const view = shrink(finished(scene, patch), 250), found = locate(view), a = spot.angle * Math.PI / 180, reach = spot.side * (.5 - 3.5 / code.size)
      // Centros esperados de los tres ojos, en píxeles de la imagen a 250 px.
      const eye = (sx, sy) => ({ x: (used.x + reach * (sx * Math.cos(a) - sy * Math.sin(a))) * 250, y: used.y * view.height + reach * (sx * Math.sin(a) + sy * Math.cos(a)) * 250 })
      const miss = found && Math.max(...[['topLeftFinderPattern', -1, -1], ['topRightFinderPattern', 1, -1], ['bottomLeftFinderPattern', -1, 1]].map(([name, sx, sy]) => {
        const p = eye(sx, sy)
        return Math.hypot(found[name].x - p.x, found[name].y - p.y)
      }))
      rows.push({ ok: readings.every(r => r.ok), miss, drift: Math.hypot(used.x - spot.x, (used.y - spot.y) * height / 1080) * 1080 })
    }
    return rows
  }, text)
  for (const { ok, miss, drift } of rows) {
    expect(ok).toBe(true)
    expect(miss).toBeLessThan(1.5)
    // El motor puede moverlo unos píxeles para que se lea, nunca más.
    expect(drift).toBeLessThan(5)
  }
})

test('V2 · distingue 250 de 200 px y no da por bueno el contenido de otro QR', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { compose } = await import('/src/lib/v2/engine.ts'), { verify } = await import('/src/lib/v2/verify.ts')
    const scene = await synthetic(1080, () => 150), look = { style: 'luz', margin: 20, round: .3 }
    // Contenidos largos en poco espacio: los módulos miden menos de 1,5 px a 200 px.
    const tries = [[150, .36], [180, .34], [180, .38]].map(([length, side]) =>
      compose(scene, bytes('https://qr.test/' + 'a'.repeat(length)), { x: .5, y: .5, side, angle: 0 }, look, false).readings.map(r => r.ok))
    const own = bytes('https://qr.test/uno'), { patch } = compose(scene, own, { x: .5, y: .5, side: .5, angle: 0 }, look, false)
    return { tries, own: verify(scene, patch, own, false).map(r => r.ok), other: verify(scene, patch, bytes('https://qr.test/dos'), false).map(r => r.ok) }
  })
  expect(result.tries.some(([large, small]) => large && !small)).toBe(true)
  expect(result.own).toEqual([true, true])
  expect(result.other).toEqual([false, false])
})

test('V2 · busca la zona tranquila y, en vertical, respeta la franja de las historias', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { options, fit, smallestSide, frameFor } = await import('/src/lib/v2/recipe.ts'), shot = { width: 900, height: 1600, aim: () => ({ x: 0, y: 0 }) }
    // Cuadros pequeños de mucho contraste en todas partes menos en la esquina inferior derecha.
    const busy = (x, y) => x > 470 && y > 470 ? 150 : ((x >> 5) + (y >> 5)) % 2 ? 225 : 40
    const [best] = options(await synthetic(1080, busy), .5, 'equilibrado')
    const tall = options(await synthetic(1920, () => 150), .5, 'equilibrado', 50).map(({ y }) => y * 1920)
    const edge = fit({ x: 1, y: 0, side: 2, angle: 0 }, 1080)
    return { best, tall: [Math.min(...tall) - 270, Math.max(...tall) + 270], edge, sides: [20, 60, 120, 200].map(smallestSide),
      mirrored: Array.from({ length: 40 }, (_, seed) => [frameFor(seed, shot, 1080).mirror, frameFor(seed, shot, 1080, true).mirror]) }
  })
  expect(result.best.x).toBeGreaterThan(.68)
  expect(result.best.y).toBeGreaterThan(.68)
  expect(result.tall[0]).toBeGreaterThanOrEqual(1920 * .1 - 1)
  expect(result.tall[1]).toBeLessThanOrEqual(1920 * .86 + 1)
  expect(result.edge.side).toBe(.8)
  expect(result.edge.x + .4).toBeLessThanOrEqual(1)
  expect(result.edge.y - .4).toBeGreaterThanOrEqual(0)
  expect(result.sides).toEqual([...result.sides].sort((a, b) => a - b))
  expect(result.mirrored.some(([once]) => once)).toBe(false)
  expect(result.mirrored.some(([, repeated]) => repeated)).toBe(true)
})

test('V2 · en una foto vertical, el encuadre cuadrado conserva el motivo', async ({ page }) => {
  const rows = await page.evaluate(async () => {
    const { survey } = await import('/src/lib/v2/render.ts'), { crop, frameFor } = await import('/src/lib/v2/recipe.ts'), rows = []
    // Un disco de color con detalle sobre un fondo liso, arriba, en medio y abajo de una foto 9:16.
    for (const y of [300, 800, 1300]) {
      const ctx = new OffscreenCanvas(900, 1600).getContext('2d')
      ctx.fillStyle = '#8a8f93'
      ctx.fillRect(0, 0, 900, 1600)
      for (let k = 0; k < 12; k++) { ctx.fillStyle = k % 2 ? '#d8431f' : '#f3c33a'; ctx.beginPath(); ctx.arc(450, y, 220 - k * 18, 0, 7); ctx.fill() }
      const shot = survey(ctx.canvas)
      for (let seed = 1; seed <= 20; seed++) {
        const { sy, sh } = crop(900, 1600, 1080, frameFor(seed, shot, 1080))
        rows.push({ y, seed, seen: (Math.min(sy + sh, y + 220) - Math.max(sy, y - 220)) / 440 })
      }
    }
    return rows
  })
  for (const { y, seed, seen } of rows) expect(seen, `disco en ${y}, semilla ${seed}`).toBeGreaterThan(.7)
  expect(rows.reduce((sum, { seen }) => sum + seen, 0) / rows.length).toBeGreaterThan(.95)
})

test('V2 · lee a 200 px un código con un ojo sobre una silueta a contraluz', async ({ page }) => {
  const rows = await page.evaluate(async text => {
    const { compose } = await import('/src/lib/v2/engine.ts'), payload = bytes(text), rows = []
    // Cielo muy claro, una montaña casi negra y agua clara debajo. El ojo de abajo cruza la montaña.
    const scene = await synthetic(1080, (x, y) => y < 455 ? 120 + y * .27 : y < 530 ? 26 : 190 - (y - 530) * .1)
    for (const margin of [13, 20, 28]) {
      const { readings } = compose(scene, payload, { x: .6, y: .332, side: .534, angle: 0 }, { style: 'luz', round: .3, margin })
      rows.push({ margin, read: readings.map(({ ok }) => ok) })
    }
    return rows
  }, text)
  for (const { margin, read } of rows) expect(read, `margen ${margin}`).toEqual([true, true])
})

test('V2 · importa códigos con diseño: tinta clara, puntos grandes y muy pequeños', async ({ page }) => {
  const rows = await page.evaluate(async text => {
    const { readPayload } = await import('/src/lib/v2/payload.ts'), { createQr } = await import('/tests/qr-referencia.ts'), code = createQr(bytes(text), 3, 'M'), rows = {}
    const draw = (unit, ink, paper, dot) => {
      const n = code.size, size = (n + 8) * unit, ctx = new OffscreenCanvas(size, size).getContext('2d')
      ctx.fillStyle = paper
      ctx.fillRect(0, 0, size, size)
      ctx.fillStyle = ink
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (code.dark[j * n + i]) {
        ctx.beginPath()
        if (dot) ctx.arc((i + 4.5) * unit, (j + 4.5) * unit, unit * .47, 0, 7)
        else ctx.rect((i + 4) * unit, (j + 4) * unit, unit, unit)
        ctx.fill()
      }
      const found = readPayload(ctx.getImageData(0, 0, size, size))
      return found && new TextDecoder().decode(found)
    }
    rows.normal = draw(10, '#000', '#fff')
    rows.naranja = draw(24, '#e8742c', '#fff')
    rows.negativo = draw(12, '#fff', '#12233f')
    rows.puntos = draw(60, '#201e1d', '#f7f3ea', true)
    rows.diminuto = draw(3, '#000', '#fff')
    return rows
  }, text)
  expect(rows).toEqual({ normal: text, naranja: text, negativo: text, puntos: text, diminuto: text })
})

test('V2 · una foto grande se reduce al abrirla y «sin QR» enseña el mismo encuadre', async ({ page }) => {
  const result = await page.evaluate(async text => {
    const { lighten } = await import('/src/lib/v2/render.ts'), { createSession } = await import('/src/lib/v2/session.ts')
    const sizes = [[6000, 4000], [3000, 4000], [1600, 1600]].map(([width, height]) => {
      const { width: w, height: h } = lighten(new OffscreenCanvas(width, height).getContext('2d').canvas.transferToImageBitmap())
      return [w, h]
    })
    const session = createSession(), read = image => {
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')
      ctx.drawImage(image, 0, 0)
      return ctx.getImageData(0, 0, image.width, image.height).data
    }
    session.open(await photo('noria-azul'))
    const recipe = session.suggest(4, { engine: 2, height: 1080, style: 'luz', level: 'equilibrado', round: .3 }, text.length)
    const clean = read((await session.original(recipe)).image), made = read((await session.preview(recipe, bytes(text), false)).image)
    const reach = recipe.spot.side * .6 * 1080, rows = { outside: 0, inside: 0 }
    for (let y = 0, i = 0; y < 1080; y++) for (let x = 0; x < 1080; x++, i += 4) if (clean[i] !== made[i]) {
      rows[Math.max(Math.abs(x - recipe.spot.x * 1080), Math.abs(y - recipe.spot.y * 1080)) > reach ? 'outside' : 'inside']++
    }
    return { sizes, rows }
  }, text)
  expect(result.sizes).toEqual([[3600, 2400], [1800, 2400], [1600, 1600]])
  expect(result.rows.outside).toBe(0)
  expect(result.rows.inside).toBeGreaterThan(50_000)
})

test('V2 · avisa si el QR no se puede leer o su contenido es demasiado largo', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { readPayload } = await import('/src/lib/v2/payload.ts'), { smallestVersion } = await import('/src/lib/v2/qr-code.ts')
    const blank = { data: new Uint8ClampedArray(300 * 300 * 4).fill(240), width: 300, height: 300 }
    let message = ''
    try { smallestVersion(2000, 'M') } catch (error) { message = error.message }
    const image = await createImageBitmap(await (await fetch('/tests/fixtures/qr.png')).blob()), ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')
    ctx.drawImage(image, 0, 0)
    return { blank: readPayload(blank) === undefined, message, length: readPayload(ctx.getImageData(0, 0, image.width, image.height)).length }
  })
  expect(result.blank).toBe(true)
  expect(result.message).toMatch(/largo|corto/i)
  expect(result.length).toBeGreaterThan(0)
})
