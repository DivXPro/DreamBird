import React, {useEffect, useRef, useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {FirstAidKit} from '@phosphor-icons/react'
import {MeshCheck} from './MeshCheck'
import {ToolButton} from './ModelToolbar'
import {EditableTopologyActions} from './EditableTopologyActions'
import {ModelPanel} from './ModelPanel'
import {ToolCancel} from './ModelToolbar'
import {editTopology, topologyShape, type EditableCommand} from './editable'
import {topologyOptions, type SolidController} from './commands'
import type {FaceSelection} from './selection'
import {continuation, editableSlots} from './continuation'
import type {Mode} from './topology'
import type {Viewport} from './DirectEdit'
import {PointPlacement} from './PointPlacement'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import {topologyEdit} from './sharedModeling'

export function EditableTopologyPanel({
  controller,
  viewport,
  intent,
  faces,
  close,
}: {
  controller: SolidController
  viewport: Viewport
  intent?: 'fill' | 'merge' | 'delete'
  faces: FaceSelection
  close: () => void
}) {
  const t = useT()
  const shared = sharedUiEditing(controller.object)
  const [source] = useState(() => ({
    ...controller.read(),
    revision: controller.revision(),
    time: controller.object.sheet.sequence.position,
    stamp: controller.linkStamp(),
    mode: faces.read()?.mode,
    ids: faces.selectedElementIds(),
    sharedRevision: shared?.revision(),
  }))
  const [checking, setChecking] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const abort = useRef<AbortController | undefined>(undefined)
  const [committing, setCommitting] = useState(false)
  const nextSelection = useRef<{mode: Mode; ids: number[]} | undefined>(
    undefined,
  )
  const [resume] = useState(() =>
    continuation(
      [{controller, faces}],
      (_before, after, pick) => {
        const next = nextSelection.current
        return next
          ? {
              ...pick,
              mode: next.mode,
              ids: editableSlots(after, next.mode, next.ids),
            }
          : {...pick, ids: []}
      },
      'vertex',
    ),
  )
  useEffect(() => () => abort.current?.abort(), [])
  const run = async (commands: EditableCommand[], vertices?: number[]) => {
    const command = commands[commands.length - 1]
    const mesh = source.shape.editable
    if (!mesh || busy || !command) return
    setFailed(false)
    setBusy(true)
    const request = new AbortController()
    abort.current = request
    try {
      const result = await editTopology(mesh, commands, mesh.generation, {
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
      const ok = shared
        ? await shared.submit(
            [topologyEdit(controller.object, commands, mesh.generation)],
            source.sharedRevision!,
          )
        : await controller.change(
            {
              shape: topologyShape(result.mesh, source.shape),
              size: source.size,
            },
            true,
            source.revision,
          )
      if (!ok) throw new Error('commit failed')
      const mode =
        vertices || command.op === 'createVertex' || command.op === 'merge'
          ? 'vertex'
          : command.op === 'connect'
            ? 'edge'
            : command.op === 'fill' || command.op === 'extrude'
              ? 'face'
              : source.mode
      if (mode && command.op !== 'delete') {
        const ids =
          command.op === 'extrude'
            ? 'face' in command
              ? [command.face]
              : command.faces
            : mode === 'vertex'
              ? vertices ?? result.selection.vertices
              : mode === 'edge'
                ? result.selection.edges
                : result.selection.faces
        if (ids?.length) {
          nextSelection.current = {mode, ids}
        }
      }
      if (source.mode || nextSelection.current) resume()
      close()
    } catch {
      if (!request.signal.aborted) {
        setFailed(true)
        setBusy(false)
      }
      setCommitting(false)
    }
  }
  const dismiss = () => {
    if (committing) return
    abort.current?.abort()
    close()
  }
  if (drawing && source.shape.editable)
    return (
      <PointPlacement
        mesh={source.shape.editable}
        faceId={
          source.mode === 'face' && source.ids.length === 1
            ? source.ids[0]
            : undefined
        }
        viewport={viewport}
        busy={busy}
        committing={committing}
        failed={failed}
        submit={run}
        dismiss={dismiss}
      />
    )
  return (
    <ModelPanel
      tool="editableTopology"
      dock="toolbar"
      className="cs-operator-menu cs-editable-toolbar"
      onDismiss={dismiss}
      data-editable-topology
      aria-label={t('pg.modeling.mesh.base')}
    >
      {checking ? (
        <MeshCheck controller={controller} source={source} close={close} />
      ) : (
        <>
          {!intent && !shared && (
            <ToolButton
              icon={FirstAidKit}
              label={t('pg.modeling.mesh.checkMesh')}
              disabled={busy}
              onClick={() => setChecking(true)}
            />
          )}
          <EditableTopologyActions
            source={source}
            busy={busy}
            intent={intent}
            run={(command) => run([command])}
            startDrawing={() => {
              setFailed(false)
              setDrawing(true)
            }}
            drawDisabled={!!shared}
          />
          <ToolCancel disabled={committing} onClick={dismiss} />
          {failed && (
            <span role="alert">{t('pg.modeling.mesh.unavailable')}</span>
          )}
        </>
      )}
    </ModelPanel>
  )
}
