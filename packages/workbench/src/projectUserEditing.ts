import {useLayoutEffect, useRef, useSyncExternalStore} from 'react'
import type {IScrub, ISheetObject} from '@dreamerbird/core'

type Listener = () => void

export type KeyframeOperation = 'camera' | 'path' | 'transform_key'

type KeyframeEditing = {
  properties: Record<KeyframeOperation, readonly string[]>
  forObject(object: ISheetObject<any>):
    | {
        ready(): boolean
        accepts(operation: KeyframeOperation): boolean
        revision(): number
        submit(
          edits: {
            object: ISheetObject<any>
            operation: KeyframeOperation
            args: unknown[]
          }[],
          base: number,
        ): Promise<boolean>
      }
    | undefined
}

const keyframeEditors = new Map<string, KeyframeEditing>()

export function registerKeyframeEditing(
  projectId: string,
  editor: KeyframeEditing,
) {
  keyframeEditors.set(projectId, editor)
  return () => {
    if (keyframeEditors.get(projectId) === editor)
      keyframeEditors.delete(projectId)
  }
}

export function getKeyframeEditing(projectId: string) {
  return keyframeEditors.get(projectId)
}

export type SharedTransform = 'position' | 'rotate' | 'scale'
export interface TransformEditing {
  accepts(object: ISheetObject<any>, operation: SharedTransform): boolean
  subscribe(listener: Listener): () => void
  begin(
    objects: ISheetObject<any>[],
    operation: SharedTransform,
  ): IScrub | undefined
}

const transforms = new Map<string, TransformEditing>()
const transformListeners = new Set<Listener>()

export function registerTransformEditing(
  projectId: string,
  editor: TransformEditing,
) {
  transforms.set(projectId, editor)
  const notify = () => transformListeners.forEach((listener) => listener())
  const unsubscribe = editor.subscribe(notify)
  notify()
  return () => {
    unsubscribe()
    if (transforms.get(projectId) !== editor) return
    transforms.delete(projectId)
    notify()
  }
}

function subscribeTransforms(listener: Listener) {
  transformListeners.add(listener)
  return () => {
    transformListeners.delete(listener)
  }
}

export function useTransformEditing(
  object: ISheetObject<any>,
  operation: SharedTransform | undefined,
) {
  const read = () => {
    if (!operation) return
    const editor = transforms.get(object.address.projectId)
    return editor?.accepts(object, operation) ? editor : undefined
  }
  return useSyncExternalStore(
    operation ? subscribeTransforms : subscribeToNothing,
    read,
    read,
  )
}

export type ProjectUserEditing = {
  readonly readOnly: boolean
  subscribe(listener: Listener): () => void
  onCancel(listener: Listener): () => void
  guard(): () => boolean
}

class ProjectEditingState implements ProjectUserEditing {
  private locked = false
  private epoch = 0
  private readonly listeners = new Set<Listener>()
  private readonly cancelListeners = new Set<Listener>()

  get readOnly(): boolean {
    return this.locked
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onCancel = (listener: Listener): (() => void) => {
    this.cancelListeners.add(listener)
    return () => this.cancelListeners.delete(listener)
  }

  guard = (): (() => boolean) => {
    const epoch = this.epoch
    return () => this.epoch === epoch && !this.locked
  }

  setReadOnly(readOnly: boolean): void {
    if (this.locked === readOnly) return
    this.locked = readOnly
    this.epoch += 1
    if (readOnly) {
      for (const listener of [...this.cancelListeners]) listener()
    }
    for (const listener of [...this.listeners]) listener()
  }
}

const states = new Map<string, ProjectEditingState>()

export function getProjectUserEditing(projectId: string): ProjectUserEditing {
  return getState(projectId)
}

export function setProjectReadOnly(projectId: string, readOnly: boolean): void {
  getState(projectId).setReadOnly(readOnly)
}

export function isProjectReadOnly(projectId: string): boolean {
  return states.get(projectId)?.readOnly ?? false
}

export function hasReadOnlyProjects(): boolean {
  for (const state of states.values()) {
    if (state.readOnly) return true
  }
  return false
}

function getState(projectId: string): ProjectEditingState {
  let state = states.get(projectId)
  if (!state) {
    state = new ProjectEditingState()
    states.set(projectId, state)
  }
  return state
}

function subscribeToNothing(): () => void {
  return () => {}
}

export function useProjectReadOnly(projectId: string | undefined): boolean {
  const editing =
    projectId === undefined ? undefined : getProjectUserEditing(projectId)
  return useSyncExternalStore(
    editing ? editing.subscribe : subscribeToNothing,
    () => editing?.readOnly ?? false,
    () => false,
  )
}

export function useProjectUserEditingCancel(
  projectId: string | undefined,
  listener: Listener,
): void {
  const listenerRef = useRef(listener)
  listenerRef.current = listener

  useLayoutEffect(() => {
    if (projectId === undefined) return
    return getProjectUserEditing(projectId).onCancel(() => {
      listenerRef.current()
    })
  }, [projectId])
}
