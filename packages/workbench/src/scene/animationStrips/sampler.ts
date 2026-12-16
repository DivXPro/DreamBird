import {
  AnimationClip,
  AnimationMixer,
  Bone,
  Group,
  LoopOnce,
  PropertyBinding,
  Quaternion,
  Vector3,
} from 'three'
import type {RootMotionFrame} from '../rootMotion/evaluate'
import type {Object3D} from 'three'
import {sampleActionEditorChannels} from '../actionEditor/keys'
import {addPoseTransform, replacePoseTransform} from './composer'
import type {BonePose, BonePoseTransform} from './composer'
import {boneMaskWeight} from './boneMask'
import {
  bakedPosePrefix,
  editableActionFor,
  forEachStripContribution,
} from './model'
import type {
  AnimationStrip,
  AnimationTracks,
  AnimationTrackState,
  EditableAction,
} from './model'

type SampleBone = {
  target: Bone
  source: Bone
  frame: Required<BonePoseTransform>
  pending: BonePoseTransform
}

export function applyAnimationStripFrame(
  sampler: ReturnType<typeof createStripSampler>,
  state: AnimationTrackState,
  clipFor: (assetId: string) => AnimationClip | undefined,
  timeMs: number,
  applyBase: () => void,
  applyOverlays?: () => void,
  motion?: RootMotionFrame,
): void {
  sampler.resetBase()
  applyBase()
  if (state.kind === 'tracks') {
    sampler.applyFrame(state.document, clipFor, timeMs, motion)
  }
  applyOverlays?.()
}

