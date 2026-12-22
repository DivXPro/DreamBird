import {maxTransactionEdits} from './transactionLimits'
import {getWorkbenchSync} from '@dreamerbird/core'
import type {ISheetObject, IScrub} from '@dreamerbird/core'
import {
  getWorkbench,
  registerTransformEditing,
  registerKeyframeEditing,
  registerOutlineEditing,
  registerSequenceLengthEditing,
} from '../../runtime'
import {
  attachProjectAssets,
  externalizeModelImports,
  prepareModels,
} from './projectModels'
import {projectModels} from './domainAssets'
import {getLibrary} from '../assetLibrary/library'
import {getInteractionSnapshot} from '../interaction'
import {protectWorkbenchProject} from './sharedProtection'
import {bindEdit as nativeEdit, type EditCommand} from '../agent/editCommands'
import type {WorkbenchHandle} from '../config'
import {getGizmoTargets} from '../PlacementManager'
import type {SharedClient, SharedView} from './client'
import {sharedTargets} from './domain'
import {readScene} from './domainScene'
import {createSharedEditBus} from './sharedEditBus'
import {acceptsSharedOperation} from './sharedUiAccess'
import {sequenceProperties} from './domainPipe'
import {
  registerSharedUiEditing,
  sharedUiEditing,
  type SharedUiEdit,
  type SharedTextureAssets,
} from './sharedUiEditing'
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
  reason?: unknown
}
type EditorView = SharedView & {
  revision: number
  draft?: Draft
  drafts: readonly Draft[]
  issue?: SharedCode
  editing: boolean
  visible: boolean
  targets: Target[]
  drawingPath?: {uid: string; base: number; create: boolean}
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
  textures?: SharedTextureAssets,
) {
  const api = getWorkbenchSync()
  if (!api || !studio.ready || !client.view().snapshot)
    throw new Error('Join the scene and wait for Workbench before connecting')
  const projectSnapshot = await protectWorkbenchProject(
    studio.sceneProps.project,
    getWorkbench()._store,
    () => studio.setReadOnly(true),
  )
  const catalog = attachProjectAssets(getLibrary())
  const bus = createSharedEditBus(client)
  const projectId = studio.sceneProps.project.address.projectId
  const listeners = new Set<() => void>()
  let active: Preview | undefined
  let finishing = false
  let closed = false
  let revision = -1
  let targets: Target[] = []
  let propertyKeys: readonly string[] | undefined
  let writableOutline = false
  let drawingPath: EditorView['drawingPath']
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
        obj.project === studio.sceneProps.project &&
        obj.sheet === studio.sceneProps.project.sheet('Scene'),
    )
  const accepts = (obj: ObjectRef, operation: SharedTransform) =>
    acceptsNative(obj, operation)
  function supportsMode(
    objects: ObjectRef[],
    mode: 'select' | 'translate' | 'rotate' | 'scale',
  ) {
    if (mode === 'select') return true
    if (!objects.length || objects.length > 64) return false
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
      drawingPath,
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
      saveDraft({
        ...pendingDraft,
        requestId: undefined,
        code: view.error.code,
        reason: view.error.details?.reason,
      })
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
      propertyKeys = view.status?.access.propertyKeys
      const next = sharedTargets(snapshot.state, undefined, propertyKeys)
      if (active?.conflicts(snapshot, next)) active.interrupt('CONFLICT')
      active?.suspend()
      try {
        catalog.sync(snapshot.state)
        projectSnapshot(snapshot.state, () =>
          studio.applySceneState(snapshot.state),
        )
        writableOutline = readScene(snapshot.state).writableOutline
        targets = next
        revision = snapshot.revision
      } catch {
        issue = 'INVALID'
      } finally {
        active?.resume()
      }
    } else if (
      snapshot &&
      snapshot.revision === revision &&
      JSON.stringify(propertyKeys) !==
        JSON.stringify(view.status?.access.propertyKeys)
    ) {
      propertyKeys = view.status?.access.propertyKeys
      targets = sharedTargets(snapshot.state, undefined, propertyKeys)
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
    orbiting: ObjectRef[] = [],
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
      objects.length + orbiting.length > 64 ||
      !orbiting.every(
        (obj) => objects.includes(obj) && accepts(obj, 'position'),
      ) ||
      !objects.every((obj) => accepts(obj, operation))
    ) {
      issue = !view.online ? 'OFFLINE' : 'INVALID'
      publish()
      return
    }
    const base = revision
    const initial = objects.map((obj) => forObject(obj)!)
    // A shared pivot transforms each origin as well as its orientation/size.
    // Reserve both channels up front so one unavailable target rejects the batch.
    const channels = objects.flatMap((obj, i) => {
      const uid = initial[i].uid
      return orbiting.includes(obj)
        ? [
            {uid, obj, operation},
            {uid, obj, operation: 'position' as const},
          ]
        : [{uid, obj, operation}]
    })
    const captureEdits = () =>
      channels.map(({uid, obj, operation}) => edit(uid, obj, operation))
    const edits = captureEdits()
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
    const acquired = bus.begin(edits, base)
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
      const moved = captureEdits()
      preview.discard()
      active = undefined
      const changed =
        captured && moved.some((value, i) => value.source !== edits[i].source)
      if (interrupted) {
        if (changed)
          saveDraft({id: nextDraftId++, base, edits: moved, code: interrupted})
        issue = interrupted
        if (!closed) void bus.cancel()
        onInterrupted?.()
        presence()
        publish()
        return
      }
      if (!commit || !changed) {
        if (!closed) void bus.cancel()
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
          channels.some(
            ({uid, obj, operation}) =>
              !next.some(
                (target) =>
                  target.uid === uid &&
                  target.key === obj.address.objectKey &&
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
    acquired?: ReturnType<typeof bus.begin>,
    signal?: AbortSignal,
  ) {
    saveDraft(next)
    finishing = true
    issue = undefined
    publish()
    const cancel = () => void bus.cancel()
    try {
      if (signal?.aborted) {
        removeDraft(next.id)
        return false
      }
      signal?.addEventListener('abort', cancel, {once: true})
      let result
      if (!acquired && !signal) result = await bus.submit(next.edits, next.base)
      else {
        const lease = await (acquired ?? bus.begin(next.edits, next.base))
        signal?.removeEventListener('abort', cancel)
        if (closed) return false
        if (signal?.aborted) {
          if (lease.ok) await bus.cancel()
          removeDraft(next.id)
          return false
        }
        result = lease.ok
          ? await bus.commit(acquired ? next.edits : undefined)
          : lease
      }
      if (closed) return false
      if (result.ok) removeDraft(next.id)
      else {
        const requestId = client.view().pending
        saveDraft({
          ...next,
          requestId,
          code: result.code,
          reason: result.details?.reason,
        })
        issue = requestId ? undefined : result.code
      }
      return result.ok
    } catch {
      if (!closed) {
        const requestId = client.view().pending
        saveDraft({
          ...next,
          requestId,
          reason: undefined,
          code: requestId ? 'UNKNOWN' : 'INVALID',
        })
        issue = requestId ? undefined : 'INVALID'
      }
      return false
    } finally {
      signal?.removeEventListener('abort', cancel)
      finishing = false
      presence()
      publish()
    }
  }
  function acceptsNative(object: ObjectRef, operation: string) {
    const target = forObject(object)
    return (
      !!target?.operations.includes(operation) &&
      acceptsTarget(target.uid, operation)
    )
  }
  function acceptsTarget(uid: string, operation: string) {
    const target = targets.find((item) => item.uid === uid)
    return (
      canEdit() &&
      !!uid &&
      (operation === 'forget_scene'
        ? uid === 'scene:Scene'
        : operation === 'tree_layout'
          ? uid === 'scene:tree'
          : operation === 'sequence_length'
            ? uid === 'scene:sequence'
            : operation === 'collection'
              ? uid.startsWith('collection:') && writableOutline
              : [
                    'repair_asset',
                    'map_bones',
                    'runtime_extension',
                    'import_asset',
                    'rename_asset',
                    'delete_asset',
                  ].includes(operation) ||
                  operation === 'place_primitive' ||
                  operation === 'place_model' ||
                  operation === 'mesh' ||
                  operation === 'path_create' ||
                  operation === 'anchor_create' ||
                  operation === 'camera_create'
                ? !target
                : !!target?.operations.includes(operation)) &&
      acceptsSharedOperation(
        client.view().status,
        uid,
        operation,
        client.view().snapshot?.state,
      )
    )
  }
  const nativeReady = () => {
    const view = client.view()
    return (
      canEdit() &&
      view.online &&
      !active &&
      !finishing &&
      !view.pending &&
      !view.lease
    )
  }
  function submitNative(
    edits: SharedUiEdit[],
    base: number,
    signal?: AbortSignal,
  ) {
    return submitCommands(
      edits.map(({object, ...command}) => ({
        ...command,
        uid: forObject(object)?.uid ?? '',
      })),
      base,
      signal,
    )
  }
  async function submitCommands(
    edits: (Omit<EditCommand, 'operation'> & {operation: string})[],
    base: number,
    signal?: AbortSignal,
  ) {
    const view = client.view()
    if (signal?.aborted) return false
    if (!nativeReady()) {
      issue =
        view.status?.canEdit === false
          ? 'DENIED'
          : !view.online
            ? 'OFFLINE'
            : !canEdit()
              ? 'DISABLED'
              : 'LOCKED'
      publish()
      return false
    }
    if (!edits.length) return false
    const grant = view.status?.access?.grant
    if (
      (grant && edits.length > grant.maxEdits) ||
      !edits.every(({uid, operation}) => acceptsTarget(uid, operation))
    ) {
      issue = 'DENIED'
      publish()
      return false
    }
    try {
      return await submitDraft(
        {
          id: nextDraftId++,
          base,
          edits: edits.map((command) => nativeEdit(command.uid, command)),
        },
        undefined,
        signal,
      )
    } catch {
      issue = 'INVALID'
      publish()
      return false
    }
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
    void (redo ? bus.redo() : bus.undo()).then((result) => {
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
  function structureParents(uid: string) {
    const snapshot = client.view().snapshot
    if (!snapshot || snapshot.revision !== revision) return
    const index = readScene(snapshot.state)
    const item = index.items.get(uid)
    if (!item?.operations.includes('parent')) return
    const candidates = [...index.items.values()].filter((candidate) => {
      for (
        let owner: typeof item | undefined = candidate;
        owner;
        owner = index.parents.get(owner)
      ) {
        if (owner === item || !owner.operations.includes('parent')) return false
      }
      return true
    })
    return {
      current: item.entry.parentUid ?? '',
      candidates: candidates.map(({uid, key}) => ({uid, key})),
    }
  }
  const offOutline = registerOutlineEditing(projectId, {
    structureParents,
    canUploadFile: !!textures?.uploadFile,
    readPropertyImage: textures ? (id) => textures.read(id) : undefined,
    uploadPropertyAsset: textures
      ? async (file, kind) => {
          if (!nativeReady()) return null
          return kind === 'image'
            ? textures.upload(file)
            : textures.uploadFile?.(file) ?? null
        }
      : undefined,
    ownsSheet: (sheet) => sheet === studio.sceneProps.project.sheet('Scene'),
    owns: (object) => object.project === studio.sceneProps.project,
    sheetInstanceId:
      studio.sceneProps.project.sheet('Scene').address.sheetInstanceId,
    target: (key) => targets.find((target) => target.key === key),
    accepts: acceptsTarget,
    ready: () => nativeReady() && revision === client.view().snapshot?.revision,
    revision: () => revision,
    submit: (commands, base) => {
      if (base !== revision || base !== client.view().snapshot?.revision) {
        issue = 'CONFLICT'
        publish()
        return Promise.resolve(false)
      }
      return submitCommands(commands, base)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
  const offLength = registerSequenceLengthEditing(projectId, {
    sheetInstanceId:
      studio.sceneProps.project.sheet('Scene').address.sheetInstanceId,
    ready: () =>
      nativeReady() &&
      revision === client.view().snapshot?.revision &&
      acceptsTarget('scene:sequence', 'sequence_length'),
    revision: () => revision,
    submit: (length, base) =>
      base === revision && base === client.view().snapshot?.revision
        ? submitCommands(
            [
              {
                uid: 'scene:sequence',
                operation: 'sequence_length',
                args: [length],
              },
            ],
            base,
          )
        : Promise.resolve(false),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
  let selectionVersion = 0
  const offSelection = api.onSelectionChange(() => {
    selectionVersion++
    presence()
  })
  const offNative = registerSharedUiEditing(projectId, {
    textures,
    accepts: acceptsNative,
    ready: nativeReady,
    revision: () => revision,
    rig: (object) => {
      const snapshot = client.view().snapshot
      const target = forObject(object)
      if (!target || snapshot?.revision !== revision) return
      return readScene(snapshot.state).items.get(target.uid)?.entry.rig
    },
    submit: submitNative,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
  const offKeyframes = registerKeyframeEditing(projectId, {
    properties: sequenceProperties,
    maxEdits: maxTransactionEdits,
    forObject: sharedUiEditing,
  })
  presence()
  return {
    targetForObject: forObject,
    ready: nativeReady,
    client,
    studio,
    begin,
    accepts,
    canEdit,
    supportsMode,
    history,
    acceptsTarget,
    textures,
    drawPath(uid?: string, create = false) {
      if (
        uid &&
        (!nativeReady() || !acceptsTarget(uid, create ? 'path_create' : 'path'))
      )
        return
      drawingPath = uid ? {uid, base: revision, create} : undefined
      publish()
    },
    async importModels(
      files: File[],
      options?: Parameters<typeof prepareModels>[1],
    ) {
      const base = revision
      if (!acceptsTarget('model', 'import_asset'))
        throw new Error('Model import unavailable')
      const commands = await externalizeModelImports(
        getLibrary(),
        await prepareModels(files, options),
      )
      if (!(await submitCommands(commands, base)))
        throw new Error('Model import failed')
      const models = projectModels(client.view().snapshot?.state)
      return commands
        .filter((c) => c.uid.startsWith('model-'))
        .map((command) => {
          const model = models.find((m) => m.entry.id === command.uid)
          if (!model) throw new Error('Model unavailable')
          return model.entry
        })
    },
    submitTarget(command: EditCommand, base: number) {
      return submitCommands([command], base)
    },
    setViewport(read: () => Point[]) {
      readPoints = read
      return () => {
        if (read === readPoints) readPoints = () => []
      }
    },
    viewport: () => readPoints(),
    targets: () =>
      sharedTargets(studio.getCommittedSceneState(), undefined, propertyKeys),
    selectionVersion: () => (closed ? -1 : selectionVersion),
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
      offLength()
      offOutline()
      offKeyframes()
      offNative()
      catalog.close()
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
