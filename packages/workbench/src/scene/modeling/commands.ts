import {BindingError} from './expressions'
import type {ITransactionAPI} from '@dreamerbird/core/types/public'
import {hasLinks, type ResolveLinks} from './topology'
import {
  getWorkbenchSync,
  privateAPI,
  type ISheetObject,
} from '@dreamerbird/core'
import {getProjectUserEditing} from '../../runtime'
import {isPropSequenced} from '../agent/propAccess'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import {
  box,
  dimensions,
  initialSize,
  decode,
  encode,
  validSize,
  resolveBindings,
  fits,
  type Solid,
  type Shape,
  type Opening,
  type Effect,
  type Dimensions,
} from './document'
import {InvalidGeometry, type GeometryRequest, type Packet} from './kernel'
import type {ModelingRuntime} from './runtime'
import type {ModelingConfig} from './runtime'

const topologyConfigs = new WeakMap<ISheetObject<any>, ModelingConfig>()
/** Trusted host resources for independent editable-topology workers. */
export function topologyOptions(object: ISheetObject<any>) {
  const config = topologyConfigs.get(object)
  return {wasmUrl: config?.wasmUrl, workerFactory: config?.workerFactory}
}

type State = Solid & {
  status: 'loading' | 'ready' | 'unsupported' | 'failed' | 'saving'
  invalid?: boolean
  invalidEffect?: boolean
  failedStep?: string
  detail?: string
  failedFrame?: number
  linkError?: boolean
  missingTool?: boolean
}
// A direct opening drag or a jamb push bypasses the inspector's read-only
// controls. Do not commit a partial gesture when a driven field cannot move.
function checkDrivenFields(
  before: Solid,
  preview: Shape,
  input: Solid,
  resolved: Shape,
) {
  const bindings = input.shape.bindings
  if (!bindings || dimensions.some((k) => before.size[k] !== input.size[k]))
    return
  for (const {id, field, expression} of bindings) {
    if (
      !before.shape.bindings?.some(
        (b) => b.id === id && b.field === field && b.expression === expression,
      )
    )
      continue
    const read = (shape: Shape) =>
      id === 'bevel'
        ? shape.bevel
        : shape.kind === 'box'
          ? shape.openings?.find((c) => c.id === id)?.[field as keyof Opening]
          : undefined
    const value = read(input.shape)
    // A drag may supply a snapshot from gesture start or the last preview.
    if (
      value !== read(before.shape) &&
      value !== read(preview) &&
      value !== read(resolved)
    )
      throw new BindingError(id, field, `bound to ${expression}`)
  }
}

type Snapshot = {modelingDocument: string; modelingParams: Dimensions}
function keyOf({modelingDocument, modelingParams}: Snapshot) {
  return JSON.stringify([
    modelingDocument,
    ...dimensions.map((k) => modelingParams?.[k]),
  ])
}

export type Seed = Solid & {mesh: Packet; authored?: boolean}
type LastEdit =
  | Effect
  | {kind: 'base'; id: 'base'}
  | {kind: 'opening'; id: string}

// History replay, deletion, toggling and multi-step imports never become
// adjustable by guessing at the tail of the current modifier stack.
function authoredEdit(previous: Solid, next: Solid): LastEdit | undefined {
  const {shape} = next
  const before = previous.shape
  const changed = <T extends {id: string; enabled: boolean}>(
    items: T[],
    old: T[],
  ) => {
    const prior = new Map(old.map((e) => [e.id, e]))
    const edits = items.filter((e) => {
      const was = prior.get(e.id)
      return (
        e.enabled &&
        (!was ||
          (was.enabled &&
            was !== e &&
            JSON.stringify(was) !== JSON.stringify(e)))
      )
    })
    return edits.length === 1 ? edits[0] : undefined
  }
  const effect = changed(shape.effects ?? [], before.effects ?? [])
  if (effect) return effect
  if (shape.kind === 'box' && before.kind === 'box') {
    const opening = changed(shape.openings ?? [], before.openings ?? [])
    if (opening && !dimensions.some((k) => previous.size[k] !== next.size[k]))
      return {kind: 'opening', id: opening.id}
  }
  if (
    dimensions.some((k) => previous.size[k] !== next.size[k]) ||
    shape.bevel !== before.bevel ||
    (shape.kind === 'profile' &&
      before.kind === 'profile' &&
      JSON.stringify(shape.points) !== JSON.stringify(before.points))
  )
    return {kind: 'base', id: 'base'}
}

