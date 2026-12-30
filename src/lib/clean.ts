// Funciona también en el Worker. Se conservan los datos comprimidos de los píxeles.
const signature = [137, 80, 78, 71, 13, 10, 26, 10]
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})

function crc32(bytes: Uint8Array, start: number, end: number) {
  let crc = 0xffffffff
  for (let i = start; i < end; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function invalid(format: string): never {
  throw new Error('No se pudo verificar la estructura del archivo ' + format + '.')
}

/** Normaliza los PNG de Canvas y de lotes anteriores a IHDR, un IDAT e IEND. */
export async function cleanPng(blob: Blob): Promise<Blob> {
  const buffer = await blob.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  if (!signature.every((b, i) => bytes[i] === b)) invalid('PNG')

  // La firma y el IHDR ocupan 33 bytes. Compactar sobre esta copia evita
  // multiplicar el uso de memoria al unir muchos IDAT en un móvil.
  const idat = 33
  const payload = idat + 8
  let length = 0, blocks = 0, ended = false
  for (let start = signature.length; start + 12 <= bytes.length;) {
    const size = view.getUint32(start)
    const data = start + 8
    const end = data + size
    if (size > 0x7fffffff || end + 4 > bytes.length ||
        crc32(bytes, start + 4, end) !== view.getUint32(end)) invalid('PNG')
    const type = String.fromCharCode(...bytes.subarray(start + 4, data))
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type)) invalid('PNG')
    if (start === signature.length) {
      // Los PNG indexados requieren PLTE. No se puede quitar sin cambiar los píxeles.
      if (type !== 'IHDR' || size !== 13) invalid('PNG')
      const width = view.getUint32(data), height = view.getUint32(data + 4)
      const depth = bytes[data + 8], color = bytes[data + 9]
      if (!width || !height || Math.max(width, height) > 0x7fffffff ||
          ![0, 2, 4, 6].includes(color) || !(color === 0 ? [1, 2, 4, 8, 16] : [8, 16]).includes(depth) ||
          bytes[data + 10] !== 0 || bytes[data + 11] !== 0 || bytes[data + 12] > 1) invalid('PNG')
    } else if (type === 'IDAT') {
      if (ended || length + size > 0x7fffffff) invalid('PNG')
      bytes.copyWithin(payload + length, data, end)
      length += size
      blocks++
    } else if (type === 'IEND') {
      if (!length || size !== 0 || end + 4 !== bytes.length) invalid('PNG')
      if (blocks === 1 && bytes.length === payload + length + 16 && blob.type === 'image/png') return blob
      // Único cambio en IDAT: nueva longitud y CRC de todos los segmentos juntos.
      view.setUint32(idat, length)
      view.setUint32(idat + 4, 0x49444154) // IDAT
      view.setUint32(payload + length, crc32(bytes, idat + 4, payload + length))
      const last = payload + length + 4
      bytes.copyWithin(last, start, end + 4)
      return new Blob([bytes.subarray(0, last + 12)], { type: 'image/png' })
    } else {
      // Descartar todos los auxiliares, también los desconocidos. Nunca ignorar
      // un bloque crítico desconocido o tolerar una segunda cabecera.
      if (!(bytes[start + 4] & 0x20) && type !== 'PLTE') invalid('PNG')
      if (blocks) ended = true
    }
    start = end + 4
  }
  return invalid('PNG')
}

/** Quita APP0–APP15 (JFIF, EXIF, GPS, ICC, XMP…) y comentarios de cada barrido JPEG. */
export async function cleanJpeg(blob: Blob): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) invalid('JPEG')
  let cursor = 2, written = 2, frame = false, scan = false
  while (cursor < bytes.length) {
    if (bytes[cursor] !== 0xff) invalid('JPEG')
    while (bytes[cursor] === 0xff) cursor++
    const marker = bytes[cursor++]
    const start = cursor - 2
    if (marker === 0xd9) {
      if (!scan || cursor !== bytes.length) invalid('JPEG')
      if (written === start && blob.type === 'image/jpeg') return blob
      bytes.copyWithin(written, start, cursor)
      return new Blob([bytes.subarray(0, written + 2)], { type: 'image/jpeg' })
    }
    const size = (bytes[cursor] << 8) | bytes[cursor + 1]
    if (size < 2 || cursor + size > bytes.length) invalid('JPEG')
    cursor += size
    if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) continue
    if (marker >= 0xc0 && marker <= 0xc2) {
      if (frame || size < 11 || size !== 8 + 3 * bytes[start + 9]) invalid('JPEG')
      frame = true
    } else if (marker === 0xda) {
      if (!frame || size < 8 || size !== 6 + 2 * bytes[start + 4]) invalid('JPEG')
      scan = true
      // En los datos comprimidos FF00 es un byte literal y FFD0–FFD7
      // son reinicios. El siguiente marcador puede preceder a otro barrido.
      const data = cursor
      while (cursor < bytes.length) {
        if (bytes[cursor] !== 0xff) { cursor++; continue }
        const next = bytes[cursor + 1]
        if (next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break
        cursor += 2
      }
      if (cursor === data) invalid('JPEG')
    } else if (![0xc4, 0xdb, 0xdd].includes(marker)) invalid('JPEG')
    bytes.copyWithin(written, start, cursor)
    written += cursor - start
  }
  return invalid('JPEG')
}
