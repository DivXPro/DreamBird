import type Sheet from '@dreamerbird/core/sheets/Sheet'
import type {ISequencePositionFormatter} from '@dreamerbird/core/sequences/Sequence'
import {Atom, val} from '@dreamerbird/dataverse'
import memoizeFn from '@dreamerbird/utils/memoizeFn'

export const timelineView = memoizeFn(
  (_sheet: Sheet) =>
    new Atom({
      keyframesOnly: false,
      onlySelected: false,
      showMarkers: true,
      useTimecode: true,
    }),
)

export function timelineFormatter(sheet: Sheet): ISequencePositionFormatter {
  const sequence = sheet.getSequence()
  if (val(timelineView(sheet).pointer.useTimecode)) {
    return sequence.positionFormatter
  }
  const fps = sequence.subUnitsPerUnit
  const frame = (seconds: number) => String(Math.round(seconds * fps))
  return {
    formatForPlayhead: frame,
    formatBasic: frame,
    formatFullUnitForGrid: frame,
    formatSubUnitForGrid: frame,
  }
}
