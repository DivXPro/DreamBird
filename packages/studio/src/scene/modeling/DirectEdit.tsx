import type {operands} from './topology'
import React, {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {createPortal} from 'react-dom'
import {localProjection} from './ground'
import {Vector2, Vector3, type Camera, type Mesh} from 'three'
import {useT} from '@dreamerbird/studio/i18n'
import type {SolidController} from './commands'
import {PatternOverlay} from './PatternOverlay'
import {movePattern, patternGuides, patternStep} from './patternHandles'
import {fits, type Axis, type Solid} from './document'
import {moveOpening, pushFace, type Handle, type FacePick} from './operations'

export type Viewport = {
  operands: (includePending?: boolean) => ReturnType<typeof operands>
  canvas: HTMLCanvasElement
  mesh: Mesh
  camera: () => Camera
}
export type EditTarget = {face: FacePick} | {id: string} | {modifier: string}

type Gesture = {
  id: number
  solve: (p: Vector2, precise: boolean) => Solid | undefined
}

export function DirectEdit({
  viewport,
  controller,
  target,
  close,
}: {
  viewport: Viewport
  controller: SolidController
  target: EditTarget
  close: () => void
}) {
  const t = useT()
  const {canvas, mesh} = viewport
  const dialog = useRef<HTMLDialogElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const [start] = useState(() => ({
    solid: controller.read(),
    revision: controller.revision(),
    matrix: mesh.matrixWorld.clone(),
  }))
  const [rect, setRect] = useState(() => canvas.getBoundingClientRect())
  const [distance, setDistance] = useState('0')
  const [error, setError] = useState(false)
  const state = useSyncExternalStore(controller.subscribe, controller.read)
  const {size, shape} = start.solid
  const modifier =
    'modifier' in target ? patternStep(start.solid, target.modifier) : undefined
  const [axis, setAxis] = useState<Axis>(modifier?.kind === 'loft' ? 'Y' : 'X')
  const [index, setIndex] = useState(0)
  const currentStep = modifier && patternStep(state, modifier.id)
  const model = currentStep && patternGuides(state, currentStep, axis)
  const active = model?.handles[index]
  const face = 'face' in target ? target.face : undefined
  const cut =
    'id' in target && shape.kind === 'box'
      ? shape.openings?.find((c) => c.id === target.id)
      : undefined
  const current =
    state.shape.kind === 'box'
      ? state.shape.openings?.find((c) => c.id === cut?.id)
      : undefined
  const busy = state.status === 'saving'
  const projection = localProjection(viewport.camera(), start.matrix, rect)
  const z = ((projection.eye.z >= 0 ? 1 : -1) * size.depth) / 2
  const project = (x: number, y: number) =>
    projection.project(new Vector3(x, y, z))
  function cancel() {
    gesture.current = null
    controller.cancel()
  }
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    function resize() {
      if (gesture.current) cancel()
      setRect(canvas.getBoundingClientRect())
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    window.addEventListener('blur', cancel)
    window.addEventListener('scroll', resize, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', resize, true)
      window.removeEventListener('blur', cancel)
      el.close()
      if (gesture.current) cancel()
    }
  }, [canvas, controller])
  useLayoutEffect(() => {
    if (
      state.status === 'loading' ||
      state.status === 'failed' ||
      controller.revision() !== start.revision
    )
      close()
  }, [state.status, controller, start.revision, close])
  async function update(solid: Solid | undefined, exact: boolean) {
    if (!solid) {
      controller.cancel()
      setError(true)
      return
    }
    setError(false)
    try {
      const ok = await controller.change(solid, exact, start.revision)
      if (exact) {
        if (ok) close()
        else setError(true)
      }
    } catch {
      setError(true)
    }
  }
  function cursor(e: React.PointerEvent) {
    return new Vector2(e.clientX - rect.left, e.clientY - rect.top)
  }
  function beginModifier(e: React.PointerEvent<SVGElement>, i: number) {
    if (!modifier || !e.isPrimary || e.button !== 0 || busy || gesture.current)
      return
    e.preventDefault()
    const handle = patternGuides(start.solid, modifier, axis).handles[i]
    if (!handle) return
    setIndex(i)
    const origin = cursor(e)
    const drag = projection.axisDrag(handle.point, handle.direction)
    e.currentTarget.ownerSVGElement!.setPointerCapture(e.pointerId)
    gesture.current = {
      id: e.pointerId,
      solve(p, precise) {
        return movePattern(
          start.solid,
          handle,
          drag.distance(p.sub(origin)),
          precise,
        )
      },
    }
  }
  function begin(e: React.PointerEvent<SVGElement>, handle: Handle | 'push') {
    if (!e.isPrimary || e.button !== 0 || busy || gesture.current) return
    e.preventDefault()
    const origin = cursor(e)
    const hit = projection.intersect(origin, z)
    const axis = face
      ? projection
          .project(
            new Vector3(...face.point).addScaledVector(
              new Vector3(...face.normal),
              0.1,
            ),
          )
          .sub(projection.project(new Vector3(...face.point)))
          .multiplyScalar(10)
      : undefined
    // Nearly end-on faces have no usable screen projection. Drag up to extend.
    if (axis && axis.length() < 35) axis.set(0, -100)
    if (!face && !hit) return
    e.currentTarget.ownerSVGElement!.setPointerCapture(e.pointerId)
    gesture.current = {
      id: e.pointerId,
      solve(p, precise) {
        const snap = (n: number) =>
          Math.round(n * (precise ? 100 : 10)) / (precise ? 100 : 10)
        if (face && axis) {
          const amount = snap(p.sub(origin).dot(axis) / axis.lengthSq())
          setDistance(String(amount))
          return pushFace(start.solid, face, amount)
        }
        const pos = projection.intersect(p, z)
        if (!cut || !hit || !pos || shape.kind !== 'box' || handle === 'push')
          return
        const next = moveOpening(
          cut,
          handle,
          snap(pos.x - hit.x),
          snap(pos.y - hit.y),
        )
        const openings = shape.openings!.map((c) =>
          c.id === cut.id ? next : c,
        )
        if (!fits(size, openings)) return
        return {size, shape: {...shape, openings}}
      },
    }
  }
  function move(e: React.PointerEvent, exact = false) {
    const drag = gesture.current
    if (!drag || drag.id !== e.pointerId) return
    if (exact) gesture.current = null
    const solid = drag.solve(cursor(e), e.shiftKey)
    // A click can select an overlapping point without ending the tool.
    if (modifier && solid === start.solid) {
      controller.cancel()
      setError(false)
      return
    }
    void update(solid, exact)
  }
  function apply() {
    if (!face || busy) return
    const amount = Number(distance)
    void update(
      Number.isFinite(amount) && distance.trim()
        ? pushFace(start.solid, face, amount)
        : undefined,
      true,
    )
  }
  const label = modifier
    ? t('pg.modeling.' + modifier.kind) + ' #' + modifier.id.slice(2)
    : t(face ? 'pg.modeling.push' : 'pg.modeling.dragOpening')
  const pin = face ? projection.project(new Vector3(...face.point)) : undefined
  const tip =
    face && pin
      ? projection
          .project(
            new Vector3(...face.point).addScaledVector(
              new Vector3(...face.normal),
              0.1,
            ),
          )
          .sub(pin)
      : undefined
  if (tip && pin) {
    if (tip.length() < 3.5) tip.set(0, -1)
    tip.setLength(52).add(pin)
  }
  const corners = current
    ? [-1, 1, 1, -1].map((s, i) =>
        project(
          current.centerX + (s * current.width) / 2,
          current.bottom + (i >= 2 ? current.height : 0),
        ),
      )
    : []
  const right =
    current &&
    project(
      current.centerX + current.width / 2,
      current.bottom + current.height / 2,
    )
  const top =
    current && project(current.centerX, current.bottom + current.height)
  return createPortal(
    <dialog
      ref={dialog}
      className="cs-sketch cs-direct"
      data-viewport
      aria-label={label}
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) apply()
      }}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) {
          cancel()
          close()
        }
      }}
    >
      <svg
        onPointerMove={(e) => move(e)}
        onPointerUp={(e) => move(e, true)}
        onPointerCancel={cancel}
        onLostPointerCapture={() => {
          if (gesture.current) cancel()
        }}
      >
        <g
          fill="var(--theatre-accent,#85dfc2)"
          stroke="var(--theatre-accent,#85dfc2)"
          strokeWidth={2}
        >
          {model && (
            <PatternOverlay
              projection={projection}
              model={model}
              index={index}
              begin={beginModifier}
              rect={rect}
              mirror={modifier?.kind === 'mirror'}
            />
          )}
          {pin && tip && (
            <g
              data-tool="push"
              cursor="grab"
              onPointerDown={(e) => begin(e, 'push')}
            >
              <line
                x1={pin.x}
                y1={pin.y}
                x2={tip.x}
                y2={tip.y}
                strokeWidth={4}
              />
              <circle cx={pin.x} cy={pin.y} r={8} />
              <circle cx={tip.x} cy={tip.y} r={11} fill="#273539" />
            </g>
          )}
          {right && top && (
            <>
              <polygon
                data-tool="move"
                points={corners.map((p) => p.toArray().join(',')).join(' ')}
                fillOpacity={0.23}
                cursor="move"
                onPointerDown={(e) => begin(e, 'move')}
              />
              <circle
                data-tool="width"
                cx={right.x}
                cy={right.y}
                r={9}
                cursor="ew-resize"
                onPointerDown={(e) => begin(e, 'width')}
              />
              <circle
                data-tool="height"
                cx={top.x}
                cy={top.y}
                r={9}
                cursor="ns-resize"
                onPointerDown={(e) => begin(e, 'height')}
              />
            </>
          )}
        </g>
      </svg>
      <div className="cs-sketch-head">
        <header>
          <strong>{label}</strong>
          <span>
            {modifier
              ? t('pg.modeling.modifierHint')
              : face
                ? t('pg.modeling.pushHint')
                : t('pg.modeling.dragHint')}
          </span>
          <button
            className="cs-ui-button"
            disabled={busy}
            onClick={() => {
              cancel()
              close()
            }}
          >
            {t('pg.modeling.cancel')}
          </button>
        </header>
        <div className="cs-sketch-tools">
          {modifier && model && active ? (
            <>
              {(modifier.kind === 'loft' ||
                modifier.kind === 'sweep' ||
                modifier.kind === 'bezierSweep' ||
                modifier.kind === 'arcSweep' ||
                modifier.kind === 'nurbsSweep' ||
                modifier.kind === 'compositeSweep') && (
                <>
                  <select
                    className="cs-ui-input"
                    aria-label={t(
                      modifier.kind === 'loft'
                        ? 'pg.modeling.section'
                        : 'pg.modeling.pathPoints',
                    )}
                    value={index}
                    onChange={(e) => setIndex(Number(e.target.value))}
                    disabled={busy}
                  >
                    {model.handles.map((_, i) => (
                      <option key={i} value={i}>
                        #{i + 1}
                      </option>
                    ))}
                  </select>
                  {(['X', 'Y', 'Z'] as const).map((a) => (
                    <button
                      type="button"
                      className="cs-ui-button"
                      key={a}
                      aria-pressed={axis === a}
                      disabled={busy}
                      onClick={() => setAxis(a)}
                    >
                      {a}
                    </button>
                  ))}
                </>
              )}
              <span data-control-value>
                {modifier.kind === 'mirror'
                  ? t('pg.modeling.offset')
                  : modifier.kind === 'linearArray'
                    ? t('pg.modeling.interval')
                    : modifier.kind === 'radialArray' ||
                        modifier.kind === 'revolve'
                      ? t('pg.modeling.radius')
                      : axis}{' '}
                {Number(active.value.toFixed(4))} m
              </span>
            </>
          ) : face ? (
            <>
              <input
                className="cs-ui-input"
                aria-label={label}
                name="pushDistance"
                type="number"
                step="0.1"
                value={distance}
                disabled={busy}
                onChange={(e) => setDistance(e.target.value)}
              />
              m
              <button
                className="cs-ui-button"
                data-primary
                disabled={busy}
                onClick={apply}
              >
                {t('pg.modeling.apply')}
              </button>
            </>
          ) : (
            current && (
              <span>
                {[current.width, current.height]
                  .map((v) => Number(v.toFixed(3)))
                  .join(' × ')}{' '}
                m · X {Number(current.centerX.toFixed(3))} · Y{' '}
                {Number(current.bottom.toFixed(3))}
              </span>
            )
          )}
          {(error || state.invalid) && (
            <div role="alert">
              {state.failedStep &&
                t('pg.modeling.failedStep') +
                  ' #' +
                  state.failedStep.slice(2) +
                  ' · '}
              {t(
                state.invalidEffect
                  ? 'pg.modeling.rejected'
                  : 'pg.modeling.invalid',
              )}
            </div>
          )}
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