export function createStripSampler(model: Object3D) {
  const samples = new Group()
  const bones = new Map<string, SampleBone>()
  const bindPose = new Map<string, BonePoseTransform>()
  const base: Array<() => void> = []
  model.traverse((node) => {
    if (!(node as Bone).isBone) return
    const target = node as Bone
    const source = new Bone()
    source.name = target.name
    source.position.copy(target.position)
    source.quaternion.copy(target.quaternion)
    source.scale.copy(target.scale)
    samples.add(source)
    const position = target.position.clone()
    const quaternion = target.quaternion.clone()
    const scale = target.scale.clone()
    if (!bones.has(target.name)) {
      bones.set(target.name, {
        target,
        source,
        frame: {
          position: new Vector3(),
          quaternion: new Quaternion(),
          scale: new Vector3(),
        },
        pending: {},
      })
      bindPose.set(target.name, {position, quaternion, scale})
    }
    base.push(() => {
      target.position.copy(position)
      target.quaternion.copy(quaternion)
      target.scale.copy(scale)
    })
  })
  const mixer = new AnimationMixer(samples)
  function bindClip(clip: AnimationClip) {
    const sampleBones = new Map<
      string,
      {name: string; bone: SampleBone; pose: BonePoseTransform}
    >()
    const tracks = clip.tracks.filter((track) => {
      const path = PropertyBinding.parseTrackName(track.name)
      const bone = bones.get(path.nodeName)
      const property = path.propertyName
      if (
        !bone ||
        path.objectName ||
        path.propertyIndex !== undefined ||
        (property !== 'position' &&
          property !== 'quaternion' &&
          property !== 'scale')
      ) {
        return false
      }
      let sample = sampleBones.get(path.nodeName)
      if (!sample) {
        sample = {name: path.nodeName, bone, pose: {}}
        sampleBones.set(path.nodeName, sample)
      }
      if (property === 'quaternion')
        sample.pose.quaternion = bone.source.quaternion
      else sample.pose[property] = bone.source[property]
      return true
    })
    if (!tracks.length && !clip.name.startsWith(bakedPosePrefix))
      throw new Error('Animation has no channels for this skeleton')
    const filtered = new AnimationClip(clip.name, clip.duration, tracks)
    const action = mixer.clipAction(filtered).setLoop(LoopOnce, 1)
    return {action, sampleBones: [...sampleBones.values()]}
  }
  const bound = new Map<AnimationClip, ReturnType<typeof bindClip>>()
  let active: ReturnType<typeof bindClip> | undefined

  function boundClip(clip: AnimationClip): ReturnType<typeof bindClip> {
    const existing = bound.get(clip)
    if (existing) return existing
    const result = bindClip(clip)
    bound.set(clip, result)
    return result
  }

  function activate(next: ReturnType<typeof bindClip>) {
    if (next === active) return
    active?.action.stop()
    next.action.reset().play()
    next.action.paused = true
    active = next
  }

  function evaluate(clip: AnimationClip, sourceTime: number) {
    const next = boundClip(clip)
    activate(next)
    next.action.time = sourceTime
    mixer.update(0)
    return next.sampleBones
  }

  function samplePose(clip: AnimationClip, sourceTime: number): BonePose {
    const pose = new Map<string, BonePoseTransform>()
    for (const {name, pose: sampled} of evaluate(clip, sourceTime)) {
      const transform: BonePoseTransform = {}
      replacePoseTransform(transform, sampled, 1)
      pose.set(name, transform)
    }
    return pose
  }

  function capturePose(): BonePose {
    const pose = new Map<string, BonePoseTransform>()
    for (const [name, {target}] of bones) {
      pose.set(name, {
        position: target.position.clone(),
        quaternion: target.quaternion.clone(),
        scale: target.scale.clone(),
      })
    }
    return pose
  }

  function applyPose(pose: BonePose): void {
    for (const [name, transform] of pose) {
      const bone = bones.get(name)
      if (bone) replacePoseTransform(bone.target, transform, 1)
    }
  }

  const pendingBones: SampleBone[] = []
  const editedPose = {
    position: new Vector3(),
    quaternion: new Quaternion(),
    scale: new Vector3(),
  }

  function stagePose(
    bone: SampleBone,
    pose: BonePoseTransform,
    weight: number,
    reference?: BonePoseTransform,
  ) {
    const {target, frame, pending} = bone
    if (!pending.position && !pending.quaternion && !pending.scale) {
      pendingBones.push(bone)
    }
    if (pose.position && !pending.position) {
      pending.position = frame.position
      if (weight < 1 || reference) frame.position.copy(target.position)
    }
    if (pose.quaternion && !pending.quaternion) {
      pending.quaternion = frame.quaternion
      if (weight < 1 || reference) frame.quaternion.copy(target.quaternion)
    }
    if (pose.scale && !pending.scale) {
      pending.scale = frame.scale
      if (weight < 1 || reference) frame.scale.copy(target.scale)
    }
    if (reference) addPoseTransform(pending, pose, reference, weight)
    else replacePoseTransform(pending, pose, weight)
  }

  const references = new WeakMap<
    AnimationStrip,
    {
      clip: AnimationClip
      action?: EditableAction
      pose: BonePose
    }
  >()
  const correctedPosition = new Vector3()
  const correctedRotation = new Quaternion()

  function applyFrame(
    document: AnimationTracks,
    clipFor: (assetId: string) => AnimationClip | undefined,
    timeMs: number,
    motion?: RootMotionFrame,
  ): void {
    try {
      forEachStripContribution(
        document,
        timeMs,
        (track, strip, sourceTimeMs, weight) => {
          const clip = clipFor(strip.assetId)
          if (!clip) return
          const sample = motion?.samples.get(strip)
          const source = sample?.sourceMs ?? sourceTimeMs
          const action = editableActionFor(document, strip)
          const editsAt = (ms: number) =>
            action?.channels.length
              ? sampleActionEditorChannels(action.channels, ms).bones
              : undefined

          // The reference must include the same editable channels as the
          // current frame. Its extracted travel is zero at sourceInMs.
          let reference: BonePose | undefined
          if (track.blend === 'additive') {
            const cached = references.get(strip)
            if (cached?.clip === clip && cached.action === action)
              reference = cached.pose
            else {
              const initial = new Map(samplePose(clip, strip.sourceInMs / 1000))
              for (const [name, transform] of Object.entries(
                editsAt(strip.sourceInMs) ?? {},
              )) {
                if (!transform) continue
                initial.set(name, {
                  position: new Vector3().copy(transform.position),
                  quaternion: new Quaternion().copy(transform.quaternion),
                  scale: new Vector3().copy(transform.scale),
                })
              }
              references.set(strip, {clip, action, pose: initial})
              reference = initial
            }
          }

          const stage = (
            name: string,
            bone: SampleBone,
            pose: BonePoseTransform,
          ) => {
            const boneWeight = weight * boneMaskWeight(model, strip.mask, name)
            if (boneWeight === 0) return
            // Extract each source's travel before blending. Correcting the
            // accumulated frame would subtract motion from lower layers.
            if (sample && name === sample.analysis.boneName) {
              const {analysis} = sample
              const position =
                pose.position && correctedPosition.copy(pose.position)
              const quaternion =
                pose.quaternion && correctedRotation.copy(pose.quaternion)
              analysis.correct(
                analysis.hasPosition ? position : undefined,
                analysis.hasRotation ? quaternion : undefined,
                source,
              )
              pose = {position, quaternion, scale: pose.scale}
            }
            stagePose(bone, pose, boneWeight, reference?.get(name))
          }
          const edits = editsAt(source)
          for (const {name, bone, pose} of evaluate(clip, source / 1000)) {
            if (!edits?.[name]) stage(name, bone, pose)
          }
          if (edits)
            for (const name of Object.keys(edits)) {
              const bone = bones.get(name)
              const transform = edits[name]
              if (!bone || !transform) continue
              editedPose.position.copy(transform.position)
              editedPose.quaternion.copy(transform.quaternion)
              editedPose.scale.copy(transform.scale)
              stage(name, bone, editedPose)
            }
        },
        'bone',
      )
      for (const {target, pending} of pendingBones) {
        replacePoseTransform(target, pending, 1)
      }
    } finally {
      for (const {pending} of pendingBones) {
        pending.position = undefined
        pending.quaternion = undefined
        pending.scale = undefined
      }
      pendingBones.length = 0
    }
  }

  return {
    hasBones: bones.size > 0,
    bindPose,
    prepare(clip: AnimationClip) {
      boundClip(clip)
    },
    sample: samplePose,
    capturePose,
    applyPose,
    applyFrame,
    resetBase() {
      for (const reset of base) reset()
    },
    apply(clip: AnimationClip, sourceTime: number) {
      for (const {bone, pose} of evaluate(clip, sourceTime)) {
        replacePoseTransform(bone.target, pose, 1)
      }
    },
    dispose() {
      mixer.stopAllAction()
      mixer.uncacheRoot(samples)
      bound.clear()
      active = undefined
    },
  }
}
