import {Plus, Minus, FlipHorizontal} from '@phosphor-icons/react'
import {
  ModelToolbar,
  ToolHint,
  ToolApply,
  ToolCancel,
  ToolButton,
  ToolOptions,
} from './ModelToolbar'
import {ModelPanel, LastOperation} from './ModelPanel'
import {Button, Input} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import React, {useLayoutEffect, useRef, useState} from 'react'
import {Box3, Vector2, type Vector3} from 'three'
import {useT} from '@dreamerbird/workbench/i18n'
import {useToolPreview} from './useToolPreview'
import {localProjection} from './ground'
import {axes} from './gesture'
import {primitiveKinds} from './primitiveModel'
import {primitiveNames} from './primitiveLabels'
import type {Axis} from './document'
import type {SolidController} from './commands'
import type {Viewport} from './DirectEdit'
import type {Operation, OperationValue} from './recipes'
import {
  appendPoint,
  applyControl,
  deformTools,
  lineCut,
  operationHandles,
  patchOperation,
  solidTools,
  toolDefaults,
  viewportRay,
} from './viewportControls'

type Props = {
  viewport: Viewport
  controller: SolidController
  close: () => void
  group: 'modify' | 'deform'
  initialOp?: string
  edit?: Operation & {id: string}
}
type Drag = {
  id: number
  start: Vector2
  solve: (cursor: Vector2, fine: boolean) => Operation | undefined
}

