import {useCallback, useState} from 'react'
import type {PathMenuRequest} from './CameraPath'
import {getInteractionSnapshot} from './interaction'

type Position = {x: number; y: number}
type Targets = {
  path: PathMenuRequest
  object: Position & {key: string}
  camera: Position & {cameraKey: string}
  anchor: Position & {key: string}
}
type Kind = keyof Targets
type Menu = {[K in Kind]: {kind: K; target: Targets[K]}}[Kind]

// A late dismissal of one menu cannot close a different menu opened since.
export function useCanvasMenus() {
  const [menu, set] = useState<Menu | null>(null)
  const open = useCallback((next: Menu) => {
    if (!getInteractionSnapshot().busy) set(next)
  }, [])
  const close = useCallback(
    (kind?: Kind) => set((old) => (!kind || old?.kind === kind ? null : old)),
    [],
  )
  const remove = useCallback(
    (kind: string, key: string) =>
      set((old) => {
        if (!old || kind !== old.kind) return old
        const id =
          old.kind === 'path'
            ? old.target.metaKey
            : old.kind === 'camera'
              ? old.target.cameraKey
              : old.target.key
        return id === key ? null : old
      }),
    [],
  )
  return {menu, open, close, remove}
}
