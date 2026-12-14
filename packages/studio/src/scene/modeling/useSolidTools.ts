import {type Camera, Vector2} from 'three'
import {shortcuts, beginGesture, type Gesture, type Tool} from './gesture'
import {
  useLayoutEffect,
  useSyncExternalStore,
  useState,
  useCallback,
  useRef,
} from 'react'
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
  camera: Camera | null,
  canvasRef: {current: HTMLCanvasElement | null},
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
  const controller = mount?.controller
  const mouse = useRef<Vector2 | undefined>(undefined)
  const [session, setSession] = useState<Gesture>()
  const gesture = session?.faces === faces ? session : undefined
  const start = useCallback(
    (tool: Tool) => {
      if (
        !ready ||
        !faces ||
        !controller ||
        !camera ||
        !canvasRef.current ||
        !enabled ||
        gesture
      )
        return
      const next = beginGesture(
        tool,
        controller,
        faces,
        canvasRef.current,
        camera,
        mouse.current,
      )
      if (next) {
        faces.stop()
        setSession(next)
      }
    },
    [ready, faces, controller, camera, canvasRef, enabled, gesture],
  )
  useLayoutEffect(() => {
    if (!ready || !enabled || gesture !== session) setSession(undefined)
  }, [enabled, ready, gesture, session])
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !faces || !enabled || !ready || gesture) return
    const track = (e: PointerEvent) => {
      const bounds = canvas.getBoundingClientRect()
      mouse.current = new Vector2(
        e.clientX - bounds.left,
        e.clientY - bounds.top,
      )
    }
    const key = (e: KeyboardEvent) => {
      if (
        !faces.read() ||
        !controller?.isExact() ||
        e.defaultPrevented ||
        e.ctrlKey ||
        e.shiftKey ||
        e.metaKey ||
        e.altKey ||
        e.isComposing ||
        e.repeat
      )
        return
      const target = e.composedPath()[0]
      if (target instanceof HTMLSelectElement) return
      if (
        target !== canvas &&
        target !== document.body &&
        !(target instanceof HTMLElement && target.closest('[data-solid-tools]'))
      )
        return
      const tool = (Object.keys(shortcuts) as Tool[]).find(
        (k) => 'Key' + k === e.code,
      )
      if (!tool) return
      e.stopImmediatePropagation()
      e.preventDefault()
      start(tool)
    }
    canvas.addEventListener('pointermove', track)
    window.addEventListener('keydown', key, true)
    return () => {
      canvas.removeEventListener('pointermove', track)
      window.removeEventListener('keydown', key, true)
    }
  }, [faces, controller, canvasRef, enabled, ready, gesture, start])
  if (!enabled || !faces || !ready) return
  return {
    mode: gesture?.pick.mode ?? mode,
    faces,
    inspecting: controller?.inspecting(),
    gesture,
    start,
    close: () => setSession(undefined),
  }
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
  if (target instanceof HTMLSelectElement) return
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
