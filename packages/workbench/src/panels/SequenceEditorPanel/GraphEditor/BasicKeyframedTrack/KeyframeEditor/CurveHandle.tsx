import {captureGraphDrag} from '@dreamerbird/workbench/panels/SequenceEditorPanel/sharedGraph'
import {captureSharedSelection} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/sharedSelection'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {CommitOrDiscardOrRecapture} from '@dreamerbird/workbench/StudioStore/StudioStore'
import useContextMenu from '@dreamerbird/workbench/uiComponents/simpleContextMenu/useContextMenu'
import useDrag from '@dreamerbird/workbench/uiComponents/useDrag'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import {val} from '@dreamerbird/dataverse'
import {clamp} from 'lodash-es'
import React, {useMemo, useRef} from 'react'
import styled from 'styled-components'
import {transformBox} from './Curve'
import type KeyframeEditor from './KeyframeEditor'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import {__private} from '@dreamerbird/core'

const {keyframeUtils} = __private

export const dotSize = 6

const Circle = styled.circle`
  stroke-width: 1px;
  vector-effect: non-scaling-stroke;
  fill: var(--main-color);
  r: 2px;
  pointer-events: none;
`

const HitZone = styled.circle`
  stroke-width: 6px;
  vector-effect: non-scaling-stroke;
  r: 6px;
  fill: transparent;
  cursor: move;
  ${pointerEventsAutoInNormalMode};
  &:hover {
  }
  &:hover + ${Circle} {
    r: 6px;
  }
`

const Line = styled.path`
  stroke-width: 1;
  stroke: var(--main-color);
  /* stroke: gray; */
  fill: none;
  vector-effect: non-scaling-stroke;
`

type Which = 'left' | 'right'

type IProps = Parameters<typeof KeyframeEditor>[0] & {which: Which}

const CurveHandle: React.FC<IProps> = (props) => {
  const [ref, node] = useRefAndState<SVGCircleElement | null>(null)

  const {index, trackData} = props
  const cur = keyframeUtils.getSortedKeyframesCached(trackData.keyframes)[index]
  const next = keyframeUtils.getSortedKeyframesCached(trackData.keyframes)[
    index + 1
  ]

  const [contextMenu] = useOurContextMenu(node, props)
  useOurDrags(node, props)

  const posInDiffSpace =
    props.which === 'left' ? cur.handles[2] : next.handles[0]

  const posInUnitSpace =
    cur.position + (next.position - cur.position) * posInDiffSpace

  const valInDiffSpace =
    props.which === 'left' ? cur.handles[3] : next.handles[1]

  const curValue = props.isScalar ? (cur.value as number) : 0
  const nextValue = props.isScalar ? (next.value as number) : 1

  const value = curValue + (nextValue - curValue) * valInDiffSpace

  const valInExtremumSpace = props.extremumSpace.fromValueSpace(value)

  const heightInExtremumSpace =
    valInExtremumSpace -
    props.extremumSpace.fromValueSpace(
      props.which === 'left' ? curValue : nextValue,
    )

  const lineTransform = transformBox(
    props.which === 'left' ? cur.position : next.position,
    props.extremumSpace.fromValueSpace(
      props.which === 'left' ? curValue : nextValue,
    ),
    posInUnitSpace - (props.which === 'left' ? cur.position : next.position),
    heightInExtremumSpace,
  )

  return (
    <g>
      <HitZone
        data-graph-handle={props.which}
        ref={ref}
        style={{
          // @ts-ignore
          cx: `calc(var(--unitSpaceToScaledSpaceMultiplier) * ${posInUnitSpace} * 1px)`,
          cy: `calc((var(--graphEditorVerticalSpace) - var(--graphEditorVerticalSpace) * ${valInExtremumSpace}) * 1px)`,
        }}
      ></HitZone>
      <Circle
        style={{
          // @ts-ignore
          cx: `calc(var(--unitSpaceToScaledSpaceMultiplier) * ${posInUnitSpace} * 1px)`,
          cy: `calc((var(--graphEditorVerticalSpace) - var(--graphEditorVerticalSpace) * ${valInExtremumSpace}) * 1px)`,
        }}
      ></Circle>
      <Line
        d="M 0 0 L 1 1"
        style={{
          transform: lineTransform,
        }}
      />
      {contextMenu}
    </g>
  )
}

export default CurveHandle

