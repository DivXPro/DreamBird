import {deleteWires, selectedWires} from './duplicate'
import {changeTogether, topologyOptions, type SolidController} from './commands'
import {
  editTopology,
  topologyShape,
  type EditableCommand,
  type ElementSet,
} from './editable'
import {
  sharedUiEditing,
  type SharedUiEdit,
} from '../collaboration/sharedUiEditing'
import {modifierEdit, topologyEdit, submitModeling} from './sharedModeling'
import {editableSlots, type Selection} from './continuation'
import {
  editableTool,
  type EditableMeshOp,
  type MeshOptions,
} from './editableMeshTools'
import type {Packet} from './kernel'
import {
  appendEffect,
  edgeEdit,
  faceEdit,
  type Effect,
  type MeshEditEffect,
  meshEditOps,
  type MeshEditOp,
  type Solid,
} from './document'
import {topologyOf} from './mesh'
import type {Member} from './multiEdit'
import {referenceSelection} from './references'
import {previewSession, type ToolStatus} from './useToolPreview'

type Previous = Extract<Effect, {kind: 'meshEdit'}>

export function lastMeshBatch(members: Member[]) {
  const batch = members[0]?.controller.lastBatch()
  if (!batch || batch.count !== members.length) return
  const edits: Previous[] = []
  for (const {controller} of members) {
    const edit = controller.lastEdit()
    if (
      controller.lastBatch() !== batch ||
      edit?.kind !== 'meshEdit' ||
      edit.amount === undefined ||
      (edits.length &&
        (edits[0].op !== edit.op || edits[0].amount !== edit.amount))
    )
      return
    edits.push(edit)
  }
  return edits
}

