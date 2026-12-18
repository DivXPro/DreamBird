import {
  canRemoveSelection,
  editSelection,
  resolveSelection,
  selectionId,
  type SelectedKey,
} from './batch'
import {refineChannel, type Refinement} from './refine'
import {editGraphChannel, type GraphEdit} from './graph'
import type {ActionEditorComponent, ActionEditorComponentCurve} from './keys'
import type {ProjectId} from '@dreamerbird/core'
import {
  channelId,
  copyBone,
  copyChannel,
  copyQuaternion,
  copyXYZ,
  isActionEditorChannels,
  isBoneTransform,
  isQuaternion,
  isXYZ,
  sameKeyTime,
  sampleActionEditorChannels,
  type ActionEditorBoneTransform,
  type ActionEditorChannel,
  type ActionEditorChannelRef,
  type ActionEditorHandles,
  type ActionEditorInterpolation,
  validActionCurve,
  type ActionEditorKey,
  type ActionEditorKeyRef,
  type ActionEditorObjectChannel,
  type ActionEditorQuaternion,
  type ActionEditorValues,
  type ActionEditorXYZ,
} from './keys'

export {isActionEditorChannels, sampleActionEditorChannels}
export type {ActionEditorChannel}

export type ActionEditorStrip = Readonly<{
  id: string
  startMs: number
  sourceInMs: number
  sourceOutMs: number
  repeat?: number
}>

export type ActionEditorEntry = Readonly<{
  localTimeMs: number
  sceneTimeMs: number
  iteration: number
  repeat: number
  phase: 'before' | 'inside' | 'after'
}>

export type ActionEditorScope = 'strip' | 'all'
export type ActionEditorCloseReason = 'applied' | 'cancelled'
export type ActionEditorCommit = Readonly<{
  stripId: string
  channels: readonly ActionEditorChannel[]
  scope: ActionEditorScope
}>

export type ActionEditorOptions = {
  projectId?: ProjectId
  strip: ActionEditorStrip
  durationMs: number
  sceneTimeMs: number
  sourceTimeAt?: (sceneTimeMs: number) => number | null | undefined
  channels: readonly ActionEditorChannel[]
  objectChannels?: readonly ActionEditorObjectChannel[]
  boneNames?: readonly string[]
  sample: (localTimeMs: number) => ActionEditorValues
  seedBoneKeys?: (
    boneName: string,
  ) => readonly Omit<ActionEditorKey<ActionEditorBoneTransform>, 'id'>[]
  name?: string
  framesPerSecond?: number
  sourcePoseKeyTimes?: readonly number[]
  referenceCount?: number
  canApplyToAll?: boolean
  // Docked editors commit every completed channel change. Programmatic
  // sessions keep staging changes until apply() for atomic multi-edit commands.
  live?: {
    history: (direction: 'undo' | 'redo') => void
    read?: () =>
      | {
          channels: readonly ActionEditorChannel[]
          referenceCount: number
          canApplyToAll: boolean
        }
      | undefined
  }
  // Staged shared sessions return the authority acknowledgement. Synchronous
  // callers may still return incidental values (for example Array.push).
  onApply: (commit: ActionEditorCommit) => unknown
  onClose?: (reason: ActionEditorCloseReason) => void
}

export type ActionEditorSnapshot = Readonly<{
  status: 'open' | ActionEditorCloseReason
  scope: ActionEditorScope
  submitting?: boolean
  commitFailed: boolean
  entry: ActionEditorEntry
  localTimeMs: number
  channels: readonly ActionEditorChannel[]
  selectedKey: ActionEditorKeyRef | null
  selectedKeys: readonly ActionEditorKeyRef[]
  graphMode: boolean
  snapToFrame: boolean
  canPaste: boolean
  selectedBone: string | null
  values: ActionEditorValues
  preview: ActionEditorValues
  canUndo: boolean
  canRedo: boolean
  isDirty: boolean
  discardedPreview: boolean
}>

/**
 * GLB animation accessors are float32, so a clip authored as exactly 32/30 s
 * can load a few microseconds shorter than the strip's persisted sourceOut.
 * Keep the editor boundary inclusive within this practical millisecond margin.
 */
const TIMING_EPSILON_MS = 0.01

export function mapActionEditorTime(
  strip: Omit<ActionEditorStrip, 'id'>,
  sceneTimeMs: number,
): ActionEditorEntry {
  const {startMs, sourceInMs, sourceOutMs, repeat = 1} = strip
  const lengthMs = sourceOutMs - sourceInMs
  if (sceneTimeMs < startMs) {
    return {
      sceneTimeMs,
      localTimeMs: sourceInMs,
      iteration: 1,
      repeat,
      phase: 'before',
    }
  }
  if (sceneTimeMs >= startMs + lengthMs * repeat) {
    return {
      sceneTimeMs,
      localTimeMs: sourceOutMs,
      iteration: repeat,
      repeat,
      phase: 'after',
    }
  }
  let cycle = Math.floor((sceneTimeMs - startMs) / lengthMs)
  if (sceneTimeMs >= startMs + (cycle + 1) * lengthMs) cycle += 1
  else if (sceneTimeMs < startMs + cycle * lengthMs) cycle -= 1
  return {
    sceneTimeMs,
    localTimeMs: sourceInMs + (sceneTimeMs - (startMs + cycle * lengthMs)),
    iteration: cycle + 1,
    repeat,
    phase: 'inside',
  }
}

