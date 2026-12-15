import {basicFSM} from '@dreamerbird/utils/basicFSM'
import type {ChodrialElement} from './chordialInternals'
import {findChodrialByDomNode} from './chordialInternals'
import {prism, val} from '@dreamerbird/dataverse'
import {getProjectUserEditing} from '@dreamerbird/workbench/projectUserEditing'

export const contextActor = basicFSM<
  | {type: 'rclick'; mouseEvent: MouseEvent}
  | {type: 'requestClose'; element: ChodrialElement},
  | {
      element: ChodrialElement
      originalMouseEvent: MouseEvent
      canSelect?: () => boolean
    }
  | undefined
>((t) => {
  let unsubscribeCancel: (() => void) | undefined

  function idle() {
    unsubscribeCancel?.()
    unsubscribeCancel = undefined
    t('idle', undefined, (e) => {
      switch (e.type) {
        case 'rclick':
          const chordialEl = findChodrialByDomNode(e.mouseEvent.target)
          if (chordialEl) {
            active(e.mouseEvent, chordialEl)
          }
          break
        default:
          break
      }
    })
  }

  function active(originalEvent: MouseEvent, originalEl: ChodrialElement) {
    originalEvent.preventDefault()
    originalEvent.stopPropagation()
    const projectId = originalEl.menuProjectId
    const editing =
      projectId === undefined ? undefined : getProjectUserEditing(projectId)
    if (editing?.readOnly) return idle()
    const canEdit = editing?.guard()

    unsubscribeCancel?.()
    unsubscribeCancel = editing?.onCancel(idle)
    t(
      'active',
      {
        element: originalEl,
        originalMouseEvent: originalEvent,
        canSelect: () =>
          originalEl.menuProjectId === projectId && (canEdit?.() ?? true),
      },
      (e) => {
        switch (e.type) {
          case 'rclick':
            const newEl = findChodrialByDomNode(e.mouseEvent.target)
            if (!newEl) return idle()
            active(e.mouseEvent, newEl)
            break
          case 'requestClose':
            if (e.element === originalEl) {
              idle()
            }
            break
        }
      },
    )
  }

  idle()
})({name: 'contextActor'})

export const contextStatus = prism(() => val(contextActor.pointer))
