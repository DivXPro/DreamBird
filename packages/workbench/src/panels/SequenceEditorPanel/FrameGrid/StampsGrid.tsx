import type {ISequencePositionFormatter} from '@dreamerbird/core/sequences/Sequence'
import type {SequenceEditorPanelLayout} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/layout'
import type {Pointer} from '@dreamerbird/dataverse'
import {prism, val} from '@dreamerbird/dataverse'
import React, {useLayoutEffect, useRef, useState} from 'react'
import styled from 'styled-components'
import createGrid from './createGrid'
import {timelineFormatter} from '@dreamerbird/workbench/panels/SequenceEditorPanel/timelineView'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'

const Container = styled.div`
  position: absolute;
  top: 0;
  left: 0;
  height: 100%;
  pointer-events: none;
`

export const stampsGridTheme = {
  fullUnitStampColor: 'var(--theatre-ui-muted, #9b9b9b)',
  stampFontSize: '10px',
  subUnitStampColor: 'var(--theatre-ui-muted, #373737)',
}

const TheStamps = styled.div`
  position: absolute;
  top: 0;
  height: 100%;
  left: 0;
  overflow: hidden;
  z-index: 2;
  will-change: transform;
  pointer-events: none;
`

const originOffset = 6
const maxCharacterWidth = 7

const FullSecondStampsContainer = styled.div`
  position: absolute;
  top: 0;
  left: 0;

  & > span {
    position: absolute;
    top: 9px;
    transform: translate(-50%, -50%);
    font-size: ${stampsGridTheme.stampFontSize};
    font-variant-numeric: tabular-nums;
    white-space: nowrap;

    &.full-unit {
      color: ${stampsGridTheme.fullUnitStampColor};
      font-size: 11px;
    }

    &.sub-unit {
      color: ${stampsGridTheme.subUnitStampColor};
    }

    &.origin {
      transform: translate(${originOffset}px, -50%);
    }
  }

  pointer-events: none;
`

const StampsGrid: React.FC<{
  layoutP: Pointer<SequenceEditorPanelLayout>
  width: number
  height: number
}> = ({layoutP, width}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const [fullSecondStampsContainer, fullSecondStampsContainerRef] =
    useState<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    if (!fullSecondStampsContainer) return

    return prism(() => {
      const sequence = val(layoutP.sheet).getSequence()
      return {
        fullSecondStampsContainer,
        clippedSpaceRange: val(layoutP.clippedSpace.range),
        clippedSpaceWidth: val(layoutP.clippedSpace.width),
        unitSpaceToClippedSpace: val(layoutP.clippedSpace.fromUnitSpace),
        leftPadding: val(layoutP.scaledSpace.leftPadding),
        fps: sequence.subUnitsPerUnit,
        sequencePositionFormatter: timelineFormatter(val(layoutP.sheet)),
        snapToGrid: (n: number) => sequence.closestGridPosition(n),
      }
    }).onChange(getWorkbench().ticker, drawStamps, true)
  }, [fullSecondStampsContainer, width, layoutP])

  return (
    <Container ref={containerRef} style={{width: width + 'px'}}>
      <TheStamps style={{width: width + 'px'}}>
        <FullSecondStampsContainer ref={fullSecondStampsContainerRef} />
      </TheStamps>
    </Container>
  )
}

export default StampsGrid

function drawStamps(
  opts: {
    fullSecondStampsContainer: HTMLDivElement
    sequencePositionFormatter: ISequencePositionFormatter
    snapToGrid: (posInUnitSpace: number) => number
    unitSpaceToClippedSpace: SequenceEditorPanelLayout['clippedSpace']['fromUnitSpace']
  } & Parameters<typeof createGrid>[0],
) {
  const {
    fullSecondStampsContainer,
    sequencePositionFormatter,
    snapToGrid,
    unitSpaceToClippedSpace,
  } = opts
  let innerHTML = ''
  let nextLabelStart = 0

  createGrid(opts, (_posInUnitSpace, isFullUnit) => {
    const posInUnitSpace = snapToGrid(_posInUnitSpace)
    const x = unitSpaceToClippedSpace(posInUnitSpace)
    const label = isFullUnit
      ? sequencePositionFormatter.formatFullUnitForGrid(posInUnitSpace)
      : sequencePositionFormatter.formatSubUnitForGrid(posInUnitSpace)
    const width = label.length * maxCharacterWidth
    const origin = posInUnitSpace === 0
    const left = origin ? x + originOffset : x - width / 2
    if (left < nextLabelStart || left + width > opts.clippedSpaceWidth) return

    nextLabelStart = left + width + 4
    const type = isFullUnit ? 'full-unit' : 'sub-unit'
    innerHTML += createStampClass(label, x, origin ? 'full-unit origin' : type)
  })

  fullSecondStampsContainer.innerHTML = innerHTML
}

function createStampClass(
  pos: string,
  x: number,
  type: 'full-unit' | 'full-unit origin' | 'sub-unit',
) {
  return `<span class="${type}" style="left: ${x.toFixed(1)}px;">${pos}</span>`
}
