import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import type { Engine } from '../../lib/v2/client'
import type { Reading } from '../../lib/v2/engine'
import type { Style } from '../../lib/v2/light'
import { readPayload } from '../../lib/v2/payload'
import { SIDE, WIDTH, fit, smallestSide, type Camouflage, type Height, type Recipe } from '../../lib/v2/recipe'
import { fingerprint, type Draft, type Preview } from '../../lib/v2/session'
import './laboratory.css'

/** `thumb` evita abrir a tamaño completo todas las fotos de la lista. */
type Photo = { name: string; url: string; thumb?: string }
type Props = { engine: Engine; photos: Photo[]; payload: Uint8Array; onSave: (png: Blob) => void }

const LEVELS: [Camouflage, string, string][] = [
  ['limite', 'Al límite', 'El más camuflado. Usa el contraste justo para que se lea.'],
  ['equilibrado', 'Equilibrado', 'Se integra en la foto y aguanta peor luz o un móvil que se mueve.'],
  ['seguro', 'Seguro', 'El código se nota más. Para imprimir o ver de lejos.'],
]
const STYLES: [Style, string, string][] = [
  ['luz', 'Luz y sombra', 'La foto se aclara y se oscurece. No hay tinta encima.'],
  ['relieve', 'Relieve', 'Añade un canto de luz, como si estuviera grabado.'],
  ['puntos', 'Puntos', 'Trama de puntos. Necesita algo más de contraste.'],
]
const START: Draft = { engine: 2, height: 1080, style: 'luz', level: 'equilibrado', round: .3 }
const number = new Intl.NumberFormat('es', { maximumFractionDigits: 1 })

function Choice<T extends string>({ label, options, value, onChange }: {
  label: string; options: [T, string, string][]; value: T; onChange: (value: T) => void
}) {
  return <fieldset className="lab-choice">
    <legend>{label}</legend>
    <div>{options.map(([id, name]) =>
      <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}>{name}</button>)}</div>
    <p>{options.find(([id]) => id === value)![2]}</p>
  </fieldset>
}

function Slider({ label, value, min, max, step, show, onChange }: {
  label: string; value: number; min: number; max: number; step: number; show: string; onChange: (value: number) => void
}) {
  const id = useId()
  return <label className="lab-slider" htmlFor={id}>
    <span>{label}<output>{show}</output></span>
    <input id={id} type="range" aria-label={label} aria-valuetext={show} min={min} max={max} step={step} value={value} onChange={event => onChange(+event.target.value)} />
  </label>
}

/** La imagen al tamaño real de la prueba y el resultado de leerla así. */
function Sample({ reading, source, height, busy }: { reading: Reading; source: HTMLCanvasElement | null; height: number; busy: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null), { width, ok } = reading, tall = Math.round(height * width / WIDTH)
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    if (source) ctx.drawImage(source, 0, 0, width, tall)
  }, [source, width, tall, reading])
  const tests: [string, boolean][] = [['Desenfoque', reading.blur], ['Poca luz', reading.dim], ['Ruido', reading.noise]]
  return <article className="lab-sample" data-ok={ok} aria-busy={busy}>
    <canvas ref={canvas} width={width} height={tall} style={{ width }} aria-hidden="true" />
    <div>
      <h3>A {width} píxeles</h3>
      <p className="lab-verdict">{ok ? 'Se lee' : 'No se lee'}</p>
      <ul>{tests.map(([name, passed]) => <li key={name} data-ok={passed}>{name}<span>{passed ? 'aguanta' : 'no aguanta'}</span></li>)}</ul>
    </div>
  </article>
}

