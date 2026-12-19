import {hasBoneMapping, mappedPose} from '../collaboration/boneMapping'
import {pose as authoredPose} from '../collaboration/domainAnimation'
import {poseCommand} from '../collaboration/projectModels'
import {projectAssets, usableAssets} from '../collaboration/domainAssets'
import {StaticCatalogSource} from '../assetLibrary/staticCatalogSource'
import {delegatedResources} from './delegatedResources'
import {serializeLibPose} from '../poseMode/poseValue'
import {delegatedAssets} from './delegatedAssets'
import {delegatedAdvanced} from './delegatedAdvanced'
import {readCollections} from '../collaboration/domainOutline'
import {validateMaterialValues} from './materialValues'
import type {SharedClient} from '../collaboration/client'
import {readScene} from '../collaboration/domainScene'
import {createSharedEditBus} from '../collaboration/sharedEditBus'
import type {SharedResult} from '../collaboration/shared'
import {cameraValue} from '../collaboration/domainPipe'
import {slotHash} from '../materials/slotHash'
import {textureFields} from '../collaboration/domainTexture'
import {createAgentEditApi, type EditCommand} from './editCommands'
import {acceptsSharedOperation} from '../collaboration/sharedUiAccess'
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
  function target(input: Target, extra?: Record<string, true>) {
    const {state, revision} = guard(input, {objectId: true, ...extra})
    const objectId = requireString(input, 'objectId')
    const {kind, key} = parseSceneObjectId(objectId)
    if (extra?.slotId && kind !== 'model')
      throw new AgentApiError(
        'CAPABILITY_UNAVAILABLE',
        'Unsupported target for this edit',
      )
    const index = readScene(state)
    if (kind !== 'model') {
      const keys =
        kind === 'camera'
          ? index.cameras
          : kind === 'anchor'
            ? index.anchors
            : index.paths
      if (index.items.has(objectId))
        throw new AgentApiError('INVALID_STATE', '目标标识冲突')
      if (!keys.has(key))
        throw new AgentApiError('OBJECT_NOT_FOUND', 'Unknown scene resource')
      return {uid: objectId, kind, revision}
    }
    const item = [...index.items.values()].find((entry) => entry.key === key)
    if (!item)
      throw new AgentApiError('OBJECT_NOT_FOUND', 'Unknown scene object')
    return {uid: item.uid, kind, revision, item}
  }
  function track(input: Track, extra: Record<string, true> = {}) {
    const {state, revision} = guard(input, {
      objectId: true,
      propPath: true,
      ...extra,
    })
    const resolved = delegatedTrack(
      state,
      input,
      client.view().status?.access.propertyKeys,
    )
    const {uid, kind, key, prop} = resolved
    const grant = client.view().status!.access.grant!
    if (
      ((kind === 'pose_key' || kind === 'gesture' || kind === 'modeling_key') &&
        !acceptsSharedOperation(client.view().status, uid, kind, state)) ||
      !(grant.operations.includes('*') || grant.operations.includes(kind)) ||
      !(
        grant.resources.includes('*') ||
        [
          ...(kind === 'pose_key' ||
          kind === 'gesture' ||
          kind === 'modeling_key'
            ? []
            : kind === 'transform_key'
              ? ['transform:' + uid, 'binding:' + uid]
              : [uid]),
          'object:' + uid,
          'sequence:' + key,
        ].every((resource) => grant.resources.includes(resource))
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
    async set(input: At & {value: number | string | boolean | number[]}) {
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
  function members(ids: unknown, min = 0) {
    if (
      !Array.isArray(ids) ||
      ids.length < min ||
      new Set(ids).size !== ids.length
    )
      throw new AgentApiError('INVALID_ARGUMENT', '需要不同的对象标识')
    const index = readScene(snapshot().state)
    const models = new Map(
      [...index.items.values()].map((item) => [item.key, item.uid]),
    )
    return Array.from(ids, (objectId) => {
      if (typeof objectId !== 'string')
        throw new AgentApiError('INVALID_ARGUMENT', '需要场景对象 ID')
      const {kind, key} = parseSceneObjectId(objectId)
      const uid =
        kind === 'model'
          ? models.get(key)
          : (kind === 'path'
                ? index.paths
                : kind === 'camera'
                  ? index.cameras
                  : index.anchors
              ).has(key) && !index.items.has(objectId)
            ? objectId
            : undefined
      if (!uid) throw new AgentApiError('OBJECT_NOT_FOUND', '场景成员不存在')
      return uid
    })
  }
  async function collection(
    id: string,
    revision: number,
    ...args: unknown[][]
  ) {
    return committed(
      await api.submit(
        args.map((values) => ({
          uid: 'collection:' + id,
          operation: 'collection',
          args: values,
        })),
        revision,
      ),
    )
  }
  return {
    ...delegatedResources(
      guard,
      async (commands, revision) =>
        committed(await api.submit(commands, revision)),
      async () => {
        checkedEdit(await client.inspect())
        return {
          snapshot: snapshot(),
          grant: client.view().status!.access.grant!,
        }
      },
    ),
    ...delegatedAssets(client, guard, api.submit, committed),
    ...delegatedAdvanced(client, guard, api.submit, committed),
    keyframes,
    poses: {
      async saveCurrent(input: Target & {name?: string}) {
        const {item, revision} = target(input, {name: true})
        const rig = item?.entry.poseRigId ?? item?.entry.skeletonId
        const bones = authoredPose(item?.props.pose)
        if (!item || !rig || !bones || !item.operations.includes('pose_preset'))
          throw new AgentApiError(
            'INVALID_STATE',
            'Expected a stored static pose on a registered rig',
          )
        const name =
          input.name === undefined
            ? 'Pose ' + (revision + 1)
            : requireString(input, 'name').trim()
        const edit = poseCommand(name, {rig, bones})
        const result = committed(await api.submit([edit], revision))
        return {
          ...result,
          entry: projectAssets(snapshot().state).find(
            (m) => m.entry.id === edit.uid,
          )?.entry,
        }
      },
      async apply(input: Target & {assetId: string}) {
        const {uid, item, revision} = target(input, {assetId: true})
        const assetId = requireString(input, 'assetId')
        const grant = client.view().status!.access.grant!
        if (
          !grant.resources.includes('*') &&
          !grant.resources.includes('asset:' + assetId)
        )
          throw new AgentApiError(
            'FORBIDDEN',
            'Pose asset is outside delegated scope',
          )
        const state = snapshot().state
        const modelId = item?.entry.libraryEntryId
        const canReadTarget =
          modelId &&
          (grant.resources.includes('*') ||
            grant.resources.includes('asset:' + modelId))
        const entry =
          canReadTarget && hasBoneMapping(state, modelId, assetId)
            ? mappedPose(state, modelId, assetId)
            : usableAssets(state).find((m) => m.entry.id === assetId)?.entry ??
              (await new StaticCatalogSource().getEntry(assetId))
        if (
          !item ||
          entry?.kind !== 'pose' ||
          entry.rig !== (item.entry.poseRigId ?? item.entry.skeletonId)
        )
          throw new AgentApiError(
            'INVALID_ARGUMENT',
            'Missing pose or mismatched rig',
          )
        guard(input, {objectId: true, assetId: true})
        return committed(
          await api.submit(
            [
              {
                uid,
                operation: 'pose_preset',
                args: [JSON.stringify(entry.bones)],
                ...(item.entry.poseRigId ? {options: {replace: true}} : {}),
              },
            ],
            revision,
          ),
        )
      },
      async clear(input: Target) {
        const {uid, revision, kind} = target(input)
        if (kind !== 'model')
          throw new AgentApiError('INVALID_ARGUMENT', '需要模型')
        return {
          ...committed(
            await api.submit(
              [{uid, operation: 'pose_clear', args: []}],
              revision,
            ),
          ),
          cleared: true,
        }
      },
      async applyCustom(input: Target & {bones: Record<string, unknown>}) {
        const {uid, revision, kind, item} = target(input, {bones: true})
        if (kind !== 'model')
          throw new AgentApiError('INVALID_ARGUMENT', '需要模型')
        const bones = JSON.stringify(requireObject(input.bones))
        return committed(
          await api.submit(
            [
              {
                uid,
                operation: 'pose_preset',
                args: [bones],
                ...(item?.entry.poseRigId ? {options: {replace: true}} : {}),
              },
            ],
            revision,
          ),
        )
      },
      async setGesture(
        input: Target & {side: 'left' | 'right'; assetId: string | null},
      ) {
        const {uid, revision, kind} = target(input, {side: true, assetId: true})
        if (
          kind !== 'model' ||
          (input.side !== 'left' && input.side !== 'right')
        )
          throw new AgentApiError('INVALID_ARGUMENT', '需要模型和手势侧别')
        const value =
          input.assetId === null
            ? ''
            : serializeLibPose(requireString(input, 'assetId'))
        const prop = input.side === 'left' ? 'gestureL' : 'gestureR'
        return committed(
          await api.submit(
            [{uid, operation: 'gesture', args: ['set', prop, value]}],
            revision,
          ),
        )
      },
    },
    sequence: {
      async setLength(input: Expected & {length: number}) {
        const {revision} = guard(input, {length: true})
        if (!Number.isFinite(input.length) || input.length <= 0)
          throw new AgentApiError('INVALID_ARGUMENT', '无效动画时间轴')
        return committed(
          await api.submit(
            [
              {
                uid: 'scene:sequence',
                operation: 'sequence_length',
                args: [input.length],
              },
            ],
            revision,
          ),
        )
      },
    },
    collections: {
      async list(input: Expected) {
        guard(input)
        checkedEdit(await client.inspect())
        const {state} = guard(input)
        const {operations, resources} = client.view().status!.access.grant!
        if (!operations.includes('*') && !operations.includes('collection'))
          throw new AgentApiError('FORBIDDEN', '需要集合委托权限')
        const index = readScene(state)
        const {collections, byKey} = readCollections(index)
        const allows = (resource: string) =>
          resources.includes('*') || resources.includes(resource)
        return collections
          .filter(
            ({id, members}) =>
              allows('collection:' + id) &&
              members.every(
                (key) =>
                  allows('object:' + byKey.get(key)) &&
                  allows('outline:' + byKey.get(key)),
              ),
          )
          .map(({id, name, members}) => ({
            id,
            name,
            objectIds: members.map((key) =>
              index.keys.has(key) ? 'model:' + key : byKey.get(key)!,
            ),
          }))
      },
      async create(input: Expected & {name: string; objectIds: string[]}) {
        const {revision} = guard(input, {name: true, objectIds: true})
        const id = crypto.randomUUID()
        return {
          id,
          ...(await collection(id, revision, [
            'create',
            requireString(input, 'name').trim(),
            members(input.objectIds, 2),
          ])),
        }
      },
      async update(
        input: Expected & {id: string; name?: string; objectIds?: string[]},
      ) {
        const {revision} = guard(input, {id: true, name: true, objectIds: true})
        const edits: unknown[][] = []
        if (input.name !== undefined)
          edits.push(['rename', requireString(input, 'name').trim()])
        if (input.objectIds !== undefined)
          edits.push(['replace', members(input.objectIds)])
        return collection(requireString(input, 'id'), revision, ...edits)
      },
      async delete(input: Expected & {id: string}) {
        const {revision} = guard(input, {id: true})
        return collection(requireString(input, 'id'), revision, ['delete'])
      },
    },
    describe() {
      const {scene, incarnation, revision} = snapshot()
      return {scene, incarnation, revision, commands: api.describeEdits()}
    },
    materials: {
      async update(
        input: Target & {slotId: string; values: Record<string, unknown>},
      ) {
        const {uid, revision, item} = target(input, {
          slotId: true,
          values: true,
        })
        const slotId = requireString(input, 'slotId')
        const slots = item?.solid
          ? ['body_tbs0x9']
          : item?.entry.materialSlots ?? []
        const matches = slots.includes(slotId)
          ? [slotId]
          : slots.filter((key) => key.endsWith('_' + slotHash(slotId)))
        if (matches.length !== 1)
          throw new AgentApiError('INVALID_ARGUMENT', '材质槽不存在或不唯一')
        const slot = matches[0]
        const commands: EditCommand[] = []
        const options: Record<string, unknown> = {slot}
        const args: unknown[] = []
        const values: Record<string, unknown> = validateMaterialValues(
          input.values,
        )
        for (const [key, value] of Object.entries(values)) {
          if (textureFields.includes(key))
            commands.push({
              uid,
              operation: 'texture',
              args: [key, value],
              options: {slot},
            })
          else if (key === 'color') args.push(value)
          else options[key] = value
        }
        if (args.length || Object.keys(options).length > 1)
          commands.unshift({uid, operation: 'material', args, options})
        return committed(await api.submit(commands, revision))
      },
    },
    objects: {
      async rename(input: Target & {name: string}) {
        const {uid, revision} = target(input, {name: true})
        const name =
          input.name === '' ? '' : requireString(input, 'name').trim()
        if (!name && input.name !== '')
          throw new AgentApiError('INVALID_ARGUMENT', '显示名不能为空白')
        return committed(
          await api.submit(
            [{uid, operation: 'display_name', args: [name]}],
            revision,
          ),
        )
      },
      async update(input: Patch) {
        if (
          typeof input?.objectId === 'string' &&
          input.objectId.startsWith('property:')
        ) {
          const {revision} = guard(input, {objectId: true, props: true})
          return committed(
            await api.patch(
              input.objectId,
              requireObject(input.props),
              revision,
            ),
          )
        }
        const {uid, revision, kind} = target(input, {props: true})
        const props = requireObject(input.props)
        if (kind === 'model')
          return committed(await api.patch(uid, props, revision))
        const commands: EditCommand[] = []
        for (const [field, value] of Object.entries(props)) {
          if (['position', 'rotation', 'scale'].includes(field)) {
            const entries = Object.entries(
              requireKnownFields(value, {x: true, y: true, z: true}),
            )
            if (!entries.length)
              throw new AgentApiError('INVALID_ARGUMENT', '变换不能为空')
            for (const [axis, component] of entries)
              commands.push({
                uid,
                operation: kind,
                args: [field + '.' + axis, component],
              })
          } else if (
            (kind === 'path' && field === 'progress') ||
            (kind === 'camera' &&
              !['pathKey', 'aimTarget'].includes(field) &&
              cameraValue(field, value))
          )
            commands.push({uid, operation: kind, args: [field, value]})
          else throw new AgentApiError('INVALID_ARGUMENT', '不支持的对象属性')
        }
        return committed(await api.submit(commands, revision))
      },
      async delete(input: Target) {
        const {uid, kind, revision} = target(input)
        const operation =
          kind === 'camera'
            ? 'camera_delete'
            : kind === 'path'
              ? 'path_delete'
              : kind === 'anchor'
                ? 'anchor_delete'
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
