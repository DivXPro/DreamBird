import {parseBoneAnchorId} from '../boneAnchors'
import {delegatedCharacterPaths} from './delegatedCharacterPaths'
import {DEFAULT_ANCHOR_POSITION} from '../collaboration/domainAnchor'
import {pathPoints, pathTransform} from '../collaboration/domainPath'
import {readScene} from '../collaboration/domainScene'
import type {SharedSnapshot, SharedReceipt} from '../collaboration/shared'
import {PRIMITIVE_KINDS} from '../primitives'
import {findFreeSpot, PATH_PRESETS, presetPlacement} from '../pathPresets'
import {
  extendPathPoint,
  insertPointAfter,
  isPathPointTimingEditable,
  nextPointKey,
  serializePathPoints,
  withClosed,
  withDraggedHandle,
  withHandleType,
  withMovedPoint,
  withResetU,
  withoutPoint,
  type PathPointEntry,
} from '../pathModel'
import {AgentApiError} from './errors'
import type {EditCommand} from './editCommands'
import {parseSceneObjectId} from './objectIds'
import type {JsonSchema, Vec3} from './types'
import {
  optionalPlacementName,
  requireBoolean,
  requireFiniteNumber,
  requireKnownFields,
  requireString,
  requireVec3,
} from './validation'

type Expected = {expectedRevision: number}
type Fields = Record<string, JsonSchema>
const number = {type: 'number'},
  boolean = {type: 'boolean'},
  string = {type: 'string'}
const vector = {
  type: 'object',
  properties: {x: number, y: number, z: number},
  required: ['x', 'y', 'z'],
  additionalProperties: false,
}
const settings = {
  progressMode: {type: 'string', enum: ['shared', 'independent']},
  progress: {...number, minimum: 0, maximum: 1},
  offset: {...number, minimum: -1, maximum: 1},
  influence: {...number, minimum: 0, maximum: 1},
  orient: boolean,
  tilt: boolean,
  roll: number,
}
const point = {pathId: string, pointKey: string}
const handleTypes = ['auto', 'aligned', 'free', 'vector'] as const
const invalid = (message: string): never => {
  throw new AgentApiError('INVALID_ARGUMENT', message)
}
function xyz(value: unknown) {
  return requireVec3(requireKnownFields(value, vector.properties))
}
function tuple({x, y, z}: Vec3) {
  return [x, y, z]
}
function id(kind: string, value: string) {
  const parsed = parseSceneObjectId(value)
  if (parsed.kind !== kind)
    throw new AgentApiError('INVALID_ID_KIND', '需要 ' + kind + ' 类型的对象')
  return parsed.key
}
function resource(prefix: string) {
  return prefix + ' ' + crypto.randomUUID().slice(0, 8)
}

