import {getStudioSync, types} from '@dreamerbird/core'
import type {ISheet, ISheetObject} from '@dreamerbird/core'
import {translate} from '@dreamerbird/studio/i18n'
import '../i18n'
import {getPathMeta} from '../CameraPath'
import {resolveFollowPathProgress} from '../followPath'
import {parsePathPoints} from '../pathModel'
import type {PathTransform, Vec3Like} from '../pathModel'
import {getPathsRegistry, parsePathEntries} from '../pathRegistry'
import type {PathEntry} from '../pathRegistry'
import {buildCharacterPathSampler} from './sampler'
import type {CharacterPathForward, CharacterPathSample} from './sampler'
import {characterPathClipProgress, parseCharacterPathTimeline} from './timeline'
import type {CharacterPathClip} from './timeline'
export type {CharacterPathForward, CharacterPathSample} from './sampler'

export const CHARACTER_PATH_EDITOR = 'characterPathBinding'
export const CHARACTER_PATH_ORIENTATION_EDITOR = 'characterPathOrientation'

export function characterPathOrientationProp(supportsOrientation: boolean) {
  return types.boolean(true, {
    label: () => translate('pg.characterPath.defaultOrientation'),
    editor: CHARACTER_PATH_ORIENTATION_EDITOR,
    hidden: !supportsOrientation,
  })
}

export const characterPathModelOrientProp = types.boolean(false, {
  label: () => translate('pg.followPath.orient'),
})

export const characterPathPropConfig = {
  characterPathId: types.string('', {
    label: () => translate('pg.characterPath.property'),
    editor: CHARACTER_PATH_EDITOR,
  }),
  characterPathOrient: characterPathOrientationProp(false),
  characterPathProgress: types.number(0, {
    range: [0, 100],
    label: () => translate('pg.characterPath.progress'),
  }),
  characterPathOffset: types.number(0, {
    range: [-100, 100],
    label: () => translate('pg.followPath.percentOffset'),
  }),
  characterPathInfluence: types.number(1, {
    range: [0, 1],
    nudgeMultiplier: 0.01,
    label: () => translate('pg.followPath.influence'),
  }),
  characterPathTilt: types.boolean(false, {
    label: () => translate('pg.followPath.tilt'),
  }),
  characterPathClips: types.string('', {hidden: true}),
}

export type CharacterPathValues = {
  [prop: string]: unknown
  characterPathId?: string
  characterPathOrient?: boolean
  characterPathModelOrient?: boolean
  characterPathProgress?: number
  characterPathOffset?: number
  characterPathInfluence?: number
  characterPathTilt?: boolean
  characterPathClips?: string
}

export type CharacterPathBinding = {pathKey: string; orient: boolean}
export type CharacterPathChannels = {position: boolean; rotation: boolean}
export type CharacterPathBindingValidator = (
  proposal: CharacterPathBinding & CharacterPathChannels,
) => string | undefined

type BindingResult = {ok: true} | {ok: false; message: string}
export type IdentifiedPath = PathEntry & {characterPathId?: string}

export type CharacterPathEvaluation =
  | {status: 'unbound'}
  | {status: 'missing'; pathId: string; pathKey?: string; clipId?: string}
  | ({
      status: 'active'
      pathId: string
      pathKey: string
      /** 片段/旧绑定是否接管朝向 */
      orient: boolean
      /** true = 空档保持上一段终点 */
      holding: boolean
      clip?: CharacterPathClip
    } & CharacterPathSample)

const validators = new WeakMap<object, CharacterPathBindingValidator>()
const pathLists = new WeakMap<ISheet, {json: string; paths: IdentifiedPath[]}>()
const samplers = new WeakMap<
  ReturnType<typeof getPathMeta>,
  {
    points: string
    transform: PathTransform
    sampler: ReturnType<typeof buildCharacterPathSampler>
  }
>()
const defaultForward = {x: 0, z: 1}
let nextId = 0

export function readScenePaths(sheet: ISheet): IdentifiedPath[] {
  const json = getPathsRegistry(sheet).value.list
  const cached = pathLists.get(sheet)
  if (cached?.json === json) return cached.paths
  const paths = parsePathEntries(json)
  pathLists.set(sheet, {json, paths})
  return paths
}

function sameVector(left: Vec3Like, right: Vec3Like): boolean {
  return left.x === right.x && left.y === right.y && left.z === right.z
}

function readSampler(sheet: ISheet, pathKey: string) {
  const meta = getPathMeta(sheet, pathKey)
  const {points, position, rotation, scale} = meta.value
  const transform = {
    position: position as Vec3Like,
    rotation: rotation as Vec3Like,
    scale: scale as Vec3Like,
  }
  const cached = samplers.get(meta)
  if (
    cached?.points === points &&
    sameVector(cached.transform.position, transform.position) &&
    sameVector(cached.transform.rotation, transform.rotation) &&
    sameVector(cached.transform.scale, transform.scale)
  ) {
    return cached.sampler
  }
  const sampler = buildCharacterPathSampler(parsePathPoints(points), transform)
  samplers.set(meta, {points, transform, sampler})
  return sampler
}

