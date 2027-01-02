/**
 * Receta de una imagen: todo lo que hace falta para volver a obtenerla igual. Es un objeto pequeño y
 * legible, así que puede guardarse junto a cada resultado y abrirse después para retocarlo.
 */
import { mulberry32 } from '../variants'
import { MIN_MODULE } from './adapt'
import { clamp, type Scene, type Spot } from './grid'
import type { Style } from './light'
import { interest, places, type Place } from './placement'
import { smallestVersion } from './qr-code'
import type { Pixels } from './reader'

/** Margen de lectura de cada nivel, en niveles de luminancia entre un módulo y el umbral. */
export const CAMOUFLAGE = { limite: 13, equilibrado: 20, seguro: 28 } as const
export type Camouflage = keyof typeof CAMOUFLAGE
export type Height = 1080 | 1920
export const WIDTH = 1080

export type Frame = {
  /** 1 llena el lienzo con la mayor parte posible de la foto. */
  zoom: number
  /** Desplazamiento de -1 a 1 dentro de lo que sobra por cada lado. */
  x: number; y: number
  mirror: boolean
}
/** La foto abierta: su tamaño y hacia dónde conviene encuadrarla. */
export type Shot = { width: number; height: number; aim: ReturnType<typeof interest> }
export type Recipe = {
  engine: 2
  height: Height
  frame: Frame
  spot: Spot
  style: Style
  level: Camouflage
  /** Redondeo de las esquinas, de 0 a .5. */
  round: number
}

/** Tamaños que se ofrecen, en fracción del ancho. */
export const SIDE = { min: .4, max: .8, usual: .5 } as const

/** Menor tamaño con el que los módulos se distinguen a 200 px. Cuanto más contenido, mayor. */
export function smallestSide(length: number) {
  return clamp((17 + 4 * smallestVersion(length, 'M')) * MIN_MODULE / 200, SIDE.min, SIDE.max)
}

/**
 * Precisión con la que se guarda una receta. Se redondea antes de componer: así, al abrirla otra vez,
 * sale la misma imagen. Son décimas de píxel.
 */
const to = (value: number, steps: number) => Math.round(value * steps) / steps + 0
export const tidyFrame = ({ zoom, x, y, mirror }: Frame): Frame => ({ zoom: to(zoom, 1000), x: to(x, 1000), y: to(y, 1000), mirror })
export const tidySpot = ({ x, y, side, angle }: Spot): Spot => ({ x: to(x, 1e4), y: to(y, 1e4), side: to(side, 1e4), angle: to(angle, 10) })
export const tidy = (recipe: Recipe): Recipe =>
  ({ ...recipe, round: to(recipe.round, 20), frame: tidyFrame(recipe.frame), spot: tidySpot(recipe.spot) })

/** Parte de la foto que se ve. Los bordes nunca quedan dentro del lienzo. */
export function crop(width: number, height: number, tall: Height, { zoom, x, y }: Omit<Frame, 'mirror'>) {
  const scale = Math.max(WIDTH / width, tall / height) * Math.max(1, zoom)
  const sw = WIDTH / scale, sh = tall / scale
  return { sx: (width - sw) / 2 * (1 + clamp(x, -1, 1)), sy: (height - sh) / 2 * (1 + clamp(y, -1, 1)), sw, sh }
}

/** El código y la franja clara de sus ojos tienen que caber enteros. */
export function fit(spot: Spot, height: Height): Spot {
  const side = clamp(spot.side, SIDE.min, SIDE.max), a = Math.abs(spot.angle) * Math.PI / 180
  const reach = side * (Math.cos(a) + Math.sin(a)) / 2 + side / 29, tall = reach * WIDTH / height
  return { side, angle: spot.angle, x: clamp(spot.x, reach, 1 - reach), y: clamp(spot.y, tall, 1 - tall) }
}

/**
 * Encuadre de una variación, alrededor de lo que conviene conservar. Solo cambia qué se ve de la foto:
 * nunca su color ni su nitidez. Si la misma foto se repite, varía más. El espejo da la vuelta a los
 * rótulos y por eso se reserva para ese caso.
 */
export function frameFor(seed: number, { width, height, aim }: Shot, tall: Height, repeated = false): Frame {
  const r = mulberry32(seed), zoom = 1 + r() * .28, { sw, sh } = crop(width, height, tall, { zoom, x: 0, y: 0 })
  const { x, y } = aim(sw / width, sh / height), loose = repeated ? .9 : .4
  return { zoom, x: clamp(x + (r() * 2 - 1) * loose, -1, 1), y: clamp(y + (r() * 2 - 1) * loose, -1, 1), mirror: repeated && r() < .5 }
}

/** Sitios buenos y separados entre sí. El primero es el mejor de todos. */
export function options(scene: Scene, side: number, level: Camouflage, count = 4): Place[] {
  const all = places(scene, side, CAMOUFLAGE[level]), chosen: Place[] = [], { width, height } = scene.photo
  for (const place of all) {
    if (place.cost > all[0].cost * 1.5 + 4 || chosen.length === count) break
    if (chosen.every(p => Math.hypot((p.x - place.x) * width, (p.y - place.y) * height) > width * .12)) chosen.push(place)
  }
  return chosen
}

/** Tamaño y sitio de una variación, ya con su encuadre hecho. El mejor sitio sale la mitad de las veces. */
export function spotFor(seed: number, scene: Scene, level: Camouflage, length: number): Spot {
  const r = mulberry32(seed ^ 0x5eed), side = Math.max(SIDE.usual - .03, smallestSide(length)) + r() * .07
  const good = options(scene, side, level)
  const { x, y } = good[Math.floor(r() ** 2 * good.length)]
  return fit({ x, y, side, angle: 0 }, scene.photo.height as Height)
}

/** Miniatura de 9 × 8 en RGBA para la huella de diversidad que ya usa el generador. */
export function thumbnail({ data, width, height }: Pixels) {
  const out = new Uint8ClampedArray(9 * 8 * 4).fill(255)
  for (let j = 0; j < 8; j++) for (let i = 0; i < 9; i++) for (let a = 0; a < 3; a++) {
    let sum = 0
    for (let k = 0; k < 64; k++) {
      const x = Math.floor((i + (k % 8 + .5) / 8) * width / 9), y = Math.floor((j + (Math.floor(k / 8) + .5) / 8) * height / 8)
      sum += data[(y * width + x) * 4 + a]
    }
    out[(j * 9 + i) * 4 + a] = sum / 64
  }
  return out
}