// Keep the direct Agent facade and HTTP schemas on the same guarded path.
// Compute point edits against exactly the revision submitted to the authority.
export function delegatedResources(
  guard: (input: Expected, extra: Record<string, true>) => SharedSnapshot,
  submit: (
    commands: EditCommand[],
    revision: number,
  ) => Promise<{revision: number; receipt: SharedReceipt}>,
  inspect: Parameters<typeof delegatedCharacterPaths>[2],
) {
  function command<T>(
    fields: Fields,
    required: string[],
    run: (
      args: Record<string, unknown>,
      snapshot: SharedSnapshot,
    ) => Promise<T>,
  ) {
    const allowed: Record<string, true> = Object.fromEntries(
      Object.keys(fields).map((key) => [key, true as const]),
    )
    const optional = Object.keys(fields).filter(
      (key) => !required.includes(key),
    )
    return Object.assign(
      async (input: Expected & Record<string, unknown>) => {
        const snapshot = guard(input, allowed)
        for (const key of required)
          if (input[key] === undefined) invalid('缺少参数 ' + key)
        return run(input, snapshot)
      },
      {fields, optional},
    )
  }
  function createPath(
    args: Record<string, unknown>,
    {state, revision}: SharedSnapshot,
    presetId?: string,
  ) {
    const index = readScene(state)
    const at =
      args.at === undefined
        ? findFreeSpot([
            ...[...index.items.values()].map(({position: [x, y, z]}) => ({
              x,
              y,
              z,
            })),
            ...[...index.paths].map(
              (key) => pathTransform(index.objects[key] ?? {}).position,
            ),
          ])
        : xyz(args.at)
    let points: Vec3[], closed: boolean
    if (presetId !== undefined) {
      const preset =
        PATH_PRESETS.find((p) => p.id === presetId) ?? invalid('未知路径预设')
      points = presetPlacement(preset, at).points
      closed = preset.closed
    } else {
      const raw = args.points === undefined ? [] : args.points
      points =
        Array.isArray(raw) && raw.length <= 256
          ? Array.from(raw, xyz)
          : invalid('无效路径控制点')
      closed =
        args.closed === undefined ? false : requireBoolean(args, 'closed')
    }
    if (closed && points.length < 3) invalid('闭合路径至少需要三个控制点')
    const entries = withClosed(
      points.map((position, i) => ({key: 'P' + (i + 1), position})),
      closed,
    )
    const pathId = resource('path:Pos Path')
    return submit(
      [
        {
          uid: pathId,
          operation: 'path_create',
          args: [crypto.randomUUID(), serializePathPoints(entries)],
          options: {position: tuple(at)},
        },
      ],
      revision,
    ).then((result) => ({
      ...result,
      pathId,
      pointKeys: entries.map((p) => p.key),
    }))
  }
  function editPath(
    args: Record<string, unknown>,
    {state, revision}: SharedSnapshot,
  ) {
    const uid = requireString(args, 'pathId')
    const key = id('path', uid)
    const index = readScene(state)
    if (!index.paths.has(key))
      throw new AgentApiError('OBJECT_NOT_FOUND', '路径不存在')
    const entries = pathPoints(index.objects[key]?.points)
    function pointIndex() {
      const pointKey = requireString(args, 'pointKey')
      const i = entries.findIndex((p) => p.key === pointKey)
      if (i < 0) throw new AgentApiError('OBJECT_NOT_FOUND', '控制点不存在')
      return i
    }
    const send = (...values: unknown[]) =>
      submit([{uid, operation: 'path', args: values}], revision)
    const save = (next: PathPointEntry[]) =>
      send('points', serializePathPoints(next))
    return {uid, revision, entries, pointIndex, send, save}
  }
  function camera(
    args: Record<string, unknown>,
    revision: number,
    ...changes: unknown[][]
  ) {
    const uid = requireString(args, 'objectId')
    id('camera', uid)
    return submit(
      changes.map((values) => ({uid, operation: 'camera', args: values})),
      revision,
    )
  }
  return {
    ...delegatedCharacterPaths(command, submit, inspect),
    primitives: {
      create: command(
        {
          kind: {...string, enum: PRIMITIVE_KINDS},
          position: vector,
          name: string,
        },
        ['kind', 'position'],
        async (args, {revision}) => {
          const kind = requireString(args, 'kind')
          const name = optionalPlacementName(args) ?? resource(kind)
          const result = await submit(
            [
              {
                uid: crypto.randomUUID(),
                operation: 'place_primitive',
                args: [kind, tuple(xyz(args.position))],
                options: {name},
              },
            ],
            revision,
          )
          return {...result, objectId: 'model:' + name}
        },
      ),
    },
    anchors: {
      setParent: command(
        {objectId: string, parent: string, at: number},
        ['objectId', 'parent'],
        (args, {revision}) => {
          const uid = requireString(args, 'objectId')
          id('anchor', uid)
          return submit(
            [
              {
                uid,
                operation: 'anchor_parent',
                args: [
                  requireString(args, 'parent'),
                  args.at === undefined
                    ? 0
                    : requireFiniteNumber(args.at, 'at'),
                ],
              },
            ],
            revision,
          )
        },
      ),
      clearParent: command(
        {objectId: string, at: number},
        ['objectId'],
        (args, {revision}) => {
          const uid = requireString(args, 'objectId')
          id('anchor', uid)
          return submit(
            [
              {
                uid,
                operation: 'anchor_parent',
                args: [
                  '',
                  args.at === undefined
                    ? 0
                    : requireFiniteNumber(args.at, 'at'),
                ],
              },
            ],
            revision,
          )
        },
      ),
      create: command({position: vector}, [], async (args, {revision}) => {
        const uid = resource('anchor:Anchor')
        const position =
          args.position === undefined
            ? DEFAULT_ANCHOR_POSITION
            : xyz(args.position)
        return {
          ...(await submit(
            [{uid, operation: 'anchor_create', args: [tuple(position)]}],
            revision,
          )),
          objectId: uid,
        }
      }),
    },
    cameras: {
      create: command(
        {
          transform: {
            type: 'object',
            properties: {position: vector, rotation: vector},
            required: ['position', 'rotation'],
            additionalProperties: false,
          },
          fromCurrentView: {...boolean, enum: [false]},
        },
        ['transform'],
        async (args, {revision}) => {
          if (
            args.fromCurrentView !== undefined &&
            args.fromCurrentView !== false
          )
            invalid('委托会话需要显式相机变换')
          const transform = requireKnownFields(args.transform, {
            position: true,
            rotation: true,
          })
          const uid = resource('camera:Shot Camera')
          return {
            ...(await submit(
              [
                {
                  uid,
                  operation: 'camera_create',
                  args: [
                    tuple(xyz(transform.position)),
                    tuple(xyz(transform.rotation)),
                  ],
                },
              ],
              revision,
            )),
            objectId: uid,
          }
        },
      ),
      setAimTarget: command(
        {objectId: string, target: string, at: number},
        ['objectId', 'target'],
        (args, {revision}) => {
          if (
            args.target !== '' &&
            !parseBoneAnchorId(requireString(args, 'target'))
          )
            id('anchor', requireString(args, 'target'))
          const at =
            args.at === undefined ? 0 : requireFiniteNumber(args.at, 'at')
          return camera(args, revision, ['aimTarget', args.target, at])
        },
      ),
      bindPath: command(
        {objectId: string, pathId: string, ...settings},
        ['objectId', 'pathId'],
        (args, {revision}) => {
          const pathKey = id('path', requireString(args, 'pathId'))
          const changes = Object.keys(settings)
            .filter((k) => args[k] !== undefined)
            .map((k) => ['path' + k[0].toUpperCase() + k.slice(1), args[k]])
          return camera(args, revision, ['pathKey', pathKey], ...changes)
        },
      ),
      unbindPath: command(
        {objectId: string},
        ['objectId'],
        (args, {revision}) => camera(args, revision, ['pathKey', '']),
      ),
    },
    paths: {
      create: command(
        {
          at: vector,
          points: {type: 'array', items: vector, maxItems: 256},
          closed: boolean,
        },
        [],
        createPath,
      ),
      createPreset: command(
        {at: vector, preset: {...string, enum: PATH_PRESETS.map((p) => p.id)}},
        ['preset'],
        (args, snapshot) =>
          createPath(args, snapshot, requireString(args, 'preset')),
      ),
      addPoint: command(
        {pathId: string, position: vector},
        ['pathId'],
        async (args, snapshot) => {
          const {entries, save} = editPath(args, snapshot)
          if (!entries.length && args.position === undefined)
            invalid('首个控制点需要位置')
          const key = nextPointKey(entries)
          const position =
            args.position === undefined
              ? extendPathPoint(entries)
              : xyz(args.position)
          return {...(await save([...entries, {key, position}])), pointKey: key}
        },
      ),
      insertPoint: command(
        point,
        Object.keys(point),
        async (args, snapshot) => {
          const {entries, save, pointIndex} = editPath(args, snapshot)
          const i = pointIndex()
          const next = insertPointAfter(entries, entries[i].key)
          if (next.length === entries.length) invalid('没有可细分的路径段')
          return {...(await save(next)), pointKey: next[i + 1].key}
        },
      ),
      setClosed: command(
        {pathId: string, closed: boolean},
        ['pathId', 'closed'],
        (args, snapshot) =>
          editPath(args, snapshot).send(
            'closed',
            requireBoolean(args, 'closed'),
          ),
      ),
      updatePoint: command(
        {
          ...point,
          position: vector,
          tilt: number,
          handleType: {...string, enum: handleTypes},
          handles: {
            type: 'object',
            properties: {
              side: {...string, enum: ['left', 'right']},
              offset: vector,
            },
            required: ['side', 'offset'],
            additionalProperties: false,
          },
        },
        Object.keys(point),
        (args, snapshot) => {
          const {entries, pointIndex, save} = editPath(args, snapshot)
          const key = entries[pointIndex()].key
          let next = entries
          if (args.position !== undefined)
            next = withMovedPoint(next, key, xyz(args.position))
          if (args.handleType !== undefined)
            next = withHandleType(
              next,
              key,
              handleTypes.find((t) => t === args.handleType) ??
                invalid('无效手柄类型'),
            )
          if (args.handles !== undefined) {
            const {side, offset} = requireKnownFields(args.handles, {
              side: true,
              offset: true,
            })
            next = withDraggedHandle(
              next,
              key,
              side === 'left' || side === 'right'
                ? side
                : invalid('无效手柄方向'),
              xyz(offset),
            )
          }
          if (args.tilt !== undefined) {
            const tilt = requireFiniteNumber(args.tilt, 'tilt')
            next = next.map((p) => (p.key === key ? {...p, tilt} : p))
          }
          if (next === entries) invalid('需要控制点编辑参数')
          return save(next)
        },
      ),
      setPointTiming: command(
        {
          ...point,
          u: {anyOf: [{...number, minimum: 0, maximum: 1}, {type: 'null'}]},
        },
        [...Object.keys(point), 'u'],
        (args, snapshot) => {
          const {entries, pointIndex, save, send} = editPath(args, snapshot)
          const i = pointIndex()
          if (!isPathPointTimingEditable(entries, i))
            invalid('控制点的进度固定')
          const key = entries[i].key
          return args.u === null
            ? save(withResetU(entries, key))
            : send('u', key, requireFiniteNumber(args.u, 'u'))
        },
      ),
      deletePoint: command(
        point,
        Object.keys(point),
        async (args, snapshot) => {
          const {uid, entries, pointIndex, save, revision} = editPath(
            args,
            snapshot,
          )
          const key = entries[pointIndex()].key
          const pathDeleted = entries.length === 1
          const result = pathDeleted
            ? await submit(
                [{uid, operation: 'path_delete', args: []}],
                revision,
              )
            : await save(
                entries.length <= 3
                  ? withClosed(withoutPoint(entries, key), false)
                  : withoutPoint(entries, key),
              )
          return {...result, pathDeleted}
        },
      ),
    },
  }
}
