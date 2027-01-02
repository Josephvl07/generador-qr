/**
 * Motor de composición V2. Recibe los píxeles de la foto ya encuadrada y devuelve el rectángulo que
 * cambia y el resultado de la lectura. La vista previa y la imagen definitiva llaman a `compose` con
 * los mismos datos, al mismo tamaño: no hay una versión rápida que pueda parecerse pero no ser igual.
 */
import type { QrCode } from './qr-code'
import { adapt } from './adapt'
import { prepare, type Scene, type Spot } from './grid'
import { relight, type Look, type Report } from './light'
import { paint, type Patch } from './paint'
import { verify, type Reading } from './verify'

export { prepare }
export type { Look, Patch, Reading, Report, Scene, Spot }

export type Composition = {
  code: QrCode; patch: Patch; readings: Reading[]; report: Report
  /** Margen y posición con los que se consiguió la lectura. */
  margin: number; spot: Spot
}
/**
 * Qué probar si jsQR no lee a los dos anchos. Con los módulos correctos, suele fallar porque a 200 px
 * un ojo cae entre dos píxeles: basta mover el código tres píxeles, que no se aprecian. Después se
 * añade contraste. Nunca se usa menos del que se pidió. Si ningún intento lo consigue, se devuelve el
 * que más lea y, entre iguales, el más camuflado.
 */
const ATTEMPTS = [[0, 0, 1], [3, -2, 1], [-2, 3, 1.15], [0, 0, 1.3], [3, 3, 1.5], [-3, -2, 1.8]]
/** Hasta aquí se busca también que la lectura sea firme. Más contraste solo por eso no compensa. */
const FIRM = 3

export function compose(scene: Scene, payload: Uint8Array, wanted: Spot, look: Look, stress = true): Composition {
  const { width, height } = scene.photo
  let result!: Composition, most = -1
  for (const [i, [dx, dy, factor]] of ATTEMPTS.entries()) {
    const spot = { ...wanted, x: wanted.x + dx / width, y: wanted.y + dy / height }, margin = look.margin * factor
    const code = adapt(payload, scene, spot, margin)
    const { cells, report } = relight(scene, code, spot, { ...look, margin })
    const patch = paint(scene, code, spot, look, cells), readings = verify(scene, patch, payload, stress)
    const read = readings.reduce((sum, { ok, firm }) => sum + 3 * +ok + +firm, 0)
    if (read > most) result = { code, patch, readings, report, margin, spot }
    most = Math.max(most, read)
    if (readings.every(({ ok, firm }) => firm || (ok && i >= FIRM))) break
  }
  return result
}
