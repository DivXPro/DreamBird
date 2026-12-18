import React, {useState} from 'react'
import {
  ArrowsMerge,
  Cube,
  LineSegment,
  PencilSimpleLine,
  Polygon,
  Trash,
  PlusCircle,
} from '@phosphor-icons/react'
import {useT} from '@dreamerbird/workbench/i18n'
import {Button, Input} from '../ui/controls'
import {ToolApply, ToolButton, ToolHint, ToolOptions} from './ModelToolbar'
import type {EditableCommand, ElementSet} from './editable'
import type {Mode} from './topology'

type DeleteMode = Extract<EditableCommand, {op: 'delete'}>['mode']

export function EditableTopologyActions({
  source: {mode, ids},
  busy,
  run,
  startDrawing,
  intent,
  drawDisabled,
}: {
  source: {mode?: Mode; ids: number[]}
  busy: boolean
  run: (command: EditableCommand) => Promise<void>
  startDrawing: () => void
  intent?: 'fill' | 'merge' | 'delete'
  drawDisabled?: boolean
}) {
  const t = useT()
  const label = (key: string) => t('pg.modeling.' + key)
  const [position, setPosition] = useState(['0', '0', '0'])
  const [distance, setDistance] = useState('0.001')
  const selection: ElementSet =
    mode === 'vertex'
      ? {vertices: ids}
      : mode === 'edge'
        ? {edges: ids}
        : {faces: ids}
  const remove = (mode: DeleteMode) =>
    void run({op: 'delete', mode, selection: mode === 'loose' ? {} : selection})
  const canMerge = mode === 'vertex' && ids.length >= 2
  const connect = canMerge && ids.length === 2
  const canFill = (mode === 'vertex' || mode === 'edge') && ids.length >= 3
  const fill = () =>
    void run(
      connect
        ? {op: 'connect', vertices: ids}
        : mode === 'edge'
          ? {op: 'fill', edges: ids}
          : {op: 'fill', vertices: ids},
    )
  const fillLabel = label(connect ? 'mesh.connect' : 'fill')
  const byDistance = () =>
    void run({op: 'merge', vertices: ids, distance: Number(distance)})
  const threshold = (
    <label>
      {label('mergeThreshold')}
      <Input
        type="number"
        step="0.001"
        min="0"
        value={distance}
        disabled={busy}
        onChange={(e) => setDistance(e.target.value)}
      />
    </label>
  )
  const invalidDistance =
    busy ||
    !distance.trim() ||
    !Number.isFinite(Number(distance)) ||
    Number(distance) < 0
  const cleanup = (
    <Button disabled={busy} onClick={() => remove('loose')}>
      {label('mesh.cleanLoose')}
    </Button>
  )
  if (intent === 'delete')
    return (
      <>
        {mode === 'face' && (
          <ToolButton
            disabled={busy}
            label={label('mesh.onlyFaces')}
            icon={Polygon}
            onClick={() => remove('onlyFaces')}
          />
        )}
        {mode === 'edge' && (
          <ToolButton
            disabled={busy}
            label={label('mesh.onlyEdgesAndFaces')}
            icon={LineSegment}
            onClick={() => remove('onlyEdgesAndFaces')}
          />
        )}
        <ToolButton
          disabled={busy}
          label={label(
            mode === 'vertex'
              ? 'deleteVertices'
              : mode === 'edge'
                ? 'deleteEdges'
                : 'deleteFaces',
          )}
          icon={Trash}
          onClick={() =>
            remove(
              mode === 'vertex'
                ? 'vertices'
                : mode === 'edge'
                  ? 'edges'
                  : 'faces',
            )
          }
        />
        <ToolOptions>{cleanup}</ToolOptions>
      </>
    )
  if (intent === 'merge' && canMerge)
    return (
      <>
        <ToolButton
          disabled={busy}
          label={label('weld')}
          icon={ArrowsMerge}
          onClick={() => void run({op: 'merge', vertices: ids})}
        />
        {threshold}
        <ToolApply
          disabled={invalidDistance}
          label={label('mergeDistance')}
          onClick={byDistance}
        />
      </>
    )
  if (intent === 'fill' && (connect || canFill))
    return (
      <>
        <ToolHint>
          {fillLabel} · {ids.length}
        </ToolHint>
        <ToolApply disabled={busy} label={fillLabel} onClick={fill} />
      </>
    )
  const coords = position.map(Number)
  const extrude = mode === 'face' && ids.length > 0
  const invalid =
    busy ||
    position.some((v) => !v.trim() || !Number.isFinite(Number(v))) ||
    (extrude && coords.every((v) => v === 0))
  return (
    <>
      {!drawDisabled && (
        <ToolButton
          data-draw-points=""
          icon={PencilSimpleLine}
          label={label('drawPoints')}
          disabled={busy}
          onClick={startDrawing}
        />
      )}
      {position.map((value, i) => (
        <label key={i} className="cs-editable-axis">
          {'XYZ'[i]}
          <Input
            type="number"
            step="0.01"
            aria-label={'XYZ'[i]}
            value={value}
            disabled={busy}
            onChange={(e) =>
              setPosition(
                position.map((v, j) => (i === j ? e.target.value : v)),
              )
            }
          />
        </label>
      ))}
      <span className="cs-editable-unit">m</span>
      <ToolOptions label={label('mesh.base')}>
        {(canFill || connect) && (
          <Button disabled={busy} onClick={fill}>
            {fillLabel}
          </Button>
        )}
        {canMerge && (
          <>
            <Button
              disabled={busy}
              onClick={() => void run({op: 'merge', vertices: ids})}
            >
              {label('weld')}
            </Button>
            {threshold}
            <Button disabled={invalidDistance} onClick={byDistance}>
              {label('mergeDistance')}
            </Button>
          </>
        )}
        {mode && ids.length > 0 && (
          <Button
            disabled={busy}
            onClick={() => void run({op: 'duplicate', selection})}
          >
            {label('mesh.duplicateElements')}
          </Button>
        )}
        {cleanup}
      </ToolOptions>
      <ToolButton
        data-primary
        icon={extrude ? Cube : PlusCircle}
        label={label(extrude ? 'mesh.extrudeVector' : 'addPoint')}
        disabled={invalid}
        onClick={() =>
          void run(
            extrude
              ? {op: 'extrude', faces: ids, mode: 'region', delta: coords}
              : {op: 'createVertex', position: coords},
          )
        }
      />
    </>
  )
}
