import {useLayoutEffect, useRef, useSyncExternalStore} from 'react'
import type {IScrub, ISheet, ISheetObject} from '@dreamerbird/core'

type Listener = () => void

export type KeyframeOperation =
  | 'camera'
  | 'path'
  | 'transform_key'
  | 'modeling_key'

type AdditionalKeyframeOperation = 'pose_key' | 'gesture' | 'property'
type KeyframeEditing = {
  maxEdits: number
  properties: Record<
    Exclude<KeyframeOperation, 'modeling_key'>,
    readonly string[]
  > & {modeling_key?: readonly string[]} & Partial<
      Record<AdditionalKeyframeOperation, readonly string[]>
    >
  forObject(object: ISheetObject<any>):
    | {
        ready(): boolean
        accepts(
          operation: KeyframeOperation | AdditionalKeyframeOperation,
        ): boolean
        revision(): number
        submit(
          edits: {
            object: ISheetObject<any>
            operation: KeyframeOperation | AdditionalKeyframeOperation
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
  registration: Omit<KeyframeEditing, 'maxEdits'> & {maxEdits?: number},
) {
  const editor = {...registration, maxEdits: registration.maxEdits ?? 64}
  keyframeEditors.set(projectId, editor)
  transformListeners.forEach((listener) => listener())
  return () => {
    if (keyframeEditors.get(projectId) === editor) {
      keyframeEditors.delete(projectId)
      transformListeners.forEach((listener) => listener())
    }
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

export type OutlineCommand = {uid: string; operation: string; args: unknown[]}
export type OutlineEditing = {
  structureParents?(uid: string):
    | {
        current: string
        candidates: readonly {uid: string; key: string}[]
      }
    | undefined
  canUploadFile?: boolean
  readPropertyImage?(id: string): Promise<Blob>
  uploadPropertyAsset?(
    file: File,
    kind: 'image' | 'file',
  ): Promise<string | null>
  ownsSheet?(sheet: ISheet): boolean
  owns?(object: ISheetObject<any>): boolean
  sheetInstanceId: string
  ready(): boolean
  revision(): number
  target(key: string): {uid: string; operations: readonly string[]} | undefined
  accepts(uid: string, operation: string): boolean
  submit(commands: OutlineCommand[], base: number): Promise<boolean>
  subscribe(listener: Listener): () => void
}

const outlineEditors = new Map<string, OutlineEditing>()
const outlineListeners = new Set<Listener>()

export function getOutlineEditing(projectId: string) {
  return outlineEditors.get(projectId)
}

export function registerOutlineEditing(
  projectId: string,
  editor: OutlineEditing,
) {
  outlineEditors.set(projectId, editor)
  const notify = () => outlineListeners.forEach((fn) => fn())
  const off = editor.subscribe(notify)
  notify()
  return () => {
    off()
    if (outlineEditors.get(projectId) !== editor) return
    outlineEditors.delete(projectId)
    notify()
  }
}

function subscribeOutline(listener: Listener) {
  outlineListeners.add(listener)
  return () => {
    outlineListeners.delete(listener)
  }
}

export function useOutlineEditing(address: {
  projectId: string
  sheetId: string
  sheetInstanceId: string
}) {
  const editor = useSyncExternalStore(subscribeOutline, () =>
    getOutlineEditing(address.projectId),
  )
  useSyncExternalStore(subscribeOutline, () =>
    editor?.ready() ? editor.revision() : -1,
  )
  return address.sheetId === 'Scene' &&
    editor?.sheetInstanceId === address.sheetInstanceId
    ? editor
    : undefined
}

export function useKeyframeEditing(
  object: ISheetObject<any>,
): KeyframeOperation | undefined {
  const read = () => {
    const editor = getKeyframeEditing(object.address.projectId)?.forObject(
      object,
    )
    return (['path', 'camera', 'transform_key'] as const).find(
      (op) => editor?.accepts(op),
    )
  }
  return useSyncExternalStore(subscribeTransforms, read, read)
}

type SequenceLengthEditing = {
  sheetInstanceId: string
  ready(): boolean
  revision(): number
  submit(length: number, base: number): Promise<boolean>
  subscribe(listener: Listener): () => void
}
const lengths = new Map<string, SequenceLengthEditing>()
export function registerSequenceLengthEditing(
  projectId: string,
  editor: SequenceLengthEditing,
) {
  lengths.set(projectId, editor)
  const notify = () => lengthListeners.forEach((fn) => fn())
  const off = editor.subscribe(notify)
  notify()
  return () => {
    off()
    if (lengths.get(projectId) !== editor) return
    lengths.delete(projectId)
    notify()
  }
}
export function getSequenceLengthEditing(projectId: string) {
  return lengths.get(projectId)
}

const lengthListeners = new Set<Listener>()
function subscribeLength(listener: Listener) {
  lengthListeners.add(listener)
  return () => {
    lengthListeners.delete(listener)
  }
}
export function useSequenceLengthEditing(
  address:
    | {projectId: string; sheetId: string; sheetInstanceId: string}
    | undefined,
) {
  const read = () => {
    if (address?.sheetId !== 'Scene') return
    const editor = lengths.get(address.projectId)
    return editor?.sheetInstanceId === address.sheetInstanceId && editor.ready()
      ? editor
      : undefined
  }
  return useSyncExternalStore(subscribeLength, read, read)
}
