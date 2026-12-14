import {getProjectUserEditing} from '@dreamerbird/studio/runtime'
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'

const noop = () => {}
const unsubscribe = () => noop
const alwaysEditable = {
  readOnly: false,
  subscribe: unsubscribe,
  onCancel: unsubscribe,
  guard: () => () => true,
}

type ProjectId = Parameters<typeof getProjectUserEditing>[0]

function projectUserEditing(projectId: ProjectId | undefined) {
  return projectId === undefined
    ? alwaysEditable
    : getProjectUserEditing?.(projectId) ?? alwaysEditable
}

export function useProjectUserEditing(projectId: ProjectId | undefined) {
  return useMemo(() => projectUserEditing(projectId), [projectId])
}

export type ProjectUserEditing = ReturnType<typeof useProjectUserEditing>

export function useProjectReadOnly(editing: ProjectUserEditing) {
  const subscribe = useCallback(
    (listener: () => void) => editing.subscribe(listener),
    [editing],
  )
  const read = useCallback(() => editing.readOnly, [editing])
  return useSyncExternalStore(subscribe, read, read)
}

export function useCancelUserEdit(
  editing: ProjectUserEditing,
  cancel: () => void,
) {
  useLayoutEffect(() => {
    const unsubscribe = editing.onCancel(cancel)
    if (editing.readOnly) cancel()
    return unsubscribe
  }, [editing, cancel])
}

export function useUserEditDialog(editing: ProjectUserEditing) {
  const [openedGuard, setOpenedGuard] = useState<(() => boolean) | null>(null)
  const guard = useRef<(() => boolean) | null>(null)
  const close = useCallback(() => {
    guard.current = null
    setOpenedGuard(null)
  }, [])
  useCancelUserEdit(editing, close)
  return {
    open: openedGuard !== null,
    close,
    show() {
      if (editing.readOnly || guard.current) return
      const canApply = editing.guard()
      guard.current = canApply
      setOpenedGuard(() => canApply)
    },
    canApply: () => guard.current === openedGuard && openedGuard?.() === true,
  }
}