const emptyValues: ActionEditorValues = {object: {}, bones: {}}

function mergeValues(base: ActionEditorValues, overlay: ActionEditorValues) {
  return {
    object: {...base.object, ...overlay.object},
    bones: {...base.bones, ...overlay.bones},
  }
}

export function hasActionEditorPreview(preview: ActionEditorValues): boolean {
  return (
    Object.keys(preview.object).length > 0 ||
    Object.keys(preview.bones).length > 0
  )
}

function withoutPreview(
  values: ActionEditorValues,
  target: ActionEditorChannelRef,
) {
  const object = {...values.object}
  const bones = {...values.bones}
  if (target.kind === 'bone') delete bones[target.boneName]
  else delete object[target.kind]
  return {object, bones}
}

type KeyEdit = Pick<
  Partial<ActionEditorKey>,
  'id' | 'timeMs' | 'interpolation' | 'handles' | 'componentCurves'
>

function changeKeys<Value>(
  keys: readonly ActionEditorKey<Value>[],
  keyId: string,
  edit?: KeyEdit,
): ActionEditorKey<Value>[] {
  const remaining = keys.filter((key) => key.id !== keyId)
  if (edit) {
    const key = keys.find((item) => item.id === keyId)
    if (key) {
      if (edit.id && edit.id !== keyId) remaining.push(key)
      remaining.push({...key, ...edit})
    }
    remaining.sort((left, right) => left.timeMs - right.timeMs)
  }
  return remaining
}

function editKey(
  channel: ActionEditorChannel,
  keyId: string,
  edit?: KeyEdit,
): ActionEditorChannel {
  switch (channel.kind) {
    case 'bone':
      return {...channel, keys: changeKeys(channel.keys, keyId, edit)}
    case 'quaternion':
      return {...channel, keys: changeKeys(channel.keys, keyId, edit)}
    default:
      return {...channel, keys: changeKeys(channel.keys, keyId, edit)}
  }
}