export function OperationEdit({
  viewport,
  controller,
  close,
  group,
  initialOp,
  edit,
}: Props) {
  const t = useT()
  const label = (key: string) => t('pg.modeling.' + key)
  const {canvas, mesh} = viewport
  const drag = useRef<Drag | null>(null)
  const {initial, preview, commit, cancel, status} = useToolPreview(
    controller,
    close,
  )
  const [rect, setRect] = useState(() => canvas.getBoundingClientRect())
  const [base] = useState(() => {
    mesh.updateWorldMatrix(true, false)
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    return {
      box: mesh.geometry.boundingBox!.clone(),
      matrix: mesh.matrixWorld.clone(),
    }
  })
  const choices = group === 'modify' ? solidTools : deformTools
  const [effect, set] = useState<Operation>(
    () => edit ?? toolDefaults(initialOp ?? choices[0], base.box),
  )
  const [axis, setAxis] = useState<Axis>('X')
  const [index, select] = useState(0)
  const [line, setLine] = useState<Vector2[]>()
  const [adding, add] = useState(false)
  const {op, params} = effect
  const busy = status === 'saving'
  const camera = viewport.camera()
  const ray = viewportRay(camera, base.matrix, rect)
  const projection = localProjection(camera, base.matrix, rect)
  const {project} = projection
  const [sourceBox, setSourceBox] = useState(base.box)
  const primitive = primitiveKinds.findIndex((k) => k === op)
  useLayoutEffect(() => {
    if (!edit || primitive >= 0) return
    const request = new AbortController()
    void controller.inputFrame(edit.id, request.signal).then(
      (packet) => {
        if (!packet || request.signal.aborted || drag.current) return
        setSourceBox(new Box3().setFromArray(packet.positions))
      },
      () => {
        if (!request.signal.aborted) cancel()
      },
    )
    return () => request.abort()
  }, [edit, primitive, controller, cancel])
  const {guides, handles} = operationHandles(effect, sourceBox, axis)
  const active = handles[index] ?? handles[0]
  // A rotation handle measures an angle relative to the start of the
  // interaction. Typing 30 must not apply 3 degrees and then another 30.
  const [numeric, setNumeric] = useState<{
    raw: string
    change: (value: number) => Operation
  }>()
  const pointsKey =
    op === 'curve' ? 'path' : op === 'cut' ? 'positions' : undefined
  const points = pointsKey ? (params[pointsKey] as OperationValue[]) : undefined
  const wheelField = ['segments', 'teeth', 'turns', 'levels'].find(
    (key) => typeof params[key] === 'number',
  )
  const minCount =
    wheelField === 'levels'
      ? 0
      : wheelField === 'teeth'
        ? 3
        : wheelField === 'turns'
          ? 1
          : deformTools.includes(op)
            ? 2
            : 3
  const maxCount =
    wheelField === 'levels' ? 4 : deformTools.includes(op) ? 24 : 128
  const adjust = (next: Operation) => {
    if (busy) return
    set(next)
    preview(applyControl(initial, next, edit?.id))
  }
  const patch = (fields: Operation['params']) =>
    adjust(patchOperation(effect, fields))
  useLayoutEffect(() => {
    if (!edit) preview(applyControl(initial, effect))
    const resize = () => {
      drag.current = null
      setLine(undefined)
      setRect(canvas.getBoundingClientRect())
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    window.addEventListener('scroll', resize, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', resize, true)
    }
  }, [canvas])
  const cursor = (e: React.PointerEvent) =>
    new Vector2(e.clientX - rect.left, e.clientY - rect.top)
  const pinned = (p: Vector3) =>
    project(p).clamp(
      new Vector2(18, Math.min(134, rect.height / 3)),
      new Vector2(rect.width - 18, rect.height - 22),
    )
  const begin = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!e.isPrimary || e.button !== 0 || busy || drag.current) return
    setNumeric(undefined)
    const start = cursor(e)
    const node = (e.target as Element).closest('[data-handle]')
    if (!node && points && adding) {
      const next = appendPoint(effect, ray, start, axis)
      if (next) {
        select(op === 'cut' ? points.length + 2 : points.length)
        adjust(next)
      } else preview(undefined)
      return
    }
    if (!node && op !== 'bisect') {
      if (status === 'ready' || status === 'pending') commit()
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    if (!node) {
      drag.current = {
        id: e.pointerId,
        start,
        solve: (p) => lineCut(effect, ray, start, p),
      }
      setLine([start, start])
      return
    }
    const i = Number(node.getAttribute('data-handle'))
    select(i)
    const h = handles[i]
    const {distance} = projection.axisDrag(h.point, h.direction)
    drag.current = {
      id: e.pointerId,
      start,
      solve: (p, fine) => {
        const step = (h.step ?? 0.01) * (fine ? 0.1 : 1)
        const delta =
          distance(p.clone().sub(start)) * (h.scale ?? 1) * (fine ? 0.1 : 1)
        if (!Number.isFinite(delta)) return
        return h.change(
          Number((h.value + Math.round(delta / step) * step).toFixed(8)),
        )
      },
    }
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const point = cursor(e)
    if (line) setLine([d.start, point])
    const next = d.solve(point, e.shiftKey)
    if (next) adjust(next)
  }
  const arrow =
    active &&
    projection
      .axisDrag(active.point, active.direction)
      .tangent.clone()
      .setLength(34)
  const pin = active && pinned(active.point)
  const handleLabel = (i: number) => {
    const h = handles[i]
    return (
      label('recipeField.' + h.field) +
      (h.index === undefined ? '' : ' ' + (h.index + 1))
    )
  }

  const controls = (
    <div className="cs-sketch-head">
      <div className="cs-sketch-tools">
        {edit ? (
          <strong>
            {primitive >= 0 ? primitiveNames()[primitive] : label(op)}
          </strong>
        ) : (
          <Select
            name="operationTool"
            aria-label={label('dragModifier')}
            value={op}
            onValueChange={(value) => {
              const next = choices.find((k) => k === value)
              if (!next) return
              select(0)
              add(false)
              adjust(toolDefaults(next, base.box))
            }}
          >
            {choices.map((k) => (
              <SelectItem key={k} value={k}>
                {label(k)}
              </SelectItem>
            ))}
          </Select>
        )}
      </div>
      <div className="cs-sketch-tools">
        {params.axis !== undefined && (
          <label>
            <Select
              aria-label={label('axis')}
              value={String(params.axis)}
              onValueChange={(nextValue) => patch({axis: nextValue})}
            >
              <SelectItem value="x">X</SelectItem>
              <SelectItem value="z">Y</SelectItem>
              <SelectItem value="y">−Z</SelectItem>
            </Select>
          </label>
        )}
        {(points || op === 'lattice') &&
          axes.map((a) => (
            <Button
              key={a}
              aria-pressed={a === axis}
              onClick={() => setAxis(a)}
            >
              {a}
            </Button>
          ))}
        {active && (
          <>
            <Select
              aria-label={label('controlPoint')}
              value={index}
              onValueChange={(nextValue) => select(Number(nextValue))}
            >
              {handles.map((_, i) => (
                <SelectItem value={i} key={i}>
                  {handleLabel(i)}
                </SelectItem>
              ))}
            </Select>
            <Input
              type="number"
              aria-label={handleLabel(index)}
              value={numeric?.raw ?? Number(active.value.toFixed(8))}
              onBlur={() => setNumeric(undefined)}
              step={active.step ?? 0.01}
              onChange={(e) => {
                const change = numeric?.change ?? active.change
                setNumeric({raw: e.target.value, change})
                if (Number.isFinite(e.target.valueAsNumber))
                  adjust(change(e.target.valueAsNumber))
                else preview(undefined)
              }}
            />
          </>
        )}
        {(wheelField || op === 'text3d') && (
          <ToolOptions
            secondary={
              <>
                {wheelField && (
                  <label>
                    {label('recipeField.' + wheelField)}{' '}
                    <Input
                      type="number"
                      step="1"
                      min={minCount}
                      max={maxCount}
                      value={Number(params[wheelField])}
                      onChange={(e) => {
                        const n = e.target.valueAsNumber
                        if (
                          Number.isInteger(n) &&
                          n >= minCount &&
                          n <= maxCount
                        )
                          patch({[wheelField]: n})
                      }}
                    />
                  </label>
                )}
                {op === 'text3d' && (
                  <Input
                    aria-label={label('recipeField.text')}
                    maxLength={128}
                    value={String(params.text)}
                    onChange={(e) => patch({text: e.target.value})}
                  />
                )}
              </>
            }
          />
        )}
        {points && pointsKey && (
          <>
            <ToolButton
              icon={Plus}
              label={label('addPoint')}
              aria-pressed={adding}
              onClick={() => add(!adding)}
            />
            <ToolButton
              icon={Minus}
              label={label('remove')}
              disabled={
                active?.index === undefined ||
                points.length <= (op === 'cut' ? 1 : 2)
              }
              onClick={() => {
                select(0)
                patch({
                  [pointsKey]: points.filter((_, i) => i !== active?.index),
                })
              }}
            />
          </>
        )}
        {op === 'bisect' && (
          <>
            <ToolButton
              icon={FlipHorizontal}
              label={label('flipSide')}
              aria-pressed={Boolean(params.clear)}
              onClick={() => patch({clear: !params.clear})}
            />
          </>
        )}

        <ToolApply
          disabled={busy || status === 'idle' || status === 'invalid'}
          onClick={commit}
        />
        <ToolCancel disabled={busy} onClick={cancel} />
        <ToolHint>
          {op === 'bisect' && <span>{label('drawCut')}</span>}
          {status === 'invalid' ? (
            <span role="alert">{label('rejected')}</span>
          ) : status === 'pending' ? (
            <span>{label('evaluating')}</span>
          ) : null}
        </ToolHint>
      </div>
    </div>
  )
  return (
    <ModelPanel
      tool={group}
      onConfirm={commit}
      dock="viewport"
      className="cs-sketch cs-gesture cs-operation-edit"
      data-viewport
      data-adjust-last={edit?.id}
      data-operation={op}
      data-status={status}
      aria-label={label('dragModifier')}
      style={{
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      }}
      onDismiss={() => {
        cancel()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault()
          commit()
        }
        if (
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLSelectElement
        )
          return
        const key = axes.find((a) => a === e.key.toUpperCase())
        if (key) setAxis(key)
      }}
    >
      <svg
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={(e) => {
          if (drag.current?.id === e.pointerId) {
            move(e)
            drag.current = null
            setLine(undefined)
          }
        }}
        onPointerCancel={cancel}
        onWheel={(e) => {
          if (wheelField && e.deltaY)
            patch({
              [wheelField]: Math.max(
                minCount,
                Math.min(
                  maxCount,
                  Number(params[wheelField]) - Math.sign(e.deltaY),
                ),
              ),
            })
        }}
      >
        <g fill="none" pointerEvents="none">
          {guides.map((g, i) => (
            <polyline
              key={i}
              points={g.map((v) => project(v).toArray().join(',')).join(' ')}
              stroke="#85dfc2"
              strokeDasharray="5 3"
              strokeWidth={1.5}
            />
          ))}
          {line && (
            <polyline
              points={line.map((p) => p.toArray().join(',')).join(' ')}
              stroke="#ffbc68"
              strokeWidth={2}
            />
          )}
          {pin && arrow && (
            <line
              x1={pin.x - arrow.x}
              y1={pin.y - arrow.y}
              x2={pin.x + arrow.x}
              y2={pin.y + arrow.y}
              stroke="#ffc679"
              strokeWidth={2}
            />
          )}
        </g>
        {handles.map((h, i) => {
          const p = pinned(h.point)
          return (
            <circle
              data-handle={i}
              key={i}
              cx={p.x}
              cy={p.y}
              r={h === active ? 8 : 6}
              strokeWidth={2}
              stroke="#152329"
              fill={h === active ? '#ffbc68' : '#91ffe3'}
              style={{cursor: 'grab'}}
            >
              <title>{handleLabel(i)}</title>
            </circle>
          )
        })}
      </svg>
      {edit ? (
        <LastOperation>{controls}</LastOperation>
      ) : (
        <ModelToolbar label={label(op)}>{controls}</ModelToolbar>
      )}
    </ModelPanel>
  )
}
