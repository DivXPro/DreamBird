import isEqual from 'lodash-es/isEqual'
import {
  channelId,
  sameKeyTime,
  type ActionEditorChannel,
  type ActionEditorKey,
  type ActionEditorXYZ,
} from '../actionEditor/keys'
import type {ActionEditorCommit} from '../actionEditor/session'
import type {SharedUiEdit} from '../collaboration/sharedUiEditing'
import {maxTransactionEdits} from '../collaboration/transactionLimits'
import type {AnimationTracksObject} from './storage'

function vector(v: ActionEditorXYZ) {
  return [v.x, v.y, v.z]
}

function values({value}: ActionEditorKey) {
  if ('position' in value)
    return [
      vector(value.position),
      [...vector(value.quaternion), value.quaternion.w],
      vector(value.scale),
    ]
  return ['w' in value ? [...vector(value), value.w] : vector(value)]
}

// Preserve native key identities. Move into free slots first so a shift of
// adjacent selected keys never collides with the next key in the same batch.
export function sharedActionEdits(
  object: AnimationTracksObject,
  original: readonly ActionEditorChannel[],
  commit: ActionEditorCommit,
) {
  const edits: SharedUiEdit[] = []
  const scope = {strip: commit.stripId, scope: commit.scope}
  const removed: SharedUiEdit[] = []
  for (const channel of commit.channels) {
    const name = channelId(channel)
    const before = original.find((c) => channelId(c) === name)
    const keys = new Map<string, ActionEditorKey>(
      before?.keys.map((k) => [k.id, k] as const),
    )
    const next = new Set(channel.keys.map((k) => k.id))
    // When no original key survives, first seed the channel with a new
    // key. A same-time replacement must be one operation so the action
    // never passes through an empty channel.
    const seed =
      before && !before.keys.some((key) => next.has(key.id))
        ? channel.keys[0]
        : undefined
    const replaces =
      seed && before?.keys.find((key) => sameKeyTime(key.timeMs, seed.timeMs))
    const insertAt = edits.length
    const occupied = new Map<string, number>()
    for (const key of keys.values()) {
      if (key === replaces) continue
      if (!next.has(key.id))
        edits.push({
          object,
          operation: 'action_delete',
          args: [name, key.timeMs / 1000],
          options: scope,
        })
      else occupied.set(key.id, key.timeMs)
    }
    const moves = channel.keys.filter(
      (k) => keys.has(k.id) && keys.get(k.id)!.timeMs !== k.timeMs,
    )
    while (moves.length) {
      const i = moves.findIndex(
        (k) =>
          ![...occupied].some(
            ([id, t]) => id !== k.id && sameKeyTime(t, k.timeMs),
          ),
      )
      if (i < 0) throw new Error('Overlapping action keys')
      const [k] = moves.splice(i, 1)
      edits.push({
        object,
        operation: 'action_move',
        args: [name, occupied.get(k.id)! / 1000, k.timeMs / 1000],
        options: scope,
      })
      occupied.set(k.id, k.timeMs)
    }
    for (const key of channel.keys) {
      const prior = keys.get(key.id)
      const sameCurves = isEqual(prior?.componentCurves, key.componentCurves)
      if (
        prior &&
        sameCurves &&
        isEqual(prior.value, key.value) &&
        prior.interpolation === key.interpolation &&
        isEqual(prior.handles, key.handles)
      )
        continue
      const options: Record<string, unknown> = {...scope}
      if (!prior) options.keyId = key.id
      if (key === seed && replaces) options.replaces = replaces.id
      if (key.interpolation || prior?.interpolation)
        options.interpolation = key.interpolation ?? 'linear'
      if (key.handles) options.handles = key.handles
      if (!sameCurves)
        options.componentCurves = JSON.stringify(key.componentCurves ?? {})
      edits.splice(key === seed ? insertAt : edits.length, 0, {
        object,
        operation: 'action_key',
        args: [name, key.timeMs / 1000, ...values(key)],
        options,
      })
    }
  }
  for (const channel of original) {
    const name = channelId(channel)
    if (commit.channels.some((c) => channelId(c) === name)) continue
    for (const key of channel.keys)
      removed.push({
        object,
        operation: 'action_delete',
        args: [name, key.timeMs / 1000],
        options: scope,
      })
  }
  edits.push(...removed)
  if (!commit.channels.length || edits.length > maxTransactionEdits)
    throw new Error('Invalid action edit batch')
  return edits
}
