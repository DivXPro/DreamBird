import {useLayoutEffect, useSyncExternalStore} from 'react'
import type {ISheetObject} from '@dreamerbird/core'
import type {ModelingRuntime} from './runtime'
import type {FaceSelection} from './selection'
import type {Mode} from './topology'

const idle = () => () => {}
export const selectionModes = ['vertex', 'edge', 'face'] as const

// Subscribe to the mode, not the hovered triangle. Hover must not cause a
// render of the entire viewport. A replacement mesh owns a new pick epoch.
export function useSolidTools(
  runtime: ModelingRuntime,
  selected: ISheetObject<any> | null,
  enabled: boolean,
) {
  const mount = useSyncExternalStore(runtime.onMountChange, () => {
    if (!selected || !runtime.config.enabled) return
    const binding = runtime.mounted.get(selected.address.objectKey)
    return binding?.controller.object === selected ? binding : undefined
  })
  const ready = useSyncExternalStore(
    mount?.controller.subscribe ?? idle,
    () => mount?.controller.read().status === 'ready',
  )
  const faces = mount?.faces
  const mode = useSyncExternalStore(
    faces?.subscribe ?? idle,
    () => faces?.read()?.mode,
  )
  useLayoutEffect(() => () => faces?.stop(), [faces])
  useLayoutEffect(() => {
    if (!enabled && mode) faces?.stop()
  }, [enabled, faces, mode])
  if (!enabled || !faces || !ready) return
  return {mode, faces}
}

export type SolidTools = NonNullable<ReturnType<typeof useSolidTools>>

// Toolbar and number keys select a mode, even if the same key is pressed
// twice. The inspector's toggle buttons still support leaving edit mode.
export function selectMode(faces: FaceSelection, next: Mode) {
  if (faces.read()?.mode !== next) faces.toggle(next)
}

export function solidShortcut(
  event: KeyboardEvent,
  faces: FaceSelection,
  canvas: HTMLCanvasElement | null,
) {
  if (
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    event.isComposing
  )
    return
  const target = event.composedPath()[0]
  const toggle = event.key === 'Tab'
  if (
    target !== document.body &&
    target !== canvas &&
    (toggle ||
      !(target instanceof HTMLElement && target.closest('[data-solid-tools]')))
  )
    return
  const active = faces.read()
  const digit = ['Digit1', 'Digit2', 'Digit3'].indexOf(event.code)
  const exit = event.key === 'Escape'
  if (!toggle && !(active && (exit || digit >= 0))) return
  event.preventDefault()
  if (event.repeat) return
  if (exit || (toggle && active)) faces.stop()
  else selectMode(faces, toggle ? 'face' : selectionModes[digit])
}
