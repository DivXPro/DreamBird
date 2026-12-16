import React, {useLayoutEffect, useMemo, useState} from 'react'
import {ArrowUUpLeft, Magnet, Path, PencilSimple} from '@phosphor-icons/react'
import {Vector2, Vector3} from 'three'
import {useT} from '@dreamerbird/workbench/i18n'
import {Input} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import type {Viewport} from './DirectEdit'
import type {EditableCommand, EditableRecord} from './editable'
import {localProjection} from './ground'
import {CreationCanvas, ModelPanel} from './ModelPanel'
import {
  ToolApply,
  ToolButton,
  ToolCancel,
  ToolHint,
  ToolIcon,
} from './ModelToolbar'
import {
  faceWorkplane,
  pointPath,
  snapPointTarget,
  type PointTarget,
} from './pointPath'
import {drawHit, type Normal} from './profileDrawModel'

const planes = {x: 'YZ', y: 'XZ', z: 'XY'}

export function PointPlacement({
  free = false,
  mesh,
  faceId,
  viewport,
  busy,
  committing,
  failed,
  submit,
  dismiss,
}: {
  free?: boolean
  mesh: EditableRecord
  faceId?: number
  viewport: Pick<Viewport, 'camera' | 'canvas'> & {
    mesh: Pick<Viewport['mesh'], 'matrixWorld'>
  }
  busy: boolean
  committing: boolean
  failed: boolean
  submit: (commands: EditableCommand[], vertices: number[]) => Promise<void>
  dismiss: () => void
}) {
  const t = useT()
  const label = (key: string) => t('pg.modeling.' + key)
  const {canvas} = viewport
  const [rect, setRect] = useState(() => canvas.getBoundingClientRect())
  const [plane, setPlane] = useState<Normal | 'face'>(free ? 'y' : 'z')
  const face = useMemo(() => faceWorkplane(mesh, faceId), [mesh, faceId])
  const frame = plane === 'face' ? face : undefined
  const axis = plane === 'face' ? 'y' : plane
  const [offset, setOffset] = useState('0')
  const [chain, setChain] = useState(true)
  const [snap, setSnap] = useState(true)
  const [path, setPath] = useState<PointTarget[]>([])
  const [cursor, setCursor] = useState<PointTarget>()
  const [miss, setMiss] = useState(false)
  const targets = useMemo(
    () =>
      mesh.vertices.map(({id, position}) => ({
        id,
        point: new Vector3().fromArray(position),
      })),
    [mesh],
  )
  const all = useMemo(() => [...path, ...targets], [path, targets])
  const {commands, vertices} = useMemo(
    () => pointPath(mesh, path, chain),
    [mesh, path, chain],
  )
  // One editable WASM request accepts at most 1024 commands.
  const overLimit = commands.length > 1024
  const matrix = viewport.mesh.matrixWorld
  const camera = viewport.camera()
  const {project} = localProjection(camera, matrix, rect)
  const points = path.map(({point}) => project(point))
  const last = points[points.length - 1]
  const hover = cursor && project(cursor.point)
  const closing = free && chain && vertices.length >= 3 && cursor === path[0]
  const snapLabel =
    snap && cursor && label(all.includes(cursor) ? 'snapVertex' : 'snapGrid')
  const accent = 'var(--theatre-accent,#85dfc2)'

  useLayoutEffect(() => {
    const resize = () => {
      setRect(canvas.getBoundingClientRect())
      setCursor(undefined)
    }
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize)
    observer?.observe(canvas)
    window.addEventListener('resize', resize)
    window.addEventListener('scroll', resize, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', resize)
      window.removeEventListener('scroll', resize, true)
    }
  }, [canvas])

  function pick(e: React.MouseEvent) {
    const xy = new Vector2(e.clientX - rect.left, e.clientY - rect.top)
    const transform = frame ? matrix.clone().multiply(frame) : matrix
    const hit =
      offset.trim() &&
      drawHit(camera, transform, rect, xy, axis, Number(offset))
    setMiss(!hit)
    if (!hit) return
    if (
      free &&
      chain &&
      path.length >= 3 &&
      project(path[0].point).distanceTo(xy) <= 9
    )
      return path[0]
    if (snap) return snapPointTarget(hit, xy, axis, project, all, frame)
    return {point: frame ? hit.applyMatrix4(frame) : hit}
  }
  const fill = () => {
    if (!busy && vertices.length >= 3 && commands.length < 1024)
      void submit([...commands, {op: 'fill', vertices}], vertices)
  }
  const title = label(free ? 'freeModel' : 'drawPoints')
  const undo = () => {
    setPath(path.slice(0, -1))
    setCursor(undefined)
  }
  return (
    <ModelPanel
      tool="pointPlacement"
      dock="toolbar"
      className="cs-operator-menu cs-creation-settings"
      data-point-placement
      aria-label={title}
      onDismiss={dismiss}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing || e.target instanceof HTMLInputElement)
          return
        if (
          free &&
          e.key.toLowerCase() === 'f' &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey
        ) {
          e.preventDefault()
          if (!e.repeat) fill()
          return
        }
        if (
          e.key === 'Backspace' ||
          ((e.metaKey || e.ctrlKey) &&
            !e.shiftKey &&
            e.key.toLowerCase() === 'z')
        ) {
          e.preventDefault()
          if (!busy) undo()
        }
      }}
    >
      <CreationCanvas bounds={rect}>
        <svg
          data-point-canvas
          aria-hidden
          onPointerMove={(e) => {
            if (!busy) setCursor(pick(e))
          }}
          onPointerLeave={() => {
            setCursor(undefined)
            setMiss(false)
          }}
          onPointerDown={(e) => {
            if (busy || e.button !== 0 || !e.isPrimary) return
            e.preventDefault()
            const target = pick(e)
            if (!target || path[path.length - 1]?.point.equals(target.point))
              return
            if (free && chain && target === path[0] && vertices.length >= 3) {
              fill()
              return
            }
            setCursor(target)
            setPath([...path, target])
          }}
        >
          {closing && (
            <polygon
              data-free-face-preview
              fill={accent}
              fillOpacity={0.2}
              points={points.map((p) => p.toArray().join(',')).join(' ')}
            />
          )}
          {chain && points.length > 1 && (
            <polyline
              fill="none"
              stroke={accent}
              strokeWidth={2}
              points={points.map((p) => p.toArray().join(',')).join(' ')}
            />
          )}
          {points.map((p, i) => (
            <circle
              key={i}
              data-pending-vertex
              cx={p.x}
              cy={p.y}
              r={free && i === 0 && chain && vertices.length >= 3 ? 6 : 4}
              fill={accent}
              stroke="#1b2629"
            />
          ))}
          {chain && last && hover && (
            <line
              x1={last.x}
              y1={last.y}
              x2={hover.x}
              y2={hover.y}
              stroke={accent}
              strokeDasharray="5 4"
            />
          )}
          {hover && (
            <circle
              data-point-cursor
              cx={hover.x}
              cy={hover.y}
              r={7}
              fill="none"
              stroke={accent}
              strokeWidth={2}
            />
          )}
        </svg>
      </CreationCanvas>
      <ToolIcon icon={PencilSimple} label={title} />
      <Select
        data-point-plane
        aria-label={label('plane')}
        className="cs-ui-input"
        value={plane}
        disabled={busy}
        onValueChange={(value) => {
          setPlane(value as typeof plane)
          setOffset('0')
          setMiss(false)
        }}
      >
        {Object.entries(planes).map(([key, plane]) => (
          <SelectItem key={key} value={key}>
            {plane}
          </SelectItem>
        ))}
        {face && (
          <SelectItem value="face">
            {label('recipeGroup.surface')} #{faceId}
          </SelectItem>
        )}
      </Select>
      <label className="cs-creation-number">
        {frame ? 'Δ' : axis.toUpperCase()}
        <Input
          className="cs-ui-input"
          type="number"
          step={0.1}
          disabled={busy}
          aria-label={label('offset')}
          value={offset}
          onChange={(e) => setOffset(e.target.value)}
        />
      </label>
      <ToolButton
        data-point-chain
        icon={Path}
        label={label('connectPoints')}
        disabled={busy}
        aria-pressed={chain}
        onClick={() => setChain(!chain)}
      />
      <ToolButton
        data-point-snap
        icon={Magnet}
        label={label('pointSnap')}
        disabled={busy}
        aria-pressed={snap}
        onClick={() => setSnap(!snap)}
      />
      <output>{vertices.length}</output>
      <ToolButton
        icon={ArrowUUpLeft}
        label={label('undo')}
        disabled={busy || !path.length}
        onClick={undo}
      />
      <ToolApply
        data-point-finish
        disabled={busy || !commands.length || overLimit}
        onClick={() => void submit(commands, vertices)}
      />
      <ToolCancel disabled={committing} onClick={dismiss} />
      <ToolHint>
        {cursor && !busy && (
          <span data-point-coordinates>
            {snapLabel && snapLabel + ' · '}
            {cursor.point
              .toArray()
              .map((v, i) => 'XYZ'[i] + ' ' + Number(v.toFixed(4)))
              .join(' · ')}{' '}
            m
          </span>
        )}
        {failed || miss || overLimit ? (
          <div role="alert">{label(miss ? 'edgeOn' : 'rejected')}</div>
        ) : (
          <span>
            {busy
              ? label('evaluating')
              : label(free ? 'freeHelp' : 'pointHelp')}
          </span>
        )}
      </ToolHint>
    </ModelPanel>
  )
}
