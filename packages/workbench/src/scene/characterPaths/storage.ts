/**
 * 角色路径片段的持久化/编辑入口。片段存成 characterPathClips 的 JSON,
 * 跟着 Theatre 静态值走:一次修改一个事务,撤销/同步/另存都复用原生机制。
 */
import {getWorkbenchSync, val} from '@dreamerbird/core'
import type {IScrub, ISheet, ISheetObject} from '@dreamerbird/core'
import {getPathsRegistry} from '../pathRegistry'
import {
  createCharacterPathId,
  readScenePaths,
  type IdentifiedPath,
} from './index'
import {
  addCharacterPathClip as addClipToTimeline,
  CharacterPathClipRangeError,
  parseCharacterPathTimeline,
  removeCharacterPathClip as removeClipFromTimeline,
  serializeCharacterPathTimeline,
  updateCharacterPathClip as updateClipInTimeline,
} from './timeline'
import {type ProgressKey, progressRamp, validCurve} from './progress'
import type {CharacterPathClip, CharacterPathTimeline} from './timeline'

export type CharacterPathTrackObject = ISheetObject<{
  characterPathClips: string
  characterPathOrient: boolean
}>

export type CharacterPathClipInput = {
  pathKey: string
  startMs: number
  endMs: number
  progressCurve?: ProgressKey[]
  orient?: CharacterPathClip['orient']
}

let nextId = 0

function createClipId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${++nextId}`
}

function readTimeline(object: CharacterPathTrackObject): CharacterPathTimeline {
  const state = parseCharacterPathTimeline(val(object.props.characterPathClips))
  if (state.kind === 'invalid') {
    throw new Error('Character path track is unreadable')
  }
  return state.document
}

function timingWithinSequence(
  sheet: ISheet,
  startMs: number,
  endMs: number,
): void {
  const lengthMs = val(sheet.sequence.pointer.length) * 1000
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    startMs < 0 ||
    endMs <= startMs ||
    endMs > lengthMs
  ) {
    throw new CharacterPathClipRangeError()
  }
}

function pathForClip(
  sheet: ISheet,
  pathKey: string,
): {paths: IdentifiedPath[]; entry: IdentifiedPath; pathId: string} {
  const paths = readScenePaths(sheet)
  const path = paths.find((entry) => entry.pathKey === pathKey)
  if (!path) throw new Error('The selected path is missing')
  return {
    paths,
    entry: path,
    pathId: path.characterPathId || createCharacterPathId(pathKey),
  }
}

function save(
  object: CharacterPathTrackObject,
  timeline: CharacterPathTimeline,
  path?: ReturnType<typeof pathForClip>,
  preview?: IScrub,
): void {
  // Only a migrated clip (or a restored migrated curve) can span a seam.
  if (
    timeline.clips.some(
      (c) =>
        !validCurve(
          c.progressCurve,
          c.unwrapped || c.progressCurve === timeline.archivedCurve,
        ),
    )
  )
    throw new CharacterPathClipRangeError()
  const serialized = serializeCharacterPathTimeline(timeline)
  if (preview) {
    // Numeric edits never rebind paths or allocate a path ID.
    if (path) throw new CharacterPathClipRangeError()
    return preview.capture(({set}) =>
      set(object.props.characterPathClips, serialized),
    )
  }
  const studio = getWorkbenchSync()
  if (!studio) throw new Error('Workbench is unavailable')
  studio.transaction(({set}) => {
    if (path && !path.entry.characterPathId) {
      set(
        getPathsRegistry(object.sheet).props.list,
        JSON.stringify(
          path.paths.map((entry) =>
            entry === path.entry
              ? {...entry, characterPathId: path.pathId}
              : entry,
          ),
        ),
      )
    }
    set(object.props.characterPathClips, serialized)
  })
}

export function addCharacterPathClip(
  object: CharacterPathTrackObject,
  input: CharacterPathClipInput,
): CharacterPathClip {
  timingWithinSequence(object.sheet, input.startMs, input.endMs)
  const path = pathForClip(object.sheet, input.pathKey)
  const clip: CharacterPathClip = {
    id: createClipId(),
    pathId: path.pathId,
    pathKey: path.entry.pathKey,
    startMs: input.startMs,
    endMs: input.endMs,
    progressCurve: input.progressCurve ?? progressRamp(),
    orient: input.orient ?? null,
  }
  const timeline = addClipToTimeline(readTimeline(object), clip)
  save(object, timeline, path)
  return clip
}

export function updateCharacterPathClip(
  object: CharacterPathTrackObject,
  clipId: string,
  input: Pick<CharacterPathClipInput, 'startMs' | 'endMs'> &
    Partial<
      Pick<CharacterPathClipInput, 'pathKey' | 'orient' | 'progressCurve'>
    >,
  preview?: IScrub,
): CharacterPathClip {
  timingWithinSequence(object.sheet, input.startMs, input.endMs)
  const timeline = readTimeline(object)
  const existing = timeline.clips.find((clip) => clip.id === clipId)
  if (!existing) throw new CharacterPathClipRangeError()
  const path =
    input.pathKey === undefined
      ? undefined
      : pathForClip(object.sheet, input.pathKey)
  const clip: CharacterPathClip = {
    ...existing,
    progressCurve: input.progressCurve ?? existing.progressCurve,
    pathId: path?.pathId ?? existing.pathId,
    pathKey: path?.entry.pathKey ?? existing.pathKey,
    startMs: input.startMs,
    endMs: input.endMs,
    orient: input.orient === undefined ? existing.orient : input.orient,
  }
  const next = updateClipInTimeline(timeline, clipId, clip)
  save(object, next, path, preview)
  return clip
}

export function removeCharacterPathClip(
  object: CharacterPathTrackObject,
  clipId: string,
): void {
  save(object, removeClipFromTimeline(readTimeline(object), clipId))
}
