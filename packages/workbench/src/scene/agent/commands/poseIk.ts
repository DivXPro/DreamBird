import {getPoseSession} from '../../poseMode/poseSession'
import type {
  IkPoint,
  IkTarget,
  FkJoint,
  MirrorDirection,
  PoseSettings,
} from '../../poseMode/fullbodyControls'
import {AgentApiError} from '../errors'
import {formatSceneObjectId} from '../objectIds'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {getPoseSessionRig} from '../runtime/poseSessionRuntime'
import type {SceneObjectId, JsonSchema} from '../types'
import {
  requireFiniteNumber,
  requireBoolean,
  requireKnownFields,
  requireString,
  requireVec3,
} from '../validation'

type SessionSettings = {objectId: SceneObjectId; settings: PoseSettings}
export type PoseIkApi = {
  getSettings(): Promise<SessionSettings>
  setSettings(args: Partial<PoseSettings>): Promise<SessionSettings>
  listFkJoints(): Promise<{objectId: SceneObjectId; joints: FkJoint[]}>
  setFkRotation(
    args: Pick<FkJoint, 'jointId' | 'quaternion'>,
  ): Promise<{objectId: SceneObjectId; joint: FkJoint}>
  mirror(args: {direction: MirrorDirection}): Promise<{objectId: SceneObjectId}>
  listIkPoints(): Promise<{objectId: SceneObjectId; points: IkPoint[]}>
  setIkTarget(
    args: IkTarget,
  ): Promise<{objectId: SceneObjectId; point: IkPoint}>
}

const number = {type: 'number'}
const coordinates = {x: number, y: number, z: number}
const position = {
  type: 'object',
  properties: coordinates,
  required: ['x', 'y', 'z'],
}
const quaternion = {
  type: 'object',
  properties: {...coordinates, w: number},
  required: ['x', 'y', 'z', 'w'],
}
const settings = {
  mode: {enum: ['local', 'fullbody', 'fk']},
  limits: {type: 'boolean'},
}
const fkTarget = {jointId: {type: 'string', minLength: 1}, quaternion}
const mirrorFields = {direction: {enum: ['swap', 'leftToRight', 'rightToLeft']}}
const ikTarget = {
  pointId: {type: 'string'},
  position,
  quaternion,
  mode: {
    enum: ['local', 'fullbody'],
    description: 'IK 求解模式，默认 fullbody',
  },
}

function shape(
  properties: Record<string, JsonSchema>,
  required = Object.keys(properties),
): JsonSchema {
  return {type: 'object', properties, required, additionalProperties: false}
}

function readRotation(value: unknown) {
  const raw = requireKnownFields(value, quaternion.properties)
  const {x, y, z} = requireVec3(raw, 'quaternion')
  const w = requireFiniteNumber(raw.w, 'quaternion.w')
  const length = Math.hypot(x, y, z, w)
  if (!Number.isFinite(length) || length < 1e-10)
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      'quaternion 必须具有非零有限长度',
    )
  return {x: x / length, y: y / length, z: z / length, w: w / length}
}

const point = {
  type: 'object',
  properties: {
    pointId: {type: 'string'},
    position,
    quaternion,
    canRotate: {type: 'boolean'},
  },
  required: ['pointId', 'position', 'quaternion', 'canRotate'],
}
const objectId = {type: 'string'}
const errors = [
  'API_DISPOSED',
  'API_NOT_READY',
  'INVALID_ARGUMENT',
  'INVALID_STATE',
] as const

function activeRig(runtime: AgentRuntime) {
  runtime.assertActive()
  const session = getPoseSession()
  const rig = session && getPoseSessionRig(session.key)?.fullbody
  if (!session || !rig) {
    throw new AgentApiError(
      'INVALID_STATE',
      '当前没有已挂载的 Fullbody IK 姿势会话',
    )
  }
  return {objectId: formatSceneObjectId('model', session.key), rig}
}

