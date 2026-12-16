import {val} from '@dreamerbird/core'
import {selectionId} from '../../actionEditor/batch'
import type {
  ActionEditorBoneTransform,
  ActionEditorChannelRef,
  ActionEditorComponent,
  ActionEditorComponentCurve,
  ActionEditorQuaternion,
  ActionEditorXYZ,
  ActionEditorKey,
  ActionEditorInterpolation,
  ActionEditorHandles,
} from '../../actionEditor/keys'
import {copyBone, sameKeyTime, validActionCurve} from '../../actionEditor/keys'
import type {
  ActionEditorSession,
  ActionEditorScope,
} from '../../actionEditor/session'
import {
  prepareActionSession,
  ActionSessionConflictError,
  ActionSessionResourceError,
} from '../../animationStrips/actionSession'
import {AgentApiError} from '../errors'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {
  requireBoolean,
  requireFiniteNumber,
  requireKnownFields,
  requireString,
} from '../validation'
import {findStrip, resolveAnimationModel} from './animationStrips'
import {
  getInput,
  getOutput,
  edits,
  editOutput,
  readChannel,
  readComponent,
  readComponentCurve,
  readValue,
} from './actionSchema'

export type ActionChannel = ActionEditorChannelRef
export type ActionValue = ActionEditorKey['value']
type Target = {objectId: string; stripId: string}
type Query = Target &
  (
    | {channel?: undefined; timeMs?: never}
    | {channel: ActionChannel; timeMs?: number}
  )
type WriteOptions = Target & {
  scope?: ActionEditorScope
  expectedRevision?: number
}
type Write = WriteOptions & {timeMs: number}
export type ActionKeyTarget = {channel: ActionChannel; timeMs: number}
type Key = WriteOptions & ActionKeyTarget
type Selection = {keys: readonly ActionKeyTarget[]; snapToFrame?: boolean}
type Batch = WriteOptions & Selection
type Scale = {factor: number; pivotMs: number}
type Offset = {deltaMs: number}
type ComponentValue = {
  component: ActionEditorComponent
  value: number
  toTimeMs?: number
}
type ComponentCurve = {
  component: ActionEditorComponent
  curve: ActionEditorComponentCurve | null
}
type Curve = {
  interpolation: ActionEditorInterpolation
  handles?: ActionEditorHandles
}
type Assignment =
  | {channel: {kind: 'position' | 'scale'}; value: ActionEditorXYZ}
  | {channel: {kind: 'quaternion'}; value: ActionEditorQuaternion}
  | {
      channel: {kind: 'bone'; boneName: string}
      value: ActionEditorBoneTransform
    }
type Identity = {stripId: string; actionId: string | null}
type Result = Identity & {revision: number}
export type ActionDetails = Identity & {
  durationMs: number
  sourceInMs: number
  sourceOutMs: number
  referenceCount: number
  canApplyToAll: boolean
  availableChannels: ActionChannel[]
  channels: (ActionChannel & {keys: Omit<ActionEditorKey, 'id'>[]})[]
  sample?: ActionValue
}
export type ActionsApi = {
  get(args: Query): Promise<ActionDetails>
  setKeyframe(args: Write & Assignment): Promise<Result>
  moveKeyframe(args: Key & {toTimeMs: number}): Promise<Result>
  duplicateKeyframe(args: Key & {toTimeMs: number}): Promise<Result>
  setInterpolation(args: Key & Curve): Promise<Result>
  deleteKeyframe(args: Key): Promise<Result>
  moveKeyframes(args: Batch & Offset): Promise<Result>
  duplicateKeyframes(args: Batch & Offset): Promise<Result>
  scaleKeyframes(args: Batch & Scale): Promise<Result>
  copyKeyframes(args: Batch & {toTimeMs: number}): Promise<Result>
  deleteKeyframes(args: Batch): Promise<Result>
  setKeyComponent(args: Key & ComponentValue): Promise<Result>
  setComponentCurve(args: Key & ComponentCurve): Promise<Result>
}

const errors = [
  'API_DISPOSED',
  'API_NOT_READY',
  'INVALID_ARGUMENT',
  'INVALID_ID_KIND',
  'INVALID_STATE',
  'OBJECT_NOT_FOUND',
  'SCENE_UNAVAILABLE',
  'RESOURCE_LOAD_FAILED',
] as const
function target(args: Record<string, unknown>): Target {
  return {
    objectId: requireString(args, 'objectId'),
    stripId: requireString(args, 'stripId'),
  }
}
function checkTime(session: ActionEditorSession, timeMs: number) {
  if (timeMs < 0 || timeMs > session.durationMs)
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      `动作时间须在 0 至 ${session.durationMs} 毫秒之间`,
    )
}

