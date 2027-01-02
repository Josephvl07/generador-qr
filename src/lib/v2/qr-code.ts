/**
 * Codificador QR propio del motor V2 (ISO/IEC 18004, modo Byte, versiones 1 a 10).
 *
 * Existe por una razón concreta. Tras el contenido, un QR lleva un terminador y después bits de
 * relleno que los lectores descartan. Aquí esos bits quedan libres para que el código se parezca a
 * la foto: el contenido que se lee es el mismo, byte a byte, y cambia la distribución de módulos.
 * Como Reed-Solomon es lineal sobre GF(2), cada bit libre mueve un conjunto fijo de módulos y se
 * puede resolver por eliminación qué módulos conviene fijar. Por encima de la versión 10 los módulos
 * bajan de 2 px a 250 px de ancho y ningún camuflaje sería legible.
 */
export type Ecl = 'L' | 'M' | 'Q' | 'H'
export type QrCode = {
  version: number
  size: number
  ecl: Ecl
  mask: number
  /** 1 = módulo oscuro. Por filas. */
  dark: Uint8Array
  /** Función de cada módulo. Ver ROLE. */
  role: Uint8Array
  /** Módulos que se pudieron elegir para seguir la foto. */
  chosen: number
}
export const ROLE = { data: 0, finder: 1, separator: 2, timing: 3, alignment: 4, format: 5 } as const
export const MAX_VERSION = 10

const ECC_PER_BLOCK: Record<Ecl, number[]> = {
  L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18],
  M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
  Q: [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24],
  H: [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28],
}
const BLOCKS: Record<Ecl, number[]> = {
  L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4],
  M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5],
  Q: [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8],
  H: [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8],
}
const FORMAT_BITS: Record<Ecl, number> = { L: 1, M: 0, Q: 3, H: 2 }

const exp = new Uint8Array(512), log = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i++) {
  exp[i] = exp[i + 255] = x
  log[x] = i
  x = x << 1 ^ (x & 128 ? 0x11d : 0)
}

function divisor(degree: number) {
  let poly = [1]
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0)
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      if (poly[j]) next[j + 1] ^= exp[log[poly[j]] + i]
    }
    poly = next
  }
  return Uint8Array.from(poly.slice(1))
}

function remainder(data: Uint8Array, poly: Uint8Array) {
  const rest = new Uint8Array(poly.length)
  for (const byte of data) {
    const factor = byte ^ rest[0]
    rest.copyWithin(0, 1)
    rest[rest.length - 1] = 0
    if (factor) for (let i = 0; i < poly.length; i++) if (poly[i]) rest[i] ^= exp[log[poly[i]] + log[factor]]
  }
  return rest
}

export function capacity(version: number, ecl: Ecl) {
  const size = 17 + 4 * version
  // Módulos totales menos patrones de función, formato y, desde la versión 7, los de versión.
  const align = version === 1 ? 0 : Math.floor(version / 7) + 2
  let bits = size * size - 3 * 64 - 31 - 2 * (size - 16)
  if (align) bits -= 25 * (align * align - 3) - 10 * (align - 2)
  if (version >= 7) bits -= 36
  const total = Math.floor(bits / 8)
  return { total, data: total - ECC_PER_BLOCK[ecl][version] * BLOCKS[ecl][version] }
}

/** Bits que ocupan modo, longitud, contenido y terminador. */
function usedBits(length: number, version: number) {
  return 4 + (version < 10 ? 8 : 16) + 8 * length + 4
}

/** Fracción de los bits de datos y corrección que quedaría libre para seguir la foto. */
export function freedom(length: number, version: number, ecl: Ecl) {
  const { total, data } = capacity(version, ecl)
  return (data * 8 - usedBits(length, version)) / (total * 8)
}

function alignmentCenters(version: number) {
  if (version === 1) return []
  const count = Math.floor(version / 7) + 2
  const size = 17 + 4 * version
  const step = Math.ceil((size - 13) / (2 * count - 2)) * 2
  const result = [6]
  for (let i = count - 2; i >= 0; i--) result.push(size - 7 - i * step)
  return result
}

export function maskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0: return (x + y) % 2 === 0
    case 1: return y % 2 === 0
    case 2: return x % 3 === 0
    case 3: return (x + y) % 3 === 0
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0
    case 5: return x * y % 2 + x * y % 3 === 0
    case 6: return (x * y % 2 + x * y % 3) % 2 === 0
    default: return ((x + y) % 2 + x * y % 3) % 2 === 0
  }
}

type Layout = { size: number; fixed: Uint8Array; role: Uint8Array; path: Int32Array }
const layouts = new Map<number, Layout>()