// Identity lives only for the current editing session. Matching operation
// names or modifier ids do not prove that several edits were made together.
type EditBatch = {count: number}

export type PreparedEdit = {
  cancel: () => void
  current: () => boolean
  write: (api: Pick<ITransactionAPI, 'set'>) => void
  rollback: () => void
  finish: (batch?: EditBatch) => void
}

// No preview packet or history entry is published until every participant's
// worker reply has arrived and its revision, permissions and links still match.
export async function changeTogether(
  edits: {controller: SolidController; revision: string; solid: Solid}[],
  exact: boolean,
  current: () => boolean,
  agentGuard?: () => void,
  sharedPreview = false,
) {
  const studio = getWorkbenchSync()
  if (!studio || !edits.length || !current()) return false
  if (new Set(edits.map((e) => e.controller)).size !== edits.length)
    return false
  const prepared: PreparedEdit[] = []
  let ok = false
  try {
    const results = await Promise.allSettled(
      edits.map(({controller, solid, revision}) =>
        controller.change(
          solid,
          exact,
          revision,
          agentGuard,
          true,
          (stage) => prepared.push(stage),
          sharedPreview,
        ),
      ),
    )
    // A rejected agent evaluation must not leave slower participants staged.
    for (const result of results)
      if (result.status === 'rejected') throw result.reason
    agentGuard?.()
    if (
      !results.every(
        (result) => result.status === 'fulfilled' && result.value,
      ) ||
      !current() ||
      !prepared.every((p) => p.current())
    )
      return false
    if (exact && prepared.length) {
      try {
        studio.transaction((api) => prepared.forEach((p) => p.write(api)))
      } catch {
        prepared.forEach((p) => p.rollback())
        return false
      }
    }
    ok = true
    const batch =
      exact && prepared.length > 1 ? {count: prepared.length} : undefined
    prepared.forEach((p) => p.finish(batch))
    return true
  } finally {
    if (!ok && agentGuard) prepared.forEach((p) => p.cancel())
    else if (!ok && current())
      for (const {controller, revision} of edits)
        if (controller.revision() === revision) controller.cancel()
  }
}

