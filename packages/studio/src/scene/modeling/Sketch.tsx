import {cancelOnRightClick} from './modalInput'
import {snapTargets, snapGeometry} from './snap'
import React, {useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {useT} from '@dreamerbird/studio/i18n'
import {
  box,
  profile,
  reservedIds,
  validLength,
  validSize,
  type Point,
  type Solid,
} from './document'
import {
  Vector2,
  Vector3,
  type Matrix4,
  type Object3D,
  type PerspectiveCamera,
} from 'three'
import {
  groundProjection,
  pickPlane,
  workplane,
  groundPlacement,
  type PlacementOrigin,
  type GroundPoint,
} from './ground'
import {InvalidGeometry} from './kernel'

// Orthographic and viewport modes share the sketch editing tools. Only the confirmed solid
// enters the scene. Draft handles never participate in R3F picking or export.
export function Sketch({
  initial,
  camera,
  surfaces,
  canvas,
  submit,
  close,
}: {
  initial?: Solid
  surfaces?: () => ReadonlySet<Object3D>
  camera?: PerspectiveCamera | null
  canvas?: HTMLCanvasElement | null
  submit: (solid: Solid, origin?: PlacementOrigin) => Promise<boolean>
  close: () => void
}) {
  const t = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{
    index: number
    pointer: number
    before: Point[]
    history: Point[][]
  } | null>(null)
  const [rectangle, setRectangle] = useState(!initial)
  const [points, setPoints] = useState<Point[]>(() =>
    initial?.shape.kind === 'profile' ? initial.shape.points : [],
  )
  const reserved = React.useMemo(
    () => reservedIds(initial?.shape.effects ?? []),
    [initial],
  )
  const nextId = useRef(1)
  function point(x: number, z: number): Point {
    let id: string
    do {
      id = 'p' + nextId.current++
    } while (reserved.has(id) || points.some((p) => p.id === id))
    return {x, z, id}
  }
  const [height, setHeight] = useState(String(initial?.size.height ?? 3))
  const [selected, select] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [crossing, setCrossing] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [scale] = useState(() =>
    Math.min(
      60,
      ...points.map((p) => Math.min(280 / Math.abs(p.x), 160 / Math.abs(p.z))),
    ),
  )
  const [hover, setHover] = useState<{x: number; z: number}>()
  const [history, setHistory] = useState<Point[][]>([])
  const grid = scale * 0.25
  const [inScene, setInScene] = useState(false)
  const [mode, setMode] = useState('XZ')
  const [picked, setPicked] = useState<Matrix4>()
  const [offset, setOffset] = useState('0')
  const [normal, setNormal] = useState(['0', '1', '1'])
  const n =
    mode === 'XY'
      ? new Vector3(0, 0, 1)
      : mode === 'YZ'
        ? new Vector3(1, 0, 0)
        : mode === 'custom'
          ? new Vector3(...normal.map(Number))
          : new Vector3(0, 1, 0)
  const validPlane =
    (mode !== 'custom' || normal.every((v) => v.trim() !== '')) &&
    offset.trim() !== '' &&
    Number.isFinite(n.length()) &&
    n.length() > 1e-8 &&
    Number.isFinite(Number(offset)) &&
    Math.abs(Number(offset)) <= 10000
  const frame =
    mode === 'pick'
      ? picked
      : validPlane
        ? workplane(n.clone().normalize().multiplyScalar(Number(offset)), n)
        : undefined
  const [magnet, setMagnet] = useState(true)
  const [snapped, setSnapped] = useState<GroundPoint>()
  const targets = React.useMemo(
    () =>
      inScene && magnet && frame && surfaces
        ? snapTargets(frame, surfaces())
        : [],
    [inScene, magnet, mode, picked, offset, normal, surfaces],
  )
  const [bounds, setBounds] = useState<DOMRect>()
  useLayoutEffect(() => {
    if (!inScene || !canvas) return
    const resize = () => setBounds(canvas.getBoundingClientRect())
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    window.addEventListener('scroll', resize, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', resize, true)
    }
  }, [canvas, inScene])
  const projection =
    inScene && camera && bounds
      ? groundProjection(camera, bounds.width, bounds.height, frame)
      : null
  const project = (p: GroundPoint) =>
    projection
      ? projection.project(p)
      : {x: 300 + p.x * scale, y: 180 + p.z * scale}
  const x = (p: Point) => project(p).x
  const y = (p: Point) => project(p).y
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const change = (next: Point[], index: number | null = null) => {
    setHistory((old) => [...old.slice(-49), points])
    select(index)
    setPoints(next)
    setError('')
  }
  function undo() {
    if (!history.length) return
    setPoints(history[history.length - 1])
    setHistory(history.slice(0, -1))
    select(null)
    setError('')
  }
  function locate(e: React.PointerEvent) {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      svg.current!.getScreenCTM()!.inverse(),
    )
    const snap = (n: number) =>
      e.shiftKey ? Math.round(n * 100) / 100 : Math.round(n * 4) / 4
    if (projection) {
      const hit = projection.locate(p.x, p.y)
      const found =
        hit && !e.altKey && targets.length
          ? snapGeometry(targets, hit, projection.project)
          : undefined
      setSnapped(found)
      return found ?? (hit && {x: snap(hit.x), z: snap(hit.z)})
    }
    return {x: snap((p.x - 300) / scale), z: snap((p.y - 180) / scale)}
  }
  const draft =
    rectangle && points.length === 2
      ? {
          shape: box,
          size: {
            width: Math.abs(points[1].x - points[0].x),
            depth: Math.abs(points[1].z - points[0].z),
            height: Number(height),
          },
        }
      : !rectangle && points.length >= 3
        ? profile(points, Number(height))
        : null
  async function finish() {
    if (busy || !draft) return
    if (!validSize(draft.size) || !validLength(Number(height))) {
      setError(t('pg.modeling.invalid'))
      return
    }
    setCrossing([])
    setBusy(true)
    try {
      const placed = projection
        ? groundPlacement(
            points,
            draft,
            mode === 'XZ' && Number(offset) === 0 ? undefined : frame,
          )
        : {solid: draft, origin: undefined}
      if (initial && placed.solid.shape.kind === 'profile')
        placed.solid.shape = {
          ...initial.shape,
          ...placed.solid.shape,
        }
      if (await submit(placed.solid, placed.origin)) close()
      else setError(t('pg.modeling.invalid'))
    } catch (cause) {
      setCrossing(cause instanceof InvalidGeometry ? cause.crossing ?? [] : [])
      setError(
        t(
          cause instanceof InvalidGeometry
            ? 'pg.modeling.invalid'
            : 'pg.modeling.failed',
        ),
      )
    } finally {
      setBusy(false)
    }
  }
  const remove = () => {
    if (selected !== null) change(points.filter((_, i) => i !== selected))
  }
  const first = points[0],
    last = points[1] ?? hover
  const outline: GroundPoint[] =
    rectangle && first && last
      ? [first, {x: last.x, z: first.z}, last, {x: first.x, z: last.z}]
      : points
  const base = outline.map(project)
  const top =
    projection && validLength(Number(height))
      ? outline.map((p) => projection.project(p, Number(height)))
      : []
  const coords = (vertices: {x: number; y: number}[]) =>
    vertices.map((p) => p.x + ',' + p.y).join(' ')
  return createPortal(
    <dialog
      ref={dialog}
      className="cs-sketch"
      data-viewport={projection ? true : undefined}
      style={
        projection && bounds
          ? {
              left: bounds.left,
              top: bounds.top,
              width: bounds.width,
              height: bounds.height,
            }
          : undefined
      }
      aria-label={t('pg.modeling.draw')}
      onContextMenu={cancelOnRightClick}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (busy || e.target instanceof HTMLInputElement) return
        if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault()
          void finish()
        }
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault()
          remove()
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault()
          undo()
        }
      }}
    >
      <div className="cs-sketch-head">
        <header>
          <strong>{t('pg.modeling.draw')}</strong>
          <span>{inScene ? t('pg.modeling.plane') : 'XZ'} · 0.25 m</span>
          {camera && canvas && (
            <button
              className="cs-ui-button"
              disabled={busy || points.length > 0}
              onClick={() => {
                setInScene(!inScene)
                setHover(undefined)
                setHistory([])
              }}
            >
              {t(inScene ? 'pg.modeling.top' : 'pg.modeling.viewport')}
            </button>
          )}
          {!initial &&
            [true, false].map((rect) => (
              <button
                key={String(rect)}
                className="cs-ui-button"
                disabled={busy}
                aria-pressed={rectangle === rect}
                onClick={() => {
                  if (rectangle !== rect) {
                    setRectangle(rect)
                    setPoints([])
                    select(null)
                    setHistory([])
                    setError('')
                  }
                }}
              >
                {t(rect ? 'pg.modeling.rectangle' : 'pg.modeling.profile')}
              </button>
            ))}
        </header>
        {projection && (
          <div className="cs-plane">
            <button
              type="button"
              className="cs-ui-button"
              aria-pressed={magnet}
              onClick={() => {
                setMagnet(!magnet)
                setSnapped(undefined)
              }}
            >
              {t('pg.modeling.snap')}
            </button>
            <select
              className="cs-ui-input"
              disabled={busy || points.length > 0}
              aria-label={t('pg.modeling.plane')}
              value={mode}
              onChange={(e) => {
                setMode(e.target.value)
                setPicked(undefined)
                setHistory([])
                setHover(undefined)
                setError('')
              }}
            >
              {['XZ', 'XY', 'YZ'].map((a) => (
                <option key={a}>{a}</option>
              ))}
              <option value="custom">{t('pg.modeling.normal')}</option>
              <option value="pick">{t('pg.modeling.pickPlane')}</option>
            </select>
            {mode === 'custom' &&
              normal.map((v, i) => (
                <label key={i}>
                  {'XYZ'[i]}{' '}
                  <input
                    disabled={busy || points.length > 0}
                    type="number"
                    className="cs-ui-input"
                    step={0.1}
                    value={v}
                    onChange={(e) =>
                      setNormal(
                        normal.map((a, j) => (i === j ? e.target.value : a)),
                      )
                    }
                  />
                </label>
              ))}
            {mode !== 'pick' ? (
              <label>
                {t('pg.modeling.offset')}{' '}
                <input
                  className="cs-ui-input"
                  type="number"
                  step={0.1}
                  disabled={busy || points.length > 0}
                  value={offset}
                  onChange={(e) => setOffset(e.target.value)}
                />{' '}
                m
              </label>
            ) : picked ? (
              <button
                className="cs-ui-button"
                disabled={busy || points.length > 0}
                onClick={() => setPicked(undefined)}
              >
                {t('pg.modeling.pickPlane')}
              </button>
            ) : (
              <span>{t('pg.modeling.pickHint')}</span>
            )}
            {frame && projection.edgeOn && (
              <span role="alert">{t('pg.modeling.edgeOn')}</span>
            )}
            {mode !== 'pick' && !validPlane && (
              <span role="alert">{t('pg.modeling.normal')} ≠ (0, 0, 0)</span>
            )}
          </div>
        )}
        <div>
          {t(rectangle ? 'pg.modeling.rectHint' : 'pg.modeling.polyHint')}
        </div>
      </div>
      <svg
        ref={svg}
        style={{touchAction: 'none'}}
        viewBox={
          projection && bounds
            ? '0 0 ' + bounds.width + ' ' + bounds.height
            : '0 0 600 360'
        }
        tabIndex={0}
        role="application"
        aria-label={t('pg.modeling.draw')}
        onPointerDown={(e) => {
          if (busy || !e.isPrimary || e.button !== 0 || drag.current !== null)
            return
          svg.current!.focus()
          if (projection && !frame) {
            if (camera && surfaces && mode === 'pick') {
              const rect = e.currentTarget.getBoundingClientRect()
              const plane = pickPlane(
                camera,
                new Vector2(
                  (2 * (e.clientX - rect.left)) / rect.width - 1,
                  1 - (2 * (e.clientY - rect.top)) / rect.height,
                ),
                surfaces(),
              )
              setPicked(plane)
              if (plane) setHover({x: 0, z: 0})
            }
            return
          }
          const location = locate(e)
          if (!location) return
          const {x, z} = location
          const handle = (e.target as SVGElement).getAttribute('data-point')
          const edge = (e.target as SVGElement).getAttribute('data-edge')
          if (handle !== null) {
            const i = Number(handle)
            if (
              i === 0 &&
              !rectangle &&
              points.length >= 3 &&
              !initial &&
              selected !== 0
            ) {
              void finish()
              return
            }
            select(i)
            drag.current = {
              index: i,
              pointer: e.pointerId,
              before: points,
              history,
            }
            setHistory((old) => [...old.slice(-49), points])
            svg.current!.setPointerCapture(e.pointerId)
          } else if (edge !== null) {
            const i = Number(edge) + 1
            change([...points.slice(0, i), point(x, z), ...points.slice(i)], i)
            drag.current = {
              index: i,
              pointer: e.pointerId,
              before: points,
              history,
            }
            svg.current!.setPointerCapture(e.pointerId)
          } else if (!rectangle || points.length < 2) {
            change([...points, point(x, z)], points.length)
          } else select(null)
        }}
        onPointerMove={(e) => {
          if (
            !e.isPrimary ||
            (drag.current && drag.current.pointer !== e.pointerId) ||
            (projection && !frame)
          )
            return
          const p = locate(e)
          setHover(p)
          if (p && !busy && drag.current !== null) {
            const i = drag.current.index
            setPoints((old) => old.map((v, j) => (j === i ? {...v, ...p} : v)))
            setError('')
          }
        }}
        onLostPointerCapture={(e) => {
          const op = drag.current
          if (op && op.pointer === e.pointerId) {
            drag.current = null
            setPoints(op.before)
            setHistory(op.history)
            select(null)
          }
        }}
        onPointerUp={(e) => {
          if (drag.current?.pointer === e.pointerId) drag.current = null
        }}
        onPointerLeave={() => setHover(undefined)}
      >
        {projection && frame && mode !== 'XZ' && (
          <g
            pointerEvents="none"
            stroke="#9acdc9"
            strokeOpacity={0.22}
            strokeWidth={1}
          >
            {Array.from({length: 25}, (_, i) => (i - 12) * 0.25).flatMap(
              (value) =>
                [true, false].map((axis) => {
                  const at = (pos: number) =>
                    projection.project(
                      axis ? {x: pos, z: value} : {x: value, z: pos},
                    )
                  const a = at(-3),
                    b = at(3)
                  return a.visible && b.visible ? (
                    <line
                      key={String(axis) + value}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      strokeOpacity={value === 0 ? 0.75 : undefined}
                    />
                  ) : null
                }),
            )}
          </g>
        )}
        {!projection && (
          <>
            <defs>
              <pattern
                id="cs-grid"
                patternUnits="userSpaceOnUse"
                width={grid}
                height={grid}
                x="300"
                y="180"
              >
                <path
                  d={`M ${grid} 0 H 0 V ${grid}`}
                  fill="none"
                  stroke="currentColor"
                  opacity=".18"
                />
              </pattern>
            </defs>
            <rect width={600} height={360} fill="url(#cs-grid)" />
            <path d="M0 180 H600" stroke="#c57974" />
            <path d="M300 0 V360" stroke="#6d94dc" />
            <text x="580" y="174" fill="#c57974">
              X
            </text>
            <text x="306" y="350" fill="#6d94dc">
              Z
            </text>
          </>
        )}
        <g
          fill="var(--theatre-accent,#85dfc2)"
          stroke="var(--theatre-accent,#85dfc2)"
          strokeWidth={2}
          fillOpacity={0.18}
        >
          {top.length >= 3 && top.every((p) => p.visible) && (
            <g
              pointerEvents="none"
              strokeDasharray="5 4"
              opacity={0.8}
              strokeWidth={1.5}
            >
              <polygon points={coords(top)} />
              {base.map((p, i) => (
                <line key={i} x1={p.x} y1={p.y} x2={top[i].x} y2={top[i].y} />
              ))}
            </g>
          )}
          <polygon points={coords(base)} />
          {projection && hover && snapped && (
            <circle
              data-snap="geometry"
              pointerEvents="none"
              cx={project(snapped).x}
              cy={project(snapped).y}
              r={8}
              fill="none"
              stroke="#ffbc59"
            />
          )}
          {projection && hover && (
            <circle
              pointerEvents="none"
              cx={project(hover).x}
              cy={project(hover).y}
              r={4}
              fillOpacity={1}
            />
          )}
          {!rectangle &&
            points.length >= 3 &&
            points.map((a, i) => {
              const b = points[(i + 1) % points.length]
              return (
                <line
                  key={a.id}
                  data-edge={i}
                  x1={x(a)}
                  y1={y(a)}
                  x2={x(b)}
                  y2={y(b)}
                  strokeWidth={9}
                  data-crossing={
                    error && crossing.includes(i) ? true : undefined
                  }
                  stroke={
                    error && crossing.includes(i) ? '#ff655d' : 'transparent'
                  }
                  style={{cursor: 'copy'}}
                />
              )
            })}
          {points.map((p, i) => (
            <circle
              key={p.id}
              data-point={i}
              cx={x(p)}
              cy={y(p)}
              r={6}
              style={{cursor: 'grab'}}
              fillOpacity={1}
              fill={selected === i ? '#ffb559' : '#233435'}
            />
          ))}
        </g>
      </svg>
      <div className="cs-sketch-base">
        <div className="cs-sketch-tools">
          <button
            className="cs-ui-button"
            disabled={busy || !history.length}
            onClick={undo}
          >
            {t('pg.modeling.undo')}
          </button>
          <button
            className="cs-ui-button"
            disabled={busy || selected === null}
            onClick={remove}
          >
            {t('pg.modeling.remove')}
          </button>
          <span>{hover ? `X ${hover.x} · Z ${hover.z} m` : ''}</span>
          <label>
            {t('pg.modeling.height')}{' '}
            <input
              className="cs-ui-input"
              disabled={busy}
              type="number"
              step="0.05"
              min="0.001"
              max="10000"
              value={height}
              onChange={(e) => setHeight(e.target.value)}
            />{' '}
            m
          </label>
        </div>
        {error && (
          <div role="alert">
            {error} {crossing.map((i) => '#' + (i + 1)).join(' × ')}
          </div>
        )}
        <footer>
          <span>
            {draft &&
              [draft.size.width, draft.size.height, draft.size.depth]
                .map((v) => Number(v.toFixed(3)))
                .join(' × ') + ' m'}
          </span>
          <button className="cs-ui-button" disabled={busy} onClick={close}>
            {t('pg.modeling.cancel')}
          </button>
          <button
            className="cs-ui-button"
            data-primary
            disabled={busy || !draft}
            onClick={() => void finish()}
          >
            {t('pg.modeling.extrude')}
          </button>
        </footer>
      </div>
    </dialog>,
    document.body,
  )
}
