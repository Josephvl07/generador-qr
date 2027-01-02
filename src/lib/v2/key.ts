/**
 * La receta en una línea. Se guarda en `params_key`, el campo que ya impedía repetir combinaciones, así
 * que no hace falta ninguna columna nueva. Con ella se reconoce una imagen de V2 y se vuelve a abrir
 * para retocarla. Nunca lleva el contenido del QR: solo seis cifras de su huella.
 */
import type { Level } from '../variants'
import type { Style } from './light'
import { tidy, type Camouflage, type Recipe } from './recipe'

export const CAMOUFLAGE_NAMES: Record<Camouflage, string> = { limite: 'Al límite', equilibrado: 'Equilibrado', seguro: 'Seguro' }
export const STYLE_NAMES: Record<Style, string> = { luz: 'Luz y sombra', relieve: 'Relieve', puntos: 'Puntos' }
/** La base de datos solo admite los niveles del Original. Cada uno de V2 se guarda con el que más se le parece. */
export const STORED_LEVEL: Record<Camouflage, Level> = { limite: 'Extreme', equilibrado: 'Medio', seguro: 'Conservador' }

const starts = <T extends string>(names: Record<T, string>, letter: string) => (Object.keys(names) as T[]).find(name => name[0] === letter)

export function pack(recipe: Recipe, mark: string) {
  const { level, style, height, round, frame, spot } = tidy(recipe)
  const numbers = [round * 20, frame.zoom * 1000, frame.x * 1000, frame.y * 1000, spot.x * 1e4, spot.y * 1e4, spot.side * 1e4, spot.angle * 10]
  return ['v2', level[0] + style[0] + (height === 1920 ? 'v' : 'c') + +frame.mirror, ...numbers.map(n => Math.round(n).toString(36)), mark].join('.')
}

export function unpack(key?: string | null): Recipe | undefined {
  const [, letters, numbers] = /^v2\.([a-z]{3}[01])((?:\.-?[\da-z]+){8})\.[\da-f]{6}$/.exec(key ?? '') ?? []
  const level = letters && starts(CAMOUFLAGE_NAMES, letters[0]), style = letters && starts(STYLE_NAMES, letters[1])
  if (!level || !style) return
  const [round, zoom, fx, fy, x, y, side, angle] = numbers.slice(1).split('.').map(n => parseInt(n, 36))
  return {
    engine: 2, level, style, height: letters[2] === 'v' ? 1920 : 1080, round: round / 20,
    frame: { zoom: zoom / 1000, x: fx / 1000, y: fy / 1000, mirror: letters[3] === '1' },
    spot: { x: x / 1e4, y: y / 1e4, side: side / 1e4, angle: angle / 10 },
  }
}

/** Distingue dos QR puestos en el mismo sitio de la misma foto. No permite recuperar el contenido. */
export async function markOf(payload: Uint8Array) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', payload as Uint8Array<ArrayBuffer>))
  return Array.from(hash.subarray(0, 3), byte => byte.toString(16).padStart(2, '0')).join('')
}

/** El nivel tal como se eligió, también en las imágenes de V2. */
export function levelName({ level, params_key }: { level: string; params_key?: string | null }) {
  const recipe = unpack(params_key)
  return recipe ? 'V2 · ' + CAMOUFLAGE_NAMES[recipe.level] : level
}