export function bindSolid(
  obj: ISheetObject<Snapshot>,
  runtime: ModelingRuntime,
  apply: (packet: Packet) => void,
  settle: () => void,
  validSource: boolean,
  seed?: Seed,
  resolve?: ResolveLinks,
) {
  topologyConfigs.set(obj, runtime.config)
  const target = {}
  const editing = getProjectUserEditing(obj.address.projectId)
  const listeners = new Set<() => void>()
  let state: State = {shape: box, size: initialSize, status: 'loading'}
  let baseline = ''
  let baselineDocument = ''
  let generation = 0
  let committed: Seed | undefined
  let lastEdit:
    | {edit: LastEdit; time: number; stamp: string; batch?: EditBatch}
    | undefined
  let preview = false
  let beforeInspection: State | undefined
  // A linked tool may move without changing this object's document. Lock the
  // input transform and mesh epochs until the gesture or inspection ends.
  let previewSource:
    | {shape: Solid['shape']; stamp: string; time: number}
    | undefined
  function sourceCurrent() {
    if (!previewSource) return true
    const {shape, stamp, time} = previewSource
    if (obj.sheet.sequence.position !== time) return false
    try {
      return (resolve?.(shape, false).stamp ?? '') === stamp
    } catch {
      return false
    }
  }
  let closed = false
  let resolvedStamp = ''
  let committedMissing = false
  let running: number | undefined
  let rejectedStamp: string | undefined
  let pending: Promise<void> | undefined
  function frame() {
    const sequence = obj.sheet?.sequence
    if (sequence)
      return Math.round(
        sequence.position * privateAPI(sequence).subUnitsPerUnit,
      )
  }
  function publish(next: State) {
    state = next
    listeners.forEach((fn) => fn())
  }
  function cancel(
    invalid = false,
    invalidEffect = false,
    failedStep?: string,
    detail?: string,
  ) {
    if (closed || (!preview && !invalid)) return
    generation++
    runtime.cancel(target)
    previewSource = undefined
    if (beforeInspection) {
      const original = beforeInspection
      beforeInspection = undefined
      if (committed) apply(committed.mesh)
      publish(
        invalid
          ? {
              ...original,
              invalid,
              invalidEffect,
              failedStep: failedStep ?? original.failedStep,
            }
          : original,
      )
    } else if (committed) {
      if (preview) apply(committed.mesh)
      publish({
        shape: committed.shape,
        size: committed.size,
        status: 'ready',
        invalid,
        invalidEffect,
        failedStep,
        ...(detail ? {detail} : {}),
        missingTool: committedMissing,
      })
    }
    preview = false
  }
  function rebuild(value: Snapshot) {
    const key = keyOf(value)
    if (closed || baseline === key) return
    lastEdit = undefined
    baseline = key
    baselineDocument = value.modelingDocument
    resolvedStamp = ''
    committedMissing = false
    rejectedStamp = undefined
    cancel()
    const ticket = ++generation
    runtime.cancel(target)
    let shape = decode(value.modelingDocument)
    const size = value.modelingParams
    pending = undefined
    if (!validSource || !shape) {
      publish({size: initialSize, shape: box, status: 'unsupported'})
      settle()
      return
    }
    if (!validSize(size)) {
      publish({
        shape,
        size,
        status: 'failed',
        invalid: true,
        failedFrame: frame(),
      })
      settle()
      return
    }
    // Resolve against this frame's dimensions without writing to history.
    try {
      shape = resolveBindings({shape, size}).shape
    } catch (error) {
      if (!(error instanceof BindingError)) throw error
      publish({
        shape,
        size,
        status: 'failed',
        invalid: true,
        failedFrame: frame(),
        failedStep: error.id,
        detail: error.message,
      })
      settle()
      return
    }
    function ready(mesh: Packet) {
      if (ticket !== generation || !shape) return
      committed = {mesh, shape, size}
      apply(mesh)
      publish({shape, size, status: 'ready'})
      settle()
    }
    if (
      seed &&
      key ===
        keyOf({modelingDocument: encode(seed.shape), modelingParams: seed.size})
    ) {
      if (seed.authored) {
        const edit: LastEdit = shape.effects?.[0] ?? {kind: 'base', id: 'base'}
        lastEdit = {
          edit,
          time: obj.sheet.sequence.position,
          stamp: resolvedStamp,
        }
      }
      ready(seed.mesh)
      seed = undefined
      return
    }
    publish({size, shape, status: 'loading'})
    pending = runtime
      .evaluate(target, size, false, shape)
      .then((mesh) => {
        if (mesh) ready(mesh)
      })
      .catch((error) => {
        if (ticket !== generation) return
        publish({
          shape,
          size,
          status: 'failed',
          failedFrame: frame(),
          invalid: error instanceof InvalidGeometry,
          failedStep:
            error instanceof InvalidGeometry ? error.effectId : undefined,
        })
        settle()
      })
  }
  function writable(size: Dimensions, agent: boolean) {
    if (isPropSequenced(obj, 'modelingDocument')) return false
    // The inspector uses Theatre's track-aware set at the playhead. Agent
    // static edits must never create keys as an implicit side effect.
    return (
      !agent ||
      dimensions.every(
        (k) =>
          size[k] === obj.value.modelingParams[k] ||
          !isPropSequenced(obj, 'modelingParams.' + k),
      )
    )
  }
  // Guide geometry for a reopened modifier comes from its input, even if
  // a later array or deformation changed the visible bounding box.
  async function inputFrame(id: string, signal: AbortSignal) {
    const source = committed
    const effects = source?.shape.effects
    const index = effects?.findIndex((e) => e.id === id) ?? -1
    if (!source || !effects || index < 0 || signal.aborted || !isExact()) return
    const prefix = {...source.shape, effects: effects.slice(0, index)}
    const owner = {}
    const abort = () => runtime.cancel(owner)
    signal.addEventListener('abort', abort, {once: true})
    try {
      const shape = resolve?.(prefix, true).shape ?? prefix
      const packet = await runtime.evaluate(owner, source.size, true, shape)
      if (!closed && !signal.aborted && source === committed) return packet
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }
  // Evaluate the actual input of a modifier. The committed document and
  // packet remain untouched, including when repairing a failed saved stack.
  async function inspect(input: Solid, expected: string) {
    const shared = sharedUiEditing(obj)
    const base = shared?.revision()
    const allowed = shared
      ? () =>
          shared.ready() &&
          shared.accepts('modeling') &&
          shared.revision() === base
      : editing.guard()
    if (
      closed ||
      preview ||
      !runtime.config.enabled ||
      !allowed() ||
      (state.status !== 'ready' &&
        !(state.status === 'failed' && state.failedStep)) ||
      baseline !== expected ||
      keyOf(obj.value) !== baseline
    )
      return false
    const ticket = ++generation
    const at = obj.sheet.sequence.position
    beforeInspection = state
    preview = true
    try {
      input = resolveBindings(input)
      const links = resolve?.(input.shape, true)
      const shape = links?.shape ?? input.shape
      previewSource = {shape: input.shape, stamp: links?.stamp ?? '', time: at}
      const mesh = await runtime.evaluate(target, input.size, true, shape)
      if (ticket !== generation) return false
      if (
        !mesh ||
        !sourceCurrent() ||
        !allowed() ||
        obj.sheet.sequence.position !== at ||
        keyOf(obj.value) !== baseline ||
        !getWorkbenchSync()?.selection.includes(obj)
      ) {
        cancel()
        return false
      }
      apply(mesh)
      publish({...input, status: 'ready'})
      return true
    } catch (error) {
      if (ticket === generation)
        cancel(
          true,
          true,
          error instanceof InvalidGeometry ? error.effectId : undefined,
        )
      return false
    }
  }
  async function change(
    {shape, size}: Solid,
    exact: boolean,
    expected?: string,
    agentGuard?: () => void,
    retainValidPreview = false,
    stage?: (edit: PreparedEdit) => void,
    sharedPreview = false,
  ): Promise<boolean> {
    const lease =
      exact && agentGuard && runtime.config.agentEditLease?.(obj.sheet.project)
    const studio = getWorkbenchSync()
    const shared =
      sharedPreview && !exact && !agentGuard && sharedUiEditing(obj)
    const canPreview = () =>
      !!shared && (shared.accepts('meshEdit') || shared.accepts('modeling'))
    if (
      closed ||
      !studio ||
      !runtime.config.enabled ||
      (editing.readOnly && !canPreview() && !lease) ||
      state.status !== 'ready' ||
      (expected !== undefined && expected !== baseline)
    )
      return false
    const before = obj.value
    if (
      !sourceCurrent() ||
      keyOf(before) !== baseline ||
      !writable(size, !!agentGuard)
    ) {
      cancel()
      return false
    }
    try {
      const resolved = resolveBindings({shape, size}).shape
      if (!agentGuard && committed && shape.bindings)
        checkDrivenFields(committed, state.shape, {shape, size}, resolved)
      shape = resolved
    } catch (error) {
      if (!(error instanceof BindingError)) throw error
      if (retainValidPreview && !exact) {
        generation++
        runtime.cancel(target)
      } else cancel(true, true, error.id, error.message)
      if (agentGuard)
        throw new InvalidGeometry(undefined, error.id, error.message)
      return false
    }
    const document = encode(shape)
    if (
      !validSize(size) ||
      !decode(document) ||
      (shape.kind === 'box' && !fits(size, shape.openings ?? []))
    ) {
      if (retainValidPreview && !exact) {
        generation++
        runtime.cancel(target)
        return false
      }
      cancel(true, !!shape.effects?.length)
      return false
    }
    const nextKey = keyOf({modelingDocument: document, modelingParams: size})
    if (nextKey === baseline) {
      cancel()
      return true
    }
    const ticket = ++generation
    const allowed = lease
      ? () => runtime.config.agentEditLease?.(obj.sheet.project) === lease
      : shared
        ? canPreview
        : editing.guard()
    const at = obj.sheet.sequence.position
    if (retainValidPreview && committed && !previewSource) {
      previewSource = {shape: committed.shape, stamp: resolvedStamp, time: at}
      if (!sourceCurrent()) {
        previewSource = undefined
        return false
      }
    }
    preview = true
    if (!stage && (exact || !retainValidPreview))
      publish({size, shape, status: exact ? 'saving' : 'ready'})
    let evaluating = false
    try {
      const links = resolve?.(shape, true)
      evaluating = true
      const packet = await runtime.evaluate(
        target,
        size,
        !exact,
        links?.shape ?? shape,
      )
      evaluating = false
      if (ticket !== generation) return false
      if (!packet || !sourceCurrent()) {
        cancel()
        return false
      }
      const current = () =>
        ticket === generation &&
        allowed() &&
        sourceCurrent() &&
        keyOf(obj.value) === baseline &&
        (agentGuard || studio.selection.includes(obj)) &&
        obj.sheet.sequence.position === at &&
        (!exact || writable(size, !!agentGuard))
      const linksCurrent = () =>
        !exact || !links?.stamp || resolve?.(shape, false).stamp === links.stamp
      if (!current()) {
        cancel()
        return false
      }
      if (!linksCurrent()) {
        cancel(true, true)
        return false
      }
      const previous = baseline
      const write = ({set}: Pick<ITransactionAPI, 'set'>) => {
        baseline = nextKey
        if (document !== before.modelingDocument)
          set(obj.props.modelingDocument, document)
        for (const field of dimensions) {
          if (size[field] !== before.modelingParams[field])
            set(obj.props.modelingParams[field], size[field])
        }
      }
      const rollback = () => {
        baseline = previous
      }
      const finish = (batch?: EditBatch) => {
        if (exact) {
          baselineDocument = document
          committedMissing = !!links?.missing
          resolvedStamp = links?.stamp ?? ''
          rejectedStamp = undefined
          const edit =
            committed && !agentGuard && authoredEdit(committed, {shape, size})
          lastEdit = edit
            ? {edit, time: at, stamp: resolvedStamp, batch}
            : undefined
          committed = {mesh: packet, shape, size}
          beforeInspection = undefined
          previewSource = undefined
          preview = false
        }
        if (exact || retainValidPreview)
          publish({shape, size, status: 'ready', missingTool: links?.missing})
        apply(packet)
      }
      if (stage) {
        stage({
          cancel: () => {
            if (ticket === generation) cancel()
          },
          current: () => current() && linksCurrent(),
          write,
          rollback,
          finish,
        })
        return true
      }
      if (exact) {
        agentGuard?.()
        try {
          studio.transaction(write)
        } catch (error) {
          rollback()
          throw error
        }
      }
      finish()
      return true
    } catch (error) {
      if (ticket !== generation) return false
      if (!exact && retainValidPreview && error instanceof InvalidGeometry)
        return false
      cancel(
        error instanceof InvalidGeometry,
        !!shape.effects?.length || !!committed?.shape.effects?.length,
        error instanceof InvalidGeometry ? error.effectId : undefined,
        error instanceof InvalidGeometry ? error.detail : undefined,
      )
      // Worker faults block editing for both callers until a successful retry.
      // An Agent revision or permission conflict leaves the kernel usable.
      if (!(error instanceof InvalidGeometry) && (evaluating || !agentGuard))
        publish({...state, status: 'failed'})
      if (agentGuard) throw error
      // A sketch awaits its exact edit and displays edge diagnostics in the dialog.
      if (
        shape.kind === 'profile' &&
        expected !== undefined &&
        error instanceof InvalidGeometry &&
        error.crossing
      )
        throw error
      return false
    }
  }
  // Derived geometry is a cache. Updating it must never create history or
  // overwrite the source snapshot in the document (including read-only views).
  function available() {
    if (
      closed ||
      state.status !== 'ready' ||
      preview ||
      running === generation ||
      state.linkError
    )
      return false
    // This is called for each linked cutter on every frame. Compare fields
    // directly to avoid serializing a potentially large triangle stream.
    const value = obj.value
    return (
      value.modelingDocument === baselineDocument &&
      dimensions.every((k) => value.modelingParams?.[k] === state.size[k])
    )
  }
  function isExact() {
    if (!available()) return false
    if (!resolve || !hasLinks(state.shape)) return true
    try {
      return resolve(state.shape, false).stamp === resolvedStamp
    } catch {
      return false
    }
  }
  async function geometry(
    request: Omit<GeometryRequest, 'peer'>,
    comparison?: () => number[] | undefined,
  ) {
    if (!isExact() || !committed) throw new InvalidGeometry()
    const peer = comparison?.()
    if (comparison && !peer) throw new InvalidGeometry()
    const original = committed
    const at = obj.sheet.sequence.position
    const shape = resolve?.(original.shape, true).shape ?? original.shape
    // Analysis must never supersede the current editing transaction.
    const packet = await runtime.evaluate({}, original.size, false, shape, {
      ...request,
      peer,
    })
    if (
      !packet?.artifact ||
      !isExact() ||
      original !== committed ||
      at !== obj.sheet.sequence.position
    )
      throw new InvalidGeometry()
    if (peer) {
      const next = comparison?.()
      if (
        !next ||
        peer.length !== next.length ||
        peer.some((v, i) => v !== next[i])
      )
        throw new InvalidGeometry()
    }
    return packet.artifact
  }
  function syncLinks() {
    if (
      !resolve ||
      closed ||
      preview ||
      running === generation ||
      !hasLinks(state.shape) ||
      (state.status !== 'ready' && state.status !== 'failed')
    )
      return
    const {shape, size} = state
    let stamp: string
    try {
      stamp = resolve(shape, false).stamp
    } catch {
      if (!state.linkError) publish({...state, linkError: true})
      return
    }
    if (stamp === resolvedStamp && state.status === 'ready') {
      rejectedStamp = undefined
      if (state.linkError) publish({...state, linkError: false})
      return
    }
    if (stamp === rejectedStamp) {
      if (!state.linkError) publish({...state, linkError: true})
      return
    }
    const ticket = ++generation
    running = ticket
    const fail = () => {
      if (closed || ticket !== generation) return
      running = undefined
      rejectedStamp = stamp
      publish({...state, linkError: true})
    }
    try {
      const current = resolve(shape, true)
      pending = runtime
        .evaluate(target, size, true, current.shape)
        .then((packet) => {
          if (ticket !== generation || closed || !packet) return
          running = undefined
          if (resolve(shape, false).stamp !== stamp) {
            syncLinks()
            return
          }
          committedMissing = current.missing
          resolvedStamp = stamp
          rejectedStamp = undefined
          committed = {shape, size, mesh: packet}
          apply(packet)
          publish({
            shape,
            size,
            status: 'ready',
            missingTool: current.missing,
            invalid: state.invalid,
            invalidEffect: state.invalidEffect,
          })
        })
        .catch(fail)
    } catch {
      fail()
    }
  }
  function refresh() {
    rebuild(obj.value)
  }
  async function awaitExact(signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (closed || preview) return
    const key = baseline
    const abort = () => {
      if (closed || preview || key !== baseline || isExact()) return
      ++generation
      runtime.cancel(target)
      baseline = ''
      pending = undefined
    }
    signal?.addEventListener('abort', abort, {once: true})
    try {
      if (pending) await pending
      signal?.throwIfAborted()
      if (closed || preview || key !== baseline) return
      if (!isExact() && hasLinks(state.shape)) {
        syncLinks()
        if (pending) await pending
        signal?.throwIfAborted()
      }
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }
  const stop = editing.onCancel(() => cancel())
  rebuild(obj.value)
  const unsubscribe = obj.onValuesChange(rebuild)
  return {
    projectId: obj.address.projectId,
    object: obj,
    refresh,
    awaitExact,
    geometry,
    packet: () => committed?.mesh,
    // Validate detached geometry before creating any registry entries.
    evaluatePart: (part: Solid) =>
      runtime.evaluate({}, part.size, false, part.shape),
    linkStamp: () => resolvedStamp,
    isExact,
    available,
    syncLinks,
    editable: !!runtime.config.enabled,
    canPaste: (agentGuard?: () => boolean) =>
      !!runtime.config.enabled &&
      (!editing.readOnly ||
        !!(agentGuard && runtime.config.agentEditLease?.(obj.sheet.project))) &&
      isExact() &&
      !isPropSequenced(obj, 'modelingDocument') &&
      !isPropSequenced(obj, 'modelingParams'),
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    read: () => state,
    revision: () => baseline,
    // A local repeat is valid only for a confirmed submission whose exact
    // document was projected into this controller. Never infer authorship
    // from remote updates, snapshots, undo or redo.
    captureAuthorship(next: Solid) {
      const edit = committed && authoredEdit(committed, next)
      if (!edit) return
      const time = obj.sheet.sequence.position
      const expected = keyOf({
        modelingDocument: encode(next.shape),
        modelingParams: next.size,
      })
      return (batch: EditBatch) => {
        if (
          closed ||
          time !== obj.sheet.sequence.position ||
          expected !== keyOf(obj.value)
        )
          return
        refresh()
        if (baseline !== expected) return
        lastEdit = {edit, time, stamp: resolvedStamp, batch}
        listeners.forEach((notify) => notify())
      }
    },
    lastBatch: () => lastEdit?.batch,
    lastEdit: () =>
      lastEdit &&
      lastEdit.time === obj.sheet.sequence.position &&
      lastEdit.stamp === resolvedStamp &&
      isExact()
        ? lastEdit.edit
        : undefined,
    change,
    inspect,
    inputFrame,
    inspecting: () => !!beforeInspection,
    previewEdit: (solid: Solid, revision: string, sharedPreview = false) =>
      change(solid, false, revision, undefined, true, undefined, sharedPreview),
    cancel: () => cancel(),
    retry: () => {
      baseline = ''
      rebuild(obj.value)
    },
    dispose() {
      if (topologyConfigs.get(obj) === runtime.config)
        topologyConfigs.delete(obj)
      closed = true
      generation++
      stop()
      unsubscribe()
      runtime.cancel(target)
    },
  }
}
export type SolidController = ReturnType<typeof bindSolid>
