import {boneMaskWeight} from '../animationStrips/boneMask'
import {PropertyBinding} from 'three'
import type {AnimationClip, Bone, Object3D} from 'three'
import type {ISheetObject} from '@dreamerbird/core'
import {
  sampleObjectActions,
  samplePropertyStrips,
} from '../animationStrips/actionSampling'
import type {
  AnimationStrip,
  AnimationTrackState,
} from '../animationStrips/model'
import {hasRootTravel} from '../animationStrips/rootTravel'
import {
  evaluateCharacterPathAt,
  getCharacterPathChannels,
} from '../characterPaths'
import {readFollowPathInfluence} from '../followPath'
import {placementAuthority} from '../placementTransform'
import {analyzeRootMotion, type RootAnalysis} from './analyze'
import {analyzeFootContacts} from './contacts'
import {
  diagnostic,
  diagnosticCodesFor,
  inspectionBase,
  inspectControls,
} from './inspection'
import {effectiveSync} from './matching'
import {atContact} from './placementSample'
import type {RootMotionInfo} from './registry'
import {missedGroundAt} from './registry'

type Ready = {status: 'ready'; clip: AnimationClip}
type Resource = Ready | {status: 'loading' | 'error'} | undefined
type Source = {
  object: ISheetObject<any>
  objectId: string
  model: Object3D
  state: AnimationTrackState
  modelScale: number
  supportsOrientation: boolean
  migratedTrack?: string
  resource: Resource
}

const names = new WeakMap<Object3D, WeakMap<AnimationClip, string[]>>()
function candidates(model: Object3D, clip: AnimationClip) {
  let clips = names.get(model)
  if (!clips) names.set(model, (clips = new WeakMap()))
  let result = clips.get(clip)
  if (!result) {
    const animated = new Set<string>()
    for (const track of clip.tracks) {
      const p = PropertyBinding.parseTrackName(track.name)
      if (
        !p.objectName &&
        p.propertyIndex === undefined &&
        (p.propertyName === 'position' || p.propertyName === 'quaternion')
      )
        animated.add(p.nodeName)
    }
    const bones = new Set<string>()
    model.traverse((node) => {
      if ((node as Bone).isBone && animated.has(node.name)) bones.add(node.name)
    })
    clips.set(clip, (result = [...bones]))
  }
  return result.slice()
}

export function summarizeStrip(
  model: Object3D,
  clip: AnimationClip,
  strip: AnimationStrip,
  scale: number,
  result = analyzeRootMotion(model, clip, strip),
): RootMotionInfo | undefined {
  if (!result) return
  const feet = analyzeFootContacts(model, clip, strip)
  return {
    ...(feet
      ? {
          footPlacement: {
            leftContacts: feet.left.contacts.length,
            rightContacts: feet.right.contacts.length,
          },
        }
      : {}),
    boneName: result.boneName,
    kind: result.kind,
    distance: result.distance * scale,
    speed: result.speed * scale,
  }
}

export function hasStripTravel(
  model: Object3D,
  clip: AnimationClip,
  strip: AnimationStrip,
  analysis: RootAnalysis | undefined,
) {
  if (analysis)
    return (
      analysis.features.horizontal &&
      boneMaskWeight(model, strip.mask, analysis.boneName) > 0
    )
  return hasRootTravel(
    model,
    clip,
    strip.sourceInMs / 1000,
    strip.sourceOutMs / 1000,
  )
}

export function inspectFrame(
  source: Source,
  strip: AnimationStrip,
  timeMs: number,
) {
  const {
    object,
    objectId,
    model,
    resource,
    state,
    modelScale,
    supportsOrientation,
    migratedTrack,
  } = source
  const frame = inspectionBase(objectId, strip, timeMs)
  const values = object.value as Record<string, any>
  const {values: props, owned} = samplePropertyStrips(
    state,
    timeMs,
    object,
    atContact(
      object,
      {
        ...values,
        characterPathClips: migratedTrack ?? values.characterPathClips,
      },
      timeMs,
    ),
  )
  const scale = modelScale * Math.abs(props.scale?.x ?? 1)
  const path = props.characterPathClips
    ? evaluateCharacterPathAt(
        object.sheet,
        props,
        timeMs,
        undefined,
        supportsOrientation,
      )
    : undefined
  frame.hasPath =
    getCharacterPathChannels(props, supportsOrientation).position &&
    path?.status !== 'missing'
  const influence = readFollowPathInfluence(props.characterPathInfluence)
  frame.pathInfluence = path?.status === 'active' ? influence : 0
  const has = (pointer: any) =>
    object.sheet.sequence.getKeyframes(pointer).length > 0
  const keyed = {
    x: !!props.position && has(object.props.position.x),
    y: !!props.position && has(object.props.position.y),
    z: !!props.position && has(object.props.position.z),
    yaw: !!props.rotation && has(object.props.rotation.y),
    ...owned,
  }
  const clip = resource?.status === 'ready' ? resource.clip : undefined
  const analysis = clip && analyzeRootMotion(model, clip, strip)
  if (clip) {
    frame.boneNames = candidates(model, clip)
    frame.analysis = summarizeStrip(model, clip, strip, scale, analysis)
  }
  frame.status = analysis
    ? 'ready'
    : resource?.status === 'error' || clip
      ? 'unavailable'
      : 'loading'
  const rootEnabled =
    state.kind === 'tracks' &&
    state.document.tracks.some(
      (track) =>
        track.kind !== 'object' &&
        track.strips.some(
          (s) => s.rootMotion && s.rootMotion.mode !== 'original',
        ),
    )
  const authority = placementAuthority(
    path,
    influence,
    sampleObjectActions(state, timeMs, object, props),
    keyed,
    rootEnabled,
  )
  frame.controls = inspectControls(
    authority,
    frame.pathInfluence,
    frame.settings,
    analysis,
    frame.active,
  )
  if (frame.active)
    frame.synchronization = effectiveSync(strip, analysis, path, scale)
  frame.diagnostics = diagnosticCodesFor({
    strip,
    status: resource?.status ?? 'loading',
    analysis,
    scale,
    path,
    hasPath: frame.hasPath,
    overlaps:
      frame.active && influence > 0 && !!path && path.status !== 'unbound',
    hasTravel: !!clip && hasStripTravel(model, clip, strip, analysis),
    hasLegs: !!frame.analysis?.footPlacement,
    missedGround: missedGroundAt(object, strip, timeMs),
  }).map((code) =>
    diagnostic(code, objectId, strip, clip?.name || strip.assetId),
  )
  return frame
}
