import {
  encodePathToProp,
  privateAPI,
  val,
  type BasicKeyframe,
  type ISheetObject,
} from '@dreamerbird/core'
import {getWorkbench} from '../../runtime'
import {
  progressRamp,
  sampleProgress,
  validCurve,
  type ProgressKey,
} from './progress'
import {
  parseCharacterPathTimeline,
  serializeCharacterPathTimeline,
  type CharacterPathClip,
  type CharacterPathTimeline,
} from './timeline'

const legacyProps = [
  'characterPathProgress',
  'characterPathId',
  'characterPathOffset',
] as const

function legacyCurve(
  keys: BasicKeyframe[],
  fallback: number,
  length: number,
): ProgressKey[] {
  if (!keys.length) return progressRamp(fallback, fallback)
  const curve: ProgressKey[] = keys.map((key) => ({
    time: key.position / length,
    value: Number(key.value),
    interpolation:
      !key.connectedRight || key.type === 'hold' ? 'hold' : 'bezier',
    handles: key.handles,
  }))
  if (curve[0]!.time > 0)
    curve.unshift({time: 0, value: curve[0]!.value, interpolation: 'hold'})
  const last = curve[curve.length - 1]!
  if (last.time < 1)
    curve.push({time: 1, value: last.value, interpolation: 'hold'})
  return curve
}

// A constant translation preserves the original curve and its Bézier handles.
// The sum of two differently timed Béziers generally isn't a single Bézier.
// Bake at scene frames plus original key times, including off-grid boundaries.
function combine(
  curve: ProgressKey[],
  start: number,
  end: number,
  offset: ProgressKey[],
  length: number,
  fps: number,
): ProgressKey[] {
  const at = (seconds: number) => sampleProgress(offset, seconds / length)
  const first = at(start)
  const middle = offset.filter(
    (k) => k.time * length > start && k.time * length < end,
  )
  if (first === at(end) && middle.every((k) => k.value === first)) {
    const prev = offset.findLast((k) => k.time * length <= start)
    const next = offset.find((k) => k.time * length >= end)
    if (prev?.value === first && next?.value === first)
      return first === 0
        ? curve
        : curve.map((k) => ({...k, value: k.value + first}))
  }
  const duration = end - start
  const times = new Set(curve.map((k) => k.time))
  for (const key of middle) times.add((key.time * length - start) / duration)
  // Preserve the left limit before a hold jumps, even for sub-frame seeks.
  const beforeJump = (time: number) => {
    if (time > 1e-9 && time <= 1) times.add(time - 1e-9)
  }
  curve.forEach((key, i) => {
    if (
      curve[i - 1]?.interpolation === 'hold' &&
      curve[i - 1]!.value !== key.value
    )
      beforeJump(key.time)
  })
  offset.forEach((key, i) => {
    if (
      offset[i - 1]?.interpolation === 'hold' &&
      offset[i - 1]!.value !== key.value
    )
      beforeJump((key.time * length - start) / duration)
  })
  // Bound work on unusually long or malformed timelines.
  const steps = Math.min(fps, 100000 / duration)
  for (
    let i = Math.floor(start * steps) + 1;
    i < end * steps && Number.isSafeInteger(i);
    i++
  ) {
    const t = (i / steps - start) / duration
    if (t > 0 && t < 1) times.add(t)
  }
  const result: ProgressKey[] = []
  for (const time of [...times].sort((a, b) => a - b)) {
    const value = sampleProgress(curve, time) + at(start + time * duration)
    const prev = result[result.length - 1]
    if (prev && time - prev.time < 1e-10) {
      if (time === 1)
        result[result.length - 1] = {time, value, interpolation: 'linear'}
      continue
    }
    const before = result[result.length - 2]
    if (before && prev && before.value === prev.value && prev.value === value)
      result.pop()
    result.push({time, value, interpolation: 'linear'})
  }
  return result
}

