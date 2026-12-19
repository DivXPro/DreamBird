import {getInteractionSnapshot} from '../interaction'
import {continuation, followSelectionHistory} from './continuation'
import {type Camera, Vector2} from 'three'
import {beginGesture} from './gesture'
import {groupSelection, beginGroupGesture, type MeshGesture} from './multiEdit'
import {
  selectMode,
  hasRoom,
  selectionModes,
  type Tool,
  type ToolRequest,
} from './operators'
import {viewportChord} from '../viewportKeymap'
import {
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  useState,
  useCallback,
  useRef,
} from 'react'
import type {ISheetObject} from '@dreamerbird/core'
import type {ModelingRuntime} from './runtime'
import type {FaceSelection} from './selection'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'

const idle = () => () => {}

// Subscribe to the mode, not the hovered triangle. Hover must not cause a
// render of the entire viewport. A replacement mesh owns a new pick epoch.
export function useSolidTools(
  runtime: ModelingRuntime,
  selected: ISheetObject<any>[],
  enabled: boolean,
  camera: Camera | null,
  canvasRef: {current: HTMLCanvasElement | null},
) {
  type Mount = NonNullable<ReturnType<typeof runtime.mounted.get>>
  const lastMounts = useRef<Mount[] | undefined>(undefined)
  const snapshot = useMemo(() => {
    let previous: Mount[] | undefined
    return () => {
      if (!selected.length || !runtime.config.enabled) return
      const next: Mount[] = []
      for (const obj of selected) {
        const binding = runtime.mounted.get(obj.address.objectKey)
        if (!binding || binding.controller.object !== obj) return
        next.push(binding)
      }
      // The host may republish or reorder the same object selection. Keep
      // the current edit session (including its focused element) until a
      // member is actually replaced, removed, or added.
      const current = lastMounts.current
      if (current && current.length === next.length) {
        if (current.every((m, i) => m === next[i])) return current
        const membership = new Set(next)
        if (current.every((m) => m.faces.read() && membership.has(m)))
          return current
      }
      if (!previous || next.some((m, i) => m !== previous![i])) previous = next
      return previous
    }
  }, [selected, runtime])
  const mounts = useSyncExternalStore(runtime.onMountChange, snapshot)
  useLayoutEffect(() => {
    lastMounts.current = mounts
  }, [mounts])
  useLayoutEffect(
    () => (enabled && mounts ? followSelectionHistory(mounts) : undefined),
    [enabled, mounts],
  )
  const mount = mounts?.[0]
  const group = useMemo(
    () => (mounts && mounts.length > 1 ? groupSelection(mounts) : undefined),
    [mounts],
  )
  const subscribe = useCallback(
    (notify: () => void) => {
      const cleanups = mounts?.flatMap((m) => [
        m.controller.subscribe(notify),
        m.faces.subscribe(notify),
      ])
      return () => cleanups?.forEach((fn) => fn())
    },
    [mounts],
  )
  // The dimensions are published optimistically. Keep the owning form until
  // the exact kernel reply has been written into the history transaction.
  const availability = useSyncExternalStore(subscribe, () => {
    if (!mounts) return 'unavailable'
    let saving = false
    for (const {controller} of mounts) {
      const {status} = controller.read()
      if (status === 'saving') saving = true
      else if (status !== 'ready') return 'unavailable'
    }
    return saving ? 'saving' : 'ready'
  })
  const ready = availability === 'ready'
  const selectionHasRoom = () =>
    !!mounts?.every(
      ({controller, faces}) =>
        (group && !faces.read()?.pinned) || hasRoom(controller.read().shape),
    )
  const room = useSyncExternalStore(subscribe, selectionHasRoom)
  const faces = group?.faces ?? mount?.faces
  const mode = useSyncExternalStore(
    faces?.subscribe ?? idle,
    () => faces?.read()?.mode,
  )
  useLayoutEffect(() => () => faces?.stop(), [faces])
  useLayoutEffect(() => {
    // Undo or rebuilding one mesh can invalidate only one pick epoch.
    // Never leave the other participants in a hidden edit mode.
    if (
      (!enabled && mode) ||
      (group && ready && !mode && mounts?.some((m) => m.faces.read()))
    )
      faces?.stop()
  }, [enabled, faces, mode, group, mounts, ready])
  const controller = mount?.controller
  const shared = controller && sharedUiEditing(controller.object)
  const mouse = useRef<Vector2 | undefined>(undefined)
  const [session, setSession] = useState<MeshGesture>()
  const [activeTool, setActiveTool] = useState<{
    faces: FaceSelection
    request: ToolRequest
  }>()
  const request = activeTool?.faces === faces ? activeTool?.request : undefined
  useLayoutEffect(() => {
    if (
      availability === 'unavailable' ||
      !enabled ||
      activeTool?.faces !== faces
    )
      setActiveTool(undefined)
  }, [enabled, availability, activeTool, faces])
  const gesture = session?.faces === faces ? session : undefined
  const start = useCallback(
    (tool: Tool, duplicate?: boolean) => {
      if (
        getInteractionSnapshot().busy ||
        !ready ||
        !faces ||
        !controller ||
        !camera ||
        !canvasRef.current ||
        !enabled ||
        gesture ||
        (shared &&
          (!shared.ready() ||
            (mounts?.some((m) => m.controller.read().shape.editable) &&
              !['G', 'R', 'S', 'E'].includes(tool)) ||
            !mounts?.every(
              ({controller}) =>
                sharedUiEditing(controller.object)?.accepts(
                  controller.read().shape.editable ? 'meshEdit' : 'modeling',
                ),
            )))
      )
        return
      const next = group
        ? beginGroupGesture(
            tool,
            mounts!,
            group,
            canvasRef.current,
            camera,
            mouse.current,
          )
        : beginGesture(
            tool,
            controller,
            faces,
            canvasRef.current,
            camera,
            mouse.current,
          )
      if (next) {
        const resume = continuation(mounts!)
        faces.stop()
        setSession({
          ...next,
          resume,
          duplicate,
          settings: duplicate
            ? {...next.settings, proportional: false}
            : next.settings,
        })
      }
    },
    [
      ready,
      faces,
      controller,
      camera,
      canvasRef,
      enabled,
      gesture,
      mounts,
      group,
      shared,
    ],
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
    canvas.addEventListener('pointermove', track)
    return () => {
      canvas.removeEventListener('pointermove', track)
    }
  }, [faces, controller, canvasRef, enabled, ready, gesture, start])
  // Keep the toolbar layout available while camera view suspends input.
  if (!faces || (!ready && !(request && availability === 'saving'))) return
  return {
    mode: gesture?.pick.mode ?? mode,
    multi: !!group,
    shared,
    pickLinked: () => {
      const p = mouse.current
      if (p) mount!.viewport?.pickLinked?.(faces, p.x, p.y)
    },
    members: group ? mounts : undefined,
    room,
    controller: mount!.controller,
    viewport: mount!.viewport,
    faces,
    inspecting: controller?.inspecting(),
    gesture,
    request,
    open: (request?: ToolRequest) => {
      if (
        request &&
        (getInteractionSnapshot().busy || (shared && !shared.ready()))
      )
        return
      setActiveTool(request ? {faces, request} : undefined)
    },
    start,
    close: (slide?: 'vertexSlide' | 'edgeSlide') => {
      setSession(undefined)
      if (slide && faces.read()?.pinned && selectionHasRoom())
        setActiveTool({faces, request: {group: 'meshEdit', initialOp: slide}})
    },
  }
}

export type SolidTools = NonNullable<ReturnType<typeof useSolidTools>>

export function solidShortcut(
  event: KeyboardEvent,
  faces: FaceSelection,
  canvas: HTMLCanvasElement | null,
) {
  if (
    !viewportChord(event) ||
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
