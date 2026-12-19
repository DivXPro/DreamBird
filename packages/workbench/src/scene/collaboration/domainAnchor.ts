import {Bone, Object3D, Euler, Matrix4, Quaternion, Vector3} from 'three'
import {isFingerBoneName} from '../gestureValidation'
import {checkGesture} from './domainGesture'
import {parseBoneAnchorId, resolveAnchorBones} from '../boneAnchors'
import {
  sampleShotCameraPath,
  resolveShotCameraPathOrientation,
} from '../followPath'
import {
  sampleNumericKeys,
  isTransformKeys,
} from '../animationStrips/transformKeys'
import {pose} from './domainAnimation'
import {mixPoseBones} from '../poseMode/mixPoseBones'
import {serializeCustomPose} from '../poseMode/poseValue'
import {pathSample} from './domainPath'
import {
  ensure,
  tuple,
  sequenceProperties,
  validSequenceValue,
} from './domainPipe'
import {fields, type SceneIndex} from './domainScene'
import {readKeys} from './domainTransformConversion'
import type {SharedDomainContext} from './domainTexture'

export const DEFAULT_ANCHOR_POSITION = {x: 0, y: 1, z: 0}
export type AnchorPivot = {
  surface?: () => Object3D
  modelScale?: number
  lift: number
  scale: number
  bones?: Record<
    string,
    {
      nonBone?: boolean
      parent: string | null
      position: number[]
      rotation: number[]
      scale: number[]
    }
  >
}

export function vector(
  value: unknown,
  defaults: {x: number; y: number; z: number},
) {
  const raw = value ?? {}
  ensure(
    fields(raw) && Object.values(raw).every(Number.isFinite),
    '无效父级变换',
  )
  return new Vector3().copy({...defaults, ...raw})
}

// The request supplies a sequence time only. Sample the authority's own
// curves, rejecting drivers that require an unavailable animation mixer.
export function sampled(
  index: SceneIndex,
  key: string,
  type: 'camera' | 'path' | 'transform_key',
  at: number,
  context?: SharedDomainContext,
  keyed?: Set<string>,
) {
  const props = {...index.objects[key]}
  const model = type === 'transform_key' && index.drivers.models.get(key)
  if (model) {
    for (const prop of ['gestureL', 'gestureR']) {
      if (props[prop]) checkGesture(model, prop, props[prop], context, [])
    }
  }
  const tracks = index.tracks[key]
  if (!tracks) return props
  ensure(
    fields(tracks) &&
      fields(tracks.trackData) &&
      fields(tracks.trackIdByPropPath),
    '无效父级动画',
  )
  for (const [raw, id] of Object.entries(tracks.trackIdByPropPath)) {
    if (
      type === 'transform_key' &&
      raw === '["pose"]' &&
      typeof id === 'string'
    ) {
      const keys = readKeys(tracks.trackData[id])
      if (!keys.length) continue
      keyed?.add('pose')
      ensure(
        isTransformKeys([
          {
            property: 'position',
            axis: 'x',
            keys: keys.map((k) => ({...k, value: 0})),
          },
        ]) &&
          keys.every((k) => validSequenceValue('pose_key', 'pose', k.value)),
        '无效姿势轨道',
      )
      const next = keys.findIndex((k) => k.position > at)
      if (next < 1) props.pose = keys[next === 0 ? 0 : keys.length - 1].value
      else {
        const left = keys[next - 1],
          right = keys[next]
        const weight = sampleNumericKeys(
          [
            {...left, value: 0},
            {...right, value: 1},
          ],
          at,
        )
        props.pose = serializeCustomPose(
          mixPoseBones(pose(left.value)!, pose(right.value)!, weight),
        )
      }
      continue
    }
    // Every allowed hand sample (including interpolation) only moves
    // fingers. The wrist, head and their ancestors are checked below.
    if (model && (raw === '["gestureL"]' || raw === '["gestureR"]')) {
      ensure(typeof id === 'string', '无效手势轨道')
      const [prop] = JSON.parse(raw)
      for (const frame of readKeys(tracks.trackData[id]))
        checkGesture(model, prop, frame.value, context, [])
      props[prop] = true
      continue
    }
    const path = JSON.parse(raw)
    ensure(
      Array.isArray(path) &&
        path.length <= 2 &&
        path.every((part) => typeof part === 'string' && !part.includes('.')) &&
        (sequenceProperties[type].includes(path.join('.')) ||
          (type === 'transform_key' &&
            (raw === '["characterPathInfluence"]' ||
              (model &&
                model.solid &&
                sequenceProperties.modeling_key.includes(path.join('.')))))) &&
        typeof id === 'string',
      '暂不支持该父级驱动',
    )
    const keys = readKeys(tracks.trackData[id])
    if (!keys.length) continue
    ensure(
      isTransformKeys([{property: 'position', axis: 'x', keys}]),
      '无效父级关键帧',
    )
    keyed?.add(path.join('.'))
    const value = sampleNumericKeys(keys, at)
    const [field, axis] = path
    const previous = props[field] ?? {}
    if (axis) {
      ensure(fields(previous), '无效父级变换')
      props[field] = {...previous, [axis]: value}
    } else props[field] = value
  }
  return props
}

