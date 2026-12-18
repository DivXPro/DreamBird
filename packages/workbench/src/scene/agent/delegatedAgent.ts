import type {SharedClient} from '../collaboration/client'
import {readScene} from '../collaboration/domainScene'
import {createSharedEditBus} from '../collaboration/sharedEditBus'
import type {SharedResult} from '../collaboration/shared'
import {createAgentEditApi} from './editCommands'
import {AgentApiError} from './errors'
import {parseSceneObjectId} from './objectIds'
import {requireKnownFields, requireObject, requireString} from './validation'

type Expected = {expectedRevision: number}
type Target = Expected & {objectId: string}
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
  return {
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