export function readCharacterPathChoices(sheet: ISheet): PathEntry[] {
  return readScenePaths(sheet).filter(({pathKey}) =>
    readSampler(sheet, pathKey),
  )
}

function resolveCharacterPathOrientation(
  values: CharacterPathValues,
  supportsOrientation: boolean,
  clipOrientation: boolean | null | undefined,
): boolean {
  return (
    values.characterPathModelOrient ??
    (supportsOrientation &&
      (clipOrientation ?? values.characterPathOrient ?? true))
  )
}

export function getCharacterPathChannels(
  values: CharacterPathValues,
  supportsOrientation = true,
): CharacterPathChannels {
  const timeline = parseCharacterPathTimeline(values.characterPathClips)
  if (timeline.kind === 'clips') {
    return {
      position: true,
      rotation: timeline.document.clips.some((clip) =>
        resolveCharacterPathOrientation(
          values,
          supportsOrientation,
          clip.orient,
        ),
      ),
    }
  }
  const position = Boolean(values.characterPathId)
  return {
    position,
    rotation:
      position &&
      resolveCharacterPathOrientation(values, supportsOrientation, undefined),
  }
}

export function evaluateCharacterPath(
  sheet: ISheet,
  values: CharacterPathValues,
  modelForward: CharacterPathForward = defaultForward,
  supportsOrientation = true,
): CharacterPathEvaluation {
  const pathId = values.characterPathId
  if (!pathId) return {status: 'unbound'}
  const path = readScenePaths(sheet).find(
    (entry) => entry.characterPathId === pathId,
  )
  const pathKey = path?.pathKey
  if (!pathKey) {
    const marker = pathId.lastIndexOf(': ')
    return {
      status: 'missing',
      pathId,
      pathKey: marker > 0 ? pathId.slice(0, marker) : undefined,
    }
  }
  const sampler = readSampler(sheet, pathKey)
  if (!sampler) return {status: 'missing', pathId, pathKey}
  const orient = resolveCharacterPathOrientation(
    values,
    supportsOrientation,
    undefined,
  )
  return {
    status: 'active',
    pathId,
    pathKey,
    orient,
    holding: false,
    ...sampler.sample(
      resolveFollowPathProgress(
        values.characterPathProgress ?? 0,
        values.characterPathOffset,
      ),
      orient ? modelForward : undefined,
    ),
  }
}

function evaluatePathClip(
  sheet: ISheet,
  clip: CharacterPathClip,
  timeMs: number,
  modelForward: CharacterPathForward,
  holding: boolean,
  orient: boolean,
  offset: number | undefined,
): CharacterPathEvaluation {
  const path = readScenePaths(sheet).find(
    (entry) => entry.characterPathId === clip.pathId,
  )
  const pathKey = path?.pathKey
  if (!pathKey) {
    return {
      status: 'missing',
      pathId: clip.pathId,
      pathKey: clip.pathKey,
      clipId: clip.id,
    }
  }
  const sampler = readSampler(sheet, pathKey)
  if (!sampler) {
    return {
      status: 'missing',
      pathId: clip.pathId,
      pathKey,
      clipId: clip.id,
    }
  }
  return {
    status: 'active',
    pathId: clip.pathId,
    pathKey,
    orient,
    holding,
    clip,
    ...sampler.sample(
      resolveFollowPathProgress(
        holding ? clip.endProgress : characterPathClipProgress(clip, timeMs),
        offset,
      ),
      orient ? modelForward : undefined,
    ),
  }
}

/**
 * 当前时刻的路径求值:有路径片段时优先于旧单路径绑定。
 * 片段内采样;片段间空档与末段之后保持上一段终点;第一段之前不接管。
 */
export function evaluateCharacterPathAt(
  sheet: ISheet,
  values: CharacterPathValues,
  timeMs: number,
  modelForward: CharacterPathForward = defaultForward,
  supportsOrientation = true,
): CharacterPathEvaluation {
  const timeline = parseCharacterPathTimeline(values.characterPathClips)
  if (timeline.kind !== 'clips') {
    return evaluateCharacterPath(
      sheet,
      values,
      modelForward,
      supportsOrientation,
    )
  }
  const clips = timeline.document.clips
  let low = 0
  let high = clips.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (timeMs >= clips[middle]!.startMs) low = middle + 1
    else high = middle
  }
  if (low === 0) return {status: 'unbound'}
  const clip = clips[low - 1]!
  return evaluatePathClip(
    sheet,
    clip,
    timeMs,
    modelForward,
    timeMs >= clip.endMs,
    resolveCharacterPathOrientation(values, supportsOrientation, clip.orient),
    values.characterPathOffset,
  )
}