/** Patrones fijos y recorrido en zigzag de los bits. Es igual para todos los códigos de una versión. */
function layout(version: number): Layout {
  const known = layouts.get(version)
  if (known) return known
  const size = 17 + 4 * version
  const fixed = new Uint8Array(size * size), role = new Uint8Array(size * size), taken = new Uint8Array(size * size)
  const set = (x: number, y: number, value: boolean, kind: number) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    const i = y * size + x
    fixed[i] = +value; role[i] = kind; taken[i] = 1
  }
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0, ROLE.timing)
    set(i, 6, i % 2 === 0, ROLE.timing)
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const ring = Math.max(Math.abs(dx), Math.abs(dy))
      set(cx + dx, cy + dy, ring !== 2 && ring !== 4, ring === 4 ? ROLE.separator : ROLE.finder)
    }
  }
  const centers = alignmentCenters(version)
  const last = centers.length - 1
  centers.forEach((cy, i) => centers.forEach((cx, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1, ROLE.alignment)
    }
  }))
  for (const [x, y] of formatCells(size)) set(x, y, false, ROLE.format)
  set(8, size - 8, true, ROLE.format)
  if (version >= 7) {
    let rest = version
    for (let i = 0; i < 12; i++) rest = rest << 1 ^ (rest >>> 11) * 0x1f25
    const bits = version << 12 | rest
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + i % 3, b = Math.floor(i / 3), on = (bits >>> i & 1) === 1
      set(a, b, on, ROLE.format)
      set(b, a, on, ROLE.format)
    }
  }
  const path: number[] = []
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < size; step++) {
      const y = (right + 1 & 2) === 0 ? size - 1 - step : step
      for (let j = 0; j < 2; j++) {
        const i = y * size + right - j
        if (!taken[i]) path.push(i)
      }
    }
  }
  const value = { size, fixed, role, path: Int32Array.from(path) }
  layouts.set(version, value)
  return value
}

/** Dos copias de los 15 bits de formato, en el orden de la norma. */
function formatCells(size: number): [number, number][] {
  const first: [number, number][] = [], second: [number, number][] = []
  for (let i = 0; i <= 5; i++) first.push([8, i])
  first.push([8, 7], [8, 8], [7, 8])
  for (let i = 9; i < 15; i++) first.push([14 - i, 8])
  for (let i = 0; i < 8; i++) second.push([size - 1 - i, 8])
  for (let i = 8; i < 15; i++) second.push([8, size - 15 + i])
  return [...first, ...second]
}

function paintFormat(dark: Uint8Array, size: number, ecl: Ecl, mask: number) {
  const data = FORMAT_BITS[ecl] << 3 | mask
  let rest = data
  for (let i = 0; i < 10; i++) rest = rest << 1 ^ (rest >>> 9) * 0x537
  const bits = (data << 10 | rest) ^ 0x5412
  formatCells(size).forEach(([x, y], i) => { dark[y * size + x] = bits >>> i % 15 & 1 })
}

/** Reparte los datos en bloques, añade la corrección y devuelve los bits en el orden de colocación. */
function protect(data: Uint8Array, version: number, ecl: Ecl) {
  const { total } = capacity(version, ecl)
  const blocks = BLOCKS[ecl][version], ecc = ECC_PER_BLOCK[ecl][version]
  const short = Math.floor(total / blocks), longFrom = blocks - total % blocks
  const poly = divisor(ecc)
  const parts: { data: Uint8Array; ecc: Uint8Array }[] = []
  for (let i = 0, at = 0; i < blocks; i++) {
    const length = short - ecc + (i < longFrom ? 0 : 1)
    const chunk = data.subarray(at, at += length)
    parts.push({ data: chunk, ecc: remainder(chunk, poly) })
  }
  const output = new Uint8Array(total)
  let at = 0
  for (let i = 0; i <= short - ecc; i++) for (const part of parts) if (i < part.data.length) output[at++] = part.data[i]
  for (let i = 0; i < ecc; i++) for (const part of parts) output[at++] = part.ecc[i]
  return output
}

/** Menor versión que admite el contenido con ese nivel de corrección. */
export function smallestVersion(length: number, ecl: Ecl) {
  for (let version = 1; version <= MAX_VERSION; version++) if (freedom(length, version, ecl) >= 0) return version
  throw new Error('Este QR guarda demasiado texto para camuflarlo. Usa un enlace más corto.')
}

/**
 * Preferencia por módulo: negativa si conviene oscuro, positiva si conviene claro. El valor absoluto
 * es lo que costaría contradecir a la foto. Sin preferencias se obtiene un QR normalizado, con el
 * relleno de la norma y la máscara de menor penalización.
 */
