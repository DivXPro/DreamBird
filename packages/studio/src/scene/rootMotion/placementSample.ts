import type {ISheetObject} from '@dreamerbird/core'
import {Group} from 'three'
import type {Object3D, AnimationClip} from 'three'
import {sampleObjectActions} from '../animationStrips/actionSampling'
import type {AnimationTrackState} from '../animationStrips/model'
import {evaluateCharacterPathAt} from '../characterPaths'
import {sampleProgress, type ProgressKey} from '../characterPaths/progress'
import {readFollowPathInfluence} from '../followPath'
import {createPlacementTransform} from '../placementTransform'
import {evaluateRootMotion} from './evaluate'

export type Keyed = Parameters<ReturnType<typeof createPlacementTransform>>[9]
type Values = Parameters<ReturnType<typeof createPlacementTransform>>[1]
/** Sample placement keys at touchdown without changing the sequence playhead. */
export function atContact(
  object: ISheetObject<any>,
  values: Values,
  timeMs: number,
): Values {
  const result = {...values}
  const at = (pointer: any, current: number) => {
    const keys = object.sheet.sequence.getKeyframes(pointer)
    if (!keys.length) return current
    const last = keys[keys.length - 1]!.position
    if (!last || keys.length === 1) return Number(keys[0]!.value)
    const curve: ProgressKey[] = keys.map((k) => ({
      time: k.position / last,
      value: Number(k.value),
      handles: k.handles,
      interpolation: !k.connectedRight || k.type === 'hold' ? 'hold' : 'bezier',
    }))
    const time = timeMs / (1000 * last)
    return time <= curve[0]!.time
      ? curve[0]!.value
      : sampleProgress(curve, time)
  }
  for (const key of ['position', 'rotation', 'scale'] as const) {
    const value = values[key]
    if (value) {
      const prop = object.props[key]
      result[key] = {
        x: at(prop.x, value.x),
        y: at(prop.y, value.y),
        z: at(prop.z, value.z),
      }
    }
  }
  for (const key of [
    'characterPathInfluence',
    'characterPathOffset',
  ] as const) {
    const value = values[key]
    if (typeof value === 'number') result[key] = at(object.props[key], value)
  }
  return result
}

export type PlacementSource = {
  model: Object3D
  object?: ISheetObject<any>
  values: Values
  supportsOrientation: boolean
  modelScale: number
  state: AnimationTrackState
  clipFor: (id: string) => AnimationClip | undefined
}

// Both the foot and its support must use the same timeline, including frozen
// export strips. The detached group never touches the renderer or playhead.
export function samplePlacementAt(
  frame: PlacementSource,
  actor: Group,
  keyed: Keyed,
  timeMs: number,
) {
  const {
    model,
    object,
    state,
    values,
    clipFor,
    modelScale,
    supportsOrientation,
  } = frame
  const props = object ? atContact(object, values, timeMs) : values
  const influence = readFollowPathInfluence(props.characterPathInfluence)
  const path =
    object && influence > 0 && props.characterPathClips
      ? evaluateCharacterPathAt(
          object.sheet,
          props,
          timeMs,
          undefined,
          supportsOrientation,
        )
      : undefined
  const motion =
    state.kind === 'tracks'
      ? evaluateRootMotion(
          model,
          state.document,
          clipFor,
          timeMs,
          path,
          modelScale * Math.abs(props.scale?.x ?? 1),
        )
      : undefined
  const group = new Group()
  group.rotation.order = actor.rotation.order
  createPlacementTransform()(
    group,
    props,
    sampleObjectActions(state, timeMs),
    path,
    influence,
    supportsOrientation,
    false,
    motion,
    modelScale,
    keyed,
  )
  const transform = group.matrixWorld
  if (actor.parent) transform.premultiply(actor.parent.matrixWorld)
  return {transform, motion}
}