export function registerPoseIkCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
) {
  const session = {
    stateDomain: 'session',
    undoable: 'none',
    errorCodes: errors,
  } as const
  const query = {
    ...session,
    kind: 'query',
    inputSchema: shape({}),
    validate(value: unknown) {
      if (value !== undefined) requireKnownFields(value, {})
    },
  } as const
  const mutation = {...session, kind: 'mutation'} as const
  const settingsOutput = shape({objectId, settings: shape(settings)})
  const joint = shape({
    ...fkTarget,
    boneName: {type: 'string'},
    maxAngle: {
      type: 'number',
      description: '相对于静止姿势的最大旋转角度（度）',
    },
  })

  registry.register({
    ...query,
    name: 'poses.session.getSettings',
    outputSchema: settingsOutput,
    execute: async () => {
      const {objectId, rig} = activeRig(runtime)
      return {objectId, settings: rig.getPoseSettings()}
    },
  })

  registry.register({
    ...mutation,
    name: 'poses.session.setSettings',
    inputSchema: {...shape(settings, []), minProperties: 1},
    outputSchema: settingsOutput,
    validate(value): Partial<PoseSettings> {
      const args = requireKnownFields(value, settings)
      const {mode} = args
      const patch: Partial<PoseSettings> = {}
      if (mode !== undefined) {
        if (mode !== 'local' && mode !== 'fullbody' && mode !== 'fk')
          throw new AgentApiError('INVALID_ARGUMENT', '未知姿势模式')
        patch.mode = mode
      }
      if (args.limits !== undefined)
        patch.limits = requireBoolean(args, 'limits')
      if (!Object.keys(patch).length)
        throw new AgentApiError('INVALID_ARGUMENT', '请指定 mode 或 limits')
      return patch
    },
    execute: async (patch) => {
      const {objectId, rig} = activeRig(runtime)
      const settings = rig.setPoseSettings(patch)
      if (
        (patch.mode !== undefined && settings.mode !== patch.mode) ||
        (patch.limits !== undefined && settings.limits !== patch.limits)
      )
        throw new AgentApiError('INVALID_STATE', '姿势编辑期间无法更改设置')
      return {objectId, settings}
    },
  })

  registry.register({
    ...query,
    name: 'poses.session.listFkJoints',
    outputSchema: shape({objectId, joints: {type: 'array', items: joint}}),
    execute: async () => {
      const {objectId, rig} = activeRig(runtime)
      return {objectId, joints: rig.listFkJoints()}
    },
  })

  registry.register({
    ...mutation,
    name: 'poses.session.setFkRotation',
    inputSchema: shape(fkTarget),
    outputSchema: shape({objectId, joint}),
    validate(value) {
      const args = requireKnownFields(value, fkTarget)
      return {
        jointId: requireString(args, 'jointId'),
        quaternion: readRotation(args.quaternion),
      }
    },
    execute: async (target) => {
      const {objectId, rig} = activeRig(runtime)
      if (!rig.listFkJoints().some(({jointId}) => jointId === target.jointId))
        throw new AgentApiError('INVALID_ARGUMENT', '未知 FK 关节')
      const joint = rig.setFkRotation(target)
      if (!joint) throw new AgentApiError('INVALID_STATE', '无法旋转 FK 关节')
      return {objectId, joint}
    },
  })

  registry.register({
    ...mutation,
    name: 'poses.session.mirror',
    inputSchema: shape(mirrorFields),
    outputSchema: shape({objectId}),
    validate(value): MirrorDirection {
      const {direction} = requireKnownFields(value, mirrorFields)
      if (
        direction !== 'swap' &&
        direction !== 'leftToRight' &&
        direction !== 'rightToLeft'
      )
        throw new AgentApiError('INVALID_ARGUMENT', '请指定镜像方向')
      return direction
    },
    execute: async (direction) => {
      const {objectId, rig} = activeRig(runtime)
      if (!rig.mirrorPose(direction))
        throw new AgentApiError('INVALID_STATE', '无法镜像当前姿势')
      return {objectId}
    },
  })

  registry.register({
    ...query,
    name: 'poses.session.listIkPoints',
    outputSchema: shape({objectId, points: {type: 'array', items: point}}),
    execute: async () => {
      const {objectId, rig} = activeRig(runtime)
      return {objectId, points: rig.listIkPoints()}
    },
  })

  registry.register({
    ...mutation,
    name: 'poses.session.setIkTarget',
    inputSchema: {
      ...shape(ikTarget, ['pointId']),
      anyOf: [{required: ['position']}, {required: ['quaternion']}],
      description: '至少指定世界坐标 position 或世界旋转 quaternion 之一',
    },
    outputSchema: shape({objectId, point}),
    validate: (value): IkTarget => {
      const args = requireKnownFields(value, ikTarget)
      const {mode = 'fullbody'} = args
      if (mode !== 'local' && mode !== 'fullbody')
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          'IK 求解模式须为 local 或 fullbody',
        )
      const target: IkTarget = {pointId: requireString(args, 'pointId'), mode}
      if (args.position !== undefined)
        target.position = requireVec3(args.position)
      if (args.quaternion !== undefined)
        target.quaternion = readRotation(args.quaternion)
      if (!target.position && !target.quaternion)
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          '请提供 position 或 quaternion',
        )
      return target
    },
    execute: async (target) => {
      const {objectId, rig} = activeRig(runtime)
      const current = rig
        .listIkPoints()
        .find((entry) => entry.pointId === target.pointId)
      if (!current)
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          `未知 IK 控制点: ${target.pointId}`,
        )
      if (target.quaternion && !current.canRotate) {
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          `IK 控制点不支持旋转: ${target.pointId}`,
        )
      }
      const point = rig.setIkTarget(target)
      if (!point)
        throw new AgentApiError('INVALID_STATE', 'IK 控制点正在被拖动')
      return {objectId, point}
    },
  })
}
