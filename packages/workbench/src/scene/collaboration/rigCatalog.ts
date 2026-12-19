import {suggestBoneMap} from '@dreamerbird/threeik'
import {Quaternion, Vector3} from 'three'
import {glbSkeleton} from './boneIdentity'
import type {SharedRig} from './domainIK'

const cache = new Map<string, SharedRig>()
const maxCachedRigs = 64

function pointMap(name: (profile: string) => string | undefined) {
  const points: SharedRig['points'] = {}
  const add = (
    id: string,
    root: string | undefined,
    bone: string | undefined,
  ) => {
    if (!root || !bone || root === bone) return
    points[id] = {root, bone}
  }
  const left = {
    upperArm: name('LeftUpperArm'),
    lowerArm: name('LeftLowerArm'),
    hand: name('LeftHand'),
    upperLeg: name('LeftUpperLeg'),
    lowerLeg: name('LeftLowerLeg'),
    foot: name('LeftFoot'),
  }
  const right = {
    upperArm: name('RightUpperArm'),
    lowerArm: name('RightLowerArm'),
    hand: name('RightHand'),
    upperLeg: name('RightUpperLeg'),
    lowerLeg: name('RightLowerLeg'),
    foot: name('RightFoot'),
  }
  add('armL', left.upperArm, left.hand)
  add('armR', right.upperArm, right.hand)
  add('legL', left.upperLeg, left.foot)
  add('legR', right.upperLeg, right.foot)
  add('armL:elbow', left.upperArm, left.lowerArm)
  add('armR:elbow', right.upperArm, right.lowerArm)
  add('legL:elbow', left.upperLeg, left.lowerLeg)
  add('legR:elbow', right.upperLeg, right.lowerLeg)
  const hips = name('Hips')
  add('head', hips, name('Head'))
  add('neck', hips, name('Neck'))
  add('chest', hips, name('UpperChest') ?? name('Chest'))
  add('spine', hips, name('Spine'))
  return points
}

const ueCandidates: Record<string, string[]> = {
  Hips: ['pelvis'],
  Spine: ['spine_01'],
  Chest: ['spine_03'],
  UpperChest: ['spine_05'],
  Neck: ['neck_01'],
  Head: ['head'],
  LeftUpperArm: ['upperarm_l'],
  LeftLowerArm: ['lowerarm_l'],
  LeftHand: ['hand_l'],
  LeftUpperLeg: ['thigh_l'],
  LeftLowerLeg: ['calf_l'],
  LeftFoot: ['foot_l'],
  LeftToes: ['ball_l'],
  RightUpperArm: ['upperarm_r'],
  RightLowerArm: ['lowerarm_r'],
  RightHand: ['hand_r'],
  RightUpperLeg: ['thigh_r'],
  RightLowerLeg: ['calf_r'],
  RightFoot: ['foot_r'],
  RightToes: ['ball_r'],
}

function profileSampler(names: string[]) {
  try {
    const {map, coverage} = suggestBoneMap(names)
    if (coverage >= 1) {
      const byProfile = (profile: string) => {
        const boneName = map.findModelBone(profile)
        return boneName && names.includes(boneName) ? boneName : undefined
      }
      if (byProfile('Head') && byProfile('LeftFoot') && byProfile('RightFoot'))
        return byProfile
    }
  } catch {
    // Fall back to the explicit UE profile below.
  }
  const available = new Set(names)
  if (!names.includes('pelvis') || !names.includes('head')) return
  const byProfile = (profile: string) =>
    ueCandidates[profile]?.find((name) => available.has(name))
  const required = [
    'Hips',
    'Head',
    'LeftUpperArm',
    'LeftLowerArm',
    'LeftHand',
    'LeftUpperLeg',
    'LeftLowerLeg',
    'LeftFoot',
    'RightUpperArm',
    'RightLowerArm',
    'RightHand',
    'RightUpperLeg',
    'RightLowerLeg',
    'RightFoot',
  ]
  return required.every((profile) => byProfile(profile)) ? byProfile : undefined
}

