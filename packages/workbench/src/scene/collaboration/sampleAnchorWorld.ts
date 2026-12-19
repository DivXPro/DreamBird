import {mappedClip} from './boneMapping'
import type {Object3D} from 'three'
import {AnimationClip, AnimationMixer, Group, Quaternion} from 'three'
import {
  mergeKeyed,
  sampleObjectActions,
  samplePropertyStrips,
} from '../animationStrips/actionSampling'
import {
  bakedAt,
  bakedPosePrefix,
  hasSkeletalStripLayer,
  parseAnimationTracks,
} from '../animationStrips/model'
import {
  applyAnimationStripFrame,
  createStripSampler,
} from '../animationStrips/sampler'
import {solveContacts} from '../animationTools/contactSolver'
import {parse as parseContacts} from '../animationTools/contactData'
import {convertAnimationUnits} from '../assetLibrary/animationClipForModel'
import {createPoseWriter} from '../assetLibrary/pose'
import {readPoseAdjustment} from '../poseMode/poseAdjustment'
import {parseBoneAnchorId} from '../boneAnchors'
import {evaluatePathSource} from '../characterPaths/evaluate'
import {buildCharacterPathSampler} from '../characterPaths/sampler'
import {parseCharacterPathTimeline} from '../characterPaths/timeline'
import {readFollowPathInfluence} from '../followPath'
import {createPlacementTransform} from '../placementTransform'
import {collectBoneNames} from '../assetLibrary/rig'
import {prepareFootSolver} from '../rootMotion/footSolver'
import {evaluateRootMotion} from '../rootMotion/evaluate'
import {playbackState} from '../rootMotion/playback'
import {
  anchorJoint,
  createAnchorRig,
  sampled,
  vector,
  type AnchorPivot,
} from './domainAnchor'
import {surfaceFor} from './anchorTerrain'
import {pose} from './domainAnimation'
import {catalogContext} from './domainAssets'
import {pathPoints, pathTransform} from './domainPath'
import {ensure, tuple} from './domainPipe'
import {readScene, type Item} from './domainScene'
import type {SharedDomainContext} from './domainTexture'

type IK = typeof import('@dreamerbird/threeik')
let implementation: IK | undefined
export function configureAnchorIK(ik: IK) {
  implementation = ik
}
function anchorIK() {
  ensure(implementation, '宿主未配置骨架解算器')
  return implementation
}

type Sampler = NonNullable<
  NonNullable<SharedDomainContext['animationCatalog']>['sampleAnchorWorld']
>

function pivotFor({entry}: Item, context: SharedDomainContext): AnchorPivot {
  if (entry.procedural) return {scale: 1, lift: 0}
  if (entry.primitive)
    return {scale: 1, lift: entry.primitive === 'plane' ? 1 : 0.5}
  const pivot = context.animationCatalog?.anchorPivots?.get(
    entry.libraryEntryId ?? entry.assetId ?? '',
  )
  ensure(pivot, '宿主未登记模型原点')
  return pivot
}

function writePoseTo(rig: Object3D, raw: unknown) {
  if (!raw) return
  const bones = pose(raw)
  ensure(bones, '缺少可验证的骨骼姿势')
  for (const joint of Object.values(bones)) {
    if (joint.position) tuple(joint.position, 3)
    if (joint.rotation)
      ensure(
        Math.abs(
          new Quaternion().fromArray(tuple(joint.rotation, 4)).length() - 1,
        ) < 1e-5,
        '无效关节旋转',
      )
  }
  createPoseWriter(rig)(bones)
}

/** Rebuild just the placement and skeleton for this project revision. Neither
 * the renderer's mutable pose nor a previous seek participates in the sample. */
