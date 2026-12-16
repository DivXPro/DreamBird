import type {ISheetObject} from '@dreamerbird/core'
import {
  axes,
  hasPropertyKeys,
  originOf,
  sampleNumericKeys,
} from './transformKeys'
import {Euler, PropertyBinding, Quaternion, Vector3} from 'three'
import type {AnimationClip, Object3D} from 'three'
import {sampleActionEditorChannels} from '../actionEditor/keys'
import type {
  ActionEditorBoneTransform,
  ActionEditorObjectValues,
  ActionEditorXYZ,
} from '../actionEditor/keys'
import type {BonePose, BonePoseTransform} from './composer'
import {
  editableActionFor,
  forEachStripContribution,
  sourceTimeAt,
} from './model'
import type {AnimationTrackState} from './model'

const zero = {x: 0, y: 0, z: 0}
const one = {x: 1, y: 1, z: 1}
const identity = {...zero, w: 1}

export type RootTransformProps = {
  position?: ActionEditorXYZ
  rotation?: ActionEditorXYZ
  scale?: ActionEditorXYZ
}

export function readRootTransform(
  values: RootTransformProps,
): ActionEditorObjectValues {
  const rotation = values.rotation ?? zero
  const {x, y, z, w} = new Quaternion().setFromEuler(
    new Euler(rotation.x, rotation.y, rotation.z),
  )
  return {
    position: values.position ?? zero,
    quaternion: {x, y, z, w},
    scale: values.scale ?? one,
  }
}

export function applyRootTransform(
  target: Object3D,
  values: ActionEditorObjectValues,
): void {
  const {position, quaternion, scale} = values
  if (position) target.position.set(position.x, position.y, position.z)
  if (quaternion)
    target.quaternion.set(
      quaternion.x,
      quaternion.y,
      quaternion.z,
      quaternion.w,
    )
  if (scale) target.scale.set(scale.x, scale.y, scale.z)
}

type Keyed = {x: boolean; y: boolean; z: boolean; yaw: boolean}
export function samplePropertyStrips<T extends RootTransformProps>(
  state: AnimationTrackState,
  ms: number,
  object: ISheetObject<any> | undefined,
  base: T,
) {
  let values = base
  const owned: Partial<Keyed> = {}
  // Packed curves retain the endpoint holds of the original property tracks.
  // A new property key takes over just its own axis, including during export.
  if (state.kind === 'tracks') {
    for (const track of state.document.tracks) {
      if (track.kind !== 'object') continue
      for (const strip of track.strips) {
        if (!strip.transformKeys) continue
        const seconds =
          originOf(strip.transformKeys) + sourceTimeAt(strip, ms) / 1000
        for (const {property, axis, keys} of strip.transformKeys) {
          if (hasPropertyKeys(object, property, axis)) continue
          const fallback = property === 'scale' ? 1 : 0
          const vector = values[property] ?? {
            x: fallback,
            y: fallback,
            z: fallback,
          }
          values = {
            ...values,
            [property]: {...vector, [axis]: sampleNumericKeys(keys, seconds)},
          }
          if (property === 'position') owned[axis] = true
          if (property === 'rotation' && axis === 'y') owned.yaw = true
        }
      }
    }
  }
  return {values, owned}
}

export function mergeKeyed(
  keyed: Keyed | undefined,
  owned: Partial<Keyed> | undefined,
) {
  return owned
    ? {x: false, y: false, z: false, yaw: false, ...keyed, ...owned}
    : keyed
}

export function sampleObjectActions(
  state: AnimationTrackState,
  sceneTimeMs: number,
  actor?: ISheetObject<any>,
  base?: RootTransformProps,
): ActionEditorObjectValues | undefined {
  if (state.kind !== 'tracks') return
  const {document} = state
  let result: ActionEditorObjectValues | undefined
  let baked: ActionEditorObjectValues | undefined
  forEachStripContribution(
    document,
    sceneTimeMs,
    (_track, strip, sourceTimeMs) => {
      const action = editableActionFor(document, strip)
      if (!action?.channels.length) return
      const {object} = sampleActionEditorChannels(action.channels, sourceTimeMs)
      if (strip.baked) {
        baked = object
        return
      }
      const resolved = {...object}
      // Old vector actions may coexist with property tracks. Keyed axes win.
      if (actor && base) {
        for (const property of ['position', 'scale'] as const) {
          const vector = object[property]
          const value = base[property]
          if (!vector || !value) continue
          const keyed = axes.filter((axis) =>
            hasPropertyKeys(actor, property, axis),
          )
          if (keyed.length === axes.length) delete resolved[property]
          else if (keyed.length) {
            const copy = {...vector}
            for (const axis of keyed) copy[axis] = value[axis]
            resolved[property] = copy
          }
        }
        if (object.quaternion && base.rotation) {
          const keyed = axes.filter((axis) =>
            hasPropertyKeys(actor, 'rotation', axis),
          )
          if (keyed.length === axes.length) delete resolved.quaternion
          else if (keyed.length) {
            const q = new Quaternion().copy(object.quaternion)
            const rotation = new Euler().setFromQuaternion(q)
            for (const axis of keyed) rotation[axis] = base.rotation[axis]
            resolved.quaternion = q.setFromEuler(rotation)
          }
        }
      }
      Object.assign((result ??= {}), resolved)
    },
    'object',
  )
  return baked ?? result
}

export function toBonePose(
  values: Readonly<Partial<Record<string, ActionEditorBoneTransform>>>,
): BonePose {
  const pose = new Map<string, BonePoseTransform>()
  for (const [name, transform] of Object.entries(values)) {
    if (!transform) continue
    const {position, quaternion, scale} = transform
    pose.set(name, {
      position: new Vector3(position.x, position.y, position.z),
      quaternion: new Quaternion(
        quaternion.x,
        quaternion.y,
        quaternion.z,
        quaternion.w,
      ),
      scale: new Vector3(scale.x, scale.y, scale.z),
    })
  }
  return pose
}

export function readBoneTransform(
  transform: BonePoseTransform | undefined,
): ActionEditorBoneTransform {
  const position = transform?.position ?? zero
  const quaternion = transform?.quaternion ?? identity
  const scale = transform?.scale ?? one
  return {
    position: {x: position.x, y: position.y, z: position.z},
    quaternion: {
      x: quaternion.x,
      y: quaternion.y,
      z: quaternion.z,
      w: quaternion.w,
    },
    scale: {x: scale.x, y: scale.y, z: scale.z},
  }
}

export function sourceBoneKeyTimes(
  clip: AnimationClip,
  boneName: string,
): number[] {
  const times = new Set<number>()
  for (const track of clip.tracks) {
    const binding = PropertyBinding.parseTrackName(track.name)
    if (binding.nodeName !== boneName) continue
    if (
      binding.propertyName === 'position' ||
      binding.propertyName === 'quaternion' ||
      binding.propertyName === 'scale'
    ) {
      for (const time of track.times) times.add(time * 1000)
    }
  }
  return [...times].sort((left, right) => left - right)
}