function foldOffset(
  doc: CharacterPathTimeline,
  offset: ProgressKey[],
  length: number,
  fps: number,
): CharacterPathTimeline {
  if (offset.every((k) => k.value === 0)) return doc
  const clips: CharacterPathClip[] = []
  const ids = new Set(doc.clips.map((c) => c.id))
  for (const [i, clip] of doc.clips.entries()) {
    const start = clip.startMs / 1000
    const end = clip.endMs / 1000
    const progressCurve = combine(
      clip.progressCurve,
      start,
      end,
      offset,
      length,
      fps,
    )
    clips.push({...clip, progressCurve})
    // Previously the last path stayed active in gaps, while the independent
    // offset could still animate. Only create a continuation if it moved.
    const untilMs = doc.clips[i + 1]?.startMs ?? length * 1000
    const until = untilMs / 1000
    if (until <= end) continue
    const held = clip.progressCurve[clip.progressCurve.length - 1]!.value
    const tail = combine(
      progressRamp(held, held),
      end,
      until,
      offset,
      length,
      fps,
    )
    if (tail.every((k) => k.value === tail[0]!.value)) continue
    let id = clip.id + '-continuation'
    while (ids.has(id)) id += '-1'
    ids.add(id)
    clips.push({
      ...clip,
      id,
      startMs: clip.endMs,
      endMs: untilMs,
      progressCurve: tail,
    })
  }
  const archive =
    doc.archivedCurve ?? (!clips.length ? progressRamp() : undefined)
  return {
    ...doc,
    clips,
    archivedCurve: archive && combine(archive, 0, length, offset, length, fps),
  }
}

/** Read raw tracks after their properties have been removed from the schema.
 * Capture and read-only sessions use the same conversion without writing back. */
export function migratedPathTrack(
  object: ISheetObject<any>,
): string | undefined {
  const internal = privateAPI(object)
  const {sheetId, objectKey} = object.address
  const sheet = internal.template.project.pointers.historic.sheetsById[sheetId]
  const stored = val(sheet.staticOverrides.byObject[objectKey])
  const id = stored?.characterPathId
  const progress = stored?.characterPathProgress
  const offset = stored?.characterPathOffset
  const hasTrack = (key: string) =>
    val(
      sheet.sequence.tracksByObject[objectKey].trackIdByPropPath[
        encodePathToProp([key])
      ],
    )
  const hasProgress =
    !!id || progress !== undefined || !!hasTrack('characterPathProgress')
  const hasOffset = offset !== undefined || !!hasTrack('characterPathOffset')
  const raw = stored?.characterPathClips
  if (raw !== undefined && typeof raw !== 'string') return
  const state = parseCharacterPathTimeline(raw)
  if (state.kind === 'invalid') return
  let doc = state.document
  if (!hasProgress && !hasOffset)
    return state.legacy ? serializeCharacterPathTimeline(doc) : undefined
  const sequence = internal.sheet.getSequence()
  const keys = sequence.getKeyframesOfSimpleProp(
    object.props.characterPathProgress,
  )
  const offsets = sequence.getKeyframesOfSimpleProp(
    object.props.characterPathOffset,
  )
  const length = Math.max(
    val(object.sheet.sequence.pointer.length),
    (doc.clips.at(-1)?.endMs ?? 0) / 1000,
    keys.at(-1)?.position ?? 0,
    offsets.at(-1)?.position ?? 0,
  )
  if (!Number.isFinite(length) || length <= 0) return
  if (hasProgress) {
    const curve = legacyCurve(
      keys,
      typeof progress === 'number' ? progress : 0,
      length,
    )
    if (!validCurve(curve)) return
    if (state.kind === 'empty' && typeof id === 'string' && id) {
      const separator = id.lastIndexOf(': ')
      doc = {
        ...doc,
        clips: [
          {
            id: 'migrated-path',
            pathId: id,
            pathKey: separator < 0 ? id : id.slice(0, separator),
            startMs: 0,
            endMs: length * 1000,
            orient: null,
            progressCurve: curve,
          },
        ],
      }
    } else doc = {...doc, archivedCurve: curve}
  }
  if (hasOffset) {
    const curve = legacyCurve(
      offsets,
      typeof offset === 'number' ? offset : 0,
      length,
    )
    if (!validCurve(curve, true)) return
    doc = foldOffset(doc, curve, length, sequence.subUnitsPerUnit)
  }
  const json = serializeCharacterPathTimeline(doc)
  if (parseCharacterPathTimeline(json).kind !== 'invalid') return json
}

export function migratePathTrack(object: ISheetObject<any>, json: string) {
  if (migratedPathTrack(object) !== json) return
  getWorkbench().transaction(({stateEditors}) => {
    const editors = stateEditors.coreByProject.historic.sheetsById
    for (const key of legacyProps) {
      const address = {...object.address, pathToProp: [key]}
      editors.sequence.setPrimitivePropAsStatic({
        ...address,
        value: key === 'characterPathId' ? '' : 0,
      })
      editors.staticOverrides.byObject.unsetValueOfPrimitiveProp(address)
    }
    editors.staticOverrides.byObject.setValueOfPrimitiveProp({
      ...object.address,
      pathToProp: ['characterPathClips'],
      value: json,
    })
  }, false)
}