function checkChannel(session: ActionEditorSession, channel: ActionChannel) {
  if (
    !(channel.kind === 'bone'
      ? session.boneNames.includes(channel.boneName)
      : session.objectChannels.includes(channel.kind))
  )
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      '片段中没有指定的动作通道或骨骼',
    )
}

async function withSession<T>(
  runtime: AgentRuntime,
  args: Target & {
    channel?: ActionChannel
    timeMs?: number
    expectedRevision?: number
  },
  run: (session: ActionEditorSession, identity: Identity) => T | Promise<T>,
) {
  const {objectId, stripId, channel, timeMs, expectedRevision} = args
  const object = resolveAnimationModel(runtime, objectId)
  if (expectedRevision !== undefined) runtime.assertRevision(expectedRevision)
  const {strip} = findStrip(object, stripId)
  const before = val(object.props.animationTracks)
  try {
    const create = await prepareActionSession(object, stripId)
    if (expectedRevision !== undefined) runtime.assertRevision(expectedRevision)
    if (
      resolveAnimationModel(runtime, objectId) !== object ||
      val(object.props.animationTracks) !== before
    )
      throw new AgentApiError('INVALID_STATE', '加载动作期间模型或轨道已变化')
    const session = create()
    if (channel) checkChannel(session, channel)
    if (timeMs !== undefined) checkTime(session, timeMs)
    return await run(session, {stripId, actionId: strip.actionId ?? null})
  } catch (error) {
    if (error instanceof ActionSessionResourceError)
      throw new AgentApiError('RESOURCE_LOAD_FAILED', '无法加载骨骼动画', {
        details: {assetId: error.assetId},
      })
    if (
      error instanceof ActionSessionConflictError ||
      error instanceof RangeError
    )
      throw new AgentApiError('INVALID_STATE', error.message)
    throw error
  }
}

function describe(
  session: ActionEditorSession,
  identity: Identity,
  channel: ActionChannel | undefined,
  timeMs: number | undefined,
): ActionDetails {
  const {durationMs, sourceInMs, sourceOutMs, referenceCount, canApplyToAll} =
    session
  const availableChannels: ActionChannel[] = [
    ...session.objectChannels.map((kind) => ({kind})),
    ...session.boneNames.map((boneName) => ({kind: 'bone' as const, boneName})),
  ]
  const channels = channel
    ? [session.getChannel(channel) ?? {...channel, keys: []}]
    : session.getSnapshot().channels
  const details: ActionDetails = {
    ...identity,
    durationMs,
    sourceInMs,
    sourceOutMs,
    referenceCount,
    canApplyToAll,
    availableChannels,
    channels: channels.map(({keys, ...ref}) => ({
      ...ref,
      keys: keys.map(({id: _id, ...key}) => key),
    })),
  }
  if (channel && timeMs !== undefined) {
    session.seek(timeMs)
    const {object, bones} = session.getSnapshot().values
    const sample =
      channel.kind === 'bone' ? bones[channel.boneName] : object[channel.kind]
    if (!sample)
      throw new AgentApiError('INVALID_STATE', '无法在指定时间采样该通道')
    details.sample = 'position' in sample ? copyBone(sample) : {...sample}
  }
  return details
}

type BatchEdit = Selection &
  (
    | ({kind: 'moveKeyframes' | 'duplicateKeyframes'} & Offset)
    | ({kind: 'scaleKeyframes'} & Scale)
    | {kind: 'copyKeyframes'; toTimeMs: number}
    | {kind: 'deleteKeyframes'}
  )
type Edit =
  | BatchEdit
  | (ActionKeyTarget &
      (
        | {kind: 'setKeyframe'; value: ActionValue}
        | {kind: 'moveKeyframe' | 'duplicateKeyframe'; toTimeMs: number}
        | ({kind: 'setInterpolation'} & Curve)
        | ({kind: 'setKeyComponent'} & ComponentValue)
        | ({kind: 'setComponentCurve'} & ComponentCurve)
        | {kind: 'deleteKeyframe'}
      ))
