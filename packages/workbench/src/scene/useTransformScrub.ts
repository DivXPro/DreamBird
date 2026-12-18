import {getWorkbenchSync} from '@dreamerbird/core'
import type {IScrub} from '@dreamerbird/core'
import {useCallback, useLayoutEffect, useRef} from 'react'
import {useCancelUserEdit, type ProjectUserEditing} from './projectUserEditing'

type TransformControl = {
  dragging: boolean
  axis: string | null
  reset: () => void
  onPointerUp: (event: MouseEvent) => void
  detach: () => void
}

export function useTransformScrub(
  editing: ProjectUserEditing,
  invalidate: () => void,
) {
  const controlsRef = useRef<TransformControl | null>(null)
  const scrubRef = useRef<{scrub: IScrub; canEdit: () => boolean} | null>(null)

  const cancel = useCallback(() => {
    const current = scrubRef.current
    scrubRef.current = null
    const controls = controlsRef.current
    if (!current && !controls?.dragging) return
    if (controls?.dragging) {
      controls.reset()
      controls.onPointerUp(new MouseEvent('pointerup', {button: 0}))
    }
    current?.scrub.discard()
    invalidate()
  }, [invalidate])
  useCancelUserEdit(editing, cancel)
  useLayoutEffect(() => cancel, [cancel])

  return {
    controlsRef,
    scrubRef,
    cancel,
    start(
      open?: (onInterrupted: () => void) => IScrub | undefined,
      onInterrupted: () => void = cancel,
    ) {
      const studio = getWorkbenchSync()
      if (editing.readOnly || !studio) {
        cancel()
        return false
      }
      const scrub = open ? open(onInterrupted) : studio.scrub()
      if (!scrub) {
        cancel()
        return false
      }
      scrubRef.current = {scrub, canEdit: editing.guard()}
      return true
    },
    finish() {
      const current = scrubRef.current
      scrubRef.current = null
      if (!current) return
      if (current.canEdit()) current.scrub.commit()
      else current.scrub.discard()
    },
  }
}
