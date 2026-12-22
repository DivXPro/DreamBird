import {captureSharedSelection, sharedPaste} from './sharedSelection'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {CommitOrDiscardOrRecapture} from '@dreamerbird/workbench/StudioStore/StudioStore'
import {registerShortcuts} from '@dreamerbird/workbench/interaction'
import useDrag from '@dreamerbird/workbench/uiComponents/useDrag'
import useKeyDown from '@dreamerbird/workbench/uiComponents/useKeyDown'
import useValToAtom from '@dreamerbird/workbench/uiComponents/useValToAtom'
import mutableSetDeep from '@dreamerbird/utils/mutableSetDeep'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import {usePrism} from '@dreamerbird/react'
import type {$IntentionalAny} from '@dreamerbird/core/types/public'
import type {Pointer} from '@dreamerbird/dataverse'
import {val} from '@dreamerbird/dataverse'
import React, {useEffect, useMemo, useRef} from 'react'
import styled from 'styled-components'
import type {
  DopeSheetSelection,
  SequenceEditorPanelLayout,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/layout'
import type {
  SequenceEditorTree_AllRowTypes,
  SequenceEditorTree_PropWithChildren,
  SequenceEditorTree_Sheet,
  SequenceEditorTree_SheetObject,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree'
import DopeSnap from '@dreamerbird/workbench/panels/SequenceEditorPanel/RightOverlay/DopeSnap'
import {collectAggregateKeyframesInPrism} from './collectAggregateKeyframes'
import type {flatSelectionKeyframeIds} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/selections'
import {isProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'
import type {ILogger, IUtilLogger} from '@dreamerbird/utils/logger'
import {useLogger} from '@dreamerbird/workbench/uiComponents/useLogger'
import {__private} from '@dreamerbird/core'

const {keyframeUtils} = __private

const HITBOX_SIZE_PX = 5

const Container = styled.div<{$isShiftDown: boolean}>`
  cursor: ${(props) => (props.$isShiftDown ? 'cell' : 'default')};
`

const DopeSheetSelectionView: React.FC<{
  layoutP: Pointer<SequenceEditorPanelLayout>
  height: number
  children: React.ReactNode
}> = ({layoutP, children, height}) => {
  const [containerRef, containerNode] = useRefAndState<HTMLDivElement | null>(
    null,
  )
  useEffect(
    () =>
      registerShortcuts('timeline', (event) => {
        if (
          (event.metaKey || event.ctrlKey) &&
          !event.altKey &&
          !event.shiftKey &&
          ['KeyC', 'KeyV', 'KeyD'].includes(event.code) &&
          isProjectReadOnly(val(layoutP.sheet).address.projectId)
        ) {
          const layout = val(layoutP)
          const selection = layout.selectionAtom.get().current
          if (event.code !== 'KeyV' && !selection) return
          event.preventDefault()
          if (event.repeat) return
          if (event.code === 'KeyV') void sharedPaste(layout)?.()
          else {
            const captured = captureSharedSelection(layout, selection)
            if (event.code === 'KeyC') captured?.copy()
            else void captured?.duplicate()
          }
          return
        }
        if (
          event.altKey ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.repeat
        )
          return
        const remove = event.key === 'Delete' || event.key === 'Backspace'
        if (!remove && event.key !== 'Escape') return
        const selection = val(layoutP.selectionAtom)
        const current = selection.get().current
        if (!current) return
        event.preventDefault()
        if (remove) {
          if (isProjectReadOnly(val(layoutP.sheet).address.projectId)) {
            void captureSharedSelection(val(layoutP), current)?.remove()
            return
          }
          current.delete()
        }
        selection.set({current: undefined})
      }),
    [layoutP],
  )
  const isShiftDown = useKeyDown('Shift')
  const selectionBounds = useCaptureSelection(layoutP, containerNode)
  const selectionBoundsRef = useRef<typeof selectionBounds>(selectionBounds)
  selectionBoundsRef.current = selectionBounds

  return (
    <Container
      style={{height: height + 'px'}}
      ref={containerRef}
      $isShiftDown={isShiftDown}
      className="selectionview"
    >
      {selectionBounds && (
        <SelectionRectangle state={selectionBounds} layoutP={layoutP} />
      )}
      {children}
    </Container>
  )
}

/**
 * The horizontal and vertical bounds of the selection, each represented by a tuple in the form of [from, to].
 */
type SelectionBounds = {
  /**
   * The horizontal bounds of the selection as a tuple of "from" and "to" coordinates, "from" representing the start of the drag.
   *
   * TODO - use nominal types here to clarify which space these numbers are in
   */
  h: [from: number, to: number]
  /**
   * The vertical bounds of the selection as a tuple of "from" and "to" coordinates, "from" representing the start of the drag.
   */
  v: [from: number, to: number]
}

function useCaptureSelection(
  layoutP: Pointer<SequenceEditorPanelLayout>,
  containerNode: HTMLDivElement | null,
) {
  const [ref, state] = useRefAndState<SelectionBounds | null>(null)

  const logger = useLogger('useCaptureSelection')

  useDrag(
    containerNode,
    useMemo((): Parameters<typeof useDrag>[1] => {
      return {
        debugName: 'DopeSheetSelectionView/useCaptureSelection',
        dontBlockMouseDown: true,
        lockCSSCursorTo: 'cell',
        onDragStart(event) {
          if (!event.shiftKey || event.target instanceof HTMLInputElement) {
            return false
          }
          const rect = containerNode!.getBoundingClientRect()

          // all the `val()` calls here are meant to be read cold

          const posInScaledSpace =
            event.clientX -
            rect.left -
            // selection is happening in left padded space, convert it to normal space
            val(layoutP.scaledSpace.leftPadding)

          const posInUnitSpace = val(layoutP.scaledSpace.toUnitSpace)(
            posInScaledSpace,
          )

          ref.current = {
            h: [posInUnitSpace, posInUnitSpace],
            v: [event.clientY - rect.top, event.clientY - rect.top],
          }

          const selectionAtom = val(layoutP.selectionAtom)
          const previous = selectionAtom.get()
          const marquee = {previous: previous.current}
          selectionAtom.set({marquee})

          return {
            onDrag(_dx, _dy, event) {
              // const state = ref.current!
              const rect = containerNode!.getBoundingClientRect()

              const posInScaledSpace =
                event.clientX -
                rect.left -
                // selection is happening in left padded space, convert it to normal space
                val(layoutP.scaledSpace.leftPadding)

              const posInUnitSpace = val(layoutP.scaledSpace.toUnitSpace)(
                posInScaledSpace,
              )

              ref.current = {
                h: [ref.current!.h[0], posInUnitSpace],
                v: [ref.current!.v[0], event.clientY - rect.top],
              }

              const selection = utils.boundsToSelection(
                logger,
                val(layoutP),
                ref.current,
              )
              selectionAtom.set({current: selection, marquee})
            },
            onDragCancel() {
              selectionAtom.set(previous)
            },
            onDragEnd(_dragHappened) {
              selectionAtom.set({current: selectionAtom.get().current})
              ref.current = null
            },
          }
        },
      }
    }, [layoutP, containerNode, ref]),
  )

  return state
}

export function selectKeyframes(
  layout: SequenceEditorPanelLayout,
  keys: ReturnType<typeof flatSelectionKeyframeIds>,
) {
  const byObjectKey: DopeSheetSelection['byObjectKey'] = {}
  for (const {objectKey, trackId, keyframeId} of keys) {
    mutableSetDeep(
      byObjectKey,
      (selection) =>
        selection[objectKey].byTrackId[trackId].byKeyframeId[keyframeId],
      true,
    )
  }
  layout.selectionAtom.set({
    current: utils.createSelection(layout, byObjectKey),
  })
}

namespace utils {
  const collectForAggregatedChildren = (
    logger: IUtilLogger,
    layout: SequenceEditorPanelLayout,
    leaf:
      | SequenceEditorTree_SheetObject
      | SequenceEditorTree_PropWithChildren
      | SequenceEditorTree_Sheet,
    bounds: SelectionBounds,
    selectionByObjectKey: DopeSheetSelection['byObjectKey'],
  ) => {
    const aggregatedKeyframes = collectAggregateKeyframesInPrism(leaf)

    if (
      leaf.top + leaf.nodeHeight / 2 + HITBOX_SIZE_PX > bounds.v[0] &&
      leaf.top + leaf.nodeHeight / 2 - HITBOX_SIZE_PX < bounds.v[1]
    ) {
      for (const [position, keyframes] of aggregatedKeyframes.byPosition) {
        const hitboxWidth = layout.scaledSpace.toUnitSpace(HITBOX_SIZE_PX)
        const isHitboxOutsideSelection =
          position + hitboxWidth <= bounds.h[0] ||
          position - hitboxWidth >= bounds.h[1]
        if (isHitboxOutsideSelection) continue

        for (const keyframeWithTrack of keyframes) {
          mutableSetDeep(
            selectionByObjectKey,
            (selectionByObjectKeyP) =>
              // convenience for accessing a deep path which might not actually exist
              // through the use of pointer proxy (so we don't have to deal with undeifned )
              selectionByObjectKeyP[
                keyframeWithTrack.track.sheetObject.address.objectKey
              ].byTrackId[keyframeWithTrack.track.id].byKeyframeId[
                keyframeWithTrack.kf.id
              ],
            true,
          )
        }
      }
    }

    collectChildren(logger, layout, leaf, bounds, selectionByObjectKey)
  }

  const collectorByLeafType: {
    [K in SequenceEditorTree_AllRowTypes['type']]?: (
      logger: IUtilLogger,
      layout: SequenceEditorPanelLayout,
      leaf: Extract<SequenceEditorTree_AllRowTypes, {type: K}>,
      bounds: SelectionBounds,
      selectionByObjectKey: DopeSheetSelection['byObjectKey'],
    ) => void
  } = {
    sheet(logger, layout, leaf, bounds, selectionByObjectKey) {
      collectForAggregatedChildren(
        logger,
        layout,
        leaf,
        bounds,
        selectionByObjectKey,
      )
    },
    propWithChildren(logger, layout, leaf, bounds, selectionByObjectKey) {
      collectForAggregatedChildren(
        logger,
        layout,
        leaf,
        bounds,
        selectionByObjectKey,
      )
    },
    sheetObject(logger, layout, leaf, bounds, selectionByObjectKey) {
      collectForAggregatedChildren(
        logger,
        layout,
        leaf,
        bounds,
        selectionByObjectKey,
      )
    },
    primitiveProp(logger, layout, leaf, bounds, selectionByObjectKey) {
      const {sheetObject, trackId} = leaf
      const trackData = val(
        getWorkbench().atomP.historic.coreByProject[
          sheetObject.address.projectId
        ].sheetsById[sheetObject.address.sheetId].sequence.tracksByObject[
          sheetObject.address.objectKey
        ].trackData[trackId],
      )!

      if (
        bounds.v[0] >
          leaf.top + leaf.heightIncludingChildren / 2 + HITBOX_SIZE_PX ||
        leaf.top + leaf.heightIncludingChildren / 2 - HITBOX_SIZE_PX >
          bounds.v[1]
      ) {
        return
      }

      for (const kf of keyframeUtils.getSortedKeyframesCached(
        trackData.keyframes,
      )) {
        if (
          kf.position + layout.scaledSpace.toUnitSpace(HITBOX_SIZE_PX) <=
          bounds.h[0]
        )
          continue
        if (
          kf.position - layout.scaledSpace.toUnitSpace(HITBOX_SIZE_PX) >=
          bounds.h[1]
        )
          break

        mutableSetDeep(
          selectionByObjectKey,
          (selectionByObjectKeyP) =>
            // convenience for accessing a deep path which might not actually exist
            // through the use of pointer proxy (so we don't have to deal with undeifned )
            selectionByObjectKeyP[sheetObject.address.objectKey].byTrackId[
              trackId
            ].byKeyframeId[kf.id],
          true,
        )
      }
    },
  }

  const collectChildren = (
    logger: IUtilLogger,
    layout: SequenceEditorPanelLayout,
    leaf: SequenceEditorTree_AllRowTypes,
    bounds: SelectionBounds,
    selectionByObjectKey: DopeSheetSelection['byObjectKey'],
  ) => {
    if ('children' in leaf) {
      for (const sub of leaf.children) {
        collectFromAnyLeaf(logger, layout, sub, bounds, selectionByObjectKey)
      }
    }
  }

  function collectFromAnyLeaf(
    logger: IUtilLogger,
    layout: SequenceEditorPanelLayout,
    leaf: SequenceEditorTree_AllRowTypes,
    bounds: SelectionBounds,
    selectionByObjectKey: DopeSheetSelection['byObjectKey'],
  ) {
    // don't collect from non rendered
    if (!leaf.shouldRender) return

    if (
      bounds.v[0] > leaf.top + leaf.heightIncludingChildren ||
      leaf.top > bounds.v[1]
    ) {
      return
    }
    const collector = collectorByLeafType[leaf.type]
    if (collector) {
      collector(
        logger,
        layout,
        leaf as $IntentionalAny,
        bounds,
        selectionByObjectKey,
      )
    } else {
      collectChildren(logger, layout, leaf, bounds, selectionByObjectKey)
    }
  }

  export function boundsToSelection(
    logger: ILogger,
    layout: SequenceEditorPanelLayout,
    bounds: SelectionBounds,
  ): DopeSheetSelection {
    const selectionByObjectKey: DopeSheetSelection['byObjectKey'] = {}
    bounds = sortBounds(bounds)

    const tree = layout.tree
    collectFromAnyLeaf(
      logger.utilFor.internal(),
      layout,
      tree,
      bounds,
      selectionByObjectKey,
    )
    return createSelection(layout, selectionByObjectKey)
  }

  export function createSelection(
    layout: SequenceEditorPanelLayout,
    selectionByObjectKey: DopeSheetSelection['byObjectKey'],
  ): DopeSheetSelection {
    const sheet = layout.tree.sheet
    return {
      type: 'DopeSheetSelection',
      byObjectKey: selectionByObjectKey,
      getDragHandlers(origin) {
        return {
          debugName: 'DopeSheetSelectionView/boundsToSelection',
          onDragStart() {
            if (isProjectReadOnly(sheet.address.projectId)) return false
            let tempTransaction: CommitOrDiscardOrRecapture | undefined

            const toUnitSpace = layout.scaledSpace.toUnitSpace

            return {
              onDrag(dx, _, event) {
                if (tempTransaction) {
                  tempTransaction.discard()
                  tempTransaction = undefined
                }

                const snapPos = DopeSnap.checkIfMouseEventSnapToPos(event, {
                  ignore: origin.domNode,
                })

                const delta =
                  snapPos != null
                    ? snapPos - origin.positionAtStartOfDrag
                    : toUnitSpace(dx)

                tempTransaction = getWorkbench().tempTransaction(
                  ({stateEditors}) => {
                    const transformKeyframes =
                      stateEditors.coreByProject.historic.sheetsById.sequence
                        .transformKeyframes

                    for (const objectKey of Object.keys(selectionByObjectKey)) {
                      const {byTrackId} = selectionByObjectKey[objectKey]!
                      for (const trackId of Object.keys(byTrackId)) {
                        const {byKeyframeId} = byTrackId[trackId]!
                        transformKeyframes({
                          trackId,
                          keyframeIds: Object.keys(byKeyframeId),
                          translate: delta,
                          scale: 1,
                          origin: 0,
                          snappingFunction:
                            sheet.getSequence().closestGridPosition,
                          objectKey,
                          projectId: origin.projectId,
                          sheetId: origin.sheetId,
                        })
                      }
                    }
                  },
                )
              },
              onDragEnd(dragHappened) {
                if (dragHappened) tempTransaction?.commit()
                else tempTransaction?.discard()
              },
            }
          },
        }
      },
      delete() {
        if (isProjectReadOnly(sheet.address.projectId)) return
        getWorkbench().transaction(({stateEditors}) => {
          const deleteKeyframes =
            stateEditors.coreByProject.historic.sheetsById.sequence
              .deleteKeyframes

          for (const objectKey of Object.keys(selectionByObjectKey)) {
            const {byTrackId} = selectionByObjectKey[objectKey]!
            for (const trackId of Object.keys(byTrackId)) {
              const {byKeyframeId} = byTrackId[trackId]!
              deleteKeyframes({
                ...sheet.address,
                objectKey,
                trackId,
                keyframeIds: Object.keys(byKeyframeId),
              })
            }
          }
        })
      },
    }
  }
}

const SelectionRectangleDiv = styled.div`
  position: absolute;
  background: var(--theatre-ui-selected, rgba(255, 255, 255, 0.1));
  border: 1px dashed var(--theatre-ui-selected-border, rgba(255, 255, 255, 0.4));
  box-sizing: border-box;
`

const sortBounds = (b: SelectionBounds): SelectionBounds => {
  return {
    h: [...b.h].sort((a, b) => a - b) as SelectionBounds['h'],
    v: [...b.v].sort((a, b) => a - b) as SelectionBounds['v'],
  }
}

const SelectionRectangle: React.FC<{
  state: SelectionBounds
  layoutP: Pointer<SequenceEditorPanelLayout>
}> = ({state, layoutP}) => {
  const atom = useValToAtom(state)

  return usePrism(() => {
    const state = val(atom.pointer)
    const sorted = sortBounds(state)

    const unitSpaceToScaledSpace = val(layoutP.scaledSpace.fromUnitSpace)
    const leftPadding = val(layoutP.scaledSpace.leftPadding)

    const positionsInScaledSpace = sorted.h
      .map(unitSpaceToScaledSpace)
      // bounds are in normal space, convert them left-padded space
      .map((coord) => coord + leftPadding)

    const top = sorted.v[0]
    const height = sorted.v[1] - sorted.v[0]

    const left = positionsInScaledSpace[0]
    const width = positionsInScaledSpace[1] - positionsInScaledSpace[0]

    return (
      <SelectionRectangleDiv
        style={{
          top: top + 'px',
          height: height + 'px',
          left: left + 'px',
          width: width + 'px',
        }}
      ></SelectionRectangleDiv>
    )
  }, [layoutP, atom])
}

export default DopeSheetSelectionView