function bonePivot(
  pivot: AnchorPivot,
  props: Record<string, unknown>,
  part: NonNullable<ReturnType<typeof parseBoneAnchorId>>['part'],
) {
  const bind = pivot.bones
  const custom = pose(props.pose || props.defaultPose)
  ensure(
    bind &&
      (!(props.pose || props.defaultPose) || custom) &&
      !props.poseAdjustments &&
      !props.poseOverride,
    '缺少可验证的骨骼姿势',
  )
  const root = createAnchorRig(bind, custom)
  return anchorJoint(root, props, part).matrixWorld
}

export function createAnchorRig(
  bind: NonNullable<AnchorPivot['bones']>,
  custom?: ReturnType<typeof pose>,
) {
  const root = new Object3D()
  const bones = new Map<string, Object3D>()
  for (const [name, joint] of Object.entries(bind)) {
    const bone = joint.nonBone ? new Object3D() : new Bone()
    bone.name = name
    const authored = !joint.nonBone ? custom?.[name] : undefined
    bone.position.fromArray(tuple(authored?.position ?? joint.position, 3))
    bone.quaternion.fromArray(tuple(authored?.rotation ?? joint.rotation, 4))
    ensure(Math.abs(bone.quaternion.length() - 1) < 1e-5, '无效关节旋转')
    bone.scale.fromArray(tuple(joint.scale, 3))
    bones.set(name, bone)
  }
  for (const [name, bone] of bones) {
    const parent = bind[name].parent
    const owner = parent === null ? root : bones.get(parent)
    ensure(owner, '无效骨架层级')
    owner.add(bone)
  }
  let count = 0
  root.traverse(() => count++)
  ensure(count === bones.size + 1, '无效骨架层级')
  return root
}

export function anchorJoint(
  root: Object3D,
  props: Record<string, unknown>,
  part: NonNullable<ReturnType<typeof parseBoneAnchorId>>['part'],
) {
  const target = resolveAnchorBones(root)[part]
  ensure(target, '骨骼部位不存在')
  if (props.gestureL || props.gestureR) {
    for (let node: Object3D | null = target; node; node = node.parent)
      ensure(!isFingerBoneName(node.name), '手势驱动的锚点需要姿势采样')
  }
  target.updateWorldMatrix(true, false)
  return target
}

const zero = {x: 0, y: 0, z: 0},
  one = {x: 1, y: 1, z: 1}
