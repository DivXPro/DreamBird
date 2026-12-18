import {
  sharedUiEditing,
  type SharedUiEdit,
} from '../collaboration/sharedUiEditing'
import {modifierEdit} from './sharedModeling'
import {changeTogether} from './commands'
import type {Member} from './multiEdit'
import {appendEffect, maxEffects} from './document'
import {previewSession, type ToolStatus} from './useToolPreview'
import type {KnifeSpan} from './knifePath'

// Rebuild from the captured documents on every sample. A peer dropped by
// Backspace receives its original solid, clearing an earlier preview without
// staging a write or a history entry for it.
export function knifeSession(
  members: Member[],
  close: () => void,
  report: (status: ToolStatus) => void,
) {
  const frames = members.map(({controller}) => {
    const {size, shape} = controller.read()
    const revision = controller.revision()
    const stamp = controller.linkStamp()
    const time = controller.object.sheet.sequence.position
    const current = () =>
      controller.revision() === revision &&
      controller.linkStamp() === stamp &&
      controller.object.sheet.sequence.position === time
    return {controller, revision, current, size, shape}
  })
  const shared = sharedUiEditing(frames[0]?.controller.object)
  const base = shared?.revision()
  const current = () =>
    frames.every(
      (f) =>
        f.current() &&
        (!shared || sharedUiEditing(f.controller.object)?.accepts('modeling')),
    )
  const cancelEdits = () => {
    for (const {controller, revision} of frames)
      if (controller.revision() === revision) controller.cancel()
  }
  let committed = false
  const session = previewSession<KnifeSpan[]>(
    current,
    cancelEdits,
    async (paths, exact, active) => {
      const edits = frames.map(({controller, revision, size, shape}) => ({
        controller,
        revision,
        solid: {size, shape},
      }))
      for (const {owner, points} of paths) {
        const {solid} = edits[owner]
        if (
          (solid.shape.effects?.length ?? 0) >= maxEffects ||
          points.length > 512
        ) {
          cancelEdits()
          return false
        }
        solid.shape = appendEffect(solid.shape, {
          kind: 'meshEdit',
          op: 'knife',
          anchors: points.flatMap((p) => p.toArray()),
        })
      }
      let ok = false
      if (shared && exact) {
        const commands: SharedUiEdit[] = []
        for (const [i, {controller, solid}] of edits.entries()) {
          if (solid.shape === frames[i].shape) continue
          const cmd = modifierEdit(controller.object, frames[i], solid)
          if (!cmd) return false
          commands.push(cmd)
        }
        ok =
          active() &&
          current() &&
          !!commands.length &&
          (await shared.submit(commands, base!))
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
