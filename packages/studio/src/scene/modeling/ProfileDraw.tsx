import {cancelOnRightClick} from './modalInput'
import React, {useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {Vector2, Vector3} from 'three'
import {useT} from '@dreamerbird/studio/i18n'
import type {SolidController} from './commands'
import type {Viewport} from './DirectEdit'
import {uniformKnots} from './document'
import {localProjection} from './ground'
import {patternGuides, patternStep} from './patternHandles'
import {
  drawHit,
  drawSolid,
  drawTools,
  splicePath,
  startDrawing,
  type DrawDraft,
  type DrawTool,
  type Normal,
} from './profileDrawModel'
import {useToolPreview} from './useToolPreview'

const axes = ['x', 'y', 'z'] as const
const planes = {x: 'YZ', y: 'XZ', z: 'XY'}
const isCurve = (tool: DrawTool) =>
  tool === 'bezierSweep' || tool === 'nurbsSweep'
const activeSection = (d: DrawDraft) =>
  d.tool === 'loft' ? 1 : d.tool === 'extrude2d' ? 0 : -1

export function ProfileDraw({
  viewport,
  controller,
  editId,
  initialTool,
  close,
}: {
  viewport: Viewport
  controller: SolidController
  editId?: string
  initialTool?: DrawTool
  close: () => void
}) {
  const t = useT()
  const label = (key: string) => t('pg.modeling.' + key)
  const {initial, preview, commit, cancel, status} = useToolPreview(
    controller,
    close,
  )
  const {canvas, mesh} = viewport
  const dialog = useRef<HTMLDialogElement>(null)
  const [matrix] = useState(() => mesh.matrixWorld.clone())
  const [rect, setRect] = useState(() => canvas.getBoundingClientRect())
  const [draft, setDraft] = useState(() =>
    startDrawing(initial, initialTool, editId),
  )
  const drafts = useRef<Partial<Record<DrawTool, DrawDraft>>>({})
  const [section, setSection] = useState(() => activeSection(draft))
  const [index, select] = useState(0)
  const [normal, setNormal] = useState<Normal>('z')
  const [offset, setOffset] = useState(0)
  const [miss, setMiss] = useState(false)
  const drag = useRef<{
    id: number
    index: number
    start: Vector3
    point: Vector3
  } | null>(null)
  const {tool, sections, path} = draft
  const curve = isCurve(tool)
  const drawingPath = section === -1
  const loop = sections[section]
  const points = drawingPath ? path : loop.points
  const point = points[index]
  const axis = drawingPath ? normal : 'y'
  const busy = status === 'saving'
  const closed = !drawingPath || draft.closed
  const required = !drawingPath
    ? 3
    : tool === 'bezierSweep'
      ? 4
      : tool === 'nurbsSweep'
        ? draft.degree + 1
        : closed
          ? 3
          : 2
  const limit = tool === 'bezierSweep' ? 4 : tool === 'nurbsSweep' ? 32 : 128
  const projection = localProjection(viewport.camera(), matrix, rect)
  const project = projection.project
  const pathString = (points: Vector3[]) =>
    points
      .map(project)
      .filter((v) => Number.isFinite(v.x + v.y))
      .map((v) => v.toArray().join(','))
      .join(' ')
  const candidate = curve ? drawSolid(initial, draft) : undefined
  const step =
    candidate &&
    patternStep(candidate, draft.id ?? candidate.shape.effects!.slice(-1)[0].id)
  const guide =
    step && candidate && patternGuides(candidate, step, 'X').guides[0]
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    const resize = () => {
      drag.current = null
      setRect(canvas.getBoundingClientRect())
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    window.addEventListener('scroll', resize, true)
    return () => {
      window.removeEventListener('scroll', resize, true)
      observer.disconnect()
      el.close()
    }
  }, [canvas])

  function update(next: DrawDraft) {
    setDraft(next)
    setMiss(false)
    preview(drawSolid(initial, next))
  }
  function choose(i: number) {
    setSection(i)
    select(0)
    setMiss(false)
  }
  function setPoints(next: Vector3[]) {
    if (drawingPath) update({...draft, path: next})
    else
      update({
        ...draft,
        sections: sections.map((s, i) =>
          i === section ? {...s, points: next} : s,
        ),
      })
  }
  function move(i: number, p: Vector3) {
    setPoints(points.map((v, j) => (i === j ? p : v)))
  }
  function insert(p: Vector3, i = points.length) {
    if (points.length >= limit || busy) return
    select(i)
    if (drawingPath) update(splicePath(draft, i, 0, p))
    else setPoints([...points.slice(0, i), p, ...points.slice(i)])
  }
  function remove(i: number, count = 1) {
    select(Math.max(0, i - 1))
    if (drawingPath) update(splicePath(draft, i, count))
    else setPoints(points.filter((_, j) => j < i || j >= i + count))
  }
  function addSection() {
    const y =
      tool === 'loft'
        ? Math.max(...sections.map((s) => s.y)) + initial.size.height
        : 0
    choose(sections.length)
    update({...draft, sections: [...sections, {y, points: []}]})
  }
  function hit(e: React.PointerEvent, height: number) {
    const p = drawHit(
      viewport.camera(),
      matrix,
      rect,
      new Vector2(e.clientX - rect.left, e.clientY - rect.top),
      axis,
      height,
    )
    setMiss(!p)
    return p
  }
  function snap(p: Vector3, fine: boolean) {
    for (const a of axes)
      if (a !== axis) p[a] = Number(p[a].toFixed(fine ? 3 : 2))
    return p
  }
  function down(e: React.PointerEvent<SVGSVGElement>) {
    if (busy || drag.current || !e.isPrimary || e.button !== 0) return
    e.preventDefault()
    const {drawPoint, edge} = (e.target as SVGElement).dataset
    if (drawPoint !== undefined) {
      const i = Number(drawPoint)
      select(i)
      if (curve && i === 0) return
      const p = points[i]
      const start = hit(e, p[axis])
      if (!start) return
      drag.current = {id: e.pointerId, index: i, start, point: p}
      e.currentTarget.setPointerCapture(e.pointerId)
    } else if (edge !== undefined) {
      const i = Number(edge)
      insert(
        points[i].clone().lerp(points[(i + 1) % points.length], 0.5),
        i + 1,
      )
    } else {
      const p = hit(e, drawingPath ? offset : loop.y)
      if (p) insert(snap(p, e.shiftKey))
    }
  }
  function pointerMove(e: React.PointerEvent) {
    const g = drag.current
    if (!g || g.id !== e.pointerId || busy) return
    const p = hit(e, g.point[axis])
    if (p) move(g.index, snap(p.sub(g.start).add(g.point), e.shiftKey))
  }

  const input = (
    name: string,
    title: string,
    value: number,
    change: (v: number) => void,
    step = 0.1,
    disabled = false,
  ) => (
    <label style={{display: 'flex', alignItems: 'center', gap: 4}}>
      {title}
      <input
        name={name}
        type="number"
        className="cs-ui-input"
        style={{width: 65}}
        step={step}
        disabled={busy || disabled}
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  )
  const sectionName = (i: number) =>
    tool === 'loft'
      ? label('section') + ' #' + (i + 1)
      : i === 0
        ? label('recipeField.profile')
        : label('recipeField.holes') + ' #' + i
  const activeColor = 'var(--theatre-accent,#85dfc2)'
  const incomplete =
    (curve
      ? path.length < (tool === 'bezierSweep' ? 4 : draft.degree + 1)
      : sections.some((s) => s.points.length < 3)) ||
    (tool === 'sweep' && path.length < (draft.closed ? 3 : 2))
  return createPortal(
    <dialog
      ref={dialog}
      data-profile-draw
      data-viewport
      className="cs-sketch"
      aria-label={label('viewport')}
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }}
      onContextMenu={cancelOnRightClick}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) cancel()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (
          e.key === 'Enter' &&
          e.target instanceof HTMLInputElement &&
          status === 'ready'
        )
          commit()
        if (
          e.key === 'Delete' &&
          !(e.target instanceof HTMLInputElement) &&
          point &&
          !busy &&
          !(curve && index === 0)
        )
          remove(index)
      }}
    >
      <svg
        onPointerDown={down}
        onPointerMove={pointerMove}
        onPointerUp={() => {
          drag.current = null
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={() => {
          drag.current = null
        }}
      >
        <g strokeWidth={2} stroke={activeColor} fill="none">
          {!curve &&
            sections.map(
              (s, i) =>
                i !== section &&
                s.points.length > 1 && (
                  <polygon
                    key={i}
                    points={pathString(s.points)}
                    strokeDasharray="5 4"
                    opacity={0.72}
                    pointerEvents="none"
                  />
                ),
            )}
          {!drawingPath && tool === 'sweep' && (
            <polyline points={pathString(path)} strokeDasharray="5 4" />
          )}
          {guide && (
            <polyline
              points={pathString(guide)}
              stroke="#ffbc72"
              strokeWidth={3}
            />
          )}
          <polyline
            strokeDasharray={curve ? '5 4' : undefined}
            points={pathString(
              closed && points.length > 2 ? [...points, points[0]] : points,
            )}
          />
          {points.length < limit &&
            points.map((p, i) => {
              if (i === points.length - 1 && (!closed || points.length < 3))
                return
              const a = project(p),
                b = project(points[(i + 1) % points.length])
              if (!Number.isFinite(a.x + a.y + b.x + b.y)) return
              // Give even a perfectly horizontal or vertical edge a real
              // screen-space hit area, independent of its visible stroke.
              const delta = b.sub(a)
              return (
                <rect
                  key={i}
                  data-edge={i}
                  transform={`translate(${a.x} ${a.y}) rotate(${
                    (delta.angle() * 180) / Math.PI
                  })`}
                  y={-6}
                  width={delta.length()}
                  height={12}
                  stroke="none"
                  fill="transparent"
                  cursor="copy"
                />
              )
            })}
          {points.map((p, i) => {
            const v = project(p)
            if (!Number.isFinite(v.x + v.y)) return
            return (
              <circle
                key={i}
                data-draw-point={i}
                cx={v.x}
                cy={v.y}
                r={i === index ? 8 : 6}
                fill={i === index ? activeColor : '#203133'}
                cursor={curve && i === 0 ? 'default' : 'grab'}
              />
            )
          })}
        </g>
      </svg>
      <div
        className="cs-sketch-head"
        style={{width: 'min(800px,96%)', maxHeight: '38%', overflow: 'auto'}}
      >
        <header>
          <strong>{label('viewport')}</strong>
          <select
            className="cs-ui-input"
            name="drawTool"
            aria-label={label('generator')}
            disabled={busy}
            value={tool}
            onChange={(e) => {
              drafts.current[tool] = draft
              const selected = e.target.value as DrawTool
              const next =
                drafts.current[selected] ??
                startDrawing(initial, selected, editId)
              choose(activeSection(next))
              update(next)
            }}
          >
            {drawTools.map((key) => (
              <option key={key} value={key}>
                {label(key === 'extrude2d' ? 'extrude' : key)}
              </option>
            ))}
          </select>
          <span aria-live="polite">
            {status === 'pending' || busy
              ? label('evaluating')
              : points.length < required
                ? label('addPoint') + ' · ' + points.length + ' / ' + required
                : ''}
          </span>
          <button className="cs-ui-button" disabled={busy} onClick={cancel}>
            {label('cancel')}
          </button>
          <button
            className="cs-ui-button"
            data-primary
            disabled={status !== 'ready'}
            onClick={commit}
          >
            {label('apply')}
          </button>
        </header>
        <div className="cs-sketch-tools">
          {!curve && (
            <select
              className="cs-ui-input"
              name="drawSection"
              aria-label={label('section')}
              disabled={busy}
              value={section}
              onChange={(e) => choose(Number(e.target.value))}
            >
              {sections.map((_, i) => (
                <option key={i} value={i}>
                  {sectionName(i)}
                </option>
              ))}
              {tool === 'sweep' && (
                <option value={-1}>{label('recipeField.path')}</option>
              )}
            </select>
          )}
          {(tool === 'extrude2d' || tool === 'loft') && (
            <>
              <button
                className="cs-ui-button"
                data-add-section
                disabled={
                  busy || sections.length >= (tool === 'loft' ? 64 : 33)
                }
                onClick={addSection}
              >
                {tool === 'loft'
                  ? label('addSection')
                  : '+ ' + label('recipeField.holes')}
              </button>
              {section > 0 && (
                <button
                  className="cs-ui-button"
                  disabled={busy}
                  onClick={() => {
                    choose(section - 1)
                    update({
                      ...draft,
                      sections: sections.filter((_, i) => i !== section),
                    })
                  }}
                >
                  {label('remove')} {sectionName(section)}
                </button>
              )}
            </>
          )}
          {tool === 'extrude2d' &&
            input('drawHeight', label('height'), draft.height, (height) =>
              update({...draft, height}),
            )}
          {tool === 'loft' &&
            input('sectionHeight', 'Y', loop.y, (y) =>
              update({
                ...draft,
                sections: sections.map((s, i) =>
                  i === section
                    ? {y, points: s.points.map((p) => p.clone().setY(y))}
                    : s,
                ),
              }),
            )}
          {tool === 'sweep' && (
            <>
              <label>
                <input
                  type="checkbox"
                  name="closed"
                  style={{width: 'auto'}}
                  disabled={busy}
                  checked={draft.closed}
                  onChange={(e) => update({...draft, closed: e.target.checked})}
                />
                {label('recipeField.closed')}
              </label>
              {input(
                'angle',
                label('twist') + ' °',
                draft.angle,
                (angle) => update({...draft, angle}),
                1,
              )}
              {input(
                'scaleEnd',
                label('recipeField.scaleEnd'),
                draft.scaleEnd,
                (scaleEnd) => update({...draft, scaleEnd}),
              )}
            </>
          )}
          {(curve || tool === 'loft') &&
            input(
              'segments',
              label('segments'),
              draft.segments,
              (segments) => update({...draft, segments}),
              1,
            )}
          {tool === 'nurbsSweep' && (
            <>
              {input(
                'degree',
                label('degree'),
                draft.degree,
                (degree) =>
                  update({
                    ...draft,
                    degree,
                    knots: uniformKnots(path.length, degree),
                  }),
                1,
              )}
              {input('weight', label('weight'), draft.weights[index], (value) =>
                update({
                  ...draft,
                  weights: draft.weights.map((w, i) =>
                    i === index ? value : w,
                  ),
                }),
              )}
            </>
          )}
        </div>
        {miss ? (
          <div role="alert">{label('edgeOn')}</div>
        ) : (
          status === 'invalid' &&
          !incomplete && <div role="alert">{label('rejected')}</div>
        )}
      </div>
      <div
        className="cs-sketch-base"
        style={{
          width: 'min(800px,96%)',
          bottom: 8,
          maxHeight: '34%',
          overflow: 'auto',
        }}
      >
        <div className="cs-sketch-tools">
          {drawingPath && (
            <>
              <select
                name="drawPlane"
                aria-label={label('plane')}
                className="cs-ui-input"
                disabled={busy}
                value={normal}
                onChange={(e) => {
                  setNormal(e.target.value as Normal)
                  setOffset(0)
                  setMiss(false)
                }}
              >
                {axes.map((a) => (
                  <option key={a} value={a}>
                    {planes[a]}
                  </option>
                ))}
              </select>
              {input(
                'drawOffset',
                axis.toUpperCase() + ' ' + label('offset'),
                offset,
                setOffset,
              )}
            </>
          )}
          <button
            className="cs-ui-button"
            data-add-point
            disabled={busy || points.length >= limit}
            onClick={() => {
              const p = points[points.length - 1]?.clone() ?? new Vector3()
              p[axis] = drawingPath ? offset : loop.y
              if (points.length) p[axis === 'x' ? 'z' : 'x'] += 0.1
              insert(p)
            }}
          >
            {label('addPoint')}
          </button>
          {point && (
            <>
              <select
                className="cs-ui-input"
                aria-label={label('controlPoint')}
                value={index}
                onChange={(e) => select(Number(e.target.value))}
                disabled={busy}
              >
                {points.map((_, i) => (
                  <option key={i} value={i}>
                    #{i + 1}
                  </option>
                ))}
              </select>
              {axes
                .filter((a) => drawingPath || a !== 'y')
                .map((a) => (
                  <React.Fragment key={a}>
                    {input(
                      'point' + a.toUpperCase(),
                      a.toUpperCase(),
                      point[a],
                      (value) => {
                        const p = point.clone()
                        p[a] = value
                        move(index, p)
                      },
                      0.01,
                      curve && index === 0,
                    )}
                  </React.Fragment>
                ))}
              <button
                className="cs-ui-button"
                disabled={busy || (curve && index === 0)}
                onClick={() => remove(index)}
              >
                {label('remove')}
              </button>
              <button
                data-clear-points
                className="cs-ui-button"
                disabled={busy}
                onClick={() => remove(curve ? 1 : 0, points.length)}
              >
                {label('remove')} × {points.length - (curve ? 1 : 0)}
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