// Derive the authority-side rig description from the verified GLB rest pose.
// The same bone mapping used by the pose editor selects the IK control points.
export function sharedRigFromGltf(
  gltf: Parameters<typeof glbSkeleton>[0],
): SharedRig {
  const skeleton = glbSkeleton(gltf, false)
  const idToName = new Map(
    skeleton.bones.map((bone) => [bone.id, bone.binding]),
  )
  const parents: SharedRig['parents'] = {}
  const rest: NonNullable<SharedRig['rest']> = {}
  const names = skeleton.bones.map((bone) => bone.binding)
  const worldPositions = new Map<string, Vector3>()
  const worldRotations = new Map<string, Quaternion>()
  const worldPos = (
    bone: (typeof skeleton.bones)[number],
    depth = 0,
  ): Vector3 => {
    const known = worldPositions.get(bone.binding)
    if (known) return known
    const local = new Vector3().fromArray(bone.position)
    const parent = bone.parent
      ? skeleton.bones.find((item) => item.id === bone.parent)
      : undefined
    const result =
      parent && depth < 2048
        ? local
            .applyQuaternion(worldRot(parent, depth + 1))
            .add(worldPos(parent, depth + 1))
        : local
    worldPositions.set(bone.binding, result)
    return result
  }
  const worldRot = (
    bone: (typeof skeleton.bones)[number],
    depth = 0,
  ): Quaternion => {
    const known = worldRotations.get(bone.binding)
    if (known) return known
    const local = new Quaternion().fromArray(bone.rotation)
    const parent = bone.parent
      ? skeleton.bones.find((item) => item.id === bone.parent)
      : undefined
    const result =
      parent && depth < 2048
        ? worldRot(parent, depth + 1)
            .clone()
            .multiply(local)
        : local
    worldRotations.set(bone.binding, result)
    return result
  }
  for (const bone of skeleton.bones) {
    parents[bone.binding] = bone.parent
      ? idToName.get(bone.parent) ?? null
      : null
    const position = bone.position
    const rotation = bone.rotation
    const parentBone = bone.parent
      ? skeleton.bones.find((item) => item.id === bone.parent)
      : undefined
    const parentRotation = parentBone
      ? worldRot(parentBone).toArray()
      : [0, 0, 0, 1]
    rest[bone.binding] = {
      parent: bone.parent ? idToName.get(bone.parent) ?? null : null,
      position: [position[0]!, position[1]!, position[2]!],
      rotation: [rotation[0]!, rotation[1]!, rotation[2]!, rotation[3]!],
      parentRotation: [
        parentRotation[0]!,
        parentRotation[1]!,
        parentRotation[2]!,
        parentRotation[3]!,
      ],
    }
  }
  let scale = 1
  const byProfile = profileSampler(names)
  if (byProfile) {
    const points = pointMap(byProfile)
    const head = byProfile('Head')
    const feet = [byProfile('LeftFoot'), byProfile('RightFoot')].filter(
      (value): value is string => !!value,
    )
    const headBone = head
      ? skeleton.bones.find((bone) => bone.binding === head)
      : undefined
    if (headBone && feet.length) {
      const top = worldPos(headBone).y
      const ground = Math.min(
        ...feet.map((name) => {
          const bone = skeleton.bones.find((item) => item.binding === name)!
          return worldPos(bone).y
        }),
      )
      const height = top - ground
      if (height > 0.01) scale = Math.min(Math.max(height / 1.7, 0.25), 8)
    }
    return {parents, points, scale, rest}
  }
  return {parents, points: {}, scale, rest}
}

export function cachedRigFromGltf(
  digest: string,
  gltf: Parameters<typeof glbSkeleton>[0],
) {
  const known = cache.get(digest)
  if (known) return known
  const rig = sharedRigFromGltf(gltf)
  if (cache.size >= maxCachedRigs)
    cache.delete(cache.keys().next().value as string)
  cache.set(digest, rig)
  return rig
}
