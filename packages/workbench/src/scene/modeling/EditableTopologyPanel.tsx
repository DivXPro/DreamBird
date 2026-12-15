import React, {useEffect, useRef, useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {Button, Input} from '../ui/controls'
import {ModelPanel} from './ModelPanel'
import {ToolCancel} from './ModelToolbar'
import {editTopology, topologyShape, type EditableCommand} from './editable'
import {topologyOptions, type SolidController} from './commands'
import type {FaceSelection} from './selection'
import {continuation, editableSlots} from './continuation'
import type {Mode} from './topology'

export function EditableTopologyPanel({
  controller,
  faces,
  close,
}: {
  controller: SolidController
  faces: FaceSelection
  close: () => void
}) {
  const t = useT()
  const [source] = useState(() => ({
    ...controller.read(),
    revision: controller.revision(),
    time: controller.object.sheet.sequence.position,
    stamp: controller.linkStamp(),
    mode: faces.read()?.mode,
    ids: faces.selectedElementIds(),
  }))
  const [position, setPosition] = useState(['0', '0', '0'])
  const [distance, setDistance] = useState('0.001')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const abort = useRef<AbortController | undefined>(undefined)
  const [committing, setCommitting] = useState(false)
  const nextSelection = useRef<{mode: Mode; ids: number[]} | undefined>(
    undefined,
  )
  const [resume] = useState(() =>
    continuation([{controller, faces}], (_before, after, pick) => {
      const next = nextSelection.current
      return next
        ? {
            ...pick,
            mode: next.mode,
            ids: editableSlots(after, next.mode, next.ids),
          }
        : {...pick, ids: []}
    }),
  )
  useEffect(() => () => abort.current?.abort(), [])
  const selection =
    source.mode === 'vertex'
      ? {vertices: source.ids}
      : source.mode === 'edge'
        ? {edges: source.ids}
        : {faces: source.ids}
  const run = async (command: EditableCommand) => {
    const mesh = source.shape.editable
    if (!mesh || busy) return
    setBusy(true)
    const request = new AbortController()
    abort.current = request
    try {
      const result = await editTopology(mesh, [command], mesh.generation, {
        ...topologyOptions(controller.object),
        signal: request.signal,
      })
      if (
        request.signal.aborted ||
        controller.revision() !== source.revision ||
        controller.linkStamp() !== source.stamp ||
        controller.object.sheet.sequence.position !== source.time ||
        !controller.isExact()
      )
        throw new Error('stale')
      setCommitting(true)
      const ok = await controller.change(
        {shape: topologyShape(result.mesh, source.shape), size: source.size},
        true,
        source.revision,
      )
      if (!ok) throw new Error('commit failed')
      const mode =
        command.op === 'createVertex' || command.op === 'merge'
          ? 'vertex'
          : command.op === 'connect'
            ? 'edge'
            : command.op === 'fill' || command.op === 'extrude'
              ? 'face'
              : source.mode
      if (mode && command.op !== 'delete') {
        const ids =
          command.op === 'extrude'
            ? [command.face]
            : mode === 'vertex'
              ? result.selection.vertices
              : mode === 'edge'
                ? result.selection.edges
                : result.selection.faces
        if (ids?.length) {
          nextSelection.current = {mode, ids}
          if (!source.mode) {
            faces.toggle(mode)
            faces.selectElementIds(mode, ids)
          }
        }
      }
      if (source.mode) resume()
      close()
    } catch {
      if (!request.signal.aborted) {
        setFailed(true)
        setBusy(false)
      }
      setCommitting(false)
    }
  }
  const coords = position.map(Number)
  const dismiss = () => {
    if (committing) return
    abort.current?.abort()
    close()
  }
  return (
    <ModelPanel
      dock="toolbar"
      className="cs-operator-menu"
      onDismiss={dismiss}
      data-editable-topology
      aria-label={t('pg.modeling.mesh.base')}
    >
      {position.map((value, i) => (
        <label key={i}>
          {'XYZ'[i]} (m){' '}
          <Input
            type="number"
            step="any"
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
      <div className="cs-sketch-tools" style={{flexWrap: 'wrap'}}>
        <Button
          type="button"
          disabled={
            busy ||
            position.some((v) => !v.trim()) ||
            coords.some((v) => !Number.isFinite(v))
          }
          onClick={() => void run({op: 'createVertex', position: coords})}
        >
          {t('pg.modeling.addPoint')}
        </Button>
        {source.mode === 'vertex' && source.ids.length === 2 && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => void run({op: 'connect', vertices: source.ids})}
          >
            {t('pg.modeling.mesh.connect')}
          </Button>
        )}
        {((source.mode === 'vertex' && source.ids.length >= 3) ||
          (source.mode === 'edge' && source.ids.length >= 3)) && (
          <Button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(
                source.mode === 'vertex'
                  ? {op: 'fill', vertices: source.ids}
                  : {op: 'fill', edges: source.ids},
              )
            }
          >
            {t('pg.modeling.fill')}
          </Button>
        )}
        {source.mode === 'face' && source.ids.length === 1 && (
          <Button
            type="button"
            disabled={
              busy ||
              position.some((v) => !v.trim()) ||
              coords.some((v) => !Number.isFinite(v))
            }
            onClick={() =>
              void run({op: 'extrude', face: source.ids[0], delta: coords})
            }
          >
            {t('pg.modeling.mesh.extrudeVector')}
          </Button>
        )}
        {source.ids.length > 0 && source.mode && (
          <Button
            type="button"
            disabled={busy}
            onClick={() =>
              void run({
                op: 'delete',
                mode:
                  source.mode === 'vertex'
                    ? 'vertices'
                    : source.mode === 'edge'
                      ? 'edges'
                      : 'onlyFaces',
                selection,
              })
            }
          >
            {t(
              'pg.modeling.' +
                (source.mode === 'vertex'
                  ? 'deleteVertices'
                  : source.mode === 'edge'
                    ? 'deleteEdges'
                    : 'mesh.onlyFaces'),
            )}
          </Button>
        )}
        {source.mode === 'face' && source.ids.length > 0 && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => void run({op: 'delete', mode: 'faces', selection})}
          >
            {t('pg.modeling.deleteFaces')}
          </Button>
        )}
        {source.mode === 'edge' && source.ids.length > 0 && (
          <Button
            type="button"
            disabled={busy}
            onClick={() =>
              void run({op: 'delete', mode: 'onlyEdgesAndFaces', selection})
            }
          >
            {t('pg.modeling.mesh.onlyEdgesAndFaces')}
          </Button>
        )}
        <Button
          type="button"
          disabled={busy}
          onClick={() => void run({op: 'delete', mode: 'loose', selection: {}})}
        >
          {t('pg.modeling.mesh.cleanLoose')}
        </Button>
        {source.ids.length > 0 && source.mode && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => void run({op: 'duplicate', selection})}
          >
            {t('pg.modeling.mesh.duplicateElements')}
          </Button>
        )}
        {source.mode === 'vertex' && source.ids.length >= 2 && (
          <>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void run({op: 'merge', vertices: source.ids})}
            >
              {t('pg.modeling.weld')}
            </Button>
            <label>
              {t('pg.modeling.mergeThreshold')}{' '}
              <Input
                type="number"
                step="any"
                min="0"
                value={distance}
                disabled={busy}
                onChange={(e) => setDistance(e.target.value)}
              />
            </label>
            <Button
              type="button"
              disabled={
                busy ||
                !distance.trim() ||
                !Number.isFinite(Number(distance)) ||
                Number(distance) < 0
              }
              onClick={() =>
                void run({
                  op: 'merge',
                  vertices: source.ids,
                  distance: Number(distance),
                })
              }
            >
              {t('pg.modeling.mergeDistance')}
            </Button>
          </>
        )}
        <ToolCancel disabled={committing} onClick={dismiss} />
      </div>
      {failed && <span role="alert">{t('pg.modeling.mesh.unavailable')}</span>}
    </ModelPanel>
  )
}