function keyId() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `key-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  )
}

function recordValue<Value>(
  keys: readonly ActionEditorKey<Value>[],
  timeMs: number,
  value: Value,
): {keys: readonly ActionEditorKey<Value>[]; id: string} {
  const existing = keys.find((key) => sameKeyTime(key.timeMs, timeMs))
  if (existing && JSON.stringify(existing.value) === JSON.stringify(value))
    return {keys, id: existing.id}
  const id = existing?.id ?? keyId()
  return {
    keys: [
      ...keys.filter((key) => key !== existing),
      {...existing, id, timeMs: existing?.timeMs ?? timeMs, value},
    ].sort((left, right) => left.timeMs - right.timeMs),
    id,
  }
}

export type ActionEditorSession = ReturnType<typeof createActionEditorSession>

export function createActionEditorSession(options: ActionEditorOptions) {
  const {
    strip,
    durationMs,
    sceneTimeMs,
    sourceTimeAt,
    sample,
    seedBoneKeys,
    onApply,
    onClose,
    framesPerSecond,
    live,
  } = options
  const {sourceInMs, sourceOutMs, startMs, repeat = 1} = strip
  if (
    !Number.isFinite(durationMs) ||
    !Number.isFinite(sceneTimeMs) ||
    !Number.isFinite(startMs) ||
    startMs < 0 ||
    !(
      sourceInMs >= 0 &&
      sourceInMs < sourceOutMs &&
      sourceOutMs <= durationMs + TIMING_EPSILON_MS
    ) ||
    !Number.isSafeInteger(repeat) ||
    repeat < 1 ||
    !Number.isFinite(startMs + (sourceOutMs - sourceInMs) * repeat)
  ) {
    throw new RangeError('Invalid action editor timing')
  }
  const timing = mapActionEditorTime(strip, sceneTimeMs)
  const mappedTime =
    timing.phase === 'inside' ? sourceTimeAt?.(sceneTimeMs) : undefined
  const entry = {
    ...timing,
    localTimeMs:
      mappedTime != null && Number.isFinite(mappedTime)
        ? Math.max(sourceInMs, Math.min(sourceOutMs, mappedTime))
        : timing.localTimeMs,
  }
  const initialChannels = options.channels.map(copyChannel)
  const initialChannelData = JSON.stringify(initialChannels)
  const objectChannels = [
    ...new Set(
      options.objectChannels ??
        initialChannels.flatMap((channel) =>
          channel.kind === 'bone' ? [] : [channel.kind],
        ),
    ),
  ]
  let base = sample(entry.localTimeMs)
  let sampled = mergeValues(
    base,
    sampleActionEditorChannels(initialChannels, entry.localTimeMs),
  )
  let referenceCount = options.referenceCount ?? 1
  let allReferencesAvailable =
    referenceCount > 1 && (options.canApplyToAll ?? true)
  let applying = false
  let snapshot: ActionEditorSnapshot = {
    status: 'open',
    scope: 'strip',
    commitFailed: false,
    entry,
    localTimeMs: entry.localTimeMs,
    channels: initialChannels,
    selectedKey: null,
    selectedKeys: [],
    graphMode: false,
    snapToFrame: !!framesPerSecond,
    canPaste: false,
    selectedBone: null,
    values: sampled,
    preview: emptyValues,
    canUndo: false,
    canRedo: false,
    isDirty: false,
    discardedPreview: false,
  }
  const listeners = new Set<() => void>()
  const isOpen = () =>
    snapshot.status === 'open' && !applying && !snapshot.submitting
  const validTime = (timeMs: number) =>
    Number.isFinite(timeMs) && timeMs >= 0 && timeMs <= durationMs
  const findChannel = (target: ActionEditorChannelRef) =>
    snapshot.channels.find(
      (channel) => channelId(channel) === channelId(target),
    )
  const sourceBones = new Map<string, ActionEditorChannel>()

  function getChannel(
    target: ActionEditorChannelRef,
  ): ActionEditorChannel | undefined {
    const edited = findChannel(target)
    if (edited || target.kind !== 'bone' || !seedBoneKeys) return edited
    const cached = sourceBones.get(target.boneName)
    if (cached) return cached
    const keys: ActionEditorKey<ActionEditorBoneTransform>[] = []
    const seeds = seedBoneKeys(target.boneName)
      .filter((key) => validTime(key.timeMs) && isBoneTransform(key.value))
      .sort((left, right) => left.timeMs - right.timeMs)
    for (const seed of seeds) {
      const previous = keys[keys.length - 1]
      if (!previous || !sameKeyTime(previous.timeMs, seed.timeMs)) {
        keys.push({
          id: keyId(),
          timeMs: seed.timeMs,
          value: copyBone(seed.value),
        })
      }
    }
    const channel = {kind: target.kind, boneName: target.boneName, keys}
    sourceBones.set(target.boneName, channel)
    return channel
  }

  // Retain immutable channel references, never per-frame samples or temporary poses.
  type HistoryEntry = Pick<
    ActionEditorSnapshot,
    'channels' | 'localTimeMs' | 'selectedKeys' | 'selectedBone'
  >
  const past: HistoryEntry[] = []
  const future: HistoryEntry[] = []
  function checkpoint(): HistoryEntry {
    const {channels, localTimeMs, selectedKeys, selectedBone} = snapshot
    return {channels, localTimeMs, selectedKeys, selectedBone}
  }
  function restore(from: HistoryEntry[], to: HistoryEntry[], distance = 1) {
    if (!isOpen() || from.length < distance) return false
    to.push(checkpoint())
    for (let i = 1; i < distance; i++) to.push(from.pop()!)
    const entry = from.pop()!
    publish(
      {
        ...entry,
        preview: emptyValues,
        discardedPreview: hasActionEditorPreview(snapshot.preview),
      },
      false,
    )
    return true
  }

  function updateReferences(document: {
    referenceCount: number
    canApplyToAll: boolean
  }) {
    referenceCount = document.referenceCount
    allReferencesAvailable = referenceCount > 1 && document.canApplyToAll
  }

  // Project history is authoritative, including undo from outside the panel.
  // Local checkpoints only restore the corresponding selection and playhead.
  function syncDocument(direction?: 'undo' | 'redo') {
    if (!isOpen() || !live?.read) return
    const document = live.read()
    if (!document) {
      exit()
      return
    }
    const count = referenceCount
    const shared = allReferencesAvailable
    updateReferences(document)
    const data = JSON.stringify(document.channels)
    if (data === JSON.stringify(snapshot.channels)) {
      if (count !== referenceCount || shared !== allReferencesAvailable)
        publish({}, false)
      return
    }
    // Multiple global history steps may arrive together on a single tick.
    // When both directions have the same data, prefer the requested step.
    const stacks = direction === 'redo' ? [future, past] : [past, future]
    for (
      let distance = 1;
      distance <= Math.max(past.length, future.length);
      distance++
    ) {
      for (const from of stacks) {
        const entry = from[from.length - distance]
        if (!entry || JSON.stringify(entry.channels) !== data) continue
        const to = from === past ? future : past
        restore(from, to, distance)
        return
      }
    }
    past.length = future.length = 0
    publish(
      {
        channels: document.channels.map(copyChannel),
        selectedKeys: [],
        preview: emptyValues,
        discardedPreview: hasActionEditorPreview(snapshot.preview),
      },
      false,
    )
  }

  function history(direction: 'undo' | 'redo') {
    if (!isOpen()) return false
    const [from, to] = direction === 'undo' ? [past, future] : [future, past]
    if (!from.length) return false
    if (!live) return restore(from, to)
    live.history(direction)
    if (!live.read) return restore(from, to)
    syncDocument(direction)
    return true
  }

  function publish(
    patch: Partial<ActionEditorSnapshot>,
    record = true,
  ): boolean {
    const selectedKeys =
      patch.selectedKeys ??
      (patch.selectedKey === undefined
        ? snapshot.selectedKeys
        : patch.selectedKey
          ? [patch.selectedKey]
          : [])
    const selectedKey = selectedKeys[selectedKeys.length - 1] ?? null
    const next = {...snapshot, ...patch, selectedKey, selectedKeys}
    const channelsChanged = next.channels !== snapshot.channels
    if (record && channelsChanged && next.status === 'open' && live) {
      applying = true
      try {
        onApply({
          stripId: strip.id,
          channels: next.channels,
          scope: snapshot.scope,
        })
        const document = live.read?.()
        if (document) updateReferences(document)
      } catch {
        publish({commitFailed: true}, false)
        return false
      } finally {
        applying = false
      }
    }
    if (!allReferencesAvailable) next.scope = 'strip'
    if (channelsChanged) next.commitFailed = false
    if (next.localTimeMs !== snapshot.localTimeMs)
      base = sample(next.localTimeMs)
    if (
      next.localTimeMs !== snapshot.localTimeMs ||
      next.channels !== snapshot.channels
    )
      sampled = mergeValues(
        base,
        sampleActionEditorChannels(next.channels, next.localTimeMs),
      )
    if (record && channelsChanged && next.status === 'open') {
      past.push(checkpoint())
      if (past.length > 100) past.shift()
      future.length = 0
    }
    if (next.status !== 'open') past.length = future.length = 0
    snapshot = {
      ...next,
      canUndo: past.length > 0,
      canRedo: future.length > 0,
      values: mergeValues(sampled, next.preview),
      isDirty:
        !live &&
        (channelsChanged
          ? JSON.stringify(next.channels) !== initialChannelData
          : snapshot.isDirty),
    }
    listeners.forEach((listener) => listener())
    return true
  }

  function scrub(
    timeMs: number,
    selectedKey: ActionEditorKeyRef | null,
    selectedKeys?: readonly ActionEditorKeyRef[],
  ) {
    const moved = timeMs !== snapshot.localTimeMs
    const hadKeyPreview =
      selectedKey?.kind === 'bone'
        ? Object.prototype.hasOwnProperty.call(
            snapshot.preview.bones,
            selectedKey.boneName,
          )
        : selectedKey && snapshot.preview.object[selectedKey.kind] !== undefined
    publish({
      localTimeMs: timeMs,
      selectedKey,
      selectedKeys,
      selectedBone:
        selectedKey?.kind === 'bone'
          ? selectedKey.boneName
          : snapshot.selectedBone,
      preview: moved
        ? emptyValues
        : hadKeyPreview && selectedKey
          ? withoutPreview(snapshot.preview, selectedKey)
          : snapshot.preview,
      discardedPreview: moved
        ? hasActionEditorPreview(snapshot.preview)
        : Boolean(hadKeyPreview || snapshot.discardedPreview),
    })
  }

  function replaceChannel(
    before: ActionEditorChannel | undefined,
    after: ActionEditorChannel,
  ) {
    if (!before) return [...snapshot.channels, after]
    if (!after.keys.length)
      return snapshot.channels.filter((channel) => channel !== before)
    return snapshot.channels.map((channel) =>
      channel === before ? after : channel,
    )
  }

  function setObjectPreview(
    kind: ActionEditorObjectChannel,
    value: ActionEditorXYZ | ActionEditorQuaternion,
  ): boolean {
    if (!isOpen() || !objectChannels.includes(kind)) return false
    const preview =
      kind === 'quaternion'
        ? isQuaternion(value) && copyQuaternion(value)
        : isXYZ(value) && copyXYZ(value)
    if (!preview) return false
    publish({
      preview: {
        ...snapshot.preview,
        object: {
          ...snapshot.preview.object,
          [kind]: preview,
        },
      },
      discardedPreview: false,
    })
    return true
  }

  function setBonePreview(
    boneName: string,
    value: ActionEditorBoneTransform,
  ): boolean {
    if (!isOpen() || !boneName || !isBoneTransform(value)) return false
    publish({
      preview: {
        ...snapshot.preview,
        bones: {...snapshot.preview.bones, [boneName]: copyBone(value)},
      },
      discardedPreview: false,
    })
    return true
  }

  function recordBonePose(bones: ActionEditorValues['bones']): number {
    if (!isOpen()) return 0
    const {values, localTimeMs, preview} = snapshot
    const channels = [...snapshot.channels]
    const pending = {...preview.bones}
    let count = 0
    for (const [boneName, value] of Object.entries(bones)) {
      if (!isBoneTransform(value)) continue
      const before = values.bones[boneName]
      if (before) {
        const {position, quaternion, scale} = value
        const translation = Math.hypot(
          position.x - before.position.x,
          position.y - before.position.y,
          position.z - before.position.z,
        )
        const resize = Math.hypot(
          scale.x - before.scale.x,
          scale.y - before.scale.y,
          scale.z - before.scale.z,
        )
        const rotation = Math.min(
          Math.hypot(
            quaternion.x - before.quaternion.x,
            quaternion.y - before.quaternion.y,
            quaternion.z - before.quaternion.z,
            quaternion.w - before.quaternion.w,
          ),
          Math.hypot(
            quaternion.x + before.quaternion.x,
            quaternion.y + before.quaternion.y,
            quaternion.z + before.quaternion.z,
            quaternion.w + before.quaternion.w,
          ),
        )
        if (Math.max(translation, rotation, resize) <= 0.00001) continue
      }

      const target = {kind: 'bone' as const, boneName}
      const channel = getChannel(target)
      const keys = channel?.kind === 'bone' ? channel.keys : []
      const recorded = recordValue(keys, localTimeMs, copyBone(value))
      const next = {...target, keys: recorded.keys}
      const index = channel ? channels.indexOf(channel) : -1
      if (index < 0) channels.push(next)
      else channels[index] = next
      delete pending[boneName]
      count++
    }
    if (count) {
      if (
        !publish({
          channels,
          preview: {...preview, bones: pending},
          discardedPreview: false,
        })
      )
        return 0
    }
    return count
  }

  function recordKey(target: ActionEditorChannelRef): boolean {
    if (!isOpen()) return false
    const channel = getChannel(target)
    const {values, localTimeMs} = snapshot
    let next: ActionEditorChannel
    let id: string
    if (target.kind === 'bone') {
      const value = Object.prototype.hasOwnProperty.call(
        values.bones,
        target.boneName,
      )
        ? values.bones[target.boneName]
        : undefined
      if (!value || !isBoneTransform(value)) return false
      const keys = channel?.kind === 'bone' ? channel.keys : []
      const recorded = recordValue(keys, localTimeMs, copyBone(value))
      next = {kind: target.kind, boneName: target.boneName, keys: recorded.keys}
      id = recorded.id
    } else if (
      target.kind === 'quaternion' &&
      objectChannels.includes(target.kind)
    ) {
      const value = values.object.quaternion
      if (!value || !isQuaternion(value)) return false
      const recorded = recordValue(
        channel?.kind === 'quaternion' ? channel.keys : [],
        localTimeMs,
        copyQuaternion(value),
      )
      next = {kind: target.kind, keys: recorded.keys}
      id = recorded.id
    } else if (
      target.kind !== 'quaternion' &&
      objectChannels.includes(target.kind)
    ) {
      const value = values.object[target.kind]
      if (!value || !isXYZ(value)) return false
      const keys =
        channel?.kind === 'position' || channel?.kind === 'scale'
          ? channel.keys
          : []
      const recorded = recordValue(keys, localTimeMs, copyXYZ(value))
      next = {kind: target.kind, keys: recorded.keys}
      id = recorded.id
    } else {
      return false
    }
    const selectedKey = {...target, keyId: id}
    return publish({
      channels:
        next.keys === channel?.keys
          ? snapshot.channels
          : replaceChannel(findChannel(target), next),
      selectedKey,
      selectedBone:
        target.kind === 'bone' ? target.boneName : snapshot.selectedBone,
      preview: withoutPreview(snapshot.preview, target),
      discardedPreview: false,
    })
  }

  function selectKeys(refs: readonly ActionEditorKeyRef[]): boolean {
    if (!isOpen()) return false
    const selection = resolveSelection(refs, getChannel)
    if (!selection) return false
    const selectedKeys = selection.map(({ref}) => ref)
    const active = selectedKeys[selectedKeys.length - 1]
    publish({
      selectedKeys,
      selectedBone:
        active?.kind === 'bone' ? active.boneName : snapshot.selectedBone,
    })
    return true
  }

  function selectKey(ref: ActionEditorKeyRef, toggle = false): boolean {
    const key = getChannel(ref)?.keys.find((item) => item.id === ref.keyId)
    if (!isOpen() || !key) return false
    if (toggle) {
      const rest = snapshot.selectedKeys.filter(
        (item) => selectionId(item) !== selectionId(ref),
      )
      if (rest.length !== snapshot.selectedKeys.length) return selectKeys(rest)
      scrub(key.timeMs, ref, [...rest, ref])
    } else scrub(key.timeMs, ref)
    return true
  }

  // The clipboard retains immutable key versions, independent of history.
  let clipboard: readonly SelectedKey[] = []
  function copyKeys() {
    if (!isOpen()) return false
    const selection = resolveSelection(snapshot.selectedKeys, getChannel)
    if (!selection?.length) return false
    clipboard = selection
    publish({canPaste: true})
    return true
  }

  function snapTime(timeMs: number) {
    if (!snapshot.snapToFrame || !framesPerSecond || !validTime(timeMs))
      return timeMs
    const frame = Math.round((timeMs * framesPerSecond) / 1000)
    const snapped = (frame * 1000) / framesPerSecond
    return Math.min(durationMs, snapped)
  }

  function setSnapToFrame(enabled: boolean) {
    if (!isOpen() || (enabled && !framesPerSecond)) return false
    publish({snapToFrame: enabled})
    return true
  }

  function canDeleteKeys() {
    if (!isOpen()) return false
    const selection = resolveSelection(snapshot.selectedKeys, getChannel)
    return (
      !!selection && canRemoveSelection(selection, getChannel, !!seedBoneKeys)
    )
  }

  function editKeys(
    edit: Parameters<typeof editSelection>[4],
    selection: readonly SelectedKey[],
  ) {
    const result = editSelection(
      snapshot.channels,
      getChannel,
      selection,
      durationMs,
      edit,
    )
    if (!result) return false
    if (result.channels === snapshot.channels) return true
    const {selectedKeys, channels} = result
    const active = selectedKeys[selectedKeys.length - 1]
    let preview = emptyValues
    if (edit.kind === 'delete') {
      preview = snapshot.preview
      const removed = new Set<string>()
      for (const {ref} of selection) {
        const id = channelId(ref)
        if (!removed.has(id)) preview = withoutPreview(preview, ref)
        removed.add(id)
      }
    }
    return publish({
      channels,
      selectedKeys,
      selectedBone:
        active?.kind === 'bone' ? active.boneName : snapshot.selectedBone,
      localTimeMs: result.localTimeMs ?? snapshot.localTimeMs,
      preview,
      discardedPreview:
        edit.kind === 'delete'
          ? snapshot.discardedPreview
          : hasActionEditorPreview(snapshot.preview),
    })
  }

  function deleteKeys() {
    if (!isOpen()) return false
    const selection = resolveSelection(snapshot.selectedKeys, getChannel)
    if (
      !selection ||
      !canRemoveSelection(selection, getChannel, !!seedBoneKeys)
    )
      return false
    return editKeys({kind: 'delete'}, selection)
  }

  function offsetKeys(deltaMs: number, duplicate: boolean) {
    if (!isOpen() || !Number.isFinite(deltaMs)) return false
    const selection = resolveSelection(snapshot.selectedKeys, getChannel)
    if (!selection?.length) return false
    const anchor = selection[selection.length - 1]!.key.timeMs
    const delta = snapTime(anchor + deltaMs) - anchor
    const time = (ms: number) => ms + delta
    return editKeys(
      duplicate ? {kind: 'insert', time, newId: keyId} : {kind: 'move', time},
      selection,
    )
  }

  function scaleKeys(factor: number, pivotMs = snapshot.localTimeMs) {
    if (
      !isOpen() ||
      !Number.isFinite(factor) ||
      factor <= 0 ||
      !validTime(pivotMs)
    )
      return false
    const selection = resolveSelection(snapshot.selectedKeys, getChannel)
    if (!selection?.length) return false
    return editKeys(
      {
        kind: 'move',
        time: (ms) => snapTime(pivotMs + (ms - pivotMs) * factor),
      },
      selection,
    )
  }

  function pasteKeys(timeMs = snapshot.localTimeMs) {
    if (!isOpen() || !clipboard.length || !validTime(timeMs)) return false
    const earliest = clipboard.reduce(
      (min, {key}) => Math.min(min, key.timeMs),
      Infinity,
    )
    const delta = snapTime(timeMs) - earliest
    return editKeys(
      {kind: 'insert', time: (ms) => ms + delta, newId: keyId},
      clipboard,
    )
  }

  function navigateKey(
    direction: -1 | 1,
    target?: ActionEditorChannelRef,
  ): boolean {
    if (!isOpen() || (direction !== -1 && direction !== 1)) return false
    const {localTimeMs, selectedBone} = snapshot
    const channels = target ? [getChannel(target)] : [...snapshot.channels]
    if (!target && selectedBone) {
      const channel = getChannel({kind: 'bone', boneName: selectedBone})
      if (channel && !channels.includes(channel)) channels.push(channel)
    }
    let nearest: ActionEditorKeyRef | undefined
    let distance = Infinity
    for (const channel of channels) {
      if (!channel) continue
      for (const key of channel.keys) {
        const delta = direction * (key.timeMs - localTimeMs)
        if (
          delta <= 0 ||
          delta >= distance ||
          sameKeyTime(key.timeMs, localTimeMs)
        )
          continue
        distance = delta
        nearest =
          channel.kind === 'bone'
            ? {kind: 'bone', boneName: channel.boneName, keyId: key.id}
            : {kind: channel.kind, keyId: key.id}
      }
    }
    return !!nearest && selectKey(nearest)
  }

  function applyGraphEdit(
    ref: ActionEditorKeyRef,
    component: ActionEditorComponent,
    edit: GraphEdit,
  ): boolean {
    if (!isOpen()) return false
    const before = getChannel(ref)
    if (!before) return false
    const after = editGraphChannel(
      before,
      ref.keyId,
      component,
      edit,
      durationMs,
    )
    if (!after) return false
    if (before === after) return true
    const moved =
      'value' in edit &&
      edit.timeMs !== undefined &&
      edit.timeMs !== snapshot.localTimeMs
    return publish({
      channels: replaceChannel(findChannel(ref), after),
      preview: moved ? emptyValues : withoutPreview(snapshot.preview, ref),
      ...(moved && {
        selectedKey: ref,
        localTimeMs: edit.timeMs,
        discardedPreview: hasActionEditorPreview(snapshot.preview),
      }),
    })
  }

  function setInterpolation(
    ref: ActionEditorKeyRef,
    interpolation: ActionEditorInterpolation,
    handles?: ActionEditorHandles,
  ): boolean {
    if (
      !isOpen() ||
      interpolation === undefined ||
      !validActionCurve(interpolation, handles)
    )
      return false
    const channel = getChannel(ref)
    const key = channel?.keys.find((item) => item.id === ref.keyId)
    if (!channel || !key) return false
    if (
      !key.componentCurves &&
      (key.interpolation ?? 'linear') === interpolation &&
      JSON.stringify(key.handles) === JSON.stringify(handles)
    )
      return true
    const next = editKey(channel, ref.keyId, {
      interpolation,
      handles: handles && [...handles],
      componentCurves: undefined,
    })
    return publish({channels: replaceChannel(findChannel(ref), next)})
  }

  function placeKey(
    ref: ActionEditorKeyRef,
    timeMs: number,
    duplicate: boolean,
  ): boolean {
    const channel = getChannel(ref)
    const key = channel?.keys.find((item) => item.id === ref.keyId)
    if (!isOpen() || !channel || !key || !validTime(timeMs)) return false
    if (
      channel.keys.some(
        (item) =>
          (duplicate || item !== key) && sameKeyTime(item.timeMs, timeMs),
      )
    )
      return false
    if (sameKeyTime(key.timeMs, timeMs)) return selectKey(ref)
    const id = duplicate ? keyId() : key.id
    return publish({
      channels: replaceChannel(
        findChannel(ref),
        editKey(channel, ref.keyId, {id, timeMs}),
      ),
      selectedKey: {...ref, keyId: id},
      selectedBone: ref.kind === 'bone' ? ref.boneName : snapshot.selectedBone,
      localTimeMs: timeMs,
      preview: emptyValues,
      discardedPreview: hasActionEditorPreview(snapshot.preview),
    })
  }

  function canDeleteKey(ref: ActionEditorKeyRef): boolean {
    const channel = getChannel(ref)
    return Boolean(
      channel?.keys.some((item) => item.id === ref.keyId) &&
        (channel.keys.length > 1 || (channel.kind === 'bone' && !seedBoneKeys)),
    )
  }

  function deleteKey(ref: ActionEditorKeyRef): boolean {
    const channel = getChannel(ref)
    if (!isOpen() || !channel || !canDeleteKey(ref)) return false
    return publish({
      channels: replaceChannel(findChannel(ref), editKey(channel, ref.keyId)),
      selectedKeys: snapshot.selectedKeys.filter(
        (key) => selectionId(key) !== selectionId(ref),
      ),
      preview: withoutPreview(snapshot.preview, ref),
    })
  }

  function refine(settings: Refinement, boneName?: string) {
    if (!isOpen() || hasActionEditorPreview(snapshot.preview))
      throw new Error('Finish pose editing before refining keys')
    const targets =
      boneName === undefined
        ? snapshot.channels
        : [getChannel({kind: 'bone', boneName})]
    if (!targets.length) throw new Error('No editable channels')
    const result = new Map(
      snapshot.channels.map((channel) => [channelId(channel), channel]),
    )
    let before = 0
    let after = 0
    let changedChannels = 0
    for (const channel of targets) {
      if (!channel?.keys.length)
        throw new Error('No keys on the requested channel')
      const next = refineChannel(
        channel,
        settings,
        sourceInMs,
        Math.min(durationMs, sourceOutMs),
        keyId,
      )
      before += channel.keys.length
      after += next.keys.length
      if (JSON.stringify(next.keys) === JSON.stringify(channel.keys)) continue
      result.set(channelId(channel), next)
      changedChannels++
    }
    if (
      changedChannels &&
      !publish({channels: [...result.values()], selectedKeys: []})
    )
      throw new Error('Could not apply refined keys')
    return {before, after, changedChannels}
  }

  function setScope(scope: ActionEditorScope) {
    if (!isOpen() || (scope === 'all' && !allReferencesAvailable)) return false
    return publish({scope, commitFailed: false})
  }

  function exit(): boolean {
    return live ? apply() : cancel()
  }

  function apply(scope: ActionEditorScope = 'strip'): boolean {
    if (!isOpen() || (scope === 'all' && !allReferencesAvailable)) return false
    applying = true
    try {
      if (snapshot.isDirty) {
        if (!isActionEditorChannels(snapshot.channels, durationMs))
          throw new Error('Invalid action editor channels')
        const result = onApply({
          stripId: strip.id,
          channels: snapshot.channels.map(copyChannel),
          scope,
        })
        if (
          result &&
          typeof result === 'object' &&
          'then' in result &&
          typeof result.then === 'function'
        ) {
          publish({submitting: true, commitFailed: false}, false)
          const failed = () =>
            publish({submitting: false, commitFailed: true}, false)
          void Promise.resolve(result).then((accepted) => {
            if (!accepted) return failed()
            publish(
              {submitting: false, status: 'applied', preview: emptyValues},
              false,
            )
            onClose?.('applied')
          }, failed)
          return true
        }
      }
    } finally {
      applying = false
    }
    publish({status: 'applied', preview: emptyValues})
    onClose?.('applied')
    return true
  }

  function cancel(): boolean {
    if (live) return exit()
    if (!isOpen()) return false
    publish({
      status: 'cancelled',
      channels: initialChannels,
      preview: emptyValues,
      selectedKey: null,
    })
    onClose?.('cancelled')
    return true
  }

  return {
    projectId: options.projectId,
    name: options.name,
    durationMs,
    framesPerSecond,
    sourcePoseKeyTimes: (options.sourcePoseKeyTimes ?? []).filter(validTime),
    live: !!live,
    get referenceCount() {
      return referenceCount
    },
    get canApplyToAll() {
      return allReferencesAvailable
    },
    setScope,
    refine,
    syncDocument: () => syncDocument(),
    exit,
    objectChannels,
    boneNames: [...new Set(options.boneNames ?? [])],
    sourceInMs,
    sourceOutMs,
    getChannel,
    canDeleteKey,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    seek(timeMs: number, keepSelection = false) {
      if (!isOpen() || !validTime(timeMs)) return false
      scrub(timeMs, null, keepSelection ? snapshot.selectedKeys : undefined)
      return true
    },
    selectBone(boneName: string | null) {
      if (!isOpen() || boneName === snapshot.selectedBone) return
      publish({
        selectedBone: boneName,
        selectedKey:
          snapshot.selectedKey?.kind === 'bone' ? null : snapshot.selectedKey,
      })
    },
    setObjectPreview,
    setBonePreview,
    resetPreview() {
      if (isOpen()) publish({preview: emptyValues, discardedPreview: false})
    },
    selectKey,
    selectKeys,
    copyKeys,
    pasteKeys,
    moveKeys: (deltaMs: number) => offsetKeys(deltaMs, false),
    duplicateKeys: (deltaMs: number) => offsetKeys(deltaMs, true),
    scaleKeys,
    deleteKeys,
    canDeleteKeys,
    snapTime,
    setGraphMode(graphMode: boolean) {
      if (isOpen()) publish({graphMode})
    },
    setSnapToFrame,
    navigateKey,
    setKeyComponent: (
      ref: ActionEditorKeyRef,
      component: ActionEditorComponent,
      value: number,
      timeMs?: number,
    ) => applyGraphEdit(ref, component, {value, timeMs}),
    setComponentCurve: (
      ref: ActionEditorKeyRef,
      component: ActionEditorComponent,
      curve?: ActionEditorComponentCurve,
    ) => applyGraphEdit(ref, component, {curve}),
    setInterpolation,
    duplicateKey: (ref: ActionEditorKeyRef, timeMs: number) =>
      placeKey(ref, timeMs, true),
    undo: () => history('undo'),
    redo: () => history('redo'),
    recordKey,
    recordBonePose,
    moveKey: (ref: ActionEditorKeyRef, timeMs: number) =>
      placeKey(ref, timeMs, false),
    deleteKey,
    apply,
    cancel,
  }
}
