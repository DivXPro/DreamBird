import {propertyLiteral} from './propertyLiteral'
export {propertyLiteral} from './propertyLiteral'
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
import {nanoid} from 'nanoid/non-secure'
import {
  getKeyframeEditing,
  getOutlineEditing,
  useOutlineEditing,
  useKeyframeEditing,
  type KeyframeOperation,
  isProjectReadOnly,
} from '@dreamerbird/workbench/projectUserEditing'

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

const operations: KeyframeOperation[] = [
  'path',
  'camera',
  'transform_key',
  'modeling_key',
]

function supports<T extends SerializablePrimitive>(
  obj: SheetObject,
  pointers: readonly Pointer<T>[],
  operation: KeyframeOperation,
) {
  const {sheetId, sheetInstanceId, projectId} = obj.publicApi.address
  const editor = getKeyframeEditing(projectId)
  return (
    sheetId === 'Scene' &&
    sheetInstanceId === 'default' &&
    !!editor &&
    pointers.length > 0 &&
    pointers.length <= 64 &&
    pointers.every((pointer) => {
      const {path} = getPointerParts(pointer)
      const property = path.join('.')
      return (
        path.length === property.split('.').length &&
        !!editor.properties[operation]?.includes(property)
      )
    })
  )
}

export function useSharedPropertyKeys<T extends SerializablePrimitive>(
  obj: SheetObject,
  pointers: readonly Pointer<T>[],
) {
  const operation = useKeyframeEditing(obj.publicApi)
  const editor = useOutlineEditing(obj.address)
  if (operation && supports(obj, pointers, operation)) return operation
  return editor ? capturePropertyEdit(obj, pointers)?.operation : undefined
}

