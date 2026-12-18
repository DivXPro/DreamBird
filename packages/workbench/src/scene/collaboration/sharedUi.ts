import {getWorkbenchSync} from '@dreamerbird/core'
import type {ISheetObject, IScrub} from '@dreamerbird/core'
import {registerTransformEditing} from '../../runtime'
import {getInteractionSnapshot} from '../interaction'
import {protectSharedProject} from '../agent/registry'
import type {WorkbenchHandle} from '../config'
import {getGizmoTargets} from '../PlacementManager'
import type {SharedClient, SharedView} from './client'
import {sharedTargets} from './domain'
import type {
  SharedCode,
  SharedEdit,
  SharedLease,
  SharedSnapshot,
} from './shared'

type ObjectRef = ISheetObject<any>
type SharedTransform = 'position' | 'rotate' | 'scale'
type Target = ReturnType<typeof sharedTargets>[number]
type Point = Pick<Target, 'uid' | 'key'> & {
  x: number
  y: number
  position: number[]
}
type Preview = {
  scrub: IScrub
  operation: SharedTransform
  lostLease: (lease: SharedLease | undefined) => boolean
  conflicts: (snapshot: SharedSnapshot, targets: Target[]) => boolean
  interrupt: (code: SharedCode) => void
  suspend: () => void
  resume: () => void
}
type Draft = {
  id: number
  base: number
  edits: SharedEdit[]
  requestId?: string
  code?: SharedCode
}
type EditorView = SharedView & {
  revision: number
  draft?: Draft
  drafts: readonly Draft[]
  issue?: SharedCode
  editing: boolean
  visible: boolean
  targets: Target[]
}
export type SharedWorkbench = Awaited<ReturnType<typeof connectSharedWorkbench>>

function edit(
  uid: string,
  object: ObjectRef,
  operation: SharedTransform,
): SharedEdit {
  const {x, y, z} =
    object.value[operation === 'rotate' ? 'rotation' : operation]
  const values = [x, y, z].map((value) =>
    operation === 'rotate' ? (value * 180) / Math.PI : value,
  )
  return {uid, source: 'target | ' + operation + '(' + values.join(', ') + ')'}
}

