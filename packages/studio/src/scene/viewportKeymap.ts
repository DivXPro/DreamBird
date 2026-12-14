// Chords are physical keys. Keep IME, typing, dialog controls and browser
// accelerators out of the viewport unless a mode explicitly owns the chord.
export function viewportChord(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    event.metaKey ||
    event
      .composedPath()
      .some(
        (node) =>
          node instanceof HTMLElement &&
          (node.isContentEditable ||
            node.matches(
              'input, textarea, select, [role=textbox], [role=combobox], dialog, [role=dialog]',
            )),
      )
  )
    return
  const key = event.code.replace(/^(Key|Digit)/, '')
  return (event.ctrlKey ? 'Ctrl+' : '') + (event.shiftKey ? 'Shift+' : '') + key
}

export function transformShortcut(
  event: KeyboardEvent,
  mode: 'object' | 'pose',
) {
  if (event.repeat) return
  switch (viewportChord(event)) {
    case 'G':
      return 'translate'
    case 'R':
      return 'rotate'
    case 'S':
      return mode === 'object' ? 'scale' : undefined
    case 'W':
      return mode === 'object' ? 'select' : undefined
    default:
      return undefined
  }
}

// Return undefined for a non-numeric key; empty string clears the override.
export function editNumber(previous: string, key: string) {
  if (key === 'Backspace') return previous.slice(0, -1)
  if (key === '-')
    return previous.startsWith('-') ? previous.slice(1) : '-' + previous
  if (!/^[0-9.,]$/.test(key) || previous.length >= 14) return
  const next = previous + key.replace(',', '.')
  if (/^-?\d*\.?\d*$/.test(next)) return next
}