export function Laboratory({ engine, photos, payload: sample, onSave }: Props) {
  const stage = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null)
  const [photo, setPhoto] = useState(photos[0].url)
  const [payload, setPayload] = useState(sample)
  const [recipe, setRecipe] = useState<Recipe>()
  const [result, setResult] = useState<Omit<Preview, 'image'> & { shown: number }>()
  const [busy, setBusy] = useState(true), [dragging, setDragging] = useState(false), [original, setOriginal] = useState(false)
  const [message, setMessage] = useState(''), [error, setError] = useState('')
  const seed = useRef(1), place = useRef(0), running = useRef(false), next = useRef<[Recipe, Uint8Array, boolean]>(undefined)
  const fail = (reason: unknown) => setError(reason instanceof Error ? reason.message : 'No se pudo componer la imagen.')

  /** Una composición cada vez. Si llegan varias mientras tanto, solo interesa la última. */
  const compose = useCallback(async () => {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      while (next.current) {
        const [wanted, content, stress] = next.current
        next.current = undefined
        const { image, ...rest } = await engine.preview(wanted, content, stress)
        const canvas = stage.current
        if (!canvas) break
        canvas.width = image.width
        canvas.height = image.height
        canvas.getContext('2d')!.drawImage(image, 0, 0)
        image.close()
        setError('')
        setResult(previous => ({ ...rest, shown: (previous?.shown ?? 0) + 1 }))
      }
    } catch (reason) { fail(reason) }
    running.current = false
    setBusy(false)
  }, [engine])

  useEffect(() => {
    if (!recipe) return
    next.current = [recipe, payload, !dragging]
    setMessage('')
    void compose()
  }, [recipe, payload, dragging, compose])

  async function suggest(draft: Draft, content = payload) {
    place.current = 0
    try { setRecipe(await engine.suggest(seed.current, draft, content.length)) } catch (reason) { fail(reason) }
  }
  async function choose(source: string | File) {
    setPhoto(typeof source === 'string' ? source : '')
    setBusy(true)
    try { await engine.open(await createImageBitmap(typeof source === 'string' ? await (await fetch(source)).blob() : source)) } catch {
      setBusy(false)
      return fail(new Error('No se pudo abrir esa foto. Prueba con otra.'))
    }
    await suggest(recipe ?? START)
  }
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void choose(photos[0].url)
  })

  const change = (part: Partial<Recipe>) => setRecipe(previous => {
    if (!previous) return previous
    const value = { ...previous, ...part }
    return { ...value, spot: fit({ ...value.spot, side: Math.max(value.spot.side, smallestSide(payload.length)) }, value.height) }
  })
  const move = (part: Partial<Recipe['spot']>) => recipe && change({ spot: { ...recipe.spot, ...part } })
  const frame = (part: Partial<Recipe['frame']>) => recipe && change({ frame: { ...recipe.frame, ...part } })

  function grab(event: PointerEvent<HTMLElement>, resize: boolean) {
    if (!recipe || !box.current) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const target = event.currentTarget, area = box.current.getBoundingClientRect(), { x, y, side } = recipe.spot
    const startX = event.clientX, startY = event.clientY
    const reach = Math.hypot(startX - area.left - x * area.width, startY - area.top - y * area.height)
    setDragging(true)
    target.onpointermove = moved => {
      if (resize) {
        const now = Math.hypot(moved.clientX - area.left - x * area.width, moved.clientY - area.top - y * area.height)
        move({ side: side * now / reach })
      } else move({ x: x + (moved.clientX - startX) / area.width, y: y + (moved.clientY - startY) / area.height })
    }
    target.onpointerup = target.onpointercancel = () => {
      target.onpointermove = target.onpointerup = target.onpointercancel = null
      setDragging(false)
    }
  }
  function nudge(event: KeyboardEvent) {
    if (!recipe) return
    const { x, y, side } = recipe.spot, step = event.shiftKey ? .05 : .01
    const moves: Record<string, Partial<Recipe['spot']>> = {
      ArrowLeft: { x: x - step }, ArrowRight: { x: x + step }, ArrowUp: { y: y - step }, ArrowDown: { y: y + step },
      '+': { side: side + step }, '-': { side: side - step },
    }
    if (!moves[event.key]) return
    event.preventDefault()
    move(moves[event.key])
  }

  async function otherPlace() {
    if (!recipe) return
    const good = await engine.places(recipe)
    const { x, y } = good[++place.current % good.length]
    move({ x, y })
  }
  async function save() {
    if (!recipe || !stage.current) return
    setBusy(true)
    try {
      const { png, pixels } = await engine.output(recipe, payload), canvas = stage.current
      const shown = await fingerprint(canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data)
      setMessage(shown === pixels ? 'Imagen creada. Es idéntica, píxel a píxel, a la vista previa.'
        : 'La imagen creada no coincide con la vista previa. Avisa antes de usarla.')
      onSave(png)
    } catch (reason) { fail(reason) }
    setBusy(false)
  }
  async function openQr(file: File | undefined) {
    if (!file) return
    try {
      const image = await createImageBitmap(file), canvas = new OffscreenCanvas(image.width, image.height), ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, image.width, image.height)
      ctx.drawImage(image, 0, 0)
      const content = readPayload(ctx.getImageData(0, 0, image.width, image.height))
      image.close()
      if (!content) throw new Error('No se encontró un QR en esa imagen. Prueba con otra más grande.')
      setPayload(content)
      if (recipe) await suggest(recipe, content)
    } catch (reason) { fail(reason) }
  }

  const spot = recipe?.spot, height = recipe?.height ?? 1080, least = smallestSide(payload.length)
  return <div className="lab">
    <div className="lab-stage">
      <div className="lab-photo" ref={box} style={{ aspectRatio: `${WIDTH} / ${height}` }} data-original={original}>
        <canvas ref={stage} width={WIDTH} height={height} role="img" aria-label="Vista previa de la imagen final" />
        {original && recipe && <Original engine={engine} recipe={recipe} />}
        {spot && <div className="lab-frame" role="application" tabIndex={0} data-active={dragging}
          aria-label="Código QR. Arrástralo para moverlo. Con el teclado, usa las flechas, más y menos."
          style={{ left: `${(spot.x - spot.side / 2) * 100}%`, top: `${(spot.y - spot.side / 2 * WIDTH / height) * 100}%`, width: `${spot.side * 100}%`, rotate: `${spot.angle}deg` }}
          onPointerDown={event => grab(event, false)} onKeyDown={nudge}>
          <span onPointerDown={event => grab(event, true)} aria-hidden="true" />
        </div>}
        {busy && <p className="lab-busy" role="status">Componiendo…</p>}
      </div>
      {result && <ul className="lab-summary" aria-label="Lectura">{result.readings.map(({ width, ok }) =>
        <li key={width} data-ok={ok}><strong>{ok ? 'Se lee' : 'No se lee'}</strong> a {width} px</li>)}</ul>}
      <div className="lab-actions">
        <button type="button" onClick={() => { seed.current++; if (recipe) void suggest(recipe) }}>Otra propuesta</button>
        <button type="button" onClick={() => void otherPlace()}>Cambiar de sitio</button>
        <button type="button" aria-pressed={original} onClick={() => setOriginal(value => !value)}>{original ? 'Ver con QR' : 'Ver sin QR'}</button>
      </div>
      <p className="lab-note">Arrastra el código para moverlo y tira de la esquina para cambiar su tamaño.</p>
      {error && <p className="lab-error" role="alert">{error}</p>}
    </div>

    <div className="lab-side">
      <section aria-label="Resultado de la lectura">
        <h2>Lectura</h2>
        <div className="lab-samples">{result?.readings.map(reading =>
          <Sample key={reading.width} reading={reading} source={stage.current} height={height} busy={busy || dragging} />)}</div>
        {result && <p className="lab-note">La foto cambia de media {number.format(result.report.change / 2.55)} % bajo el código. Compuesta en {number.format(result.ms / 1000)} s.</p>}
      </section>

      {recipe && <section aria-label="Ajustes" className="lab-settings">
        <h2>Diseño</h2>
        <Choice label="Camuflaje" options={LEVELS} value={recipe.level} onChange={level => change({ level })} />
        <Choice label="Estilo" options={STYLES} value={recipe.style} onChange={style => change({ style })} />
        <Slider label="Tamaño del código" value={recipe.spot.side} min={least} max={SIDE.max} step={.005} show={`${Math.round(recipe.spot.side * 100)} %`} onChange={side => move({ side })} />
        <Slider label="Giro" value={recipe.spot.angle} min={-15} max={15} step={.5} show={`${number.format(recipe.spot.angle)}°`} onChange={angle => move({ angle })} />
        <Slider label="Esquinas" value={recipe.round} min={0} max={.5} step={.05} show={recipe.round < .1 ? 'Rectas' : recipe.round > .4 ? 'Redondas' : 'Suaves'} onChange={round => change({ round })} />
        <Slider label="Acercar la foto" value={recipe.frame.zoom} min={1} max={1.6} step={.01} show={`${Math.round(recipe.frame.zoom * 100)} %`} onChange={zoom => frame({ zoom })} />
        <Slider label="Mover la foto a los lados" value={recipe.frame.x} min={-1} max={1} step={.02} show={`${Math.round(recipe.frame.x * 100)}`} onChange={x => frame({ x })} />
        <Slider label="Mover la foto arriba o abajo" value={recipe.frame.y} min={-1} max={1} step={.02} show={`${Math.round(recipe.frame.y * 100)}`} onChange={y => frame({ y })} />
        <fieldset className="lab-choice">
          <legend>Formato</legend>
          <div>{([[1080, 'Cuadrado'], [1920, 'Vertical']] as [Height, string][]).map(([value, name]) =>
            <button key={value} type="button" aria-pressed={recipe.height === value} onClick={() => void suggest({ ...recipe, height: value })}>{name}</button>)}</div>
        </fieldset>
        <button type="button" className="lab-save" onClick={() => void save()} disabled={busy}>Guardar PNG</button>
        {message && <p className="lab-note" role="status">{message}</p>}
      </section>}

      <section aria-label="Foto y QR">
        <h2>Foto y QR</h2>
        <div className="lab-photos">{photos.map(({ name, url, thumb = url }) =>
          <button key={url} type="button" aria-pressed={photo === url} aria-label={name} title={name} onClick={() => void choose(url)}><img src={thumb} alt="" loading="lazy" /></button>)}</div>
        <div className="lab-files">
          <label>Usar mi foto<input type="file" accept="image/*" onChange={event => { const file = event.target.files?.[0]; if (file) void choose(file) }} /></label>
          <label>Usar mi QR<input type="file" accept="image/*" onChange={event => void openQr(event.target.files?.[0])} /></label>
        </div>
        <p className="lab-note">Tu foto y tu QR se procesan en este dispositivo. No se envían a ningún sitio.</p>
      </section>
    </div>
  </div>
}

/** La misma foto con el mismo encuadre, para comparar. */
function Original({ engine, recipe }: { engine: Engine; recipe: Recipe }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let closed = false
    void engine.original(recipe).then(({ image }) => {
      if (!closed) canvas.current!.getContext('2d')!.drawImage(image, 0, 0)
      image.close()
    })
    return () => { closed = true }
  }, [engine, recipe])
  return <canvas ref={canvas} width={WIDTH} height={recipe.height} role="img" aria-label="Foto sin el código" />
}
