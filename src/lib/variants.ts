export const LEVELS = {
  Conservador: { min: .60, max: .70, opacity: [1, 1] },
  Medio: { min: .45, max: .60, opacity: [.85, .95] },
  // El lado incluye la zona silenciosa. La tinta de Agresivo ocupa aproximadamente el 39 %.
  Agresivo: { min: .44, max: .50, opacity: [.70, .85] },
  Extreme: { min: .41, max: .49, opacity: [.48, .76] },
} as const

export type Level = keyof typeof LEVELS
export type Height = 1080 | 1920
export type Blend = 'normal' | 'multiply' | 'overlay' | 'soft-light'
export const MIN_DISTANCE = 10
export const DIVERSITY_RETRIES = 5
export const SCAN_RETRIES = 3

export function adaptiveInk(level: Level) {
  return level === 'Agresivo' || level === 'Extreme'
}

export function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let x = Math.imul(seed ^ seed >>> 15, 1 | seed)
    x ^= x + Math.imul(x ^ x >>> 7, 61 | x)
    return ((x ^ x >>> 14) >>> 0) / 4294967296
  }
}

// Ocho comparaciones horizontales por fila de una miniatura de 9 × 8.
export function dHash(rgba: Uint8ClampedArray): bigint {
  if (rgba.length !== 9 * 8 * 4) throw new Error('dHash requiere una miniatura de 9 × 8.')
  const gray = (i: number) => rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114
  let hash = 0n
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const i = (y * 9 + x) * 4
      hash = (hash << 1n) | BigInt(gray(i) > gray(i + 4))
    }
  }
  return hash
}

export function hamming(a: bigint, b: bigint) {
  let bits = a ^ b
  let distance = 0
  while (bits) {
    bits &= bits - 1n
    distance++
  }
  return distance
}

export function nearest(hash: bigint, previous: bigint[]) {
  if (!previous.length) return null
  let min = 64
  for (const other of previous) min = Math.min(min, hamming(hash, other))
  return min
}

export function blendFor(level: Level, light: number): Blend {
  if (level === 'Conservador' || light < 80) return 'normal'
  if (light <= 170) return 'overlay'
  return level === 'Medio' ? 'multiply' : 'soft-light'
}

export function parameters(seed: number, level: Level) {
  const r = mulberry32(seed)
  const sign = () => r() < .5 ? -1 : 1
  const change = () => sign() * (.04 + r() * .04)
  const { min, max, opacity } = LEVELS[level]
  // Reservar la parte alta del intervalo para recuperar lectura en fondos complejos.
  const range = level === 'Agresivo' ? .67 : level === 'Extreme' ? .5 : 1
  return {
    zoom: 1.03 + r() * .07, mirror: r() < .5, angle: sign() * (1 + r() * 2),
    hue: change(), saturation: change(), lightness: change(),
    panX: r() * 2 - 1, panY: r() * 2 - 1,
    vignette: r() * .18, edge: r() < .70 ? Math.floor(r() * 4) : -1,
    bandWidth: .022 + r() * .059, blur: r() < .25,
    size: min + r() * (max - min) * range, opacity: opacity[0] + r() * (opacity[1] - opacity[0]) * range,
    qrAngle: (r() * 6 - 3) * (adaptiveInk(level) ? .35 : 1), x: r(), y: r(),
    dx: sign() * (1 + Math.floor(r() * 3)), dy: sign() * (1 + Math.floor(r() * 3)),
    grainSeed: Math.floor(r() * 4294967296),
    lightX: r(), lightY: r(), glow: r() < .5, rim: r() < .5,
    shadowX: r(), shadowY: r(), radius: .30 + r() * .45,
    edgeAccent: r(), edgeShade: r(), edgeDirection: r() < .5,
  }
}
export type Parameters = ReturnType<typeof parameters>

export function placement(p: Parameters, level: Level, height: Height, retry: number) {
  const { min, max, opacity: [, limit] } = LEVELS[level]
  const t = retry / SCAN_RETRIES
  const requested = Math.round(1080 * (p.size + (max - p.size) * t))
  const side = Math.max(Math.ceil(1080 * min), Math.min(Math.floor(1080 * max), requested))
  const angle = p.qrAngle * Math.PI / 180
  const radius = Math.ceil(side / 2 * (Math.cos(angle) + Math.abs(Math.sin(angle))))
  const roomX = 540 - radius - 18
  // En vertical el área segura tiene 640 px. Si el QR es mayor, centramos su eje.
  const roomY = height === 1920 ? Math.max(0, 320 - radius) : roomX
  const reach = adaptiveInk(level) ? .87 : 1
  const offset = (room: number, u: number, delta: number) =>
    Math.round((2 * u - 1) * Math.max(0, room - 3) * reach + Math.sign(delta) * Math.min(room, Math.abs(delta)))
  return {
    side, angle, x: 540 + offset(roomX, p.x, p.dx), y: height / 2 + offset(roomY, p.y, p.dy),
    opacity: p.opacity + (limit - p.opacity) * t,
  }
}

/** Al agotar los intentos conserva la mejor lectura y, en empate, la mayor distancia. */
export function selectVariant<T extends { hash: bigint; scan_ok: boolean }>(
  previous: bigint[], render: (attempt: number) => T, keep: (candidate: T) => void,
) {
  let best: { value: T; distance: number | null; attempts: number } | undefined
  for (let attempt = 0; attempt <= DIVERSITY_RETRIES; attempt++) {
    const value = render(attempt)
    const distance = nearest(value.hash, previous)
    const acceptable = distance === null || distance >= MIN_DISTANCE
    if (!best || acceptable || (value.scan_ok && !best.value.scan_ok) ||
        (value.scan_ok === best.value.scan_ok && distance! > best.distance!)) {
      keep(value)
      best = { value, distance, attempts: attempt }
    }
    if (acceptable) break
    best.attempts = attempt
  }
  const { value, distance, attempts } = best!
  return { ...value, min_hamming_distance: distance, low_diversity: distance !== null && distance < MIN_DISTANCE,
    diversityRetries: attempts }
}
