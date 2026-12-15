import {__private} from '@dreamerbird/core'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import type {HistoricPositionalSequence} from '@dreamerbird/core/types/private/core'
import type {
  BasicKeyframe,
  SerializablePrimitive,
} from '@dreamerbird/core/types/public'
import {getPointerParts} from '@dreamerbird/dataverse'
import type {Pointer} from '@dreamerbird/dataverse'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {encodePathToProp} from '@dreamerbird/utils/pathToProp'
import {isProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'

export function findPropertyKeyframeAtPosition(
  keys: readonly BasicKeyframe[],
  position: number,
  snappedPosition: number,
): BasicKeyframe | undefined {
  const exact = keys.find((key) => key.position === position)
  return (
    exact ??
    (position === snappedPosition
      ? undefined
      : keys.find((key) => key.position === snappedPosition))
  )
}

export function togglePropertyKeyframe<T extends SerializablePrimitive>(
  obj: SheetObject,
  pointer: Pointer<T>,
): void {
  togglePropertyKeyframes(obj, [pointer])
}

// For a partially keyed vector, only fill missing axes. A second click removes
// the complete set. All axes share one history entry.
export function togglePropertyKeyframes<T extends SerializablePrimitive>(
  obj: SheetObject,
  pointers: readonly Pointer<T>[],
): void {
  if (!pointers.length || isProjectReadOnly(obj.address.projectId)) return
  const sequence = obj.sheet.getSequence()
  const currentTime = sequence.position
  const snappedTime = sequence.closestGridPosition(currentTime)
  const entries = pointers.map((pointer) => {
    const existing = findPropertyKeyframeAtPosition(
      sequence.publicApi.getKeyframes(pointer),
      currentTime,
      snappedTime,
    )
    const {path} = getPointerParts(pointer)
    return {existing, path, value: obj.getValueByPointer(pointer)}
  })
  const remove = entries.every((entry) => entry.existing)
  sequence.publicApi.pause()
  sequence.position = remove ? entries[0]!.existing!.position : snappedTime
  getWorkbench().transaction(({stateEditors}) => {
    const editors = stateEditors.coreByProject.historic.sheetsById.sequence
    const draft = editors._ensure(
      obj.address,
    ) as unknown as HistoricPositionalSequence
    for (const {existing, path, value} of entries) {
      if (existing && !remove) continue
      const key = encodePathToProp(path)
      const trackId =
        draft.tracksByObject[obj.address.objectKey]?.trackIdByPropPath[key]
      if (!trackId) {
        editors.setPrimitivePropAsSequenced({...obj.address, pathToProp: path})
        // A track assigned in this transaction has no Immer snapshot yet.
        const tracks = draft.tracksByObject[obj.address.objectKey]!
        const newTrackId = tracks.trackIdByPropPath[key]!
        tracks.trackData[newTrackId]!.keyframes =
          __private.keyframeUtils.fromArray([
            {
              id: __private.ids.asKeyframeId(newTrackId),
              position: snappedTime,
              value,
              connectedRight: true,
              handles: [0.5, 1, 0.5, 0],
              type: 'bezier',
            },
          ])
      } else if (existing) {
        editors.deleteKeyframes({
          ...obj.address,
          trackId,
          keyframeIds: [existing.id],
        })
      } else {
        editors.setKeyframeAtPosition({
          ...obj.address,
          trackId,
          position: snappedTime,
          value,
          snappingFunction: sequence.closestGridPosition,
        })
      }
    }
  })
}
