import {val} from '@dreamerbird/core'
import {
  availableTrack,
  parseAnimationTracks,
  type AnimationStripTiming,
} from './model'
import {createId, type AnimationTracksObject} from './storage'
import type {
  SharedUiEditing,
  SharedUiEdit,
} from '../collaboration/sharedUiEditing'

export async function submitAnimationClip(
  shared: SharedUiEditing,
  base: number,
  object: AnimationTracksObject,
  assetId: string,
  timing: AnimationStripTiming,
  trackId?: string,
) {
  if (
    !shared.ready() ||
    shared.revision() !== base ||
    !shared.accepts('insert_strip')
  )
    return
  const id = createId()
  const state = parseAnimationTracks(val(object.props.animationTracks))
  if (state.kind === 'invalid') throw new Error('Invalid tracks')
  const existing =
    trackId ??
    (state.kind === 'tracks'
      ? availableTrack(state.document.tracks, 'bone', {
          id,
          assetId: assetId,
          ...timing,
        })?.id
      : undefined)
  const destination = existing ?? createId()
  const edits: SharedUiEdit[] = []
  if (!existing)
    edits.push({object, operation: 'add_bone_track', args: [destination]})
  edits.push({
    object,
    operation: 'insert_strip',
    args: [
      destination,
      id,
      assetId,
      timing.startMs,
      timing.sourceOutMs,
      timing.repeat ?? 1,
    ],
  })

  if (!existing && !shared.accepts('add_bone_track')) return
  if (await shared.submit(edits, base)) return id
}
