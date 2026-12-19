import {useCallback, useSyncExternalStore} from 'react'
import type {ISheetObject} from '@dreamerbird/core'
import type {SharedRig} from './domainIK'

type ObjectRef = ISheetObject<any>

export type SharedUiEdit = {
  object: ObjectRef
  operation: string
  upload?: Uint8Array
  args: unknown[]
  options?: Record<string, unknown>
}

export type SharedUiEditing = {
  accepts(operation: string): boolean
  ready(): boolean
  revision(): number
  ikPoints(): SharedRig['points'] | undefined
  subscribe(listener: () => void): () => void
  submit(
    edits: SharedUiEdit[],
    base: number,
    signal?: AbortSignal,
  ): Promise<boolean>
}

export type SharedTextureAssets = {
  /** Optional non-image asset store. Register IDs with the authority before resolving. */
  uploadFile?(file: File): Promise<string>
  upload(file: File): Promise<string>
  read(id: string): Promise<Blob>
}

export function sharedTextureAssets(object?: ObjectRef) {
  return object?.address && projects.get(object.address.projectId)?.textures
}

type ProjectEditing = {
  textures?: SharedTextureAssets
  accepts(object: ObjectRef, operation: string): boolean
  ready(): boolean
  revision(): number
  ikPoints?(object: ObjectRef): SharedRig['points'] | undefined
  subscribe(listener: () => void): () => void
  submit: SharedUiEditing['submit']
}

const projects = new Map<string, ProjectEditing>()
const objects = new WeakMap<
  ObjectRef,
  {project: ProjectEditing; editing: SharedUiEditing}
>()
const subscribers = new Map<string, Set<() => void>>()
const empty = () => () => {}

export function registerSharedUiEditing(
  projectId: string,
  api: ProjectEditing,
) {
  projects.set(projectId, api)
  subscribers.get(projectId)?.forEach((listener) => listener())
  return () => {
    if (projects.get(projectId) !== api) return
    projects.delete(projectId)
    subscribers.get(projectId)?.forEach((listener) => listener())
  }
}

export function sharedUiEditing(
  object: ObjectRef | undefined,
): SharedUiEditing | undefined {
  const projectId = object?.address?.projectId
  if (!object || !projectId) return
  const project = projects.get(projectId)
  if (!project) return
  const existing = objects.get(object)
  if (existing?.project === project) return existing.editing
  const current = () =>
    projects.get(projectId) === project ? project : undefined
  const editing: SharedUiEditing = {
    accepts: (operation) => !!current()?.accepts(object, operation),
    ready: () => !!current()?.ready(),
    revision: () => current()?.revision() ?? -1,
    ikPoints: () => current()?.ikPoints?.(object),
    subscribe: (listener) => current()?.subscribe(listener) ?? empty(),
    submit: async (edits, base, signal) =>
      (await current()?.submit(edits, base, signal)) ?? false,
  }
  objects.set(object, {project, editing})
  return editing
}

export function useSharedUiEditing(
  object: ObjectRef | undefined,
  operation: string,
) {
  const projectId = object?.address?.projectId
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!projectId) return empty()
      let listeners = subscribers.get(projectId)
      if (!listeners) subscribers.set(projectId, (listeners = new Set()))
      let unsubscribe = empty()
      const update = () => {
        unsubscribe()
        unsubscribe = projects.get(projectId)?.subscribe(listener) ?? empty()
        listener()
      }
      listeners.add(update)
      update()
      return () => {
        unsubscribe()
        listeners.delete(update)
        if (!listeners.size) subscribers.delete(projectId)
      }
    },
    [projectId],
  )
  return useSyncExternalStore(
    subscribe,
    () => {
      const api = object && sharedUiEditing(object)
      return api?.accepts(operation) ? api : undefined
    },
    () => undefined,
  )
}
