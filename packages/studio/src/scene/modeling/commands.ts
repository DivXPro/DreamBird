import {getStudioSync, type ISheetObject} from '@dreamerbird/core'
import {getProjectUserEditing} from '../../runtime'
import {isPropSequenced} from '../agent/propAccess'
import {
  box,
  dimensions,
  initialSize,
  decode,
  encode,
  validSize,
  fits,
  type Solid,
  type Dimensions,
} from './document'
import {InvalidGeometry, type Packet} from './kernel'
import type {ModelingRuntime} from './runtime'

type State = Solid & {
  status: 'loading' | 'ready' | 'unsupported' | 'failed' | 'saving'
  invalid?: boolean
  invalidEffect?: boolean
}
type Snapshot = {modelingDocument: string; modelingParams: Dimensions}
function keyOf({modelingDocument, modelingParams}: Snapshot) {
  return JSON.stringify([
    modelingDocument,
    ...dimensions.map((k) => modelingParams?.[k]),
  ])
}

export type Seed = Solid & {mesh: Packet}

export function bindSolid(
  obj: ISheetObject<Snapshot>,
  runtime: ModelingRuntime,
  apply: (packet: Packet) => void,
  settle: () => void,
  validSource: boolean,
  seed?: Seed,
) {
  const target = {}
  const editing = getProjectUserEditing(obj.address.projectId)
  const listeners = new Set<() => void>()
  let state: State = {shape: box, size: initialSize, status: 'loading'}
  let baseline = ''
  let generation = 0
  let committed: Seed | undefined
  let preview = false
  let closed = false
  function publish(next: State) {
    state = next
    listeners.forEach((fn) => fn())
  }
  function cancel(invalid = false, invalidEffect = false) {
    if (!preview && !invalid) return
    generation++
    runtime.cancel(target)
    if (committed) {
      if (preview) apply(committed.mesh)
      publish({
        shape: committed.shape,
        size: committed.size,
        status: 'ready',
        invalid,
        invalidEffect,
      })
    }
    preview = false
  }
  function rebuild(value: Snapshot) {
    const key = keyOf(value)
    if (closed || baseline === key) return
    baseline = key
    cancel()
    const ticket = ++generation
    runtime.cancel(target)
    const shape = decode(value.modelingDocument)
    const size = value.modelingParams
    if (!validSource || !shape || !validSize(size)) {
      publish({size: initialSize, shape: box, status: 'unsupported'})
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
      ready(seed.mesh)
      seed = undefined
      return
    }
    publish({size, shape, status: 'loading'})
    void runtime
      .evaluate(target, size, false, shape)
      .then((mesh) => {
        if (mesh) ready(mesh)
      })
      .catch(() => {
        if (ticket !== generation) return
        publish({shape, size, status: 'failed'})
        settle()
      })
  }
  const writable = () =>
    !isPropSequenced(obj, 'modelingParams') &&
    !isPropSequenced(obj, 'modelingDocument')
  async function change(
    {shape, size}: Solid,
    exact: boolean,
    expected?: string,
  ): Promise<boolean> {
    const studio = getStudioSync()
    if (
      closed ||
      !studio ||
      !runtime.config.enabled ||
      editing.readOnly ||
      state.status !== 'ready' ||
      (expected !== undefined && expected !== baseline)
    )
      return false
    const before = obj.value
    if (keyOf(before) !== baseline || !writable()) {
      cancel()
      return false
    }
    const document = encode(shape)
    if (
      !validSize(size) ||
      !decode(document) ||
      (shape.kind === 'box' && !fits(size, shape.openings ?? []))
    ) {
      cancel(true, !!shape.effects?.length)
      return false
    }
    const nextKey = keyOf({modelingDocument: document, modelingParams: size})
    if (nextKey === baseline) {
      cancel()
      return true
    }
    const ticket = ++generation
    const allowed = editing.guard()
    preview = true
    publish({size, shape, status: exact ? 'saving' : 'ready'})
    try {
      const packet = await runtime.evaluate(target, size, !exact, shape)
      if (ticket !== generation || !packet) return false
      if (
        !allowed() ||
        keyOf(obj.value) !== baseline ||
        !studio.selection.includes(obj) ||
        (exact && !writable())
      ) {
        cancel()
        return false
      }
      if (exact) {
        const previous = baseline
        baseline = nextKey
        try {
          studio.transaction(({set}) => {
            if (document !== before.modelingDocument)
              set(obj.props.modelingDocument, document)
            for (const field of dimensions) {
              if (size[field] !== before.modelingParams[field])
                set(obj.props.modelingParams[field], size[field])
            }
          })
        } catch (error) {
          baseline = previous
          throw error
        }
        committed = {mesh: packet, shape, size}
        preview = false
        publish({shape, size, status: 'ready'})
      }
      apply(packet)
      return true
    } catch (error) {
      if (ticket !== generation) return false
      cancel(
        error instanceof InvalidGeometry,
        !!shape.effects?.length || !!committed?.shape.effects?.length,
      )
      // A sketch awaits its exact edit and displays edge diagnostics in the dialog.
      if (
        shape.kind === 'profile' &&
        expected !== undefined &&
        error instanceof InvalidGeometry &&
        error.crossing
      )
        throw error
      if (!(error instanceof InvalidGeometry))
        publish({...state, status: 'failed'})
      return false
    }
  }
  const stop = editing.onCancel(() => cancel())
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
    revision: () => baseline,
    change,
    cancel: () => cancel(),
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
export type SolidController = ReturnType<typeof bindSolid>