function resolveKey(
  session: ActionEditorSession,
  {channel, timeMs}: ActionKeyTarget,
) {
  checkChannel(session, channel)
  checkTime(session, timeMs)
  const key = session
    .getChannel(channel)
    ?.keys.find((item) => sameKeyTime(item.timeMs, timeMs))
  if (!key)
    throw new AgentApiError('KEYFRAME_NOT_FOUND', '指定时间没有动作关键帧')
  return {...channel, keyId: key.id}
}
function editSelection(session: ActionEditorSession, edit: BatchEdit) {
  const refs = edit.keys.map((item) => resolveKey(session, item))
  if (new Set(refs.map(selectionId)).size !== refs.length)
    throw new AgentApiError('INVALID_ARGUMENT', '所选关键帧重复')
  if (!session.selectKeys(refs))
    throw new AgentApiError('INVALID_STATE', '无法选择指定关键帧')
  switch (edit.kind) {
    case 'moveKeyframes':
      return session.moveKeys(edit.deltaMs)
    case 'duplicateKeyframes':
      return session.duplicateKeys(edit.deltaMs)
    case 'scaleKeyframes':
      checkTime(session, edit.pivotMs)
      return session.scaleKeys(edit.factor, edit.pivotMs)
    case 'copyKeyframes':
      checkTime(session, edit.toTimeMs)
      return session.copyKeys() && session.pasteKeys(edit.toTimeMs)
    case 'deleteKeyframes':
      return session.deleteKeys()
  }
}
function editKey(
  session: ActionEditorSession,
  {scope}: WriteOptions,
  edit: Edit,
) {
  if (scope === 'all' && !session.canApplyToAll)
    throw new AgentApiError('INVALID_STATE', '当前动作没有可同步编辑的共享片段')
  session.setSnapToFrame('keys' in edit && edit.snapToFrame === true)
  if ('keys' in edit) {
    if (!editSelection(session, edit))
      throw new AgentApiError(
        'INVALID_STATE',
        '批量编辑失败，请检查时间范围、冲突或通道最后一帧',
      )
    return
  }
  const {channel, timeMs} = edit
  if (edit.kind === 'setKeyframe') {
    checkChannel(session, channel)
    checkTime(session, timeMs)
    session.seek(timeMs)
    const changed =
      'position' in edit.value
        ? channel.kind === 'bone' &&
          session.setBonePreview(channel.boneName, edit.value)
        : channel.kind !== 'bone' &&
          session.setObjectPreview(channel.kind, edit.value)
    if (!changed || !session.recordKey(channel))
      throw new AgentApiError('INVALID_STATE', '无法写入动作关键帧')
    return
  }
  if ('toTimeMs' in edit && edit.toTimeMs !== undefined)
    checkTime(session, edit.toTimeMs)
  const ref = resolveKey(session, edit)
  if (edit.kind === 'setKeyComponent') {
    if (
      !session.setKeyComponent(ref, edit.component, edit.value, edit.toTimeMs)
    )
      throw new AgentApiError('INVALID_STATE', '无法修改分量值或关键帧时间')
  } else if (edit.kind === 'setComponentCurve') {
    if (
      !session.setComponentCurve(ref, edit.component, edit.curve ?? undefined)
    )
      throw new AgentApiError('INVALID_STATE', '无法修改关键帧分量曲线')
  } else if (edit.kind === 'setInterpolation') {
    if (!session.setInterpolation(ref, edit.interpolation, edit.handles))
      throw new AgentApiError('INVALID_STATE', '无法修改关键帧插值')
  } else if ('toTimeMs' in edit) {
    const changed =
      edit.kind === 'moveKeyframe'
        ? session.moveKey(ref, edit.toTimeMs)
        : session.duplicateKey(ref, edit.toTimeMs)
    if (!changed) throw new AgentApiError('INVALID_STATE', '目标时间已有关键帧')
  } else if (!session.deleteKey(ref))
    throw new AgentApiError('INVALID_STATE', '无法删除通道的最后一个关键帧')
}

