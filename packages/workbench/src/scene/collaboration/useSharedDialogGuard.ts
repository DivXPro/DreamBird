import {useMemo} from 'react'
import type {ProjectUserEditing} from '../projectUserEditing'
import type {SharedUiEditing} from './sharedUiEditing'

export function useSharedDialogGuard(
  userEditing: ProjectUserEditing,
  shared: SharedUiEditing | undefined,
  operation: string,
) {
  return useMemo(() => {
    if (!shared) return userEditing
    const allowed = () => shared.accepts(operation)
    return {
      get readOnly() {
        return !allowed()
      },
      subscribe: shared.subscribe,
      onCancel: (cancel: () => void) =>
        shared.subscribe(() => {
          if (!allowed()) cancel()
        }),
      guard: () => {
        const base = shared.revision()
        return () => allowed() && shared.ready() && shared.revision() === base
      },
    }
  }, [userEditing, shared, operation])
}
