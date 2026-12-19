import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import type {SolidController} from './commands'
import type {Solid} from './document'
import {changeModeling} from './sharedModeling'

// A drag, sketch or expression preview belongs to one scene revision.
// Reject stale drafts even if the replacement has identical dimensions.
export function inspectorChange(controller: SolidController) {
  const revision = controller.revision()
  const shared = sharedUiEditing(controller.object)
  const base = shared?.revision()
  const valid = () =>
    controller.revision() === revision &&
    sharedUiEditing(controller.object) === shared &&
    (!shared ||
      (shared.ready() &&
        shared.revision() === base &&
        shared.accepts('modeling')))
  return {
    valid,
    async apply(solid: Solid, exact = true) {
      if (!valid()) {
        controller.cancel()
        return false
      }
      if (!shared) return controller.change(solid, exact, revision)
      if (!exact) return controller.previewEdit(solid, revision, true)
      const ok = await changeModeling(controller, solid, revision, base)
      if (!ok && controller.revision() === revision) controller.cancel()
      return ok
    },
  }
}