export function validateCharacterPathForExport(
  sheet: ISheet,
  values: CharacterPathValues,
  range?: {startMs: number; endMs: number},
) {
  const timeline = parseCharacterPathTimeline(values.characterPathClips)
  if (timeline.kind === 'invalid') {
    return {
      code: 'RESOURCE_LOAD_FAILED' as const,
      message:
        'The character path track is unreadable. Fix or remove its segments before export.',
    }
  }
  if (timeline.kind === 'clips') {
    const allClips = timeline.document.clips
    const clips = range
      ? allClips.filter((clip, index) => {
          const next = allClips[index + 1]
          return (
            clip.startMs <= range.endMs &&
            (!next || next.startMs > range.startMs)
          )
        })
      : allClips
    for (const clip of clips) {
      const evaluation = evaluatePathClip(
        sheet,
        clip,
        clip.startMs,
        defaultForward,
        false,
        false,
        values.characterPathOffset,
      )
      if (evaluation.status !== 'missing') continue
      const start = (clip.startMs / 1000).toFixed(2)
      const end = (clip.endMs / 1000).toFixed(2)
      return {
        code: 'RESOURCE_LOAD_FAILED' as const,
        pathId: evaluation.pathId,
        pathKey: evaluation.pathKey,
        clipId: clip.id,
        message: `Character path "${
          evaluation.pathKey ?? evaluation.pathId
        }" used by the segment at ${start}s–${end}s is missing or has no usable curve. Choose another path or remove the segment.`,
      }
    }
    return undefined
  }
  const evaluation = evaluateCharacterPath(sheet, values)
  if (evaluation.status !== 'missing') return undefined
  return {
    code: 'RESOURCE_LOAD_FAILED' as const,
    pathId: evaluation.pathId,
    pathKey: evaluation.pathKey,
    message: `Character path "${
      evaluation.pathKey ?? evaluation.pathId
    }" is missing or has no usable curve. Choose another path or unbind the character.`,
  }
}

export function registerCharacterPathBindingValidator(
  obj: ISheetObject<any>,
  validate: CharacterPathBindingValidator,
): () => void {
  validators.set(obj, validate)
  return () => {
    if (validators.get(obj) === validate) validators.delete(obj)
  }
}

export function setCharacterPathBinding(
  obj: ISheetObject<any>,
  {
    pathKey,
    orient,
    offset,
    influence,
    tilt,
  }: {
    pathKey: string
    orient?: boolean
    offset?: number
    influence?: number
    tilt?: boolean
  },
): BindingResult {
  const studio = getStudioSync()
  if (!studio) return {ok: false, message: 'Studio is unavailable.'}
  const character = obj as ISheetObject<typeof characterPathPropConfig>
  const {sheet} = character
  if (!pathKey) {
    studio.transaction(({set}) => set(character.props.characterPathId, ''))
    return {ok: true}
  }

  const paths = readScenePaths(sheet)
  const path = paths.find((entry) => entry.pathKey === pathKey)
  if (!path || !readSampler(sheet, pathKey)) {
    return {
      ok: false,
      message: 'The selected path is missing or has no usable curve.',
    }
  }
  const modelOrient = (obj.value as CharacterPathValues)
    .characterPathModelOrient
  const heading = orient ?? modelOrient ?? character.value.characterPathOrient
  const message = validators.get(obj)?.({
    pathKey,
    orient: heading,
    position: true,
    rotation: heading,
  })
  if (message) return {ok: false, message}

  const pathId = path.characterPathId || createCharacterPathId(pathKey)
  studio.transaction(({set, sequenceProp}) => {
    if (!path.characterPathId) {
      set(
        getPathsRegistry(sheet).props.list,
        JSON.stringify(
          paths.map((entry) =>
            entry === path ? {...entry, characterPathId: pathId} : entry,
          ),
        ),
      )
    }
    set(character.props.characterPathId, pathId)
    if (orient !== undefined) {
      const orientation =
        modelOrient === undefined
          ? character.props.characterPathOrient
          : obj.props.characterPathModelOrient
      set(orientation, orient)
    }
    if (offset !== undefined) set(character.props.characterPathOffset, offset)
    if (influence !== undefined)
      set(character.props.characterPathInfluence, influence)
    if (tilt !== undefined) set(character.props.characterPathTilt, tilt)
    // 绑定时就建立空的进度轨道:时间轴会立即出现「路径进度 (%)」行,
    // 用户可以在播放头的 ◇ 上直接打第一颗关键帧。空轨道不写值,
    // 当前静态进度仍按 Theatre 的默认回退规则生效。
    sequenceProp(character.props.characterPathProgress)
  })
  return {ok: true}
}

export function createCharacterPathId(pathKey: string): string {
  return `${pathKey}: ${
    globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${++nextId}`
  }`
}
