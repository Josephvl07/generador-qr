import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { connect, type Engine } from '../../lib/v2/client'
import type { Spot } from '../../lib/v2/grid'
import { fit, tidy, type Frame, type Recipe } from '../../lib/v2/recipe'
import type { Content, Draft, Preview } from '../../lib/v2/session'

/** Una portada ya descargada. `id` es el nombre que usa el historial: «afterlive-…». */
export type Photo = { id: string; name: string; file: File }
/** El aspecto se puede elegir antes de tener una portada abierta. El encuadre y el sitio, no. */
export type Plan = Draft & Partial<Pick<Recipe, 'frame' | 'spot'>>
/** Una imagen ya guardada que se vuelve a abrir para retocarla. */
export type Opened = { photo: string; recipe: Recipe }
type Job = { recipe: Recipe; content?: Content; tested: boolean }
/** Lo que enseña el lienzo ahora mismo. Es lo único que se puede guardar. */
type Shown = Job & { photo: Photo; result?: Omit<Preview, 'image'> }

/** Propuestas que se prueban solas si la primera no se lee. */
const RETRIES = 4
export const arranged = (plan: Plan): plan is Recipe => !!plan.frame && !!plan.spot
const look = ({ engine, height, style, level, round }: Draft): Draft => ({ engine, height, style, level, round })
const decode = (file: File) => createImageBitmap(file).catch(() => { throw new Error('No se pudo abrir esa imagen. Prueba con otra.') })

/**
 * Une la pantalla con el motor: lee el QR, abre la portada, propone una receta y mantiene la vista previa
 * al día. Compone de una en una y, si llegan varias mientras tanto, solo hace la última.
 */
