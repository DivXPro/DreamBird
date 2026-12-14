import React, {useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {useT} from '@dreamerbird/studio/i18n'
import {
  box,
  profile,
  validLength,
  validSize,
  type Point,
  type Solid,
} from './document'
import {InvalidGeometry} from './kernel'

// The grid is a local orthographic XZ work plane. Only the confirmed solid
// enters the scene. Draft handles never participate in R3F picking or export.
export function Sketch({
  initial,
  submit,
  close,
}: {
  initial?: Solid
  submit: (solid: Solid) => Promise<boolean>
  close: () => void
}) {
  const t = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<number | null>(null)
  const [rectangle, setRectangle] = useState(!initial)
  const [points, setPoints] = useState<Point[]>(() =>
    initial?.shape.kind === 'profile' ? initial.shape.points : [],
  )
  const nextId = useRef(1)
  function point(x: number, z: number): Point {
    let id: string
    do {
      id = 'p' + nextId.current++
    } while (points.some((p) => p.id === id))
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
  const x = (p: Point) => 300 + p.x * scale
  const y = (p: Point) => 180 + p.z * scale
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
      if (await submit(draft)) close()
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
  const coords = points.map((p) => x(p) + ',' + y(p)).join(' ')
  return createPortal(
    <dialog
      ref={dialog}
      className="cs-sketch"
      aria-label={t('pg.modeling.draw')}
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
      <header>
        <strong>{t('pg.modeling.draw')}</strong>
        <span>XZ · 0.25 m</span>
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
      <div>
        {t(rectangle ? 'pg.modeling.rectHint' : 'pg.modeling.polyHint')}
      </div>
      <svg
        ref={svg}
        viewBox="0 0 600 360"
        tabIndex={0}
        role="application"
        aria-label={t('pg.modeling.draw')}
        onPointerDown={(e) => {
          if (busy || e.button !== 0) return
          svg.current!.focus()
          const {x, z} = locate(e)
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
            drag.current = i
            setHistory((old) => [...old.slice(-49), points])
            svg.current!.setPointerCapture(e.pointerId)
          } else if (edge !== null) {
            const i = Number(edge) + 1
            change([...points.slice(0, i), point(x, z), ...points.slice(i)], i)
            drag.current = i
            svg.current!.setPointerCapture(e.pointerId)
          } else if (!rectangle || points.length < 2) {
            change([...points, point(x, z)], points.length)
          } else select(null)
        }}
        onPointerMove={(e) => {
          const p = locate(e)
          setHover(p)
          if (!busy && drag.current !== null) {
            const i = drag.current
            setPoints((old) => old.map((v, j) => (j === i ? {...v, ...p} : v)))
            setError('')
          }
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onPointerUp={() => {
          drag.current = null
        }}
        onPointerLeave={() => setHover(undefined)}
      >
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
        <g
          fill="var(--theatre-accent,#85dfc2)"
          stroke="var(--theatre-accent,#85dfc2)"
          strokeWidth={2}
          fillOpacity={0.18}
        >
          {rectangle ? (
            first &&
            last && (
              <rect
                x={Math.min(x(first), 300 + last.x * scale)}
                y={Math.min(y(first), 180 + last.z * scale)}
                width={Math.abs(first.x - last.x) * scale}
                height={Math.abs(first.z - last.z) * scale}
              />
            )
          ) : (
            <polygon points={coords} />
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
    </dialog>,
    document.body,
  )
}