export function createAnchorWorldSampler(
  host: SharedDomainContext,
  resolveClip: (
    assetId: string,
    model: Item,
    project: unknown,
  ) =>
    | AnimationClip
    | {clip: AnimationClip; metersPerUnit?: number}
    | undefined,
): Sampler {
  return ({project, uid, target, seconds}) => {
    const context = catalogContext(project, host) ?? host
    const index = readScene(project)
    const model = index.items.get(uid)
    const bone = parseBoneAnchorId(target)
    ensure(
      model &&
        (bone
          ? bone.placementKey === model.key
          : target === 'model:' + model.key),
      '无效的模型锚点',
    )
    ensure(Number.isFinite(seconds) && seconds >= 0, '无效采样时间')
    const ms = seconds * 1000
    const scene = new Group()
    const placements = new Map<Item, Group>()
    const history = new Map<Object3D, (time: number) => Group['matrixWorld']>()
    function placement(item: Item, depth = 0): Group {
      ensure(depth < 128, '父级层级过深')
      const existing = placements.get(item)
      if (existing) return existing
      const {entry, key} = item
      const propsKeyed = new Set<string>()
      const props = sampled(
        index,
        key,
        'transform_key',
        seconds,
        context,
        propsKeyed,
      )
      ensure(
        !props.parent &&
          !props.aimTarget &&
          !props.characterPathKey &&
          !props.characterPathId,
        '无法解析模型驱动',
      )
      const pivot = pivotFor(item, context)
      const rig = createAnchorRig(pivot.bones ?? {})
      const modelScale = pivot.modelScale ?? 1
      const scale = pivot.scale / modelScale
      rig.position.y = pivot.lift
      const baseAt = (props: Record<string, unknown>) => ({
        ...props,
        position: vector(props.position, entry.position),
        rotation: vector(props.rotation, {x: 0, y: 0, z: 0}),
        scale: vector(props.scale, {x: scale, y: scale, z: scale}),
      })
      const clips = new Map<string, AnimationClip>()
      function clipFor(id: string) {
        const cached = clips.get(id)
        if (cached) return cached
        const retargeted = mappedClip(
          project,
          entry.libraryEntryId ?? entry.assetId ?? '',
          id,
        )
        if (retargeted) {
          clips.set(id, retargeted)
          return retargeted
        }
        const catalog = context.animationCatalog
        const actorRig = catalog?.modelRigs.get(
          entry.libraryEntryId ?? entry.assetId ?? '',
        )
        const clipRig = catalog?.clips.get(id)?.rig
        ensure(
          !clipRig || !actorRig || clipRig === actorRig,
          '动画素材与模型骨架不匹配',
        )
        const resource = id.startsWith(bakedPosePrefix)
          ? new AnimationClip(
              id,
              Number(id.slice(bakedPosePrefix.length)) / 1000,
              [],
            )
          : resolveClip(id, item, project)
        const clip =
          resource && 'clip' in resource
            ? convertAnimationUnits(resource.clip, rig, resource.metersPerUnit)
            : resource
        ensure(
          clip && Number.isFinite(clip.duration) && clip.duration > 0,
          '动画素材不可用',
        )
        clips.set(id, clip)
        return clip
      }
      let state = parseAnimationTracks(String(props.animationTracks ?? ''))
      ensure(state.kind !== 'invalid', '无效模型动画')
      const legacy =
        props.animation && !hasSkeletalStripLayer(state)
          ? clipFor(String(props.animation))
          : undefined
      if (legacy && props.animationRootMotion) {
        state = playbackState(
          state,
          String(props.animation),
          String(props.animationRootMotion),
          legacy.duration,
        )
        ensure(hasSkeletalStripLayer(state), '无效根运动参数')
      }
      const keyed = (field: string, axis: string) =>
        propsKeyed.has(field + '.' + axis)
      const supportsOrientation =
        !!props.characterPathClips &&
        !!pivot.bones &&
        props.characterPathModelOrient === undefined &&
        anchorIK().suggestBoneMap(collectBoneNames(rig)).coverage >= 1
      const parent = entry.parentUid ? index.parents.get(item) : undefined
      ensure(!entry.parentUid || parent?.solid, '父级模型不可用')
      const owner = parent ? placement(parent, depth + 1) : undefined
      const frameAt = (timeMs: number, props: Record<string, unknown>) => {
        const base = baseAt(props)
        const baked = bakedAt(state, timeMs)
        const {values, owned} = samplePropertyStrips(state, timeMs, keyed, base)
        const influence = readFollowPathInfluence(
          props.characterPathInfluence as number | undefined,
        )
        const path = () => {
          if (baked.object || !props.characterPathClips || !influence) return
          ensure(
            typeof props.characterPathClips === 'string' &&
              parseCharacterPathTimeline(props.characterPathClips).kind !==
                'invalid',
            '无效路径片段',
          )
          const result = evaluatePathSource(
            {
              readScenePaths: () =>
                Array.from(
                  index.drivers.byId,
                  ([characterPathId, pathKey]) => ({characterPathId, pathKey}),
                ),
              readSampler(pathKey) {
                const path = sampled(
                  index,
                  pathKey,
                  'path',
                  timeMs / 1000,
                  context,
                )
                return buildCharacterPathSampler(
                  pathPoints(path.points),
                  pathTransform(path),
                )
              },
            },
            values,
            timeMs,
            undefined,
            supportsOrientation,
          )
          ensure(result.status !== 'missing', '路径不存在')
          return result
        }
        const pathFrame = path()
        const motion =
          !baked.object && state.kind === 'tracks'
            ? evaluateRootMotion(
                rig,
                state.document,
                clipFor,
                timeMs,
                pathFrame,
                modelScale * Math.abs(values.scale.x),
              )
            : undefined
        const group = new Group()

        createPlacementTransform()(
          group,
          values,
          sampleObjectActions(state, timeMs, keyed, values),
          pathFrame,
          influence,
          supportsOrientation,
          true,
          motion,
          modelScale,
          mergeKeyed(
            {
              x: keyed('position', 'x'),
              y: keyed('position', 'y'),
              z: keyed('position', 'z'),
              yaw: keyed('rotation', 'y'),
            },
            owned,
          ),
        )
        // Historical touchdown samples must not attach temporary children
        // to the current scene, or inherit a later parent transform.
        if (owner)
          group.matrixWorld.premultiply(
            timeMs === ms
              ? owner.matrixWorld
              : history.get(owner)?.(timeMs) ?? owner.matrixWorld,
          )
        return {group, baked, motion, path: pathFrame, values: base}
      }
      const {group, baked, motion, path, values} = frameAt(ms, props)
      const determinant = group.matrixWorld.determinant()
      ensure(
        Number.isFinite(determinant) && Math.abs(determinant) > 1e-12,
        '父级变换不可逆',
      )
      const container = owner ?? scene
      container.add(group)
      placements.set(item, group)
      if (
        item !== model &&
        (state.kind !== 'legacy' ||
          props.characterPathClips ||
          propsKeyed.size ||
          (owner && history.has(owner)))
      )
        history.set(
          group,
          (at) =>
            frameAt(
              at,
              sampled(index, key, 'transform_key', at / 1000, context),
            ).group.matrixWorld,
        )
      if (item !== model) return group
      const normalizer = new Group()
      normalizer.scale.setScalar(modelScale)
      group.add(normalizer)
      normalizer.add(rig)
      if (bone) {
        ensure(pivot.bones && !props.poseOverride, '缺少可验证的骨骼姿势')
        const feet =
          !baked.pose && motion?.footOwner?.rootMotion?.footPlacement
            ? prepareFootSolver(
                anchorIK(),
                {
                  model: rig,
                  motion,
                  clipFor,
                  state,
                  timeMs: ms,
                  modelScale,
                  values,
                  path,
                  supportsOrientation,
                  exporting: true,
                },
                (_, __, ___, at) => {
                  const earlier = frameAt(
                    at,
                    sampled(index, key, 'transform_key', at / 1000, context),
                  )
                  return {
                    transform: earlier.group.matrixWorld,
                    motion: earlier.motion,
                  }
                },
              )
            : undefined
        const grid = 1 / (index.scene.sequence?.subUnitsPerUnit ?? 30)
        const frame = Number((Math.round(seconds / grid) * grid).toFixed(3))
        const adjustment = readPoseAdjustment(
          String(props.poseAdjustments ?? ''),
          frame,
        )
        const overlay = adjustment || props.pose
        const applyBase = () =>
          writePoseTo(
            rig,
            props.defaultPose ?? (!propsKeyed.has('pose') && props.pose),
          )
        if (hasSkeletalStripLayer(state)) {
          const sampler = createStripSampler(rig)
          try {
            applyAnimationStripFrame(
              sampler,
              state,
              clipFor,
              ms,
              applyBase,
              undefined,
              motion,
            )
          } finally {
            sampler.dispose()
          }
          if (!baked.pose) writePoseTo(rig, overlay)
        } else {
          applyBase()
          if (legacy) {
            const mixer = new AnimationMixer(rig)
            mixer.clipAction(legacy).reset().fadeIn(0.2).play()
            mixer.setTime(seconds)
          }
          if (adjustment || !legacy || propsKeyed.has('pose'))
            writePoseTo(rig, overlay)
        }
        rig.updateWorldMatrix(true, true)
        if (feet) {
          const surfaces = new Set<Object3D>()
          if (
            motion?.footOwner?.rootMotion?.footPlacement?.surface === 'scene'
          ) {
            for (const support of index.items.values()) {
              if (support === item) continue
              const actor = placement(support, depth + 1)
              actor.add(
                surfaceFor(index, support, pivotFor(support, context), seconds),
              )
              surfaces.add(actor)
            }
            scene.updateMatrixWorld(true)
          }
          feet(group, surfaces, undefined, history)
        }
        if (!baked.pose && props.animationContacts) {
          const source = String(props.animationContacts)
          ensure(parseContacts(source), '无效接触数据')
          solveContacts(anchorIK(), rig, source, ms, (id) => {
            const actor = index.drivers.models.get(id.slice(6))
            ensure(actor && actor !== item, '接触目标不存在')
            return placement(actor, depth + 1)
          })
        }
      }
      const node = bone ? anchorJoint(rig, props, bone.part) : rig
      node.updateWorldMatrix(true, false)
      const det = node.matrixWorld.determinant()
      ensure(
        node.matrixWorld.elements.every(Number.isFinite) &&
          Number.isFinite(det) &&
          Math.abs(det) > 1e-12,
        '无效的宿主锚点矩阵',
      )
      result = [...node.matrixWorld.elements]
      return group
    }
    let result: number[] | undefined
    placement(model)
    ensure(result, '无法采样模型锚点')
    return result
  }
}
