import {getWorkbench} from '../../../runtime'
import {Euler, MathUtils, Quaternion, Vector3} from 'three'
import {getCharacterPathChannels} from '../../characterPaths'
import {
  readSceneOutline,
  saveSceneOutline,
  type SceneCollection,
} from '../../sceneOutline'
import {AgentApiError} from '../errors'
import {
  getSceneObjectSummary,
  listSceneObjects,
  resolveSceneSheetObject,
} from '../objectResolver'
import {assertStaticPropsWritable, getSimplePropPointer} from '../propAccess'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import type {JsonSchema, SceneObjectId, Vec3} from '../types'
import {
  requireFiniteNumber,
  requireObject,
  requireString,
  requireVec3,
} from '../validation'
import type {ObjectsApi} from './scene'

export type CollectionsApi = {
  list(): Promise<{id: string; name: string; objectIds: SceneObjectId[]}[]>
  create(args: {
    name: string
    objectIds: SceneObjectId[]
    expectedRevision?: number
  }): Promise<{id: string; revision: number}>
  update(args: {
    id: string
    name?: string
    objectIds?: SceneObjectId[]
    expectedRevision?: number
  }): Promise<{revision: number}>
  delete(args: {
    id: string
    expectedRevision?: number
  }): Promise<{revision: number}>
  transform(args: {
    id: string
    translation?: Vec3
    rotation?: Vec3
    scale?: number
    pivot?: Vec3
    expectedRevision?: number
  }): Promise<{revision: number}>
}

type Guard = {expectedRevision?: number}
type Collection = Awaited<ReturnType<CollectionsApi['list']>>[number]
type Create = Parameters<CollectionsApi['create']>[0]
type Identify = Parameters<CollectionsApi['delete']>[0]
type Update = Parameters<CollectionsApi['update']>[0]
type Transform = Parameters<CollectionsApi['transform']>[0]
type Rename = Parameters<ObjectsApi['rename']>[0]
type Revision = {revision: number}

const idField: JsonSchema = {
  type: 'string',
  description: '原生集合 ID，从 collections.list 或 create 返回值获取',
}
const nameField: JsonSchema = {type: 'string', minLength: 1, maxLength: 120}
const objectIdField: JsonSchema = {
  type: 'string',
  description: '从场景读取的带类型对象 ID',
}
const members: JsonSchema = {
  type: 'array',
  items: objectIdField,
  uniqueItems: true,
}
const expectedRevision: JsonSchema = {
  type: 'number',
  description: '读取场景或上次写入返回的 revision',
}
const schema = (
  properties: Record<string, JsonSchema>,
  required: string[] = [],
): JsonSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})
const revisionOutput = schema({revision: {type: 'number'}}, ['revision'])
const vector: JsonSchema = schema(
  {x: {type: 'number'}, y: {type: 'number'}, z: {type: 'number'}},
  ['x', 'y', 'z'],
)
const writeMetadata = {
  kind: 'mutation',
  stateDomain: 'project',
  undoable: 'single-step',
  completion: 'committed',
} as const
const writeErrors = [
  'API_DISPOSED',
  'INVALID_ARGUMENT',
  'INVALID_ID_KIND',
  'OBJECT_NOT_FOUND',
  'INVALID_STATE',
  'SCENE_UNAVAILABLE',
  'REVISION_CONFLICT',
] as const

function nameOf(args: Record<string, unknown>) {
  const name = requireString(args, 'name').trim()
  if (!name || name.length > 120 || /[\x00-\x1f\x7f]/.test(name)) {
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      'name 必须为 1–120 个非控制字符',
    )
  }
  return name
}

function readGuard(args: Record<string, unknown>): Guard {
  return args.expectedRevision === undefined
    ? {}
    : {
        expectedRevision: requireFiniteNumber(
          args.expectedRevision,
          'expectedRevision',
        ),
      }
}

function objectIdsOf(args: Record<string, unknown>, minItems = 0) {
  const ids = args.objectIds
  if (
    !Array.isArray(ids) ||
    ids.length < minItems ||
    ids.some((id) => typeof id !== 'string' || !id) ||
    new Set(ids).size !== ids.length
  ) {
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      'objectIds 必须是由不同场景对象 ID 组成的数组，新建集合至少需要两个成员',
    )
  }
  return ids as SceneObjectId[]
}

function checkWrite(runtime: AgentRuntime, guard: Guard) {
  runtime.assertActive()
  if (!runtime.getWorkbench())
    throw new AgentApiError('SCENE_UNAVAILABLE', 'Workbench 不可用')
  if (guard.expectedRevision !== undefined)
    runtime.assertRevision(guard.expectedRevision)
}

function getCollection(collections: SceneCollection[], id: string) {
  const collection = collections.find((item) => item.id === id)
  if (!collection)
    throw new AgentApiError('OBJECT_NOT_FOUND', `集合不存在: ${id}`)
  return collection
}