export function useComposer({ ready, qr, photo, opened, initial }: {
  ready: boolean; qr?: File; photo?: Photo; opened?: Opened; initial: () => Draft
}) {
  const stage = useRef<HTMLCanvasElement>(null)
  const [engine, setEngine] = useState<Engine>()
  const [content, setContent] = useState<Content>()
  const [plan, setPlan] = useState<Plan>(initial)
  const [shown, setShown] = useState<Shown>()
  const [dragging, setDragging] = useState(false), [proposing, setProposing] = useState(false)
  const [error, setError] = useState(''), [qrError, setQrError] = useState('')
  const seed = useRef(1), automatic = useRef(true), tries = useRef(0), turn = useRef(0), applied = useRef<Opened>(undefined)
  const current = useRef<Photo>(undefined), next = useRef<Job>(undefined), running = useRef(false)
  const fail = useCallback((error: unknown) => {
    setError(error instanceof Error ? error.message : 'No se pudo componer la imagen.')
    setProposing(false)
  }, [])

  useEffect(() => {
    if (!ready) return
    const worker = new Worker(new URL('../../lib/v2/session.worker.ts', import.meta.url), { type: 'module' })
    setEngine(connect(worker))
    return () => worker.terminate()
  }, [ready])

  useEffect(() => {
    setContent(undefined)
    setQrError('')
    if (!engine || !qr) return
    let closed = false
    decode(qr).then(engine.read).then(value => { if (!closed) setContent(value) }, (error: Error) => { if (!closed) setQrError(error.message) })
    return () => { closed = true }
  }, [engine, qr])

  /** Encuadre, tamaño y sitio automáticos. Si mientras tanto se pide otra propuesta, esta se descarta. */
  async function propose(draft: Draft = look(plan), another = false) {
    if (!engine || !current.current) return
    if (another) seed.current++
    automatic.current = true
    tries.current = 0
    const mine = ++turn.current
    setProposing(true)
    try {
      const { frame, spot } = await engine.suggest(seed.current, draft, content?.bytes.length ?? 30)
      if (mine !== turn.current) return
      setPlan(plan => ({ ...plan, frame, spot }))
      setProposing(false)
    } catch (error) { if (mine === turn.current) fail(error) }
  }
  const arrange = useEffectEvent((photo: Photo) => {
    if (!opened || opened === applied.current || opened.photo !== photo.id) return void propose()
    applied.current = opened
    automatic.current = false
    setPlan(opened.recipe)
    setProposing(false)
  })
  useEffect(() => {
    if (!engine || !photo) return
    let closed = false
    turn.current++
    current.current = undefined
    setProposing(true)
    setError('')
    decode(photo.file).then(async image => {
      if (closed) return image.close()
      current.current = photo
      await engine.open(image)
      if (!closed) arrange(photo)
    }).catch(error => { if (!closed) fail(error) })
    return () => { closed = true }
  }, [engine, photo, opened, fail])

  const compose = useCallback(async () => {
    if (!engine || running.current) return
    running.current = true
    try {
      while (next.current && current.current) {
        const job = next.current, photo = current.current, { recipe, content } = job
        next.current = undefined
        const { image, ...result } = content ? await engine.preview(recipe, content.bytes, job.tested) : { ...await engine.original(recipe), readings: undefined }
        if (content && result.readings?.some(({ ok }) => !ok) && automatic.current && tries.current < RETRIES && !next.current) {
          const mine = turn.current
          tries.current++
          image.close()
          const { frame, spot } = await engine.suggest(++seed.current, look(recipe), content.bytes.length)
          if (mine === turn.current && automatic.current) setPlan(plan => ({ ...plan, frame, spot }))
          continue
        }
        const canvas = stage.current
        if (canvas) {
          canvas.width = image.width
          canvas.height = image.height
          canvas.getContext('2d')!.drawImage(image, 0, 0)
        }
        image.close()
        setError('')
        setShown({ ...job, photo, result: result.readings && result })
      }
    } catch (error) { fail(error) }
    running.current = false
  }, [engine, fail])
  useEffect(() => {
    if (!arranged(plan) || proposing) return
    // Un enlace más largo necesita más módulos: el código crece lo justo.
    if (content && plan.spot.side < content.side) return setPlan(tidy({ ...plan, spot: fit({ ...plan.spot, side: content.side }, plan.height) }))
    next.current = { recipe: plan, content, tested: !dragging }
    void compose()
  }, [plan, content, dragging, proposing, compose])

  /** Cambia el aspecto. El formato obliga a encuadrar de nuevo. */
  function restyle(part: Partial<Draft>) {
    tries.current = 0
    setPlan(plan => ({ ...plan, ...part }))
    if (part.height && part.height !== plan.height) void propose({ ...look(plan), ...part })
  }
  function adjust(part: { spot?: Partial<Spot>; frame?: Partial<Frame> }) {
    automatic.current = false
    setPlan(plan => {
      if (!arranged(plan)) return plan
      const spot = { ...plan.spot, ...part.spot }, side = Math.max(spot.side, content?.side ?? 0)
      return tidy({ ...plan, frame: { ...plan.frame, ...part.frame }, spot: fit({ ...spot, side }, plan.height) })
    })
  }
  /** Siguiente sitio bueno de la misma foto. Si no hay otro, cambia también el encuadre. */
  async function relocate() {
    if (!engine || !arranged(plan)) return
    try {
      const { x, y } = plan.spot, good = await engine.places(plan)
      const at = good.findIndex(place => Math.hypot(place.x - x, place.y - y) < .02), other = good[(at + 1) % good.length]
      if (!other || (at === 0 && good.length === 1)) await propose(look(plan), true)
      else adjust({ spot: { x: other.x, y: other.y } })
    } catch (error) { fail(error) }
  }

  const settled = !!shown && shown.recipe === plan && shown.content === content && shown.photo === photo && shown.tested && !proposing
  return {
    stage, engine, plan, content, shown, dragging, setDragging, error, qrError, settled, seed: () => seed.current,
    /** Los controles ya cambiaron y el lienzo todavía no. */
    busy: !!photo && !settled && !error,
    propose: () => propose(look(plan), true), restyle, adjust, relocate,
  }
}
export type Composer = ReturnType<typeof useComposer>