export async function connectSharedWorkbench(
  studio: WorkbenchHandle,
  client: SharedClient,
) {
  const api = getWorkbenchSync()
  if (!api || !studio.ready || !client.view().snapshot)
    throw new Error('Join the scene and wait for Workbench before connecting')
  protectSharedProject(studio.sceneProps.project)
  await studio.setReadOnly(true)
  const projectId = studio.sceneProps.project.address.projectId
  const listeners = new Set<() => void>()
  let active: Preview | undefined
  let finishing = false
  let closed = false
  let revision = -1
  let targets: Target[] = []
  let drafts: Draft[] = []
  let nextDraftId = 0
  let issue: SharedCode | undefined
  let visible = true
  let closeResult: ReturnType<SharedClient['close']> | undefined
  let readPoints: () => Point[] = () => []
  let state: EditorView
  const canEdit = () => {
    const {status, error} = client.view()
    return (
      !closed &&
      status?.canEdit !== false &&
      error?.code !== 'DENIED' &&
      error?.code !== 'DISABLED'
    )
  }
  const forObject = (obj: ObjectRef) =>
    targets.find(
      (t) =>
        t.key === obj.address.objectKey &&
        obj.address.sheetId === 'Scene' &&
        obj.address.projectId === projectId,
    )
  const accepts = (obj: ObjectRef, operation: SharedTransform) =>
    canEdit() && !!forObject(obj)?.operations.includes(operation)
  function supportsMode(
    objects: ObjectRef[],
    mode: 'select' | 'translate' | 'rotate' | 'scale',
  ) {
    if (mode === 'select') return true
    if (!objects.length || (mode !== 'translate' && objects.length !== 1))
      return false
    return objects.every((obj) =>
      accepts(obj, mode === 'translate' ? 'position' : mode),
    )
  }
  function publish() {
    if (closed) return
    state = {
      ...client.view(),
      revision,
      draft: drafts[0],
      drafts,
      issue,
      editing: !!active || finishing,
      visible,
      targets,
    }
    listeners.forEach((listener) => listener())
  }
  function sync(view: SharedView) {
    if (closed) return
    const pendingDraft = drafts.find((entry) => entry.requestId)
    if (pendingDraft && pendingDraft.requestId === view.receipt?.requestId) {
      removeDraft(pendingDraft.id)
      issue = undefined
    } else if (pendingDraft && !view.pending && view.error) {
      saveDraft({...pendingDraft, requestId: undefined, code: view.error.code})
      issue = view.error.code
    }
    const error = view.error?.code
    if (view.status?.canEdit === false || error === 'DENIED')
      active?.interrupt('DENIED')
    else if (
      error === 'DISABLED' ||
      (error === 'EXPIRED' && active?.lostLease(view.lease))
    )
      active?.interrupt(error)
    const snapshot = view.snapshot
    if (snapshot && snapshot.revision > revision) {
      const next = sharedTargets(snapshot.state)
      if (active?.conflicts(snapshot, next)) active.interrupt('CONFLICT')
      active?.suspend()
      try {
        studio.applySceneState(snapshot.state)
        targets = next
        revision = snapshot.revision
      } catch {
        issue = 'INVALID'
      } finally {
        active?.resume()
      }
    }
    publish()
  }
  function presence() {
    if (closed) return
    const selection = api!.selection.flatMap((item) => {
      if (!('objectKey' in item.address)) return []
      const t = forObject(item as ObjectRef)
      return t ? [t.uid] : []
    })
    void client.presence(selection, active?.operation ?? '')
  }
  function begin(
    objects: ObjectRef[],
    operation: SharedTransform,
    onInterrupted?: () => void,
  ): IScrub | undefined {
    const view = client.view()
    if (
      closed ||
      active ||
      finishing ||
      view.pending ||
      view.lease ||
      !objects.length
    )
      return
    if (
      !view.online ||
      view.snapshot?.revision !== revision ||
      !objects.every((obj) => accepts(obj, operation))
    ) {
      issue = !view.online ? 'OFFLINE' : 'INVALID'
      publish()
      return
    }
    const base = revision
    const initial = objects.map((obj) => forObject(obj)!)
    const edits = initial.map((t, i) => edit(t.uid, objects[i], operation))
    const saved = drafts.find((entry) =>
      entry.edits.some(({uid}) => initial.some((target) => target.uid === uid)),
    )
    if (saved) {
      issue = saved.code
      publish()
      return
    }
    let preview = api!.scrub()
    let captured: Parameters<IScrub['capture']>[0] | undefined
    let ended = false
    let lease: SharedLease | undefined
    issue = undefined
    const acquired = client.begin(edits, base)
    void acquired.then((result) => {
      if (ended) return
      if (result.ok) {
        lease = result.lease
        return
      }
      end(false, result.code)
    })
    function end(commit: boolean, interrupted?: SharedCode) {
      if (ended) return
      ended = true
      const moved = objects.map((obj, i) =>
        edit(initial[i].uid, obj, operation),
      )
      preview.discard()
      active = undefined
      const changed =
        captured && moved.some((value, i) => value.source !== edits[i].source)
      if (interrupted) {
        if (changed)
          saveDraft({id: nextDraftId++, base, edits: moved, code: interrupted})
        issue = interrupted
        if (!closed) void client.cancel()
        onInterrupted?.()
        presence()
        publish()
        return
      }
      if (!commit || !changed) {
        if (!closed) void client.cancel()
        presence()
        publish()
        return
      }
      void submitDraft({id: nextDraftId++, base, edits: moved}, acquired)
    }
    const scrub: IScrub = {
      capture(fn) {
        if (ended) return
        captured = fn
        preview.capture(fn)
      },
      reset() {
        if (ended) return
        captured = undefined
        preview.reset()
      },
      commit: () => end(true),
      discard: () => end(false),
    }
    active = {
      scrub,
      operation,
      lostLease: (current) => !!lease && current?.id !== lease.id,
      conflicts(snapshot, next) {
        if (
          initial.some(
            ({uid, key}) =>
              !next.some(
                (target) =>
                  target.uid === uid &&
                  target.key === key &&
                  target.operations.includes(operation),
              ),
          )
        )
          return true
        const scope = lease ?? client.view().lease
        return !!(
          scope &&
          (scope.exclusive ||
            [...scope.reads, ...scope.writes].some(
              (key) => (snapshot.versions[key]?.revision ?? 0) > base,
            ))
        )
      },
      interrupt: (code) => end(false, code),
      suspend: () => preview.discard(),
      resume() {
        preview = api!.scrub()
        if (captured) preview.capture(captured)
      },
    }
    presence()
    publish()
    return scrub
  }
  function saveDraft(draft: Draft) {
    drafts = drafts.some(({id}) => id === draft.id)
      ? drafts.map((entry) => (entry.id === draft.id ? draft : entry))
      : [...drafts, draft]
  }
  function removeDraft(id: number) {
    drafts = drafts.filter((entry) => entry.id !== id)
  }
  async function submitDraft(
    next: Draft,
    acquired?: ReturnType<SharedClient['begin']>,
  ) {
    saveDraft(next)
    finishing = true
    issue = undefined
    publish()
    const lease = await (acquired ?? client.begin(next.edits, next.base))
    if (closed) return
    const result = lease.ok ? await client.commit(next.edits) : lease
    if (closed) return
    if (result.ok) removeDraft(next.id)
    else {
      const requestId = client.view().pending
      saveDraft({...next, requestId, code: result.code})
      issue = requestId ? undefined : result.code
    }
    finishing = false
    presence()
    publish()
  }
  function history(redo: boolean) {
    const view = client.view()
    if (
      closed ||
      active ||
      finishing ||
      view.pending ||
      view.lease ||
      !view.online ||
      !canEdit()
    )
      return
    finishing = true
    issue = undefined
    publish()
    void (redo ? client.redo() : client.undo()).then((result) => {
      finishing = false
      if (!result.ok) issue = result.code
      publish()
    })
  }
  const onKey = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      getInteractionSnapshot().busy
    )
      return
    if (
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      !['KeyZ', 'KeyY'].includes(event.code)
    )
      return
    const target = event.composedPath()[0]
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || target.matches('input,textarea,select'))
    )
      return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.repeat) history(event.code === 'KeyY' || event.shiftKey)
  }
  window.addEventListener('keydown', onKey, true)
  const offClient = client.subscribe(sync)
  const offTransforms = registerTransformEditing(projectId, {
    accepts,
    begin,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
  const offSelection = api.onSelectionChange(presence)
  presence()
  return {
    client,
    studio,
    begin,
    accepts,
    canEdit,
    supportsMode,
    history,
    setViewport(read: () => Point[]) {
      readPoints = read
      return () => {
        if (read === readPoints) readPoints = () => []
      }
    },
    viewport: () => readPoints(),
    targets: () => sharedTargets(studio.getCommittedSceneState()),
    select(uid: string) {
      const t = targets.find((item) => item.uid === uid)
      const obj = t && getGizmoTargets().find(([o]) => forObject(o) === t)?.[0]
      if (!obj || closed) return false
      api.setSelection([obj])
      return true
    },
    toggle() {
      visible = !visible
      publish()
    },
    view: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async recover() {
      if (closed || active || finishing) return
      finishing = true
      publish()
      try {
        const result = await client.recover()
        issue = result.ok ? undefined : result.code
      } finally {
        finishing = false
        sync(client.view())
      }
    },
    retryDraft(id = drafts[0]?.id) {
      const draft = drafts.find((entry) => entry.id === id)
      const view = client.view()
      if (
        draft &&
        draft.code !== 'CONFLICT' &&
        !closed &&
        !active &&
        !finishing &&
        view.online &&
        canEdit() &&
        !view.pending &&
        !view.lease
      )
        return submitDraft(draft)
    },
    discardDraft(id = drafts[0]?.id) {
      if (
        id === undefined ||
        closed ||
        active ||
        finishing ||
        client.view().pending
      )
        return
      removeDraft(id)
      issue = undefined
      publish()
    },
    close() {
      if (closeResult) return closeResult
      closed = true
      window.removeEventListener('keydown', onKey, true)
      offSelection()
      offClient()
      offTransforms()
      active?.interrupt('DISABLED')
      state = {
        ...state,
        online: false,
        editing: false,
        lease: undefined,
        status: undefined,
        visible: false,
        issue: 'DISABLED',
      }
      listeners.forEach((listener) => listener())
      listeners.clear()
      closeResult = client.close()
      return closeResult
    },
  }
}
