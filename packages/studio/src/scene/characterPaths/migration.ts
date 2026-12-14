import {
  encodePathToProp,
  privateAPI,
  val,
  type ISheetObject,
} from '@dreamerbird/core'
import {getStudio} from '../../runtime'
import {progressRamp, validCurve, type ProgressKey} from './progress'
import {
  parseCharacterPathTimeline,
  serializeCharacterPathTimeline,
} from './timeline'

/** Read the raw track even when the old property is absent from the new schema.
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
  const track = val(
    sheet.sequence.tracksByObject[objectKey].trackIdByPropPath[
      encodePathToProp(['characterPathProgress'])
    ],
  )
  const raw = stored?.characterPathClips
  const json = typeof raw === 'string' ? raw : ''
  if (!id && !track && progress === undefined && !json) return
  const state = parseCharacterPathTimeline(json)
  if (state.kind === 'invalid') return
  const doc = state.document
  if (!id && !track && progress === undefined) {
    return state.legacy ? serializeCharacterPathTimeline(doc) : undefined
  }

  const keys = internal.sheet
    .getSequence()
    .getKeyframesOfSimpleProp(object.props.characterPathProgress)
  const length = Math.max(
    val(object.sheet.sequence.pointer.length),
    keys[keys.length - 1]?.position ?? 0,
  )
  const value = typeof progress === 'number' ? progress : 0
  const curve: ProgressKey[] = keys.length
    ? keys.map((key) => ({
        time: key.position / length,
        value: Number(key.value),
        interpolation:
          !key.connectedRight || key.type === 'hold' ? 'hold' : 'bezier',
        handles: key.handles,
      }))
    : progressRamp(value, value)
  if (curve[0]!.time > 0)
    curve.unshift({time: 0, value: curve[0]!.value, interpolation: 'hold'})
  const last = curve[curve.length - 1]!
  if (last.time < 1)
    curve.push({time: 1, value: last.value, interpolation: 'hold'})
  if (!validCurve(curve)) return
  if (state.kind === 'empty' && typeof id === 'string' && id) {
    const separator = id.lastIndexOf(': ')
    return serializeCharacterPathTimeline({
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
    })
  }
  return serializeCharacterPathTimeline({...doc, archivedCurve: curve})
}

export function migratePathTrack(object: ISheetObject<any>, json: string) {
  if (migratedPathTrack(object) !== json) return
  getStudio().transaction(({stateEditors}) => {
    const editors = stateEditors.coreByProject.historic.sheetsById
    for (const key of ['characterPathProgress', 'characterPathId']) {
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
