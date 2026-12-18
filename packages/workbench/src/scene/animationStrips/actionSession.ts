import {sharedActionEdits} from './sharedAction'
import type {SharedUiEditing} from '../collaboration/sharedUiEditing'
import {onChange, privateAPI, val} from '@dreamerbird/core'
import {translate} from '@dreamerbird/workbench/i18n'
import type {AnimationClip} from 'three'
import type {
  ActionEditorChannel,
  ActionEditorValues,
} from '../actionEditor/keys'
import {
  createActionEditorSession,
  type ActionEditorCommit,
  type ActionEditorSession,
} from '../actionEditor/session'
import {
  readBoneTransform,
  readRootTransform,
  sourceBoneKeyTimes,
  type RootTransformProps,
} from './actionSampling'
import {composePose} from './composer'
import {
  editableActionFor,
  findAnimationStrip,
  objectChannelsFor,
  parseAnimationTracks,
  sourceTimeAt,
} from './model'
import type {createStripSampler} from './sampler'
import {commitAnimationAction, type AnimationTracksObject} from './storage'

type ActionClip = {clip: AnimationClip; name: string}
type Sampler = ReturnType<typeof createStripSampler>
type ActionStrip = NonNullable<ReturnType<typeof readActionStrip>>
type ActionSessionSource = {
  sampler: Sampler
  load: (assetId: string) => Promise<AnimationClip>
  getClip: (assetId: string) => ActionClip | undefined
  isEditing: (stripId: string, sharedActionId: string | undefined) => boolean
}

export class ActionSessionResourceError extends Error {
  constructor(readonly assetId: string) {
    super(`Animation asset unavailable: ${assetId}`)
    this.name = 'ActionSessionResourceError'
  }
}

export class ActionSessionConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ActionSessionConflictError'
  }
}

const sources = new WeakMap<AnimationTracksObject, ActionSessionSource>()

export function registeredClip(object: AnimationTracksObject, id: string) {
  return sources.get(object)?.getClip(id)?.clip
}

export function registerActionSessionSource(
  object: AnimationTracksObject,
  source: ActionSessionSource,
): () => void {
  sources.set(object, source)
  return () => {
    if (sources.get(object) === source) sources.delete(object)
  }
}

export function readActionStrip(
  object: AnimationTracksObject,
  stripId: string,
) {
  const state = parseAnimationTracks(val(object.props.animationTracks))
  if (state.kind !== 'tracks') return
  const found = findAnimationStrip(state.document, stripId)
  if (found?.strip.transformKeys) return
  return found && {...found, document: state.document}
}

function actionReferences({document, strip}: ActionStrip) {
  if (!strip.actionId) return []
  return document.tracks.flatMap(({kind, strips}) =>
    strips
      .filter((candidate) => candidate.actionId === strip.actionId)
      .map((candidate) => ({kind: kind ?? 'bone', strip: candidate})),
  )
}

function canShareAction(
  {strip, track}: ActionStrip,
  references: ReturnType<typeof actionReferences>,
  channels: readonly ActionEditorChannel[],
): boolean {
  const kind = track.kind ?? 'bone'
  return references.every(({kind: referenceKind, strip: reference}) => {
    if (reference.id === strip.id) return true
    if (referenceKind !== kind) return false
    if (kind === 'bone') return reference.assetId === strip.assetId
    const supported = objectChannelsFor(reference)
    const durationMs = reference.sourceDurationMs ?? reference.sourceOutMs
    return channels.every(
      ({kind, keys}) =>
        kind !== 'bone' &&
        supported.includes(kind) &&
        keys.every(({timeMs}) => timeMs <= durationMs),
    )
  })
}

export async function prepareActionSession(
  object: AnimationTracksObject,
  stripId: string,
): Promise<() => ActionEditorSession> {
  const original = readActionStrip(object, stripId)
  if (!original) throw new ActionSessionConflictError('找不到动画片段')
  const assetId = original.strip.assetId
  const registered = sources.get(object)
  let loaded: AnimationClip | undefined
  if (original.track.kind !== 'object') {
    if (!registered) throw new ActionSessionResourceError(assetId)
    try {
      loaded = await registered.load(assetId)
    } catch {
      throw new ActionSessionResourceError(assetId)
    }
  }
  return () => {
    const latest = readActionStrip(object, stripId)
    if (
      !latest ||
      (latest.track.kind ?? 'bone') !== (original.track.kind ?? 'bone') ||
      latest.strip.assetId !== assetId
    ) {
      throw new ActionSessionConflictError('加载期间动画片段已变化')
    }
    const getSkeletalSource = () => {
      if (!registered || sources.get(object) !== registered)
        throw new ActionSessionResourceError(assetId)
      const resource = registered.getClip(assetId)
      if (!resource || resource.clip !== loaded)
        throw new ActionSessionResourceError(assetId)
      return {...resource, sampler: registered.sampler}
    }
    const skeletalSource = loaded && getSkeletalSource()
    return createStripActionSession({
      object,
      found: latest,
      skeletalSource,
      canApply: ({scope}) => {
        const sharedActionId =
          scope === 'all' ? latest.strip.actionId : undefined
        if (sources.get(object)?.isEditing(stripId, sharedActionId))
          throw new ActionSessionConflictError(
            '该片段正在动作编辑器中打开，请先退出编辑',
          )
        if (skeletalSource) getSkeletalSource()
        return true
      },
      onClose: undefined,
    })
  }
}