// Freeze each reference frame before replacing any geometry. The aggregate
// toolbar selection intentionally has no usable object-space coordinates.
export function meshEditSession(
  members: Member[],
  op: MeshEditOp | EditableMeshOp,
  edit: Previous | undefined,
  close: () => void,
  report: (status: ToolStatus) => void,
) {
  const legacy = meshEditOps.find((name) => name === op)
  const tool = editableTool(op)
  const previous =
    edit && (members.length === 1 ? [edit] : lastMeshBatch(members))
  const frames = members.map(({controller, faces}, index) => {
    const {shape, size} = controller.read()
    const revision = controller.revision()
    const stamp = controller.linkStamp()
    const time = controller.object.sheet.sequence.position
    const current = () =>
      controller.revision() === revision &&
      controller.linkStamp() === stamp &&
      controller.object.sheet.sequence.position === time
    const pick = faces.read()
    const prior = previous?.[index]
    let effect: MeshEditEffect | undefined = prior
    const ids = shape.editable && pick?.pinned ? faces.selectedElementIds() : []
    if (!shape.editable && legacy && !edit && pick?.pinned) {
      const parts = pick.parts ?? []
      const anchors =
        edgeEdit(legacy) || faceEdit(legacy) ? parts.flat() : pick.anchors ?? []
      effect = {
        kind: 'meshEdit',
        op: legacy,
        ...referenceSelection(topologyOf(faces.mesh.geometry), anchors),
        ...(faceEdit(legacy) ? {parts: parts.map((p) => p.length / 3)} : {}),
      }
    }
    const indices =
      !edit && shape.wires
        ? selectedWires(controller.packet()!, faces.capture())
        : undefined
    return {
      controller,
      revision,
      current,
      effect,
      prior,
      shape,
      size,
      indices,
      pick,
      ids,
    }
  })
  const targets = frames.filter((f) => edit || f.pick?.pinned)
  const editable = targets.some((f) => f.shape.editable)
  const shared = sharedUiEditing(members[0].controller.object)
  const base = shared?.revision()
  const operation = editable ? 'meshEdit' : 'modeling'
  const results = new Map<SolidController, ElementSet>()
  let pending: AbortController | undefined
  const valid =
    targets.length > 0 &&
    (editable
      ? !edit &&
        targets.every(
          ({controller, shape, pick, ids}) =>
            shape.editable &&
            controller.packet()?.editable &&
            pick &&
            pick.mode === targets[0].pick?.mode &&
            ids.length > 0 &&
            ids.length === pick.count &&
            tool?.accepts(pick.mode, ids.length),
        )
      : targets.every((f) => f.effect)) &&
    (!edit || previous?.[0] === edit) &&
    frames.every((f) => f.controller.isExact() && !f.controller.inspecting())
  const current = () =>
    valid &&
    frames.every((f) => f.current()) &&
    (!shared ||
      targets.every(
        ({controller}) =>
          sharedUiEditing(controller.object)?.accepts(operation),
      ))
  const cancelEdits = () => {
    pending?.abort()
    for (const {controller, revision} of targets)
      if (controller.revision() === revision) controller.cancel()
  }
  let committed = false
  const session = previewSession<{amount?: number} & MeshOptions>(
    current,
    cancelEdits,
    async (params, exact, active) => {
      const edits: {
        controller: SolidController
        revision: string
        solid: Solid
      }[] = []
      const commands: SharedUiEdit[] = []
      if (editable) {
        pending?.abort()
        const request = (pending = new AbortController())
        try {
          // Freeze every result before publishing any geometry. Worker replies
          // can complete out of order, including after a superseding sample.
          const batch = await Promise.all(
            targets.map(
              async ({controller, revision, shape, size, pick, ids}) => {
                const mesh = shape.editable!
                const command = tool!.command(
                  pick!.mode,
                  ids,
                  params.amount ?? NaN,
                  params,
                )
                const result = await editTopology(
                  mesh,
                  [command],
                  mesh.generation,
                  {
                    ...topologyOptions(controller.object),
                    signal: request.signal,
                  },
                )
                return {
                  controller,
                  revision,
                  command: command as EditableCommand,
                  generation: mesh.generation,
                  solid: {size, shape: topologyShape(result.mesh, shape)},
                  selection:
                    command.op === 'slide'
                      ? command.selection
                      : result.selection,
                }
              },
            ),
          )
          if (!active() || !current()) {
            if (active()) cancelEdits()
            return false
          }
          for (const item of batch) {
            edits.push(item)
            if (shared && exact)
              commands.push(
                topologyEdit(
                  item.controller.object,
                  [item.command],
                  item.generation,
                ),
              )
            if (exact) results.set(item.controller, item.selection)
          }
        } catch {
          request.abort()
          if (active()) cancelEdits()
          return false
        }
      } else
        for (const {
          controller,
          revision,
          shape,
          size,
          effect,
          prior,
          indices,
        } of targets) {
          if (indices) {
            const next = deleteWires(shape, legacy!, indices)
            if (!next) {
              cancelEdits()
              return false
            }
            if (shared && exact) {
              const cmd = modifierEdit(
                controller.object,
                {shape, size},
                {shape: next, size},
              )
              if (!cmd) return false
              commands.push(cmd)
            }
            edits.push({controller, revision, solid: {size, shape: next}})
            continue
          }

          const next = {...effect!, ...params}
          const solid: Solid = {
            size,
            shape: prior
              ? {
                  ...shape,
                  effects: shape.effects?.map((e) =>
                    e.id === prior.id ? {...prior, ...next} : e,
                  ),
                }
              : appendEffect(shape, next),
          }
          edits.push({controller, revision, solid})
          if (shared && exact) {
            const command = modifierEdit(
              controller.object,
              {shape, size},
              solid,
              controller.packet(),
            )
            if (!command) return false
            commands.push(command)
          }
        }
      let ok: boolean
      if (shared && exact) {
        ok =
          active() &&
          current() &&
          (await submitModeling(shared, commands, base!, edits))
        if (!ok && active()) cancelEdits()
      } else {
        ok = await changeTogether(
          edits,
          exact,
          () => active() && current(),
          undefined,
          !!shared,
        )
      }
      if (ok && exact) committed = true
      // A changed timeline or source invalidates this sample without making
      // it a superseded request. Roll back peers still owned by this session.
      if (!ok && active() && !current()) cancelEdits()
      return ok
    },
    close,
    report,
    true,
  )
  return {
    ...session,
    current,
    committed: () => committed,
    count: targets.length,
    editable,
    resultSelection: editable
      ? (
          _before: Packet,
          after: Packet,
          pick: Selection,
          controller: SolidController,
        ): Selection => {
          const elements = results.get(controller)
          const mode = elements?.faces?.length
            ? 'face'
            : elements?.edges?.length
              ? 'edge'
              : elements?.vertices?.length
                ? 'vertex'
                : pick.mode
          const ids =
            mode === 'face'
              ? elements?.faces
              : mode === 'edge'
                ? elements?.edges
                : elements?.vertices
          return {...pick, mode, ids: editableSlots(after, mode, ids ?? [])}
        }
      : undefined,
    subscribe() {
      const check = () => {
        if (
          !session.frozen() &&
          (!current() ||
            frames.some(({controller}) => controller.read().status !== 'ready'))
        )
          session.cancel()
      }
      const stops = frames.map(({controller}) => controller.subscribe(check))
      if (shared) stops.push(shared.subscribe(check))
      return () => stops.forEach((stop) => stop())
    },
  }
}
