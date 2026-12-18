import React, {useEffect, useState, useRef} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {topologyOptions, type SolidController} from './commands'
import {editTopology, topologyShape, type EditableResult} from './editable'
import {ToolApply, ToolCancel, ToolHint} from './ModelToolbar'
import {useToolPreview} from './useToolPreview'
import {Button} from '../ui/controls'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import {topologyEdit} from './sharedModeling'
import type {Mode} from './topology'

type Report = EditableResult['diagnostics']
export function topologyIssues(d: Report) {
  return (
    d.nonManifold.length +
    (d.inconsistent?.length ?? 0) +
    (d.nonManifoldVertices?.length ?? 0)
  )
}

export function MeshCheck({
  controller,
  source,
  close,
}: {
  controller: SolidController
  source: {
    mode?: Mode
    ids: number[]
    revision: string
    stamp: string
    time: number
  }
  close: () => void
}) {
  const t = useT()
  const label = (k: string) => t('pg.modeling.mesh.' + k)
  const fill = useRef<ReturnType<typeof topologyEdit> | undefined>(undefined)
  const {initial, preview, commit, cancel, status} = useToolPreview(
    controller,
    close,
    async (base) => {
      const shared = sharedUiEditing(controller.object)
      if (!shared || !fill.current) return false
      return shared.submit([fill.current], base)
    },
  )
  const mesh = initial.shape.editable
  const [report, setReport] = useState<Report>()
  const [failed, setFailed] = useState(false)
  const [repair, setRepair] = useState(false)
  useEffect(() => {
    if (!mesh) return
    const request = new AbortController()
    const check = async () => {
      const edges =
        source.mode === 'edge' && source.ids.length
          ? source.ids
          : report?.boundary
      if (
        repair &&
        (!edges ||
          edges.length < 3 ||
          !edges.every((id) => report?.boundary.includes(id)))
      )
        throw new Error('Invalid boundary')
      const result = await editTopology(
        mesh,
        repair && edges ? [{op: 'fill', edges}] : [{op: 'inspect'}],
        mesh.generation,
        {...topologyOptions(controller.object), signal: request.signal},
      )
      if (request.signal.aborted) return
      if (
        source.revision !== controller.revision() ||
        source.stamp !== controller.linkStamp() ||
        source.time !== controller.object.sheet.sequence.position
      )
        throw new Error('Stale mesh')
      const d = result.diagnostics
      if (repair) {
        if (
          !report ||
          !edges ||
          d.incomplete ||
          d.intersections?.length ||
          topologyIssues(d) ||
          d.boundary.length !== report.boundary.length - edges.length
        )
          throw new Error('Unsafe repair')
        fill.current = topologyEdit(
          controller.object,
          [{op: 'fill', edges}],
          mesh.generation,
        )
        preview({...initial, shape: topologyShape(result.mesh, initial.shape)})
      } else setReport(d)
    }
    void check().catch(() => {
      if (!request.signal.aborted) setFailed(true)
    })
    return () => request.abort()
  }, [repair])
  const blocked = failed || status === 'invalid'
  return (
    <>
      {report && (
        <ToolHint>
          {label('boundary')} {report.boundary.length} · {label('nonManifold')}{' '}
          {topologyIssues(report)} · {label('intersections')}{' '}
          {report.intersections?.length ?? 0}
          {report.incomplete && ' · ' + label('partial')}
        </ToolHint>
      )}
      {blocked && <span role="alert">{label('unavailable')}</span>}
      {repair ? (
        <ToolApply disabled={blocked || status !== 'ready'} onClick={commit} />
      ) : (
        report &&
        report.boundary.length >= 3 &&
        !topologyIssues(report) &&
        !report.incomplete &&
        !report.intersections?.length && (
          <Button onClick={() => setRepair(true)}>
            {label('previewFill')}
          </Button>
        )
      )}
      <ToolCancel disabled={status === 'saving'} onClick={cancel} />
    </>
  )
}