export function encode(payload: Uint8Array, version: number, ecl: Ecl, wanted?: Float32Array): QrCode {
  if (freedom(payload.length, version, ecl) < 0) throw new Error('El contenido no cabe en esa versión del QR.')
  const { size, fixed, role, path } = layout(version)
  const { data: capacityBytes } = capacity(version, ecl)
  const data = new Uint8Array(capacityBytes)
  let cursor = 0
  const put = (value: number, bits: number) => {
    for (let i = bits - 1; i >= 0; i--, cursor++) if (value >>> i & 1) data[cursor >> 3] |= 128 >> (cursor & 7)
  }
  put(4, 4)
  put(payload.length, version < 10 ? 8 : 16)
  for (const byte of payload) put(byte, 8)
  put(0, Math.min(4, capacityBytes * 8 - cursor))
  if (!wanted) {
    cursor = Math.ceil(cursor / 8) * 8
    for (let pad = 0xec; cursor < capacityBytes * 8; pad ^= 0xec ^ 0x11) put(pad, 8)
  }
  const base = bitsOf(protect(data, version, ecl), path.length)
  const free = wanted ? capacityBytes * 8 - cursor : 0
  const basis = free ? spans(version, ecl, cursor, capacityBytes, path.length) : []

  let best: QrCode | undefined, bestCost = Infinity
  for (let mask = 0; mask < 8; mask++) {
    const bits = base.slice()
    const masked = new Uint8Array(path.length)
    for (let i = 0; i < path.length; i++) masked[i] = +maskBit(mask, path[i] % size, Math.floor(path[i] / size))
    if (wanted && free) follow(bits, basis, masked, path, wanted)
    const dark = fixed.slice()
    for (let i = 0; i < path.length; i++) dark[path[i]] = (bits[i >> 5] >>> (i & 31) & 1) ^ masked[i]
    paintFormat(dark, size, ecl, mask)
    let cost = penalty(dark, size)
    if (wanted) {
      // Lo que más pesa es la foto. La penalización de la norma evita falsos ojos dentro del código.
      cost *= .02
      for (const i of path) if (dark[i] ? wanted[i] > 0 : wanted[i] < 0) cost += Math.abs(wanted[i])
    }
    if (cost < bestCost) {
      bestCost = cost
      best = { version, size, ecl, mask, dark, role, chosen: free }
    }
  }
  return best!
}

function bitsOf(bytes: Uint8Array, length: number) {
  const words = new Uint32Array(Math.ceil(length / 32))
  for (let i = 0; i < bytes.length * 8; i++) if (bytes[i >> 3] >>> (7 - (i & 7)) & 1) words[i >> 5] |= 1 << (i & 31)
  return words
}

const spanCache = new Map<string, Uint32Array[]>()
/** Efecto de cada bit libre sobre todos los módulos, incluidos los de corrección de errores. */
function spans(version: number, ecl: Ecl, from: number, capacityBytes: number, length: number) {
  const key = [version, ecl, from].join('.')
  let rows = spanCache.get(key)
  if (!rows) {
    rows = []
    const unit = new Uint8Array(capacityBytes)
    for (let bit = from; bit < capacityBytes * 8; bit++) {
      unit[bit >> 3] = 128 >> (bit & 7)
      rows.push(bitsOf(protect(unit, version, ecl), length))
      unit[bit >> 3] = 0
    }
    if (spanCache.size > 12) spanCache.clear()
    spanCache.set(key, rows)
  }
  return rows.map(row => row.slice())
}

/** Eliminación de Gauss. Fija primero los módulos en los que contradecir a la foto cuesta más. */
function follow(bits: Uint32Array, rows: Uint32Array[], masked: Uint8Array, path: Int32Array, wanted: Float32Array) {
  const order = Array.from(path, (_, i) => i).sort((a, b) => Math.abs(wanted[path[b]]) - Math.abs(wanted[path[a]]))
  const words = bits.length
  let pivot = 0
  for (const i of order) {
    if (pivot === rows.length) break
    const word = i >> 5, flag = 1 << (i & 31)
    let found = pivot
    while (found < rows.length && !(rows[found][word] & flag)) found++
    if (found === rows.length) continue
    const row = rows[found]
    rows[found] = rows[pivot]
    rows[pivot] = row
    for (let j = pivot + 1; j < rows.length; j++) {
      if (rows[j][word] & flag) for (let k = 0; k < words; k++) rows[j][k] ^= row[k]
    }
    const target = +(wanted[path[i]] < 0) ^ masked[i]
    if ((bits[word] & flag ? 1 : 0) !== target) for (let k = 0; k < words; k++) bits[k] ^= row[k]
    pivot++
  }
}

/** Reglas de penalización de la norma. Evitan zonas planas y secuencias que imitan a los ojos. */
export function penalty(dark: Uint8Array, size: number) {
  let score = 0, total = 0
  const line = (read: (i: number) => number) => {
    let run = 0, color = -1, history = 0
    for (let i = 0; i < size; i++) {
      const value = read(i)
      if (value === color) { run++; if (run === 5) score += 3; else if (run > 5) score++ }
      else { color = value; run = 1 }
      history = (history << 1 | value) & 0x7ff
      if (i >= 10 && (history === 0x5d0 || history === 0x05d)) score += 40
    }
  }
  for (let j = 0; j < size; j++) {
    line(i => dark[j * size + i])
    line(i => dark[i * size + j])
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const value = dark[y * size + x]
    total += value
    if (x && y && value === dark[y * size + x - 1] && value === dark[(y - 1) * size + x] &&
        value === dark[(y - 1) * size + x - 1]) score += 3
  }
  return score + Math.floor(Math.abs(total * 20 / (size * size) - 10)) * 10
}