function useOurDrags(node: SVGCircleElement | null, props: IProps): void {
  const propsRef = useRef(props)
  propsRef.current = props

  const handlers = useMemo<Parameters<typeof useDrag>[1]>(() => {
    function start(
      event: MouseEvent,
      remote: boolean,
    ):
      | import('@dreamerbird/workbench/uiComponents/useDrag').DragHandlers
      | false {
      const current = propsRef.current
      const originalFrames = keyframeUtils.getSortedKeyframesCached(
        current.trackData.keyframes,
      )
      const shared = remote
        ? captureGraphDrag(
            current,
            originalFrames.slice(current.index, current.index + 2),
          )
        : undefined
      if (remote && !shared) return false
      let tempTransaction: CommitOrDiscardOrRecapture | undefined

      const propsAtStartOfDrag = propsRef.current

      const scaledToUnitSpace = val(
        propsAtStartOfDrag.layoutP.scaledSpace.toUnitSpace,
      )
      const verticalToExtremumSpace = val(
        propsAtStartOfDrag.layoutP.graphEditorVerticalSpace.toExtremumSpace,
      )

      const unlockExtremums = propsAtStartOfDrag.extremumSpace.lock()

      return {
        onDrag(dxInScaledSpace, dy) {
          if (tempTransaction) {
            tempTransaction.discard()
            tempTransaction = undefined
          }

          const {index, trackData} = propsAtStartOfDrag
          const sortedKeyframes = keyframeUtils.getSortedKeyframesCached(
            trackData.keyframes,
          )
          const cur = sortedKeyframes[index]
          const next = sortedKeyframes[index + 1]

          const dPosInUnitSpace = scaledToUnitSpace(dxInScaledSpace)
          let dPosInKeyframeDiffSpace =
            dPosInUnitSpace / (next.position - cur.position)

          const dyInVerticalSpace = -dy
          const dYInExtremumSpace = verticalToExtremumSpace(dyInVerticalSpace)

          const dYInValueSpace =
            propsAtStartOfDrag.extremumSpace.deltaToValueSpace(
              dYInExtremumSpace,
            )

          const curValue = props.isScalar ? (cur.value as number) : 0
          const nextValue = props.isScalar ? (next.value as number) : 1
          const dyInKeyframeDiffSpace = dYInValueSpace / (nextValue - curValue)

          if (propsAtStartOfDrag.which === 'left') {
            const handleX = clamp(
              cur.handles[2] + dPosInKeyframeDiffSpace,
              0,
              1,
            )
            const handleY = cur.handles[3] + dyInKeyframeDiffSpace

            if (shared) {
              shared.preview([
                {
                  ...cur,
                  handles: [cur.handles[0], cur.handles[1], handleX, handleY],
                },
              ])
              return
            }
            tempTransaction = getWorkbench()!.tempTransaction(
              ({stateEditors}) => {
                stateEditors.coreByProject.historic.sheetsById.sequence.replaceKeyframes(
                  {
                    ...propsAtStartOfDrag.sheetObject.address,
                    snappingFunction: val(
                      propsAtStartOfDrag.layoutP.sheet,
                    ).getSequence().closestGridPosition,
                    trackId: propsAtStartOfDrag.trackId,
                    keyframes: [
                      {
                        ...cur,
                        handles: [
                          cur.handles[0],
                          cur.handles[1],
                          handleX,
                          handleY,
                        ],
                      },
                    ],
                  },
                )
              },
            )
          } else {
            const handleX = clamp(
              next.handles[0] + dPosInKeyframeDiffSpace,
              0,
              1,
            )
            const handleY = next.handles[1] + dyInKeyframeDiffSpace

            if (shared) {
              shared.preview([
                {
                  ...next,
                  handles: [handleX, handleY, next.handles[2], next.handles[3]],
                },
              ])
              return
            }
            tempTransaction = getWorkbench()!.tempTransaction(
              ({stateEditors}) => {
                stateEditors.coreByProject.historic.sheetsById.sequence.replaceKeyframes(
                  {
                    ...propsAtStartOfDrag.sheetObject.address,
                    trackId: propsAtStartOfDrag.trackId,
                    snappingFunction: val(
                      propsAtStartOfDrag.layoutP.sheet,
                    ).getSequence().closestGridPosition,
                    keyframes: [
                      {
                        ...next,
                        handles: [
                          handleX,
                          handleY,
                          next.handles[2],
                          next.handles[3],
                        ],
                      },
                    ],
                  },
                )
              },
            )
          }
        },
        onDragEnd(dragHappened) {
          unlockExtremums()
          if (shared) {
            void shared.end(dragHappened)
            return
          }
          if (dragHappened) {
            if (tempTransaction) {
              tempTransaction.commit()
            }
          } else {
            if (tempTransaction) {
              tempTransaction.discard()
            }
          }
        },
      }
    }
    return {
      debugName: 'CurveHandler/useOurDrags',
      lockCSSCursorTo: 'move',
      cancelOnEscape: true,
      onDragStart: (event) => start(event, false),
      onReadOnlyDragStart: (event) => start(event, true),
    }
  }, [])

  useDrag(node, {...handlers, projectId: props.sheetObject.address.projectId})
}

function useOurContextMenu(node: SVGCircleElement | null, props: IProps) {
  return useContextMenu(node, {
    projectId: props.sheetObject.address.projectId,
    readOnlyItems: () => {
      const captured = captureSharedSelection(val(props.layoutP), undefined, [
        {
          objectKey: props.sheetObject.address.objectKey,
          trackId: props.trackId,
          keyframeId: props.keyframe.id,
        },
      ])
      if (captured)
        return [{type: 'normal', label: 'Delete', callback: captured.remove}]
    },
    items: () => {
      return [
        {
          type: 'normal',
          label: 'Delete',
          callback: () => {
            getWorkbench()!.transaction(({stateEditors}) => {
              stateEditors.coreByProject.historic.sheetsById.sequence.deleteKeyframes(
                {
                  ...props.sheetObject.address,
                  keyframeIds: [props.keyframe.id],
                  trackId: props.trackId,
                },
              )
            })
          },
        },
      ]
    },
  })
}
