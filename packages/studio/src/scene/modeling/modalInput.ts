import type React from 'react'

// Leave native editing menus available in text and number fields. The
// dialog's cancel handler owns preview rollback and selection restoration.
export function cancelOnRightClick(event: React.MouseEvent<HTMLDialogElement>) {
  if (
    event.defaultPrevented ||
    (event.target instanceof Element &&
      event.target.closest('input,textarea,select,[contenteditable=true]'))
  )
    return
  event.preventDefault()
  event.stopPropagation()
  event.currentTarget.dispatchEvent(new Event('cancel', {cancelable: true}))
}

export function confirmOnEnter(commit: () => void) {
  return (event: React.KeyboardEvent<HTMLDialogElement>) => {
    event.stopPropagation()
    if (
      event.nativeEvent.isComposing ||
      event.key !== 'Enter' ||
      event.target instanceof HTMLButtonElement ||
      event.target instanceof HTMLSelectElement
    )
      return
    event.preventDefault()
    commit()
  }
}
