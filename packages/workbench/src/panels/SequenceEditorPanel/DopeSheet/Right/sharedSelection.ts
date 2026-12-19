import {Atom, val} from '@dreamerbird/dataverse'
import {usePrism} from '@dreamerbird/react'
import {getKeyframeEditing} from '@dreamerbird/workbench/projectUserEditing'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {
  DopeSheetSelection,
  SequenceEditorPanelLayout,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/layout'
import type {ContextMenuItem} from '@dreamerbird/workbench/uiComponents/chordial/chordialInternals'
import {
  propertyTracks,
  type SequenceEditorTree_AllRowTypes,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree'
import {flatSelectionKeyframeIds} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/selections'
import {
  captureSharedKeyframes,
  captureSharedPaste,
} from './BasicKeyframedTrack/KeyframeEditor/sharedKeyframe'
import type {KeyframeWithTrack} from './collectAggregateKeyframes'

type Address = {objectKey: string; trackId: string; keyframeId: string}
function identity({objectKey, trackId, keyframeId}: Address) {
  return JSON.stringify([objectKey, trackId, keyframeId])
}

export function aggregateAddresses(keys: KeyframeWithTrack[]) {
  return keys.map(({track, kf}) => ({
    objectKey: track.sheetObject.address.objectKey,
    trackId: track.id,
    keyframeId: kf.id,
  }))
}

type Preview = {projectId: string; ids: Set<string>; delta: number}
const preview = new Atom<Preview | undefined>(undefined)

export function useSharedDelta(projectId: string, keys: Address[]) {
  const ids = keys.map(identity)
  return usePrism(() => {
    const current = val(preview.pointer)
    if (
      current?.projectId === projectId &&
      ids.some((id) => current.ids.has(id))
    )
      return current.delta
  }, [projectId, ...ids])
}

type Keys = ReturnType<typeof flatSelectionKeyframeIds>
export function captureSharedSelection(
  layout: SequenceEditorPanelLayout,
  selection: DopeSheetSelection | undefined,
  pressed: Keys = [],
) {
  const keys = selection ? flatSelectionKeyframeIds(selection) : pressed
  const {sheet, tree} = layout
  const {projectId, sheetId} = sheet.address
  const editor = getKeyframeEditing(projectId)
  if (!keys.length || !editor || keys.length > editor.maxEdits) return
  const ids = new Set(keys.map(identity))
  if (pressed.length && !pressed.some((key) => ids.has(identity(key)))) return
  const tracks = val(
    getWorkbench().atomP.historic.coreByProject[projectId].sheetsById[sheetId]
      .sequence.tracksByObject,
  )
  const leaves = propertyTracks(tree)
  const targets = []
  const sequence = sheet.getSequence()
  let origin = sequence.position
  for (const key of keys) {
    const {objectKey, trackId, keyframeId} = key
    const leaf = leaves.find(
      (row) =>
        row.sheetObject.address.objectKey === objectKey &&
        row.trackId === trackId,
    )
    const keyframe =
      tracks?.[objectKey]?.trackData[trackId]?.keyframes.byId[keyframeId]
    if (!leaf || !keyframe) return
    targets.push({leaf, keyframe})
    if (pressed.some((item) => identity(item) === identity(key)))
      origin = keyframe.position
  }
  const captured = captureSharedKeyframes(
    targets,
    origin,
    sequence.length,
    sequence.closestGridPosition,
  )
  if (!captured) return
  return {
    copy: captured.copy,
    duplicate: captured.duplicate,
    async remove() {
      if (await captured.remove()) {
        if (selection && layout.selectionAtom.get().current === selection)
          layout.selectionAtom.set({current: undefined})
      }
    },
    drag() {
      return captured.drag((delta) =>
        preview.set(delta === undefined ? undefined : {projectId, ids, delta}),
      )
    },
  }
}

export function sharedPaste(
  layout: SequenceEditorPanelLayout,
  row?: SequenceEditorTree_AllRowTypes,
) {
  const sequence = layout.sheet.getSequence()
  const destination =
    !row || row.type === 'sheet'
      ? undefined
      : [
          row.sheetObject.address.objectKey,
          ...(row.type === 'sheetObject' ? [] : row.pathToProp),
        ]
  return captureSharedPaste(
    propertyTracks(row ?? layout.tree),
    sequence.position,
    sequence.length,
    sequence.closestGridPosition,
    destination,
  )
}
export function sharedPasteItems(
  layout: SequenceEditorPanelLayout,
  row: SequenceEditorTree_AllRowTypes,
): ContextMenuItem[] | undefined {
  const paste = sharedPaste(layout, row)
  if (paste)
    return [{type: 'normal', label: 'Paste Keyframes', callback: paste}]
}
