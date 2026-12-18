import type {SharedClient} from '../collaboration/client'
import {readScene} from '../collaboration/domainScene'
import {createSharedEditBus} from '../collaboration/sharedEditBus'
import type {SharedResult} from '../collaboration/shared'
import {createAgentEditApi} from './editCommands'
import {delegatedTrack} from './delegatedKeyframes'
import {AgentApiError} from './errors'
import {parseSceneObjectId} from './objectIds'
import {requireKnownFields, requireObject, requireString} from './validation'

type Expected = {expectedRevision: number}
type Target = Expected & {objectId: string}
type Track = Target & {propPath: string[]}
type At = Track & {at: number; snap?: boolean}
type Segment = Track & {from: number; to: number}
type Patch = Target & {props: Record<string, unknown>}

export function requireDelegation(client: SharedClient) {
  const {snapshot, status} = client.view()
  if (client.isClosed() || !status?.access.grant || !snapshot)
    throw new AgentApiError('FORBIDDEN', '需要已授权的 Agent 会话')
  return snapshot
}

export function checkedEdit(result: SharedResult) {
  if (!result.ok)
    throw new AgentApiError(
      result.code === 'DENIED'
        ? 'FORBIDDEN'
        : result.code === 'CONFLICT'
          ? 'REVISION_CONFLICT'
          : result.code === 'INVALID'
            ? 'INVALID_ARGUMENT'
            : 'INVALID_STATE',
      result.message,
      {details: result},
    )
  return result
}

function committed(result: SharedResult) {
  const {receipt} = checkedEdit(result)
  if (!receipt) throw new AgentApiError('INVALID_STATE', 'Missing edit receipt')
  return {revision: receipt.revision, receipt}
}

