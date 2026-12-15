import type React from 'react'

export function confirmOnEnter(commit: () => void) {
  return (event: React.KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation()
    if (
      event.nativeEvent.isComposing ||
      event.key !== 'Enter' ||
      event.target instanceof HTMLButtonElement ||
      (event.target instanceof Element &&
        !!event.target.closest('[role=combobox],[role=checkbox],[role=slider]'))
    )
      return
    event.preventDefault()
    commit()
  }
}
