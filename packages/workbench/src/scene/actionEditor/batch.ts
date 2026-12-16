import {
  channelId,
  isActionEditorChannels,
  sameKeyTime,
  type ActionEditorChannel,
  type ActionEditorChannelRef,
  type ActionEditorKey,
  type ActionEditorKeyRef,
} from './keys'

export type SelectedKey = Readonly<{
  ref: ActionEditorKeyRef
  key: ActionEditorKey
}>

type ReadChannel = (
  target: ActionEditorChannelRef,
) => ActionEditorChannel | undefined

// Key ids are unique within a channel only. Keep the selection in click order
// so that the last element can serve as the active key, including after paste.
export function selectionId(ref: ActionEditorKeyRef) {
  return JSON.stringify([channelId(ref), ref.keyId])
}

export function resolveSelection(
  refs: readonly ActionEditorKeyRef[],
  getChannel: ReadChannel,
): SelectedKey[] | undefined {
  const channels = new Map<string, Map<string, ActionEditorKey>>()
  const keys = new Map<string, SelectedKey>()
  for (const ref of refs) {
    const id = channelId(ref)
    let index = channels.get(id)
    if (!index) {
      const channel = getChannel(ref)
      if (!channel) return
      index = new Map(channel.keys.map((key) => [key.id, key]))
      channels.set(id, index)
    }
    const key = index.get(ref.keyId)
    if (!key) return
    const token = selectionId(ref)
    keys.delete(token)
    keys.set(token, {ref, key})
  }
  return [...keys.values()]
}

export function canRemoveSelection(
  selection: readonly SelectedKey[],
  getChannel: ReadChannel,
  seeded: boolean,
) {
  const counts = new Map<string, number>()
  for (const {ref} of selection) {
    if (ref.kind === 'bone' && !seeded) continue
    const id = channelId(ref)
    const count = (counts.get(id) ?? 0) + 1
    if (count >= (getChannel(ref)?.keys.length ?? 0)) return false
    counts.set(id, count)
  }
  return selection.length > 0
}

type Edit =
  | {kind: 'delete'}
  | {kind: 'move'; time: (timeMs: number) => number}
  | {kind: 'insert'; time: (timeMs: number) => number; newId: () => string}

// Build each affected channel once, including lazily seeded source bones.
// Resolve collisions only after removing ALL moved keys, so the selection
// can move through its own old times. No intermediate edit is published.
export function editSelection(
  channels: readonly ActionEditorChannel[],
  getChannel: ReadChannel,
  selection: readonly SelectedKey[],
  durationMs: number,
  edit: Edit,
) {
  if (!selection.length) return
  const groups = new Map<
    string,
    {
      target: ActionEditorChannelRef
      remove: Set<string>
      add: ActionEditorKey[]
    }
  >()
  const selectedKeys: ActionEditorKeyRef[] = []
  let localTimeMs: number | undefined
  let changed = edit.kind !== 'move'
  for (const {ref, key} of selection) {
    const id = channelId(ref)
    let group = groups.get(id)
    if (!group) {
      const target =
        ref.kind === 'bone'
          ? ({kind: ref.kind, boneName: ref.boneName} as const)
          : {kind: ref.kind}
      group = {target, remove: new Set(), add: []}
      groups.set(id, group)
    }
    if (edit.kind !== 'insert') group.remove.add(key.id)
    if (edit.kind === 'delete') continue
    const time = edit.time(key.timeMs)
    const timeMs = sameKeyTime(time, 0)
      ? 0
      : sameKeyTime(time, durationMs)
        ? durationMs
        : time
    const keyId = edit.kind === 'insert' ? edit.newId() : key.id
    changed ||= !sameKeyTime(timeMs, key.timeMs)
    group.add.push({...key, id: keyId, timeMs})
    selectedKeys.push({...ref, keyId})
    localTimeMs = timeMs
  }
  if (!changed) return {channels, selectedKeys, localTimeMs}
  const result = new Map(
    channels.map((channel) => [channelId(channel), channel]),
  )
  for (const [id, {target, remove, add}] of groups) {
    const channel = getChannel(target)
    const keys = [
      ...(channel?.keys ?? []).filter((key) => !remove.has(key.id)),
      ...add,
    ]
    if (!keys.length) {
      result.delete(id)
      continue
    }
    keys.sort((a, b) => a.timeMs - b.timeMs)
    const updated = [{...(channel ?? target), keys}]
    if (!isActionEditorChannels(updated, durationMs)) return
    result.set(id, updated[0]!)
  }
  return {channels: [...result.values()], selectedKeys, localTimeMs}
}
