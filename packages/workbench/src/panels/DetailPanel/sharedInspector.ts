import {Atom, val} from '@dreamerbird/dataverse'
import type {ISheetObject} from '@dreamerbird/core'
import {usePrism} from '@dreamerbird/react'
import type {ComponentType} from 'react'

export type InspectorSection =
  | 'scene'
  | 'transform'
  | 'material'
  | 'modeling'
  | 'parent'
  | 'path'
  | 'object'

export type InspectorProps = {
  section: InspectorSection
  object: ISheetObject | undefined
  nativePath: boolean
}
type Inspector = ComponentType<InspectorProps>

export const sharedInspectors = new Atom<ReadonlyMap<string, Inspector>>(
  new Map(),
)

export function useSharedInspector(projectId: string | undefined) {
  return usePrism(
    () =>
      projectId === undefined
        ? undefined
        : val(sharedInspectors.pointer).get(projectId),
    [projectId],
  )
}

export function registerSharedInspector(projectId: string, shared: Inspector) {
  const registered = new Map(sharedInspectors.get())
  registered.set(projectId, shared)
  sharedInspectors.set(registered)
  return () => {
    const current = new Map(sharedInspectors.get())
    if (current.get(projectId) !== shared) return
    current.delete(projectId)
    sharedInspectors.set(current)
  }
}
