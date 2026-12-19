import {beginInteraction, getInteractionSnapshot} from '../interaction'
import {Button} from '../ui/controls'
import {topologyOf} from './mesh'
import type {Mesh} from 'three'
import {semanticSelection} from './semantics'
import React, {useLayoutEffect, useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  faceEdit,
  edgeEdit,
  modifierStack,
  modifyStack,
  type Solid,
} from './document'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import {applyEdits} from './edits'
import type {SolidController} from './commands'
import type {FaceSelection} from './selection'
import type {Mode} from './topology'

type Step = ReturnType<typeof modifierStack>[number]
type Selection = NonNullable<ReturnType<FaceSelection['read']>>
export function atStep(original: Solid, id: string, before: boolean): Solid {
  const stack = modifierStack(original.shape)
  const index = stack.findIndex((m) => m.id === id)
  if (index < 0) throw new Error('Missing modifier')
  const shape = stack
    .slice(index + (before ? 0 : 1))
    .reduce(
      (shape, item) => modifyStack(shape, item.id, 'delete'),
      original.shape,
    )
  return {shape, size: original.size}
}
function modeFor(step: Step): Mode {
  switch (step.kind) {
    case 'meshEdit':
      return faceEdit(step.op) ? 'face' : edgeEdit(step.op) ? 'edge' : 'vertex'
    case 'duplicateFaces':
    case 'facePaint':
    case 'faceDetail':
    case 'bridge':
    case 'shell':
      return 'face'
    case 'move':
    case 'scale':
    case 'rotate':
    case 'weld':
      return 'vertex'
    default:
      return 'edge'
  }
}
const reselections = new WeakMap<Solid, string>()
export function reselected(
  original: Solid,
  step: Step,
  pick: Selection,
  mesh: Mesh,
) {
  if (!('anchors' in step) || !pick.pinned || !pick.anchors || !pick.parts)
    return
  const free = ['move', 'scale', 'rotate'].includes(step.kind)
  if (!free && pick.mode !== modeFor(step)) return
  const parts = pick.parts
  if (
    (step.kind === 'bridge' && parts.length !== 2) ||
    (step.kind === 'shell' && parts.length !== 1)
  )
    return
  const anchors = free ? pick.anchors : parts.flat()
  const selector =
    parts.length === 1 && (step.kind === 'faceDetail' || step.kind === 'shell')
      ? semanticSelection(mesh, anchors, pick.role).selector
      : undefined
  const op = {
    op: 'reselect',
    id: step.id,
    anchors,
    ...(selector ? {selector} : {}),
    ...(step.kind === 'bridge' ? {firstSize: parts[0].length / 3} : {}),
    ...(step.kind === 'duplicateFaces' ||
    step.kind === 'facePaint' ||
    (step.kind === 'meshEdit' && faceEdit(step.op)) ||
    (step.kind === 'faceDetail' && parts.length > 1)
      ? {parts: parts.map((a) => a.length / 3)}
      : {}),
  }
  try {
    const result = applyEdits(original, [op], () => topologyOf(mesh.geometry))
    reselections.set(result, JSON.stringify([op]))
    return result
  } catch {
    return
  }
}

type Inspection = {
  shared?: ReturnType<typeof sharedUiEditing>
  base?: number
  original: Solid
  step: Step
  revision: string
  ready: boolean
  repair: boolean
}
export function useModifierInspection(
  controller: SolidController,
  faces: FaceSelection,
  locked: boolean,
  mesh: Mesh,
) {
  const [view, set] = useState<Inspection>()
  const t = useT()
  const state = controller.read()
  const current = controller.revision()
  const inspect = async (id: string, repair: boolean) => {
    const step = modifierStack(state.shape).find((item) => item.id === id)
    if (
      getInteractionSnapshot().busy ||
      !step ||
      view ||
      locked ||
      (repair && !('anchors' in step))
    )
      return
    faces.stop()
    const shared = sharedUiEditing(controller.object)
    const request = {
      shared,
      base: shared?.revision(),
      step,
      revision: current,
      original: {shape: state.shape, size: state.size},
      repair,
      ready: false,
    }
    set(request)
    const ok = await controller.inspect(
      atStep(request.original, id, repair),
      current,
    )
    if (!ok || !controller.inspecting() || controller.revision() !== current) {
      set((prev) => (prev === request ? undefined : prev))
      return
    }
    if (repair) faces.toggle(modeFor(step))
    set((prev) => (prev === request ? {...request, ready: true} : prev))
  }
  const cancel = () => {
    if (controller.inspecting()) controller.cancel()
    faces.stop()
    set(undefined)
  }
  useLayoutEffect(() => {
    if (!view) return
    if (
      locked ||
      view.revision !== current ||
      (view.ready && !controller.inspecting())
    ) {
      set(undefined)
      return
    }
    const owner = beginInteraction({
      mode: 'mesh',
      tool: view.repair ? 'mesh.reselect' : 'mesh.inspect',
      region: 'inspector',
      cancel,
    })
    if (!owner) cancel()
    return owner?.end
  }, [view, locked, current, controller, faces])
  if (!view) return {inspect}
  const pick = faces.read()
  const next =
    view.ready && pick && view.repair
      ? reselected(view.original, view.step, pick, mesh)
      : undefined
  const submit = () => {
    if (
      !next ||
      !controller.inspecting() ||
      current !== view.revision ||
      locked
    )
      return
    set(undefined)
    faces.stop()
    const save = view.shared
      ? view.shared.submit(
          [
            {
              object: controller.object,
              operation: 'modeling',
              args: [reselections.get(next)!],
            },
          ],
          view.base!,
        )
      : controller.change(next, true, current)
    void save.then(
      (ok) => {
        if (!ok && controller.inspecting()) controller.cancel()
      },
      () => controller.cancel(),
    )
  }
  const title = t(
    view.repair ? 'pg.modeling.reselect' : 'pg.modeling.previewStep',
  )
  const panel = (
    <div data-inspection={view.step.id} style={{padding: 8}}>
      <strong>
        {title} · {view.step.id}
      </strong>
      {!view.ready ? (
        <p role="status">{t('pg.modeling.evaluating')}</p>
      ) : (
        view.repair && (
          <>
            <p>
              {t('pg.modeling.' + modeFor(view.step))} · {pick?.count ?? 0}
            </p>
            <p>{t('pg.modeling.boxPick')}</p>
            <Button type="button" disabled={!next} onClick={submit}>
              {t('pg.modeling.apply')}
            </Button>
          </>
        )
      )}
      <Button type="button" onClick={cancel}>
        {t('pg.modeling.cancel')}
      </Button>
    </div>
  )
  return {inspect, panel}
}
