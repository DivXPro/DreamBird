export function activeModelPanel(root: ParentNode = document) {
  const panels = root.querySelectorAll<HTMLElement>('[data-model-panel]')
  return panels.item(panels.length - 1) ?? null
}

// Chords are physical keys. Keep IME, typing, dialog controls and browser
// accelerators out of the viewport unless a mode explicitly owns the chord.
export function viewportChord(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    (event.altKey && !['KeyZ', 'KeyA', 'KeyH'].includes(event.code)) ||
    event.metaKey ||
    // A popup may still have focus on its trigger. Closed lists can stay mounted.
    document.querySelector(
      'dialog[open], [data-model-dialog], [role=alertdialog], .cs-ui-popup[data-open]',
    ) ||
    activeModelPanel() ||
    event
      .composedPath()
      .some(
        (node) =>
          node instanceof HTMLElement &&
          (node.isContentEditable ||
            (node.matches(
              'input, textarea, select, [role=textbox], [role=combobox], dialog, [role=dialog]',
            ) &&
              !(
                node.matches('.cs-camera-actions [data-slot=select-trigger]') &&
                (event.code === 'Escape' || event.code === 'Numpad0')
              ))),
      )
  )
    return
  const key = event.code.replace(/^(Key|Digit)/, '')
  return (
    (event.altKey ? 'Alt+' : '') +
    (event.ctrlKey ? 'Ctrl+' : '') +
    (event.shiftKey ? 'Shift+' : '') +
    key
  )
}

// The same command IDs and keys drive the mesh palette and the
// object, path and pose handlers. Pose controls advertise only G and R.
export const transformOperators = {
  G: {id: 'transform.translate', label: 'translate', chord: 'G'},
  R: {id: 'transform.rotate', label: 'rotate', chord: 'R'},
  S: {id: 'transform.resize', label: 'scale', chord: 'S'},
} as const
const transforms = Object.values(transformOperators)

export function transformShortcut(
  event: KeyboardEvent,
  mode: 'object' | 'pose',
) {
  if (event.repeat) return
  const chord = viewportChord(event)
  if (chord === 'W' && mode === 'object') return 'select'
  const action = transforms.find((item) => item.chord === chord)?.label
  if (action === 'scale' && mode === 'pose') return
  return action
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
