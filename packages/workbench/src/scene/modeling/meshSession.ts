import {deleteWires, selectedWires} from './duplicate'
import {changeTogether} from './commands'
import {
  appendEffect,
  edgeEdit,
  faceEdit,
  type Effect,
  type MeshEditEffect,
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
  op: MeshEditOp,
  edit: Previous | undefined,
  close: () => void,
  report: (status: ToolStatus) => void,
) {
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
    if (!shape.editable && !edit && pick?.pinned) {
      const parts = pick.parts ?? []
      const anchors =
        edgeEdit(op) || faceEdit(op) ? parts.flat() : pick.anchors ?? []
      effect = {
        kind: 'meshEdit',
        op,
        ...referenceSelection(topologyOf(faces.mesh.geometry), anchors),
        ...(faceEdit(op) ? {parts: parts.map((p) => p.length / 3)} : {}),
      }
    }
    const indices =
      !edit && shape.wires
        ? selectedWires(controller.packet()!, faces.capture())
        : undefined
    return {controller, revision, current, effect, prior, shape, size, indices}
  })
  const targets = frames.filter((f) => f.effect !== undefined)
  const valid =
    targets.length > 0 &&
    frames.every((f) => !f.shape.editable) &&
    (!edit || previous?.[0] === edit) &&
    frames.every((f) => f.controller.isExact() && !f.controller.inspecting())
  const current = () => valid && frames.every((f) => f.current())
  const cancelEdits = () => {
    for (const {controller, revision} of targets)
      if (controller.revision() === revision) controller.cancel()
  }
  let committed = false
  const session = previewSession<{amount?: number}>(
    current,
    cancelEdits,
    async (params, exact, active) => {
      const edits = []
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
          const next = deleteWires(shape, op, indices)
          if (!next) {
            cancelEdits()
            return false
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
      }
      const ok = await changeTogether(edits, exact, () => active() && current())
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
    subscribe() {
      const stops = frames.map(({controller}) =>
        controller.subscribe(() => {
          if (
            !session.frozen() &&
            (!current() || controller.read().status !== 'ready')
          )
            session.cancel()
        }),
      )
      return () => stops.forEach((stop) => stop())
    },
  }
}