// v1 IDs are typed scene keys, not UIDs. Resolve them only in the observed
// revision of one delegated session, then submit the UID and the same base.
// Never borrow the active Studio runtime, selection or global undo stack.
export function createDelegatedAgentApi(client: SharedClient) {
  const api = createAgentEditApi(createSharedEditBus(client))
  let incarnation: string | undefined
  function snapshot() {
    const current = requireDelegation(client)
    incarnation ??= current.incarnation
    if (incarnation !== current.incarnation)
      throw new AgentApiError('REVISION_CONFLICT', '场景已替换')
    return current
  }
  function guard(value: Expected, extra: Record<string, true> = {}) {
    const {expectedRevision} = requireKnownFields(value, {
      expectedRevision: true,
      ...extra,
    })
    if (
      typeof expectedRevision !== 'number' ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0
    )
      throw new AgentApiError(
        'INVALID_ARGUMENT',
        'Expected the observed authority revision',
      )
    const current = snapshot()
    if (current.revision !== expectedRevision)
      throw new AgentApiError('REVISION_CONFLICT', '场景版本已变化')
    return current
  }
  function target(input: Target, patch: boolean) {
    const {state, revision} = guard(
      input,
      patch ? {objectId: true, props: true} : {objectId: true},
    )
    const objectId = requireString(input, 'objectId')
    const {kind, key} = parseSceneObjectId(objectId)
    if (kind === 'anchor' || (patch && kind !== 'model'))
      throw new AgentApiError(
        'CAPABILITY_UNAVAILABLE',
        'Unsupported target for this edit',
      )
    const index = readScene(state)
    if (kind !== 'model') {
      const keys = kind === 'camera' ? index.cameras : index.paths
      if (!keys.has(key))
        throw new AgentApiError('OBJECT_NOT_FOUND', 'Unknown scene resource')
      return {uid: objectId, kind, revision}
    }
    const item = [...index.items.values()].find((entry) => entry.key === key)
    if (!item)
      throw new AgentApiError('OBJECT_NOT_FOUND', 'Unknown scene object')
    return {uid: item.uid, kind, revision}
  }
  function track(input: Track, extra: Record<string, true> = {}) {
    const {state, revision} = guard(input, {
      objectId: true,
      propPath: true,
      ...extra,
    })
    const resolved = delegatedTrack(state, input)
    const {uid, kind, key, prop} = resolved
    const grant = client.view().status!.access.grant!
    if (
      !(grant.operations.includes('*') || grant.operations.includes(kind)) ||
      !(
        grant.resources.includes('*') ||
        [uid, 'object:' + uid, 'sequence:' + key].every((resource) =>
          grant.resources.includes(resource),
        )
      )
    )
      throw new AgentApiError('FORBIDDEN', '需要该动画轨道的委托权限')
    async function submit(...commands: unknown[][]) {
      return committed(
        await api.submit(
          commands.map(([action, ...args]) => ({
            uid,
            operation: kind,
            args: [action, prop, ...args],
          })),
          revision,
        ),
      )
    }
    return {...resolved, submit}
  }
  const range = {from: true, to: true} as const
  const point = {at: true, snap: true} as const
  const keyframes = {
    async list(input: Track) {
      guard(input, {objectId: true, propPath: true})
      checkedEdit(await client.inspect())
      return track(input).frames.map(({position, value}) => ({position, value}))
    },
    // Delegated sessions have no Studio playhead. Use an explicit sample time
    // or the sequence origin, without reading or moving the user's playhead.
    async inspect(input: Track & {at?: number}) {
      guard(input, {objectId: true, propPath: true, at: true})
      checkedEdit(await client.inspect())
      const {frames, sequenced, time} = track(input, {at: true})
      const at = time(input.at === undefined ? 0 : input.at)
      const current =
        frames.find((f) => f.position === at) ??
        frames.find((f) => f.position === time(at, true))
      return {
        at,
        sequenced,
        currentKey: current?.position ?? null,
        keys: frames.map((left, i) => {
          const right = frames[i + 1]
          const curve =
            !left.connectedRight || !right
              ? null
              : left.type === 'hold'
                ? 'hold'
                : [
                    left.handles[2],
                    left.handles[3],
                    right.handles[0],
                    right.handles[1],
                  ]
          return {position: left.position, value: left.value, curve}
        }),
      }
    },
    async set(input: At & {value: number}) {
      const {frames, time, submit} = track(input, {...point, value: true})
      const at = time(input.at, input.snap)
      const existing = frames.find((f) => f.position === at)
      if (existing) return submit(['key', existing.id, input.value])
      return submit(['add_key', crypto.randomUUID(), at, input.value])
    },
    async move(input: Segment & {snap?: boolean}) {
      const {find, time, submit} = track(input, {...range, snap: true})
      return submit([
        'move_key',
        find(time(input.from, input.snap)).id,
        time(input.to, input.snap),
      ])
    },
    async delete(input: At) {
      const {find, time, submit} = track(input, point)
      return submit(['delete_key', find(time(input.at, input.snap)).id])
    },
    async setCurve(input: Segment & {curve: 'hold' | readonly number[]}) {
      const {frames, time, submit} = track(input, {...range, curve: true})
      const from = time(input.from),
        to = time(input.to)
      const {curve} = input
      if (
        from >= to ||
        !(
          curve === 'hold' ||
          (Array.isArray(curve) &&
            curve.length === 4 &&
            Array.from(curve).every(
              (n, i) =>
                Number.isFinite(n) && (i % 2 === 1 || (n >= 0 && n <= 1)),
            ))
        )
      )
        throw new AgentApiError('INVALID_ARGUMENT', '无效的关键帧区间或曲线')
      const index = frames.findIndex((f) => f.position === from)
      const left = frames[index],
        right = frames[index + 1]
      if (!left?.connectedRight || !right || right.position !== to)
        throw new AgentApiError('INVALID_STATE', '需要已连接的相邻关键帧')
      if (curve === 'hold')
        return submit(['curve', left.id, 'hold', left.handles])
      return submit(
        [
          'curve',
          left.id,
          'bezier',
          [left.handles[0], left.handles[1], curve[0], curve[1]],
        ],
        [
          'curve',
          right.id,
          right.type,
          [curve[2], curve[3], right.handles[2], right.handles[3]],
        ],
      )
    },
  }
  return {
    keyframes,
    describe() {
      const {scene, incarnation, revision} = snapshot()
      return {scene, incarnation, revision, commands: api.describeEdits()}
    },
    objects: {
      async update(input: Patch) {
        const {uid, revision} = target(input, true)
        return committed(
          await api.patch(uid, requireObject(input.props), revision),
        )
      },
      async delete(input: Target) {
        const {uid, kind, revision} = target(input, false)
        const operation =
          kind === 'camera'
            ? 'camera_delete'
            : kind === 'path'
              ? 'path_delete'
              : 'delete'
        const result = await api.submit([{uid, operation, args: []}], revision)
        return {...committed(result), deleted: input.objectId}
      },
    },
    history: {
      async undo(input: Expected) {
        guard(input)
        return committed(await api.undo())
      },
      async redo(input: Expected) {
        guard(input)
        return committed(await api.redo())
      },
    },
  }
}