// Capture the session, revision, playhead and exact key IDs before a numeric
// gesture. A replacement scene must never inherit a pending field edit.
export function capturePropertyKeys<T extends SerializablePrimitive>(
  obj: SheetObject,
  pointers: readonly Pointer<T>[],
) {
  const object = obj.publicApi
  const {projectId} = object.address
  const editor = getKeyframeEditing(projectId)
  const api = editor?.forObject(object)
  if (!editor || !api?.ready() || !isProjectReadOnly(projectId)) return
  const operation = operations.find(
    (op) => api.accepts(op) && supports(obj, pointers, op),
  )
  if (!operation || !supports(obj, pointers, operation)) return
  const base = api.revision()
  const sequence = obj.sheet.getSequence()
  const at = sequence.position
  const time = sequence.closestGridPosition(at)
  if (base < 0 || !Number.isFinite(time) || time < 0) return
  const entries = pointers.map((pointer) => ({
    property: getPointerParts(pointer).path.join('.'),
    key: findPropertyKeyframeAtPosition(
      sequence.publicApi.getKeyframes(pointer),
      at,
      time,
    ),
    value: obj.getValueByPointer(pointer),
  }))
  if (
    entries.some((entry) => !Number.isFinite(entry.value)) ||
    new Set(entries.map((entry) => entry.property)).size !== entries.length
  )
    return
  const valid = () =>
    isProjectReadOnly(projectId) &&
    getKeyframeEditing(projectId) === editor &&
    api.ready() &&
    api.accepts(operation) &&
    api.revision() === base &&
    sequence.position === at
  const edit = (args: unknown[]) => ({object, operation, args})
  return {
    valid,
    set(value: number) {
      if (!valid() || entries.length !== 1 || !Number.isFinite(value)) return
      const {key, property} = entries[0]
      const args = key
        ? ['key', property, key.id, value]
        : ['add_key', property, nanoid(16), time, value]
      return api.submit([edit(args)], base)
    },
    toggle() {
      if (!valid()) return
      const remove = entries.every((entry) => entry.key)
      const edits = entries
        .filter((entry) => remove || !entry.key)
        .map(({property, key, value}) =>
          edit(
            key
              ? ['delete_key', property, key.id]
              : ['add_key', property, nanoid(16), time, value],
          ),
        )
      return api.submit(edits, base)
    },
  }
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
  if (!pointers.length) return
  if (isProjectReadOnly(obj.address.projectId)) {
    const edit = capturePropertyEdit(obj, pointers)
    if (edit) void edit.toggle()
    else void capturePropertyKeys(obj, pointers)?.toggle()
    return
  }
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

export function capturePropertyEdit<T extends SerializablePrimitive>(
  obj: SheetObject,
  pointers: readonly Pointer<T>[],
) {
  const {projectId, sheetId, sheetInstanceId, objectKey} = obj.publicApi.address
  const editor = getOutlineEditing(projectId)
  if (
    !isProjectReadOnly(projectId) ||
    sheetId !== 'Scene' ||
    !editor?.ready() ||
    editor.sheetInstanceId !== sheetInstanceId ||
    !pointers.length ||
    pointers.length > 64
  )
    return
  if (pointers.some((pointer) => getPointerParts(pointer).root !== obj)) return
  const target = editor.target(objectKey)
  if (!target) return
  const {uid} = target
  const gesture = pointers.every((pointer) =>
    ['gestureL', 'gestureR'].includes(getPointerParts(pointer).path.join('.')),
  )
  const operation: KeyframeOperation | 'property' | 'gesture' | undefined =
    gesture &&
    target.operations.includes('gesture') &&
    editor.accepts(uid, 'gesture')
      ? 'gesture'
      : [...operations, 'property' as const].find(
          (op) =>
            target.operations.includes(op) &&
            editor.accepts(uid, op) &&
            (op === 'property' || supports(obj, pointers, op)),
        )
  if (!operation) return
  if (
    operation !== 'property' &&
    operation !== 'gesture' &&
    !supports(obj, pointers, operation)
  )
    return
  const sequence = obj.sheet.getSequence()
  const at = sequence.position
  const time = sequence.closestGridPosition(at)
  const base = editor.revision()
  const entries = pointers.map((pointer) => {
    const {path} = getPointerParts(pointer)
    const property = path.join('.')
    const key = findPropertyKeyframeAtPosition(
      sequence.publicApi.getKeyframes(pointer),
      at,
      time,
    )
    return {property, key, pointer, path}
  })
  if (
    entries.some(
      ({path, property}) =>
        !path.length || property.split('.').length !== path.length,
    ) ||
    new Set(entries.map((e) => e.property)).size !== entries.length
  )
    return
  const valid = () =>
    isProjectReadOnly(projectId) &&
    getOutlineEditing(projectId) === editor &&
    editor.ready() &&
    editor.revision() === base &&
    editor.accepts(uid, operation) &&
    sequence.position === at
  function submit(args: unknown[][]) {
    if (!valid() || !args.length) return
    return editor!.submit(
      args.map((args) => ({uid, operation: operation!, args})),
      base,
    )
  }
  return {
    valid,
    uid,
    operation,
    entries,
    time,
    reset: () => submit(entries.map(({property}) => ['reset', property])),
    addTrack: () =>
      submit(entries.map(({property}) => ['add_track', property])),
    makeStatic: () =>
      submit(
        entries.map(({property, pointer}) => [
          'make_static',
          property,
          propertyLiteral(obj.getValueByPointer(pointer)),
        ]),
      ),
    set(value: unknown, sequenced: boolean) {
      if (entries.length !== 1) return
      const {property, key} = entries[0]
      const literal = propertyLiteral(value)
      return submit([
        !sequenced
          ? ['set', property, literal]
          : key
            ? ['key', property, key.id, literal]
            : ['add_key', property, nanoid(16), time, literal],
      ])
    },
    toggle() {
      const remove = entries.every((e) => e.key)
      return submit(
        entries
          .filter((e) => remove || !e.key)
          .map(({key, property, pointer}) =>
            key
              ? ['delete_key', property, key.id]
              : [
                  'add_key',
                  property,
                  nanoid(16),
                  time,
                  propertyLiteral(obj.getValueByPointer(pointer)),
                ],
          ),
      )
    },
  }
}
