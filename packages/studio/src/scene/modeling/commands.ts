import {getStudioSync, type ISheetObject} from '@dreamerbird/core'
import {getProjectUserEditing} from '../../runtime'
import {isPropSequenced} from '../agent/propAccess'
import {
  boxDocument,
  dimensions,
  initialSize,
  supportsBox,
  validSize,
  type Dimensions,
} from './document'
import type {Packet} from './kernel'
import type {ModelingRuntime} from './runtime'

type State = {
  size: Dimensions
  status: 'loading' | 'ready' | 'unsupported' | 'failed' | 'saving'
}
type Snapshot = {modelingDocument: string; modelingParams: Dimensions}
function keyOf({modelingDocument, modelingParams}: Snapshot) {
  return JSON.stringify([
    modelingDocument,
    ...dimensions.map((k) => modelingParams?.[k]),
  ])
}

export function bindBox(
  obj: ISheetObject<Snapshot>,
  runtime: ModelingRuntime,
  apply: (packet: Packet) => void,
  settle: () => void,
  validSource: boolean,
  seed?: Packet,
) {
  const target = {}
  const editing = getProjectUserEditing(obj.address.projectId)
  const listeners = new Set<() => void>()
  let state: State = {size: initialSize, status: 'loading'}
  let baseline = ''
  let generation = 0
  let committed: Packet | undefined
  let preview = false
  let closed = false
  function publish(next: State) {
    state = next
    listeners.forEach((fn) => fn())
  }
  function restore() {
    if (preview && committed) apply(committed)
    preview = false
  }
  function cancel() {
    if (!preview && state.status !== 'saving') return
    generation++
    runtime.cancel(target)
    restore()
    publish({size: obj.value.modelingParams, status: 'ready'})
  }
  function rebuild(value: Snapshot) {
    const key = keyOf(value)
    if (closed || baseline === key) return
    baseline = key
    const ticket = ++generation
    runtime.cancel(target)
    restore()
    const size = value.modelingParams
    if (
      !validSource ||
      !supportsBox(value.modelingDocument) ||
      !validSize(size)
    ) {
      publish({size: initialSize, status: 'unsupported'})
      settle()
      return
    }
    if (
      seed &&
      key ===
        keyOf({modelingDocument: boxDocument, modelingParams: initialSize})
    ) {
      committed = seed
      seed = undefined
      apply(committed)
      publish({size, status: 'ready'})
      settle()
      return
    }
    publish({size, status: 'loading'})
    void runtime
      .evaluate(target, size)
      .then((packet) => {
        if (ticket !== generation || !packet) return
        committed = packet
        apply(packet)
        publish({size, status: 'ready'})
        settle()
      })
      .catch(() => {
        if (ticket !== generation) return
        publish({size, status: 'failed'})
        settle()
      })
  }

  async function change(
    field: keyof Dimensions,
    value: number,
    exact: boolean,
  ) {
    const studio = getStudioSync()
    if (
      closed ||
      !studio ||
      !runtime.config.enabled ||
      editing.readOnly ||
      state.status !== 'ready'
    )
      return
    const before = obj.value as Snapshot
    if (
      keyOf(before) !== baseline ||
      isPropSequenced(obj, 'modelingParams') ||
      isPropSequenced(obj, 'modelingDocument')
    ) {
      cancel()
      return
    }
    const size = {...before.modelingParams, [field]: value}
    if (!validSize(size)) {
      cancel()
      return
    }
    if (exact && value === before.modelingParams[field]) {
      cancel()
      return
    }
    const ticket = ++generation
    const allowed = editing.guard()
    preview = true
    publish({size, status: exact ? 'saving' : 'ready'})
    try {
      const packet = await runtime.evaluate(target, size, !exact)
      if (ticket !== generation || !packet) return
      if (
        !allowed() ||
        keyOf(obj.value) !== baseline ||
        !studio.selection.includes(obj)
      ) {
        cancel()
        return
      }
      if (exact) {
        if (
          isPropSequenced(obj, 'modelingParams') ||
          isPropSequenced(obj, 'modelingDocument')
        ) {
          cancel()
          return
        }
        const nextKey = keyOf({...before, modelingParams: size})
        // Skip the echo of our own synchronous transaction.
        const previous = baseline
        baseline = nextKey
        try {
          studio.transaction(({set}) =>
            set(obj.props.modelingParams[field], value),
          )
        } catch (error) {
          baseline = previous
          throw error
        }
        committed = packet
        preview = false
        publish({size, status: 'ready'})
      }
      apply(packet)
    } catch {
      if (ticket !== generation) return
      restore()
      publish({size: before.modelingParams, status: 'failed'})
    }
  }
  const stop = editing.onCancel(cancel)
  rebuild(obj.value)
  const unsubscribe = obj.onValuesChange(rebuild)
  return {
    projectId: obj.address.projectId,
    isExact: () =>
      state.status === 'ready' && !preview && keyOf(obj.value) === baseline,
    editable: !!runtime.config.enabled,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    read: () => state,
    change,
    cancel,
    retry: () => {
      baseline = ''
      rebuild(obj.value)
    },
    dispose() {
      closed = true
      generation++
      stop()
      unsubscribe()
      runtime.cancel(target)
    },
  }
}
export type BoxController = ReturnType<typeof bindBox>
