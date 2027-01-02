/** Adapta el dibujo del código a la foto sin tocar su contenido. */
import { encode, smallestVersion, type Ecl, type QrCode } from './qr-code'
import { RING, blur, clamp, createView, levels, type Scene, type Spot } from './grid'
import { HIGH, LOW } from './light'

/** Por debajo de este tamaño, en píxeles de la imagen a 200 px, los módulos se confunden. */
export const MIN_MODULE = 3.25

/** Negativo si la foto pide un módulo oscuro y positivo si lo pide claro. El valor es lo que costaría contradecirla. */
export function preferences(scene: Scene, n: number, spot: Spot, margin: number) {
  const size = n + 2 * RING, view = createView(scene.views[0], scene.photo, n, spot)
  const level = levels(view, size * size), around = blur(level, size), wanted = new Float32Array(n * n)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const c = (j + RING) * size + i + RING, center = view.points[c * 5]
    const limit = clamp(around[c], LOW + margin, HIGH - margin)
    const value = center < 0 ? level[c] : (level[c] + view.base[center]) / 2
    wanted[j * n + i] = Math.max(0, value - limit + margin) - Math.max(0, limit + margin - value)
  }
  return wanted
}

/**
 * Prueba la versión mínima y las dos siguientes. Una versión mayor deja más bits de relleno para
 * seguir a la foto y módulos más pequeños, que se notan menos; por eso el cambio se pondera con su
 * tamaño. El límite es que sigan distinguiéndose a 200 px.
 */
export function adapt(payload: Uint8Array, scene: Scene, spot: Spot, margin: number, ecl: Ecl = 'M'): QrCode {
  const first = smallestVersion(payload.length, ecl)
  let best: QrCode | undefined, lowest = Infinity
  for (let version = first; version <= Math.min(10, first + 2); version++) {
    const n = 17 + 4 * version
    if (best && spot.side * 200 / n < MIN_MODULE - .01) break
    const wanted = preferences(scene, n, spot, margin), code = encode(payload, version, ecl, wanted)
    let cost = 0
    for (let i = 0; i < wanted.length; i++) if (code.dark[i] ? wanted[i] > 0 : wanted[i] < 0) cost += Math.abs(wanted[i])
    cost /= wanted.length * n
    if (cost < lowest) { lowest = cost; best = code }
  }
  return best!
}
