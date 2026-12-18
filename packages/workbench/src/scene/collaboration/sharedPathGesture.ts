import type {ISheetObject, IScrub} from '@dreamerbird/core'
import {serializePathPoints, type PathPointEntry} from '../pathModel'
import type {SharedUiEditing} from './sharedUiEditing'

// Preview only in the path component. The projected document is always the
// authority snapshot, even while a handle is moving.
export function sharedPathGesture(
  shared: SharedUiEditing,
  object: ISheetObject<any>,
  preview: (points: PathPointEntry[] | undefined) => void,
) {
  const base = shared.revision()
  const valid = () =>
    shared.accepts('path') && shared.ready() && base === shared.revision()
  let active = false
  let pending: PathPointEntry[] | undefined
  let unsubscribe: (() => void) | undefined
  function reset() {
    pending = undefined
    preview(undefined)
  }
  function finish(commit: boolean) {
    if (!active) return
    active = false
    unsubscribe?.()
    const points = pending
    reset()
    if (commit && points && valid())
      void shared.submit(
        [
          {
            object,
            operation: 'path',
            args: ['points', serializePathPoints(points)],
          },
        ],
        base,
      )
  }
  return {
    openScrub(interrupt: () => void): IScrub | undefined {
      if (active || !valid()) return
      active = true
      unsubscribe = shared.subscribe(() => {
        if (active && !valid()) interrupt()
      })
      return {
        capture() {},
        reset,
        commit: () => finish(true),
        discard: () => finish(false),
      }
    },
    update(points: PathPointEntry[]) {
      if (!active || !valid()) return
      pending = points
      preview(points)
    },
  }
}