function resolveMembers(
  runtime: AgentRuntime,
  ids: SceneObjectId[],
  others: SceneCollection[],
) {
  return ids.map((id) => {
    const {key} = getSceneObjectSummary(runtime.sheet, id)
    const owner = others.find(({members: keys}) => keys.includes(key))
    if (owner) {
      throw new AgentApiError(
        'INVALID_STATE',
        `对象已经在集合 ${owner.name} 中`,
        {details: {objectId: id, collectionId: owner.id}},
      )
    }
    return key
  })
}

function toVector({x, y, z}: Vec3) {
  return new Vector3(x, y, z)
}

function xyz({x, y, z}: Vec3): Vec3 {
  return {x, y, z}
}

async function transformCollection(
  runtime: AgentRuntime,
  {id, translation, rotation, scale, pivot, expectedRevision}: Transform,
) {
  checkWrite(runtime, {expectedRevision})
  const collection = getCollection(
    readSceneOutline(runtime.sheet).collections,
    id,
  )
  const objectsByKey = new Map(
    listSceneObjects(runtime.sheet).map((object) => [object.key, object]),
  )
  const objects = collection.members
    .map((key) => objectsByKey.get(key))
    .filter((object) => object !== undefined)
  if (objects.length === 0)
    throw new AgentApiError('INVALID_STATE', '集合没有可变换的成员')
  const targets = objects.map(({id: objectId, kind, props}) => {
    const object = resolveSceneSheetObject(runtime.sheet, objectId)
    if (
      kind !== 'model' ||
      !object ||
      !props ||
      props.characterPathId ||
      getCharacterPathChannels(props).position
    ) {
      throw new AgentApiError(
        'INVALID_STATE',
        '集合变换需要已挂载且未绑定路径的模型或基础几何体',
        {details: {objectId}},
      )
    }
    return {object, props, position: toVector(requireVec3(props.position))}
  })
  const center = pivot
    ? toVector(pivot)
    : targets
        .reduce((sum, target) => sum.add(target.position), new Vector3())
        .divideScalar(targets.length)
  const offset = translation ? toVector(translation) : new Vector3()
  const factor = scale ?? 1
  const delta = rotation
    ? new Quaternion().setFromEuler(
        new Euler(rotation.x, rotation.y, rotation.z),
      )
    : new Quaternion()
  const edits = targets.map(({object, props, position}) => {
    const patch: Record<string, Vec3> = {
      position: xyz(
        position
          .sub(center)
          .multiplyScalar(factor)
          .applyQuaternion(delta)
          .add(center)
          .add(offset),
      ),
    }
    if (rotation) {
      const angles = requireVec3(props.rotation, 'rotation')
      const orientation = new Quaternion().setFromEuler(
        new Euler(angles.x, angles.y, angles.z),
      )
      patch.rotation = xyz(
        new Euler().setFromQuaternion(orientation.premultiply(delta)),
      )
    }
    if (scale !== undefined)
      patch.scale = xyz(
        toVector(requireVec3(props.scale, 'scale')).multiplyScalar(factor),
      )
    assertStaticPropsWritable(object, patch)
    return {object, patch}
  })
  getWorkbench().transaction(({set}) => {
    for (const {object, patch} of edits) {
      for (const [key, value] of Object.entries(patch))
        set(getSimplePropPointer(object, key), value)
    }
  })
  return {revision: await runtime.nextRevision()}
}

