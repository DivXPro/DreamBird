import {
  aggregateAddresses,
  captureSharedSelection,
  sharedPasteItems,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/sharedSelection'
import type {
  DopeSheetSelection,
  SequenceEditorPanelLayout,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/layout'
import type {
  SequenceEditorTree_PropWithChildren,
  SequenceEditorTree_Sheet,
  SequenceEditorTree_SheetObject,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree'
import {usePrism, useVal} from '@dreamerbird/react'
import type {Prism, Pointer} from '@dreamerbird/dataverse'
import {prism, val, pointerToPrism} from '@dreamerbird/dataverse'
import React, {useMemo, Fragment} from 'react'
import styled from 'styled-components'
import useContextMenu from '@dreamerbird/workbench/uiComponents/simpleContextMenu/useContextMenu'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import type {
  IAggregateKeyframesAtPosition,
  IAggregateKeyframeEditorProps,
} from './AggregateKeyframeEditor/AggregateKeyframeEditor'
import AggregateKeyframeEditor from './AggregateKeyframeEditor/AggregateKeyframeEditor'
import type {
  AggregatedKeyframes,
  KeyframeWithTrack,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/collectAggregateKeyframes'
import {collectAggregateSnapPositionsObjectOrCompound} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/collectAggregateKeyframes'
import {useLogger} from '@dreamerbird/workbench/uiComponents/useLogger'
import {getAggregateKeyframeEditorUtilsPrismFn} from './AggregateKeyframeEditor/useAggregateKeyframeEditorUtils'
import DopeSnap from '@dreamerbird/workbench/panels/SequenceEditorPanel/RightOverlay/DopeSnap'
import type {DragOpts} from '@dreamerbird/workbench/uiComponents/useDrag'
import type {CommitOrDiscardOrRecapture} from '@dreamerbird/workbench/StudioStore/StudioStore'
import useDrag from '@dreamerbird/workbench/uiComponents/useDrag'
import {useLockFrameStampPositionRef} from '@dreamerbird/workbench/panels/SequenceEditorPanel/FrameStampPositionProvider'
import {useCssCursorLock} from '@dreamerbird/workbench/uiComponents/PointerEventsHandler'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {SheetObjectAddress} from '@dreamerbird/core/types/public'
import {
  decodePathToProp,
  encodePathToProp,
  doesPathStartWith,
} from '@dreamerbird/utils/pathToProp'
import type {
  ObjectAddressKey,
  ProjectId,
  SequenceTrackId,
} from '@dreamerbird/core/types/public'
import type Sequence from '@dreamerbird/core/sequences/Sequence'
import KeyframeSnapTarget, {
  snapPositionsStateD,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/KeyframeSnapTarget'
import {emptyObject} from '@dreamerbird/utils'
import type {KeyframeWithPathToPropFromCommonRoot} from '@dreamerbird/core/types/private'
import {
  collectKeyframeSnapPositions,
  snapToNone,
  snapToSome,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/KeyframeSnapTarget'
import {collectAggregateSnapPositionsSheet} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/collectAggregateKeyframes'
import type {BasicKeyframe} from '@dreamerbird/core/types/public'
import type {ContextMenuItem} from '@dreamerbird/workbench/uiComponents/chordial/chordialInternals'
import {isProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'

const AggregatedKeyframeTrackContainer = styled.div`
  position: relative;
  height: 100%;
  width: 100%;
`

type IAggregatedKeyframeTracksProps = {
  viewModel:
    | SequenceEditorTree_PropWithChildren
    | SequenceEditorTree_SheetObject
    | SequenceEditorTree_Sheet
  aggregatedKeyframes: AggregatedKeyframes
  layoutP: Pointer<SequenceEditorPanelLayout>
}

type _AggSelection = {
  selectedPositions: Map<number, AggregateKeyframePositionIsSelected>
  selection: DopeSheetSelection | undefined
}

const EMPTY_SELECTION: _AggSelection = Object.freeze({
  selectedPositions: new Map(),
  selection: undefined,
})

function AggregatedKeyframeTrack_memo(props: IAggregatedKeyframeTracksProps) {
  const {layoutP, aggregatedKeyframes, viewModel} = props
  const logger = useLogger('AggregatedKeyframeTrack')
  const [containerRef, containerNode] = useRefAndState<HTMLDivElement | null>(
    null,
  )

  const {selectedPositions, selection} = useCollectedSelectedPositions(
    layoutP,
    aggregatedKeyframes,
  )

  const [contextMenu, _, isOpen] = useAggregatedKeyframeTrackContextMenu(
    containerNode,
    props,
    () => logger._debug('see aggregatedKeyframes', props.aggregatedKeyframes),
  )

  const posKfs: IAggregateKeyframesAtPosition[] = useMemo(
    () =>
      [...aggregatedKeyframes.byPosition.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(
          ([position, keyframes]): IAggregateKeyframesAtPosition => ({
            position,
            keyframes,
            selected: selectedPositions.get(position),
            allHere: keyframes.length === aggregatedKeyframes.tracks.length,
          }),
        ),
    [aggregatedKeyframes, selectedPositions],
  )

  const snapPositionsState = useVal(snapPositionsStateD)

  const snapToAllKeyframes = snapPositionsState.mode === 'snapToAll'

  const snapPositions =
    snapPositionsState.mode === 'snapToSome'
      ? snapPositionsState.positions
      : emptyObject

  const aggregateSnapPositions = useMemo(
    () =>
      viewModel.type === 'sheet'
        ? collectAggregateSnapPositionsSheet(viewModel, snapPositions)
        : collectAggregateSnapPositionsObjectOrCompound(
            viewModel,
            snapPositions,
          ),
    [snapPositions],
  )

  const snapTargets = aggregateSnapPositions.map((position) => (
    <KeyframeSnapTarget
      key={'snap-target-' + position}
      layoutP={layoutP}
      leaf={viewModel}
      position={position}
    />
  ))

  const keyframeEditorProps = useMemo(
    () =>
      posKfs.map(
        (
          {position, keyframes},
          index,
        ): {editorProps: IAggregateKeyframeEditorProps; position: number} => ({
          position,
          editorProps: {
            index,
            layoutP,
            viewModel,
            aggregateKeyframes: posKfs,
            selection: selectedPositions.has(position) ? selection : undefined,
          },
        }),
      ),
    [posKfs, viewModel, selectedPositions],
  )

  const [isDragging] = useDragForAggregateKeyframeDot(
    containerNode,
    viewModel.type === 'sheet'
      ? viewModel.sheet.address.projectId
      : viewModel.sheetObject.address.projectId,
    (position) => {
      return keyframeEditorProps.find(
        (editorProp) => editorProp.position === position,
      )?.editorProps
    },
    {
      onClickFromDrag(dragStartEvent) {
        // TODO Aggregate inline keyframe editor
        // openEditor(dragStartEvent, ref.current!)
      },
    },
  )

  const keyframeEditors = keyframeEditorProps.map((props) => (
    <Fragment key={props.position}>
      {snapToAllKeyframes && (
        <KeyframeSnapTarget
          layoutP={layoutP}
          leaf={viewModel}
          position={props.position}
        />
      )}
      <AggregateKeyframeEditor {...props.editorProps} />
    </Fragment>
  ))

  return (
    <AggregatedKeyframeTrackContainer
      ref={containerRef}
      style={{
        background: isOpen ? 'var(--theatre-ui-selected, #444850)' : 'unset',
      }}
    >
      {keyframeEditors}
      {snapTargets}
      {contextMenu}
    </AggregatedKeyframeTrackContainer>
  )
}

const AggregatedKeyframeTrack = React.memo(AggregatedKeyframeTrack_memo)
export default AggregatedKeyframeTrack

export enum AggregateKeyframePositionIsSelected {
  AllSelected,
  AtLeastOneUnselected,
  NoneSelected,
}

const {AllSelected, AtLeastOneUnselected, NoneSelected} =
  AggregateKeyframePositionIsSelected

/** Helper to put together the selected positions */
function useCollectedSelectedPositions(
  layoutP: Pointer<SequenceEditorPanelLayout>,
  aggregatedKeyframes: AggregatedKeyframes,
): _AggSelection {
  return usePrism(
    () => val(collectedSelectedPositions(layoutP, aggregatedKeyframes)),
    [layoutP, aggregatedKeyframes],
  )
}

function collectedSelectedPositions(
  layoutP: Pointer<SequenceEditorPanelLayout>,
  aggregatedKeyframes: AggregatedKeyframes,
): Prism<_AggSelection> {
  return prism(() => {
    const selectionAtom = val(layoutP.selectionAtom)
    const selection = val(selectionAtom.pointer.current)
    if (!selection) return EMPTY_SELECTION

    const selectedAtPositions = new Map<
      number,
      AggregateKeyframePositionIsSelected
    >()

    for (const [position, kfsWithTrack] of aggregatedKeyframes.byPosition) {
      const positionIsSelected = allOrSomeOrNoneSelected(
        kfsWithTrack,
        selection,
      )
      if (
        positionIsSelected !== undefined &&
        positionIsSelected !== NoneSelected
      ) {
        selectedAtPositions.set(position, positionIsSelected)
      }
    }

    return {
      selectedPositions: selectedAtPositions,
      selection: val(selectionAtom.pointer.current),
    }
  })
}

function allOrSomeOrNoneSelected(
  keyframeWithTracks: KeyframeWithTrack[],
  selection: DopeSheetSelection,
): AggregateKeyframePositionIsSelected | undefined {
  let positionIsSelected: undefined | AggregateKeyframePositionIsSelected =
    undefined

  for (const {track, kf} of keyframeWithTracks) {
    const kfIsSelected =
      selection.byObjectKey[track.sheetObject.address.objectKey]?.byTrackId[
        track.id
      ]?.byKeyframeId?.[kf.id] === true
    if (positionIsSelected === undefined) {
      if (kfIsSelected) {
        positionIsSelected = AllSelected
      } else {
        positionIsSelected = NoneSelected
      }
    } else if (kfIsSelected) {
      if (positionIsSelected === NoneSelected) {
        positionIsSelected = AtLeastOneUnselected
      }
    } else {
      if (positionIsSelected === AllSelected) {
        positionIsSelected = AtLeastOneUnselected
      }
    }
  }
  return positionIsSelected
}

function useAggregatedKeyframeTrackContextMenu(
  node: HTMLDivElement | null,
  props: IAggregatedKeyframeTracksProps,
  debugOnOpen: () => void,
) {
  return useContextMenu(node, {
    onOpen: debugOnOpen,
    displayName: 'Aggregate Keyframe Track',
    projectId: val(props.layoutP.sheet.address.projectId),
    readOnlyItems: () => sharedPasteItems(val(props.layoutP), props.viewModel),
    items: () => {
      const selectionKeyframes =
        pointerToPrism(
          getWorkbench()!.atomP.ahistoric.clipboard.keyframesWithRelativePaths,
        ).getValue() ?? []

      return [pasteKeyframesContextMenuItem(props, selectionKeyframes)]
    },
  })
}

function pasteKeyframesContextMenuItem(
  props: IAggregatedKeyframeTracksProps,
  keyframes: KeyframeWithPathToPropFromCommonRoot[],
): ContextMenuItem {
  return {
    type: 'normal',
    label: 'Paste Keyframes',
    enabled: keyframes.length > 0,
    callback: () => {
      const sheet = val(props.layoutP.sheet)
      const sequence = sheet.getSequence()

      if (props.viewModel.type === 'sheet') {
        pasteKeyframesSheet(props.viewModel, keyframes, sequence)
      } else {
        pasteKeyframesObjectOrCompound(props.viewModel, keyframes, sequence)
      }
    },
  }
}

/**
 * Given a list of keyframes that contain paths relative to a common root,
 * (see `copyableKeyframesFromSelection`) this function pastes those keyframes
 * into tracks on either the object (if viewModel.type === 'sheetObject') or
 * the compound prop (if viewModel.type === 'propWithChildren').
 *
 * Our copy & paste behavior is currently roughly described in AGGREGATE_COPY_PASTE.md
 *
 * @see StudioAhistoricState.clipboard
 * @see setClipboardNestedKeyframes
 */
function pasteKeyframesSheet(
  viewModel: SequenceEditorTree_Sheet,
  keyframes: KeyframeWithPathToPropFromCommonRoot[],
  sequence: Sequence,
) {
  const {projectId, sheetId, sheetInstanceId} = viewModel.sheet.address

  const areKeyframesAllOnSingleTrack = keyframes.every(
    ({pathToProp}) => pathToProp.length === 0,
  )

  if (areKeyframesAllOnSingleTrack) {
    for (const object of viewModel.children.map((child) => child.sheetObject)) {
      const tracksByObject = pointerToPrism(
        getWorkbench().atomP.historic.coreByProject[projectId].sheetsById[
          sheetId
        ].sequence.tracksByObject[object.address.objectKey],
      ).getValue()

      const trackIdsOnObject = Object.keys(tracksByObject?.trackData ?? {})

      pasteKeyframesToMultipleTracks(
        object.address,
        trackIdsOnObject,
        keyframes,
        sequence,
      )
    }
  } else {
    const tracksByObject = pointerToPrism(
      getWorkbench().atomP.historic.coreByProject[projectId].sheetsById[sheetId]
        .sequence.tracksByObject,
    ).getValue()

    const placeableKeyframes = keyframes
      .map(({keyframe, pathToProp}) => {
        const objectKey = pathToProp[0] as ObjectAddressKey
        const relativePathToProp = pathToProp.slice(1)
        const pathToPropEncoded = encodePathToProp([...relativePathToProp])

        const trackIdByPropPath =
          tracksByObject?.[objectKey]?.trackIdByPropPath ?? {}

        const maybeTrackId = trackIdByPropPath[pathToPropEncoded]

        return maybeTrackId
          ? {
              keyframe,
              trackId: maybeTrackId,
              address: {
                objectKey,
                projectId,
                sheetId,
                sheetInstanceId,
              },
            }
          : null
      })
      .filter((result) => result !== null) as {
      keyframe: BasicKeyframe
      trackId: SequenceTrackId
      address: SheetObjectAddress
    }[]

    pasteKeyframesToSpecificTracks(placeableKeyframes, sequence)
  }
}

function pasteKeyframesObjectOrCompound(
  viewModel:
    | SequenceEditorTree_PropWithChildren
    | SequenceEditorTree_SheetObject,
  keyframes: KeyframeWithPathToPropFromCommonRoot[],
  sequence: Sequence,
) {
  const {projectId, sheetId, objectKey} = viewModel.sheetObject.address

  const trackRecords = pointerToPrism(
    getWorkbench().atomP.historic.coreByProject[projectId].sheetsById[sheetId]
      .sequence.tracksByObject[objectKey],
  ).getValue()

  const areKeyframesAllOnSingleTrack = keyframes.every(
    ({pathToProp}) => pathToProp.length === 0,
  )

  if (areKeyframesAllOnSingleTrack) {
    const trackIdsOnObject = Object.keys(trackRecords?.trackData ?? {})

    if (viewModel.type === 'sheetObject') {
      pasteKeyframesToMultipleTracks(
        viewModel.sheetObject.address,
        trackIdsOnObject,
        keyframes,
        sequence,
      )
    } else {
      const trackIdByPropPath = trackRecords?.trackIdByPropPath || {}

      const trackIdsOnCompoundProp = Object.entries(trackIdByPropPath)
        .filter(
          ([encodedPath, trackId]) =>
            trackId !== undefined &&
            doesPathStartWith(
              // e.g. a track with path `['position', 'x']` is under the compound track with path `['position']`
              decodePathToProp(encodedPath),
              viewModel.pathToProp,
            ),
        )
        .map(([encodedPath, trackId]) => trackId) as SequenceTrackId[]

      pasteKeyframesToMultipleTracks(
        viewModel.sheetObject.address,
        trackIdsOnCompoundProp,
        keyframes,
        sequence,
      )
    }
  } else {
    const trackIdByPropPath = trackRecords?.trackIdByPropPath || {}

    const rootPath =
      viewModel.type === 'propWithChildren' ? viewModel.pathToProp : []

    const placeableKeyframes = keyframes
      .map(({keyframe, pathToProp: relativePathToProp}) => {
        const pathToPropEncoded = encodePathToProp([
          ...rootPath,
          ...relativePathToProp,
        ])

        const maybeTrackId = trackIdByPropPath[pathToPropEncoded]

        return maybeTrackId
          ? {
              keyframe,
              trackId: maybeTrackId,
              address: viewModel.sheetObject.address,
            }
          : null
      })
      .filter((result) => result !== null) as {
      keyframe: BasicKeyframe
      trackId: SequenceTrackId
      address: SheetObjectAddress
    }[]

    pasteKeyframesToSpecificTracks(placeableKeyframes, sequence)
  }
}

function pasteKeyframesToMultipleTracks(
  address: SheetObjectAddress,
  trackIds: SequenceTrackId[],
  keyframes: KeyframeWithPathToPropFromCommonRoot[],
  sequence: Sequence,
) {
  if (isProjectReadOnly(address.projectId)) return
  sequence.position = sequence.closestGridPosition(sequence.position)
  const keyframeOffset = earliestKeyframe(
    keyframes.map(({keyframe}) => keyframe),
  )?.position!

  getWorkbench()!.transaction(({stateEditors}) => {
    for (const trackId of trackIds) {
      for (const {keyframe} of keyframes) {
        stateEditors.coreByProject.historic.sheetsById.sequence.setKeyframeAtPosition(
          {
            ...address,
            trackId,
            position: sequence.position + keyframe.position - keyframeOffset,
            handles: keyframe.handles,
            value: keyframe.value,
            snappingFunction: sequence.closestGridPosition,
            type: keyframe.type,
          },
        )
      }
    }
  })
}

function pasteKeyframesToSpecificTracks(
  keyframesWithTracksToPlaceThemIn: {
    keyframe: BasicKeyframe
    trackId: SequenceTrackId
    address: SheetObjectAddress
  }[],
  sequence: Sequence,
) {
  if (
    keyframesWithTracksToPlaceThemIn.some(({address}) =>
      isProjectReadOnly(address.projectId),
    )
  ) {
    return
  }
  sequence.position = sequence.closestGridPosition(sequence.position)
  const keyframeOffset = earliestKeyframe(
    keyframesWithTracksToPlaceThemIn.map(({keyframe}) => keyframe),
  )?.position!

  getWorkbench()!.transaction(({stateEditors}) => {
    for (const {
      keyframe,
      trackId,
      address,
    } of keyframesWithTracksToPlaceThemIn) {
      stateEditors.coreByProject.historic.sheetsById.sequence.setKeyframeAtPosition(
        {
          ...address,
          trackId,
          position: sequence.position + keyframe.position - keyframeOffset,
          handles: keyframe.handles,
          value: keyframe.value,
          snappingFunction: sequence.closestGridPosition,
          type: keyframe.type,
        },
      )
    }
  })
}

function earliestKeyframe(keyframes: BasicKeyframe[]) {
  let curEarliest: BasicKeyframe | null = null
  for (const keyframe of keyframes) {
    if (curEarliest === null || keyframe.position < curEarliest.position) {
      curEarliest = keyframe
    }
  }
  return curEarliest
}

function aggregateSnaps(
  props: IAggregateKeyframeEditorProps,
  keyframes: KeyframeWithTrack[],
) {
  const {projectId, sheetId} = val(props.layoutP.sheet).address
  const tracks = val(
    getWorkbench().atomP.historic.coreByProject[projectId].sheetsById[sheetId]
      .sequence.tracksByObject,
  )!
  return collectKeyframeSnapPositions(
    tracks,
    (frame, {trackId, objectKey}) =>
      !props.selection?.byObjectKey[objectKey]?.byTrackId[trackId]
        ?.byKeyframeId[frame.id] &&
      !keyframes.some(
        ({track, kf}) =>
          track.sheetObject.address.objectKey === objectKey &&
          track.id === trackId &&
          kf.id === frame.id,
      ),
  )
}

function useDragForAggregateKeyframeDot(
  containerNode: HTMLDivElement | null,
  projectId: ProjectId,
  getPropsForPosition: (
    position: number,
  ) => IAggregateKeyframeEditorProps | undefined,
  options: {
    /**
     * hmm: this is a hack so we can actually receive the
     * {@link MouseEvent} from the drag event handler and use
     * it for positioning the popup.
     */
    onClickFromDrag(dragStartEvent: MouseEvent): void
  },
): [isDragging: boolean] {
  const logger = useLogger('useDragForAggregateKeyframeDot')
  const frameStampLock = useLockFrameStampPositionRef()
  const useDragOpts = useMemo<DragOpts>(() => {
    return {
      debugName: 'AggregateKeyframeDot/useDragKeyframe',
      projectId,
      cancelOnEscape: true,
      onReadOnlyDragStart(event) {
        const node = event.target as HTMLElement
        const origin = Number(node.dataset.pos)
        const props = getPropsForPosition(origin)
        if (!props) return false
        const layout = val(props.layoutP)
        const keys = props.aggregateKeyframes[props.index].keyframes
        const shared = captureSharedSelection(
          layout,
          props.selection,
          aggregateAddresses(keys),
        )
        if (!shared) return false
        snapToSome(aggregateSnaps(props, keys))
        const drag = shared.drag()
        const grid = layout.sheet.getSequence().closestGridPosition
        frameStampLock(true, origin)
        return {
          onDrag(dx, _, event) {
            const target =
              DopeSnap.checkIfMouseEventSnapToPos(event, {ignore: node}) ??
              origin + layout.scaledSpace.toUnitSpace(dx)
            const time = grid(Math.max(0, target))
            frameStampLock(true, time)
            drag.preview(time)
          },
          onDragEnd(moved) {
            frameStampLock(false, -1)
            snapToNone()
            drag.end(moved)
          },
        }
      },
      onDragStart(event) {
        logger._debug('onDragStart', {target: event.target})
        const positionToFind = Number((event.target as HTMLElement).dataset.pos)
        const props = getPropsForPosition(positionToFind)
        if (!props) {
          logger._debug('no props found for ', {positionToFind})
          return false
        }

        frameStampLock(true, positionToFind)
        const keyframes = prism(
          getAggregateKeyframeEditorUtilsPrismFn(props),
        ).getValue().cur.keyframes

        const address =
          props.viewModel.type === 'sheet'
            ? props.viewModel.sheet.address
            : props.viewModel.sheetObject.address
        if (isProjectReadOnly(address.projectId)) return false

        snapToSome(aggregateSnaps(props, keyframes))

        if (
          props.selection &&
          props.aggregateKeyframes[props.index].selected ===
            AggregateKeyframePositionIsSelected.AllSelected
        ) {
          const {selection, viewModel} = props
          const handlers = selection
            .getDragHandlers({
              ...address,
              domNode: containerNode!,
              positionAtStartOfDrag: keyframes[0].kf.position,
            })
            .onDragStart(event)

          return (
            handlers && {
              ...handlers,
              onClick: options.onClickFromDrag,
              onDragEnd: (...args) => {
                frameStampLock(false, -1)
                handlers.onDragEnd?.(...args)
                snapToNone()
              },
            }
          )
        }

        const propsAtStartOfDrag = props
        const toUnitSpace = val(
          propsAtStartOfDrag.layoutP.scaledSpace.toUnitSpace,
        )

        let tempTransaction: CommitOrDiscardOrRecapture | undefined

        return {
          onDrag(dx, dy, event) {
            const newPosition = Math.max(
              // check if our event hovers over a [data-pos] element
              DopeSnap.checkIfMouseEventSnapToPos(event, {
                // ignore: node,
              }) ??
                // if we don't find snapping target, check the distance dragged + original position
                keyframes[0].kf.position + toUnitSpace(dx),
              // sanitize to minimum of zero
              0,
            )

            frameStampLock(true, newPosition)

            tempTransaction?.discard()
            tempTransaction = undefined
            tempTransaction = getWorkbench().tempTransaction(
              ({stateEditors}) => {
                for (const keyframe of keyframes) {
                  const original = keyframe.kf
                  stateEditors.coreByProject.historic.sheetsById.sequence.replaceKeyframes(
                    {
                      ...keyframe.track.sheetObject.address,
                      trackId: keyframe.track.id,
                      keyframes: [{...original, position: newPosition}],
                      snappingFunction: val(
                        propsAtStartOfDrag.layoutP.sheet,
                      ).getSequence().closestGridPosition,
                    },
                  )
                }
              },
            )
          },
          onDragEnd(dragHappened) {
            frameStampLock(false, -1)
            if (dragHappened) {
              tempTransaction?.commit()
            } else {
              tempTransaction?.discard()
            }

            snapToNone()
          },
          onClick(ev) {
            options.onClickFromDrag(ev)
          },
        }
      },
    }
  }, [getPropsForPosition, options.onClickFromDrag, projectId])

  const [isDragging] = useDrag(containerNode, useDragOpts)

  useCssCursorLock(isDragging, 'draggingPositionInSequenceEditor', 'ew-resize')

  return [isDragging]
}