function readKey(args: Record<string, unknown>): ActionKeyTarget {
  return {
    channel: readChannel(args.channel),
    timeMs: requireFiniteNumber(args.timeMs, 'timeMs'),
  }
}
function parseEdit(
  kind: keyof typeof edits,
  input: unknown,
): {key: WriteOptions; edit: Edit} {
  const args = requireKnownFields(input, edits[kind].properties!)
  const {scope = 'strip'} = args
  if (scope !== 'strip' && scope !== 'all')
    throw new AgentApiError('INVALID_ARGUMENT', 'scope 须为 strip 或 all')
  const key: WriteOptions = {
    ...target(args),
    scope,
    expectedRevision:
      args.expectedRevision === undefined
        ? undefined
        : requireFiniteNumber(args.expectedRevision, 'expectedRevision'),
  }
  const toTimeMs = () => requireFiniteNumber(args.toTimeMs, 'toTimeMs')
  if (
    kind === 'moveKeyframes' ||
    kind === 'duplicateKeyframes' ||
    kind === 'scaleKeyframes' ||
    kind === 'copyKeyframes' ||
    kind === 'deleteKeyframes'
  ) {
    if (!Array.isArray(args.keys) || !args.keys.length)
      throw new AgentApiError('INVALID_ARGUMENT', '请选择至少一个关键帧')
    const selection = {
      keys: Array.from(args.keys, (entry) =>
        readKey(requireKnownFields(entry, {channel: true, timeMs: true})),
      ),
      snapToFrame:
        args.snapToFrame === undefined
          ? false
          : requireBoolean(args, 'snapToFrame'),
    }
    if (kind === 'scaleKeyframes') {
      const factor = requireFiniteNumber(args.factor, 'factor')
      if (factor <= 0)
        throw new AgentApiError('INVALID_ARGUMENT', '缩放倍数必须大于零')
      return {
        key,
        edit: {
          ...selection,
          kind,
          factor,
          pivotMs: requireFiniteNumber(args.pivotMs, 'pivotMs'),
        },
      }
    }
    if (kind === 'copyKeyframes')
      return {key, edit: {...selection, kind, toTimeMs: toTimeMs()}}
    if (kind === 'deleteKeyframes') return {key, edit: {...selection, kind}}
    return {
      key,
      edit: {
        ...selection,
        kind,
        deltaMs: requireFiniteNumber(args.deltaMs, 'deltaMs'),
      },
    }
  }
  const keyTarget = readKey(args)
  const {channel} = keyTarget
  if (kind === 'setKeyframe')
    return {
      key,
      edit: {...keyTarget, kind, value: readValue(channel, args.value)},
    }
  if (kind === 'setKeyComponent')
    return {
      key,
      edit: {
        ...keyTarget,
        kind,
        component: readComponent(channel, args.component),
        value: requireFiniteNumber(args.value, 'value'),
        toTimeMs: args.toTimeMs === undefined ? undefined : toTimeMs(),
      },
    }
  if (kind === 'setComponentCurve')
    return {
      key,
      edit: {
        ...keyTarget,
        kind,
        component: readComponent(channel, args.component),
        curve: readComponentCurve(args.curve),
      },
    }
  if (kind === 'setInterpolation') {
    const {interpolation, handles} = args
    if (
      interpolation === undefined ||
      !validActionCurve(interpolation, handles)
    )
      throw new AgentApiError('INVALID_ARGUMENT', '关键帧插值或控制点无效')
    return {
      key,
      edit: {
        ...keyTarget,
        kind,
        interpolation: interpolation as ActionEditorInterpolation,
        handles: handles as ActionEditorHandles | undefined,
      },
    }
  }
  if (kind === 'moveKeyframe' || kind === 'duplicateKeyframe')
    return {key, edit: {...keyTarget, kind, toTimeMs: toTimeMs()}}
  return {key, edit: {...keyTarget, kind}}
}

export function registerActionCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
) {
  registry.register({
    name: 'actions.get',
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    inputSchema: getInput,
    outputSchema: getOutput,
    errorCodes: errors,
    validate(input): Query {
      const args = requireKnownFields(input, getInput.properties!)
      if (args.channel === undefined && args.timeMs === undefined)
        return target(args)
      return {
        ...target(args),
        channel: readChannel(args.channel),
        timeMs:
          args.timeMs === undefined
            ? undefined
            : requireFiniteNumber(args.timeMs, 'timeMs'),
      }
    },
    execute: (args) =>
      withSession(runtime, args, (session, identity) =>
        describe(session, identity, args.channel, args.timeMs),
      ),
  })
  let pending = Promise.resolve()
  for (const kind of Object.keys(edits) as (keyof typeof edits)[]) {
    registry.register({
      name: `actions.${kind}`,
      kind: 'mutation',
      stateDomain: 'project',
      undoable: 'single-step',
      completion: 'committed',
      inputSchema: edits[kind],
      outputSchema: editOutput,
      errorCodes: [
        ...errors,
        'REVISION_CONFLICT',
        ...(kind === 'setKeyframe' ? [] : ['KEYFRAME_NOT_FOUND' as const]),
      ],
      validate: (input) => parseEdit(kind, input),
      execute: ({key, edit}) => {
        const operation = pending.then(() =>
          withSession(runtime, key, async (session, identity) => {
            editKey(session, key, edit)
            if (!session.getSnapshot().isDirty)
              return {...identity, revision: runtime.revision}
            if (!session.apply(key.scope))
              throw new AgentApiError('INVALID_STATE', '无法保存动作')
            const {strip} = findStrip(
              resolveAnimationModel(runtime, key.objectId),
              key.stripId,
            )
            return {
              stripId: key.stripId,
              actionId: strip.actionId ?? null,
              revision: await runtime.nextRevision(),
            }
          }),
        )
        pending = operation.then(
          () => undefined,
          () => undefined,
        )
        return operation
      },
    })
  }
}
