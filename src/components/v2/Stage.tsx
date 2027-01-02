import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { Engine } from '../../lib/v2/client'
import { WIDTH, type Recipe } from '../../lib/v2/recipe'
import { arranged, type Composer } from './useComposer'

/** La misma portada con el mismo encuadre y sin el código, para comparar. */
function Original({ engine, recipe }: { engine: Engine; recipe: Recipe }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let closed = false
    void engine.original(recipe).then(({ image }) => {
      if (!closed) canvas.current!.getContext('2d')!.drawImage(image, 0, 0)
      image.close()
    }).catch(() => {})
    return () => { closed = true }
  }, [engine, recipe])
  return <canvas ref={canvas} width={WIDTH} height={recipe.height} role="img" aria-label="Portada sin el código" />
}

/**
 * La imagen final, tal como se guardará, y el marco para mover el código. En pantallas táctiles el marco
 * solo responde después de tocarlo: así se puede bajar por la página sin mover el código sin querer.
 */
export function Stage({ composer, original, children }: { composer: Composer; original: boolean; children?: ReactNode }) {
  const { stage, engine, plan, content, shown, busy, dragging, setDragging, adjust } = composer
  const box = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), [selected, setSelected] = useState(false)
  const recipe = arranged(plan) ? plan : undefined, { height } = plan, spot = content && recipe?.spot

  useEffect(() => {
    if (!selected) return
    const leave = ({ target }: globalThis.PointerEvent) => { if (!frame.current?.contains(target as Node)) setSelected(false) }
    document.addEventListener('pointerdown', leave)
    return () => document.removeEventListener('pointerdown', leave)
  }, [selected])

  function grab(event: PointerEvent<HTMLElement>, resize: boolean) {
    if (!spot || (event.pointerType === 'touch' && !selected)) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const target = event.currentTarget, area = box.current!.getBoundingClientRect(), { x, y, side } = spot
    const { clientX: startX, clientY: startY } = event
    const reach = (at: { clientX: number; clientY: number }) => Math.hypot(at.clientX - area.left - x * area.width, at.clientY - area.top - y * area.height)
    const start = reach(event)
    setSelected(true)
    setDragging(true)
    target.onpointermove = moved => adjust({ spot: resize ? { side: side * reach(moved) / start }
      : { x: x + (moved.clientX - startX) / area.width, y: y + (moved.clientY - startY) / area.height } })
    target.onpointerup = target.onpointercancel = () => {
      target.onpointermove = target.onpointerup = target.onpointercancel = null
      setDragging(false)
    }
  }
  function nudge(event: KeyboardEvent) {
    if (!spot) return
    const { x, y, side } = spot, step = event.shiftKey ? .05 : .01
    const moves: Record<string, Partial<typeof spot>> = {
      ArrowLeft: { x: x - step }, ArrowRight: { x: x + step }, ArrowUp: { y: y - step }, ArrowDown: { y: y + step },
      '+': { side: side + step }, '-': { side: side - step },
    }
    if (!moves[event.key]) return
    event.preventDefault()
    adjust({ spot: moves[event.key] })
  }

  return <div className="v2-photo" ref={box} style={{ '--ratio': WIDTH / height } as React.CSSProperties} data-original={original} aria-busy={busy}>
    <canvas ref={stage} width={WIDTH} height={height} role="img" aria-label={content ? 'Vista previa de la imagen final' : 'Portada elegida'} />
    {original && recipe && engine && <Original engine={engine} recipe={recipe} />}
    {spot && !original && <div ref={frame} className="v2-frame" role="application" tabIndex={0} data-selected={selected} data-active={dragging}
      aria-label="Código QR. Arrástralo para moverlo. Con el teclado, usa las flechas, más y menos."
      style={{ left: `${(spot.x - spot.side / 2) * 100}%`, top: `${(spot.y - spot.side / 2 * WIDTH / height) * 100}%`, width: `${spot.side * 100}%`, rotate: `${spot.angle}deg` }}
      onPointerDown={event => grab(event, false)} onClick={() => setSelected(true)} onKeyDown={nudge}>
      <span onPointerDown={event => grab(event, true)} aria-hidden="true" />
    </div>}
    {children}
    {busy && shown && <p className="v2-busy" role="status"><LoaderCircle className="motion-safe:animate-spin" size={14} aria-hidden="true" />Componiendo…</p>}
  </div>
}