export function registerOutlineCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
): void {
  const sheet = runtime.sheet

  registry.register<unknown, Collection[]>({
    name: 'collections.list',
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    inputSchema: schema({}),
    outputSchema: {
      type: 'array',
      items: schema({id: idField, name: nameField, objectIds: members}, [
        'id',
        'name',
        'objectIds',
      ]),
    },
    errorCodes: ['API_DISPOSED', 'INVALID_ARGUMENT', 'SCENE_UNAVAILABLE'],
    validate: (input) => (input == null ? {} : requireObject(input)),
    async execute() {
      checkWrite(runtime, {})
      const byKey = new Map(
        listSceneObjects(sheet).map(({id, key}) => [key, id]),
      )
      return readSceneOutline(sheet).collections.map(
        ({id, name, members: keys}) => ({
          id,
          name,
          objectIds: keys.flatMap((key) => byKey.get(key) ?? []),
        }),
      )
    },
  })

  registry.register<Rename, Revision>({
    name: 'objects.rename',
    ...writeMetadata,
    inputSchema: schema(
      {objectId: objectIdField, name: nameField, expectedRevision},
      ['objectId', 'name'],
    ),
    outputSchema: revisionOutput,
    errorCodes: [...writeErrors],
    validate(input) {
      const args = requireObject(input)
      return {
        objectId: requireString(args, 'objectId') as SceneObjectId,
        name: nameOf(args),
        ...readGuard(args),
      }
    },
    async execute(args) {
      checkWrite(runtime, args)
      const {key} = getSceneObjectSummary(sheet, args.objectId)
      const before = readSceneOutline(sheet)
      saveSceneOutline(sheet, before, {
        ...before,
        names: {...before.names, [key]: args.name},
      })
      return {revision: await runtime.nextRevision()}
    },
  })

  registry.register<Create, Revision & {id: string}>({
    name: 'collections.create',
    ...writeMetadata,
    inputSchema: schema(
      {name: nameField, objectIds: {...members, minItems: 2}, expectedRevision},
      ['name', 'objectIds'],
    ),
    outputSchema: schema({id: idField, revision: {type: 'number'}}, [
      'id',
      'revision',
    ]),
    errorCodes: [...writeErrors],
    validate(input) {
      const args = requireObject(input)
      return {
        name: nameOf(args),
        objectIds: objectIdsOf(args, 2),
        ...readGuard(args),
      }
    },
    async execute(args) {
      checkWrite(runtime, args)
      const before = readSceneOutline(sheet)
      const id = MathUtils.generateUUID()
      const keys = resolveMembers(runtime, args.objectIds, before.collections)
      saveSceneOutline(sheet, before, {
        ...before,
        collections: [
          ...before.collections,
          {id, name: args.name, members: keys},
        ],
      })
      return {id, revision: await runtime.nextRevision()}
    },
  })

  registry.register<Update, Revision>({
    name: 'collections.update',
    ...writeMetadata,
    inputSchema: schema(
      {
        id: idField,
        name: nameField,
        objectIds: {
          ...members,
          description: '替换整份成员名单，空数组清空成员',
        },
        expectedRevision,
      },
      ['id'],
    ),
    outputSchema: revisionOutput,
    errorCodes: [...writeErrors],
    validate(input) {
      const args = requireObject(input)
      if (args.name === undefined && args.objectIds === undefined)
        throw new AgentApiError('INVALID_ARGUMENT', '提供名称或成员名单')
      return {
        id: requireString(args, 'id'),
        ...readGuard(args),
        ...(args.name === undefined ? {} : {name: nameOf(args)}),
        ...(args.objectIds === undefined ? {} : {objectIds: objectIdsOf(args)}),
      }
    },
    async execute(args) {
      checkWrite(runtime, args)
      const before = readSceneOutline(sheet)
      const current = getCollection(before.collections, args.id)
      const others = before.collections.filter((item) => item !== current)
      const item = {
        ...current,
        name: args.name ?? current.name,
        members: args.objectIds
          ? resolveMembers(runtime, args.objectIds, others)
          : current.members,
      }
      saveSceneOutline(sheet, before, {
        ...before,
        collections: before.collections.map((entry) =>
          entry === current ? item : entry,
        ),
      })
      return {revision: await runtime.nextRevision()}
    },
  })

  registry.register<Identify, Revision>({
    name: 'collections.delete',
    ...writeMetadata,
    inputSchema: schema({id: idField, expectedRevision}, ['id']),
    outputSchema: revisionOutput,
    errorCodes: [...writeErrors],
    validate(input) {
      const args = requireObject(input)
      return {id: requireString(args, 'id'), ...readGuard(args)}
    },
    async execute(args) {
      checkWrite(runtime, args)
      const before = readSceneOutline(sheet)
      const current = getCollection(before.collections, args.id)
      saveSceneOutline(sheet, before, {
        ...before,
        collections: before.collections.filter((item) => item !== current),
      })
      return {revision: await runtime.nextRevision()}
    },
  })

  registry.register<Transform, Revision>({
    name: 'collections.transform',
    ...writeMetadata,
    inputSchema: schema(
      {
        id: idField,
        translation: {...vector, description: '世界坐标位移量（米）'},
        rotation: {
          ...vector,
          description: '世界坐标旋转增量（XYZ 欧拉角，弧度）',
        },
        pivot: {
          ...vector,
          description: '旋转和缩放的世界坐标枢轴，默认成员位置的几何中心',
        },
        scale: {
          type: 'number',
          exclusiveMinimum: 0,
          description: '等比缩放倍率',
        },
        expectedRevision,
      },
      ['id'],
    ),
    outputSchema: revisionOutput,
    errorCodes: [...writeErrors],
    validate(input) {
      const args = requireObject(input)
      const scale =
        args.scale === undefined
          ? undefined
          : requireFiniteNumber(args.scale, 'scale')
      if (scale !== undefined && scale <= 0)
        throw new AgentApiError('INVALID_ARGUMENT', 'scale 必须大于零')
      if (
        args.translation === undefined &&
        args.rotation === undefined &&
        scale === undefined
      ) {
        throw new AgentApiError('INVALID_ARGUMENT', '提供位移、旋转或缩放倍率')
      }
      return {
        id: requireString(args, 'id'),
        ...readGuard(args),
        scale,
        translation:
          args.translation === undefined
            ? undefined
            : requireVec3(args.translation, 'translation'),
        rotation:
          args.rotation === undefined
            ? undefined
            : requireVec3(args.rotation, 'rotation'),
        pivot:
          args.pivot === undefined
            ? undefined
            : requireVec3(args.pivot, 'pivot'),
      }
    },
    execute: (args) => transformCollection(runtime, args),
  })
}