export function createStripActionSession({
  object,
  found,
  skeletalSource,
  live,
  shared,
  canApply,
  onClose,
}: {
  object: AnimationTracksObject
  found: ActionStrip
  skeletalSource: (ActionClip & {sampler: Sampler}) | undefined
  shared?: {editor: SharedUiEditing; base: number}
  live?: {history: (direction: 'undo' | 'redo') => void}
  canApply: (commit: ActionEditorCommit) => boolean
  onClose: (() => void) | undefined
}): ActionEditorSession {
  const {document, strip, track} = found
  const sequence = object.sheet.sequence
  const fps = privateAPI(sequence).subUnitsPerUnit
  const current = editableActionFor(document, strip)
  const clip = skeletalSource?.clip
  const durationMs = clip
    ? clip.duration * 1000
    : strip.sourceDurationMs ?? strip.sourceOutMs
  const values = object.value as typeof object.value & RootTransformProps
  const root = readRootTransform(values)
  const onFrameGrid = (timeMs: number) => {
    const frameMs = (Math.round((timeMs * fps) / 1000) * 1000) / fps
    return Math.abs(frameMs - timeMs) < 0.001
      ? Math.min(durationMs, frameMs)
      : timeMs
  }
  const sample = (localTimeMs: number): ActionEditorValues => {
    if (!skeletalSource) return {object: root, bones: {}}
    const {sampler, clip} = skeletalSource
    const sampled = composePose(sampler.bindPose, [
      {pose: sampler.sample(clip, localTimeMs / 1000), weight: 1},
    ])
    return {
      object: {},
      bones: Object.fromEntries(
        [...sampled].map(([name, transform]) => [
          name,
          readBoneTransform(transform),
        ]),
      ),
    }
  }
  let originalStrip = JSON.stringify(strip)
  let originalAction = JSON.stringify(current)
  const references = actionReferences(found)
  function read() {
    const latest = readActionStrip(object, strip.id)
    // A fork or history traversal can change the action binding. Timing,
    // asset or track changes require reopening with a new sample source.
    if (
      !latest ||
      latest.track.id !== track.id ||
      (latest.track.kind ?? 'bone') !== (track.kind ?? 'bone') ||
      JSON.stringify({...latest.strip, actionId: undefined}) !==
        JSON.stringify({...strip, actionId: undefined})
    )
      return
    const action = editableActionFor(latest.document, latest.strip)
    originalStrip = JSON.stringify(latest.strip)
    originalAction = JSON.stringify(action)
    const refs = actionReferences(latest)
    const channels = action?.channels ?? []
    return {
      channels,
      referenceCount: refs.length || 1,
      canApplyToAll: canShareAction(latest, refs, channels),
    }
  }
  const session = createActionEditorSession({
    live: live && {...live, read},
    projectId: object.address?.projectId,
    strip,
    durationMs,
    sceneTimeMs: sequence.position * 1000,
    sourceTimeAt: (timeMs) => {
      const source = sourceTimeAt(strip, timeMs)
      return source == null ? source : onFrameGrid(source)
    },
    channels: current?.channels ?? [],
    objectChannels: track.kind === 'object' ? objectChannelsFor(strip) : [],
    boneNames: skeletalSource
      ? [...skeletalSource.sampler.bindPose.keys()]
      : [],
    sample,
    seedBoneKeys: clip
      ? (boneName) =>
          sourceBoneKeyTimes(clip, boneName)
            .filter((timeMs) => timeMs <= durationMs)
            .map((timeMs) => ({
              timeMs: onFrameGrid(timeMs),
              value: sample(timeMs).bones[boneName]!,
            }))
      : undefined,
    name: skeletalSource
      ? skeletalSource.name || skeletalSource.clip.name
      : translate('pg.strips.objectAction'),
    framesPerSecond: fps,
    sourcePoseKeyTimes: clip?.tracks.flatMap((track) =>
      Array.from(track.times, (seconds) => onFrameGrid(seconds * 1000)),
    ),
    referenceCount: references.length || 1,
    canApplyToAll: canShareAction(found, references, current?.channels ?? []),
    onApply: (commit) => {
      if (!canApply(commit)) throw new ActionSessionConflictError('编辑已过期')
      const latest = readActionStrip(object, strip.id)
      if (
        !latest ||
        latest.track.id !== track.id ||
        (latest.track.kind ?? 'bone') !== (track.kind ?? 'bone') ||
        JSON.stringify(latest.strip) !== originalStrip ||
        JSON.stringify(editableActionFor(latest.document, latest.strip)) !==
          originalAction
      ) {
        throw new ActionSessionConflictError('编辑期间动画片段或动作已变化')
      }
      if (
        commit.scope === 'all' &&
        !canShareAction(latest, actionReferences(latest), commit.channels)
      ) {
        throw new ActionSessionConflictError(
          '共享片段不支持本次编辑的通道或关键帧时间',
        )
      }
      if (shared) {
        const {editor, base} = shared
        if (
          !current ||
          !editor.ready() ||
          editor.revision() !== base ||
          (references.length > 1 && commit.scope !== 'all')
        )
          throw new ActionSessionConflictError('编辑已过期或动作被多个片段引用')
        const edits = sharedActionEdits(object, current.channels, commit)
        if (!edits.every((edit) => editor.accepts(edit.operation)))
          throw new ActionSessionConflictError('无权提交动作编辑')
        if (edits.length) return editor.submit(edits, base)
        return
      }
      commitAnimationAction(object, latest.strip, commit, durationMs)
    },
    onClose: () => {
      unsubscribe?.()
      onClose?.()
    },
  })
  const unsubscribe =
    live && onChange(object.props.animationTracks, session.syncDocument)
  return session
}