function world(
  index: SceneIndex,
  id: string,
  context: SharedDomainContext | undefined,
  at: number,
  depth = 0,
): Matrix4 {
  if (!id) return new Matrix4()
  ensure(depth < 128, '父级层级过深')
  const next = (target: string) => world(index, target, context, at, depth + 1)
  const bone = parseBoneAnchorId(id)
  const model = bone || id.startsWith('model:')
  const camera = id.startsWith('camera:')
  const key = bone?.placementKey ?? id.slice(model ? 6 : 7)
  const item = model ? index.drivers.models.get(key) : undefined
  ensure(
    model
      ? item
      : camera
        ? index.cameras.has(key)
        : id.startsWith('anchor:') && index.anchors.has(key),
    '父级不存在',
  )
  const sampleWorld = context?.animationCatalog?.sampleAnchorWorld
  if (item && sampleWorld) {
    const values = sampleWorld({
      project: index.project,
      uid: item.uid,
      target: id,
      seconds: at,
    })
    if (values !== undefined) {
      ensure(
        Array.isArray(values) &&
          values.length === 16 &&
          values[3] === 0 &&
          values[7] === 0 &&
          values[11] === 0 &&
          values[15] === 1,
        '无效的宿主锚点矩阵',
      )
      const matrix = new Matrix4().fromArray(values)
      const determinant = matrix.determinant()
      ensure(
        matrix.elements.every(Number.isFinite) &&
          Number.isFinite(determinant) &&
          Math.abs(determinant) > 1e-12,
        '宿主锚点矩阵不可逆',
      )
      return matrix
    }
  }
  const props =
    item || camera
      ? sampled(index, key, camera ? 'camera' : 'transform_key', at, context)
      : index.objects[key] ?? {}
  const p = vector(
    props.position,
    item?.entry.position ??
      (camera ? {x: 8, y: 3, z: 8} : DEFAULT_ANCHOR_POSITION),
  )
  const r = vector(props.rotation, zero)
  const s = vector(props.scale, one)
  const q = new Quaternion().setFromEuler(new Euler(r.x, r.y, r.z))
  let result = new Matrix4().compose(p, q, s)
  if (item) {
    ensure(
      !props.animation &&
        !props.animationTracks &&
        !props.characterPathClips &&
        !props.characterPathKey &&
        !props.characterPathId &&
        !props.parent &&
        !props.aimTarget,
      '模型受动画或路径驱动',
    )
    const {entry} = item
    const pivot = entry.procedural
      ? {lift: 0, scale: 1}
      : entry.primitive
        ? {lift: entry.primitive === 'plane' ? 1 : 0.5, scale: 1}
        : context?.animationCatalog?.anchorPivots?.get(
            entry.libraryEntryId ?? entry.assetId ?? '',
          )
    ensure(pivot, '宿主未登记模型原点')
    if (entry.parentUid) {
      const parent = index.parents.get(item)
      ensure(parent?.solid, '父级模型不可用')
      result.premultiply(next('model:' + parent.key))
    }
    result
      .multiply(new Matrix4().makeScale(pivot.scale, pivot.scale, pivot.scale))
      .multiply(new Matrix4().makeTranslation(0, pivot.lift, 0))
    if (bone) result.multiply(bonePivot(pivot, props, bone.part))
  } else if (camera) {
    ensure(!props.parent, '摄像机父级不可用')
    const values = {...props, position: p, rotation: r}
    let sample = null
    if (props.pathKey) {
      const pathKey = String(props.pathKey)
      ensure(index.paths.has(pathKey), '路径不存在')
      const path = sampled(index, pathKey, 'path', at)
      sample = sampleShotCameraPath(
        pathSample(path),
        Number(path.progress ?? 0),
        values,
      )
    }
    const position = sample?.position ?? p
    const aim = props.aimTarget
      ? new Vector3().setFromMatrixPosition(next(String(props.aimTarget)))
      : null
    const rotation = resolveShotCameraPathOrientation(
      values,
      sample,
      position,
      new Vector3(0, 1, 0),
      aim,
    )
    result.compose(position, rotation ?? q, s)
  } else {
    ensure(
      !index.tracks[key] && !props.aimTarget && !props.pathKey,
      '锚点受动画驱动',
    )
    if (props.parent) result.premultiply(next(String(props.parent)))
  }
  ensure(
    result.elements.every(Number.isFinite) &&
      Math.abs(result.determinant()) > 1e-12,
    '父级变换不可逆',
  )
  return result
}

export function anchorWorld(
  index: SceneIndex,
  id: string,
  context?: SharedDomainContext,
  at = 0,
) {
  ensure(id.startsWith('anchor:') || parseBoneAnchorId(id), '需要锚点')
  return new Vector3().setFromMatrixPosition(world(index, id, context, at))
}
export function reparentAnchor(
  index: SceneIndex,
  uid: string,
  parent: string,
  context?: SharedDomainContext,
  at = 0,
) {
  ensure(at >= 0 && at <= (index.scene.sequence?.length ?? 0), '无效采样时间')
  const p = anchorWorld(index, uid, context, at)
  const {x, y, z} = p.applyMatrix4(world(index, parent, context, at).invert())
  ensure([x, y, z].every(Number.isFinite), '无效锚点位置')
  return {...index.objects[uid.slice(7)], parent, position: {x, y, z}}
}
