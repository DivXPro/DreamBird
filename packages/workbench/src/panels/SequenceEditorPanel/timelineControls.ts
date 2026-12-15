import type Sheet from '@dreamerbird/core/sheets/Sheet'
import type {IRange} from '@dreamerbird/core/types/public'
import {val, type Pointer} from '@dreamerbird/dataverse'
import {__private} from '@dreamerbird/core'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {SequenceEditorPanelLayout} from './layout/layout'
import {propertyTracks, type SequenceEditorTree} from './layout/tree'
import {timelineView} from './timelineView'

type Layout = Pointer<SequenceEditorPanelLayout>
type Mode = 'timeline' | 'keyframes' | 'curves'
type Framing = 'all' | 'scene' | 'playhead'
const layouts = new WeakMap<Sheet, Layout>()

export function attachTimelineLayout(sheet: Sheet, layout: Layout) {
  layouts.set(sheet, layout)
  return () => {
    if (layouts.get(sheet) === layout) layouts.delete(sheet)
  }
}

function keyframeRange(tree: SequenceEditorTree): IRange | undefined {
  const {projectId, sheetId} = tree.sheet.address
  const tracks = val(
    getWorkbench().atomP.historic.coreByProject[projectId].sheetsById[sheetId]
      .sequence.tracksByObject,
  )
  let first = Infinity
  let last = -Infinity
  for (const {sheetObject, trackId} of propertyTracks(tree)) {
    const track = tracks?.[sheetObject.address.objectKey]?.trackData[trackId]
    if (!track) continue
    const frames = __private.keyframeUtils.getSortedKeyframesCached(
      track.keyframes,
    )
    if (!frames.length) continue
    first = Math.min(first, frames[0].position)
    last = Math.max(last, frames[frames.length - 1].position)
  }
  if (first === Infinity) return
  const padding = first === last ? 0.5 : (last - first) * 0.08
  return [first - padding, last + padding]
}

function curveTarget(layoutP: Layout) {
  const hasCurves = val(layoutP.graphEditorDims.isAvailable)
  const track = hasCurves
    ? undefined
    : propertyTracks(val(layoutP.tree)).find(
        (row) => row.propConf.type === 'number',
      )
  return {track, available: hasCurves || !!track}
}

export function timelineControls(sheet: Sheet) {
  const view = timelineView(sheet)
  const layoutP = layouts.get(sheet)
  function get() {
    const {keyframesOnly, ...flags} = view.get()
    const mode: Mode =
      layoutP && val(layoutP.graphEditorDims.isOpen)
        ? 'curves'
        : keyframesOnly
          ? 'keyframes'
          : 'timeline'
    const range = layoutP ? val(layoutP.clippedSpace.range) : undefined
    return {
      ...flags,
      mode,
      expanded: !!layoutP,
      ...(range ? {start: range[0], end: range[1]} : {}),
    }
  }

  function setMode(choice: Mode) {
    const target =
      choice === 'curves' && layoutP ? curveTarget(layoutP) : undefined
    if (choice === 'curves' && !target?.available) return false
    const track = target?.track
    const curvesOpen = layoutP && val(layoutP.graphEditorDims.isOpen)
    view.setByPointer(view.pointer.keyframesOnly, choice !== 'timeline')
    const isOpen = choice === 'curves'
    const savedOpen = val(
      getWorkbench().atomP.historic.panels.sequenceEditor.graphEditor.isOpen,
    )
    if (isOpen ? curvesOpen : !savedOpen) return true
    getWorkbench().transaction(({stateEditors}) => {
      if (isOpen && track) {
        stateEditors.studio.historic.projects.stateByProjectId.stateBySheetId.sequenceEditor.addPropToGraphEditor(
          {
            ...track.sheetObject.address,
            pathToProp: track.pathToProp,
          },
        )
      }
      stateEditors.studio.historic.panels.sequenceEditor.graphEditor.setIsOpen({
        isOpen,
      })
    })

    return true
  }

  function frame(action: Framing) {
    if (!layoutP) return false
    const {setRange, width} = val(layoutP.clippedSpace)
    const leftPadding = val(layoutP.scaledSpace.leftPadding)

    if (action === 'all') {
      const frames = keyframeRange(val(layoutP.tree))
      if (!frames) return false
      setRange(frames)
    } else if (action === 'scene') {
      setRange([
        0,
        (sheet.getSequence().length * width) /
          Math.max(1, width - 2 * leftPadding),
      ])
    } else {
      const [start, end] = val(layoutP.clippedSpace.range)
      const half = (end - start) / 2
      const position =
        sheet.getSequence().position +
        (leftPadding * (end - start)) / Math.max(1, width)
      setRange([position - half, position + half])
    }
    return true
  }

  return {
    get,
    setMode,
    frame,
    canShowCurves: () => !!layoutP && curveTarget(layoutP).available,
    canFrameAll: () => !!layoutP && !!keyframeRange(val(layoutP.tree)),
    setFlags(
      flags: Partial<
        Pick<
          ReturnType<typeof get>,
          'onlySelected' | 'showMarkers' | 'useTimecode'
        >
      >,
    ) {
      view.set({...view.get(), ...flags})
    },
  }
}
