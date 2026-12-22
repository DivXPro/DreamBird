import type {SheetObjectAddress} from '@dreamerbird/core'
import {Atom, val} from '@dreamerbird/dataverse'
import type {AnimationStrip} from './model'
import {findAnimationStrip, parseAnimationTracks} from './model'
import type {AnimationTrackState} from './model'
import type {AnimationTracksObject} from './storage'

export type AnimationStripSelection =
  | {
      objectAddressKey: string
      kind: 'animation'
      trackId?: string
      stripId: string | null
    }
  | {
      objectAddressKey: string
      kind: 'path'
      stripId: string
    }

export const animationStripSelectionB =
  new Atom<AnimationStripSelection | null>(null)

export function animationObjectAddressKey(address: SheetObjectAddress): string {
  return [
    address.projectId,
    address.sheetId,
    address.sheetInstanceId,
    address.objectKey,
  ].join('\u0000')
}

export function selectAnimationStrip(
  address: SheetObjectAddress,
  stripId: string,
  kind: AnimationStripSelection['kind'] = 'animation',
  trackId?: string,
): void {
  const objectAddressKey = animationObjectAddressKey(address)
  animationStripSelectionB.set(
    kind === 'path'
      ? {objectAddressKey, stripId, kind}
      : {objectAddressKey, stripId, kind, trackId},
  )
}

export function selectAnimationTrack(
  address: SheetObjectAddress,
  trackId: string,
): void {
  animationStripSelectionB.set({
    objectAddressKey: animationObjectAddressKey(address),
    kind: 'animation',
    trackId,
    stripId: null,
  })
}

export function resolveActiveAnimationTrack(
  object: AnimationTracksObject,
  state: AnimationTrackState = parseAnimationTracks(
    val(object.props.animationTracks),
  ),
) {
  const selection = val(animationStripSelectionB.prism)
  if (
    selection?.kind !== 'animation' ||
    selection.objectAddressKey !== animationObjectAddressKey(object.address) ||
    state.kind !== 'tracks'
  )
    return
  if (selection.stripId) {
    const found = findAnimationStrip(state.document, selection.stripId)
    if (found) return found
  }
  const track = state.document.tracks.find(
    (entry) => entry.id === selection.trackId,
  )
  if (track) return {track, strip: undefined}
}

export function clearAnimationStripSelection(): void {
  animationStripSelectionB.set(null)
}

const actionOpeners = new Map<string, (strip: AnimationStrip) => void>()

export function registerAnimationStripActionOpener(
  objectAddressKey: string,
  opener: (strip: AnimationStrip) => void,
): () => void {
  actionOpeners.set(objectAddressKey, opener)
  return () => {
    if (actionOpeners.get(objectAddressKey) === opener) {
      actionOpeners.delete(objectAddressKey)
    }
  }
}

export function openAnimationStripAction(
  objectAddressKey: string,
  strip: AnimationStrip,
): void {
  actionOpeners.get(objectAddressKey)?.(strip)
}
