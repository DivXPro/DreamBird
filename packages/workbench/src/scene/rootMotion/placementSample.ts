import type {ISheetObject} from '@dreamerbird/core'
import {Group} from 'three'
import type {Object3D, AnimationClip} from 'three'
import {
  sampleObjectActions,
  samplePropertyStrips,
  mergeKeyed,
} from '../animationStrips/actionSampling'
import {bakedAt, type AnimationTrackState} from '../animationStrips/model'
import {evaluateCharacterPathAt} from '../characterPaths'
import {sampleNumericKeys} from '../animationStrips/transformKeys'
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
    return sampleNumericKeys(keys, timeMs / 1000)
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
  const influence = values.characterPathInfluence
  if (typeof influence === 'number')
    result.characterPathInfluence = at(
      object.props.characterPathInfluence,
      influence,
    )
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
  const {values: props, owned} = samplePropertyStrips(
    state,
    timeMs,
    object,
    object ? atContact(object, values, timeMs) : values,
  )
  const influence = readFollowPathInfluence(props.characterPathInfluence)
  const baked = bakedAt(state, timeMs).object
  const path =
    !baked && object && influence > 0 && props.characterPathClips
      ? evaluateCharacterPathAt(
          object.sheet,
          props,
          timeMs,
          undefined,
          supportsOrientation,
        )
      : undefined
  const motion =
    !baked && state.kind === 'tracks'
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
    sampleObjectActions(state, timeMs, object, props),
    path,
    influence,
    supportsOrientation,
    false,
    motion,
    modelScale,
    mergeKeyed(keyed, owned),
  )
  const transform = group.matrixWorld
  if (actor.parent) transform.premultiply(actor.parent.matrixWorld)
  return {transform, motion}
}
