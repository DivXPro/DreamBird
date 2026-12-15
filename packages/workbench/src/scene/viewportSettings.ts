import type {Influence} from './modeling/editable'
import {useSyncExternalStore} from 'react'

export type ViewportSettings = {
  cursor: [number, number, number]
  pivot: 'median' | 'active' | 'cursor' | 'individual'
  orientation: 'global' | 'local'
  snap: boolean
  snapTarget: 'increment' | 'vertex' | 'edge' | 'face'
  proportional?: boolean
  influence?: Influence
  radius?: number
  step: number
}

export type TransformStatus = {
  snap?: boolean
  fine?: boolean
} & (
  | {
      mode: 'translate' | 'rotate' | 'scale'
      modal?: boolean
      axis?: string
      value: string
    }
  // Mesh gestures render their measurement beside the pointer.
  | {mode: 'gesture'; fixed: boolean}
)

// The Workbench chrome and R3F live in separate React roots. Scope transient
// workspace state to their common canvas, outside the project undo history.
function channel<T>(initial: T) {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    read: () => value,
    write(next: T) {
      if (next === value) return
      value = next
      listeners.forEach((listener) => listener())
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

function workspace() {
  return {
    settings: channel<ViewportSettings>({
      cursor: [0, 0, 0],
      pivot: 'median',
      orientation: 'global',
      snap: false,
      snapTarget: 'increment',
      step: 0.1,
      proportional: false,
      radius: 1,
    }),
    status: channel<TransformStatus | null>(null),
  }
}

const workspaces = new WeakMap<
  HTMLCanvasElement,
  ReturnType<typeof workspace>
>()
const initial = workspace()
function state(canvas: HTMLCanvasElement | null) {
  if (!canvas) return initial
  let current = workspaces.get(canvas)
  if (!current) {
    current = workspace()
    workspaces.set(canvas, current)
  }
  return current
}

export function readSettings(canvas: HTMLCanvasElement) {
  return state(canvas).settings.read()
}

export function patchSettings(
  canvas: HTMLCanvasElement,
  patch: Partial<ViewportSettings>,
) {
  const settings = state(canvas).settings
  const next = {...settings.read(), ...patch}
  if (
    !next.cursor.every(Number.isFinite) ||
    !Number.isFinite(next.step) ||
    (next.radius !== undefined &&
      !(next.radius >= 0.001 && next.radius <= 10000)) ||
    next.step < 0.001
  )
    return
  settings.write(next)
}

export function useViewportSettings(canvas: HTMLCanvasElement | null) {
  const {settings} = state(canvas)
  return useSyncExternalStore(
    settings.subscribe,
    settings.read,
    initial.settings.read,
  )
}

export function setTransformStatus(
  canvas: HTMLCanvasElement,
  status: TransformStatus | null,
) {
  state(canvas).status.write(status)
}

export function useTransformStatus(canvas: HTMLCanvasElement | null) {
  const {status} = state(canvas)
  return useSyncExternalStore(
    status.subscribe,
    status.read,
    initial.status.read,
  )
}
