import type {ISheet} from '@dreamerbird/core'
import {hasActiveEdit} from './interaction'
import {getSequenceEditorView} from '../runtime'
import {getPoseSession} from './poseMode/poseSession'

function hasFocusedEditor() {
  let element = document.activeElement
  while (element?.shadowRoot?.activeElement)
    element = element.shadowRoot.activeElement
  if (!element) return false
  return (
    (element instanceof HTMLElement && element.isContentEditable) ||
    element.matches(
      'textarea, select, input:not([type=button],[type=submit],[type=reset],[type=checkbox],[type=radio]), [contenteditable]:not([contenteditable=false]), [role=textbox]',
    )
  )
}

/** Cover pointer-down before a drag acquires a tool or creates a preview. */
export function trackHumanActivity(sheet: ISheet) {
  const pointers = new Set<number>()
  const down = (event: PointerEvent) => pointers.add(event.pointerId)
  const release = (event: PointerEvent) => pointers.delete(event.pointerId)
  const clear = () => pointers.clear()
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
    window.addEventListener('blur', clear)
  }
  return {
    isEditing() {
      return (
        typeof document === 'undefined' ||
        pointers.size > 0 ||
        hasActiveEdit() ||
        !!getPoseSession() ||
        !!getSequenceEditorView(sheet.sequence) ||
        hasFocusedEditor()
      )
    },
    dispose() {
      if (typeof window === 'undefined') return
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
      window.removeEventListener('blur', clear)
    },
  }
}
