import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import getDeep from '@dreamerbird/utils/getDeep'
import {usePrism} from '@dreamerbird/react'
import type {$IntentionalAny} from '@dreamerbird/core/types/public'
import {getPointerParts, prism, val} from '@dreamerbird/dataverse'
import type {Pointer} from '@dreamerbird/dataverse'
import get from 'lodash-es/get'
import React from 'react'
import DefaultOrStaticValueIndicator from './DefaultValueIndicator'
import type {PropTypeConfig_Compound} from '@dreamerbird/core/types/public'
import type {SequenceTrackId} from '@dreamerbird/core/types/public'
import type {IPropPathToTrackIdTree} from '@dreamerbird/core/sheetObjects/SheetObjectTemplate'
import pointerDeep from '@dreamerbird/utils/pointerDeep'
import type {NearbyKeyframesControls} from './NextPrevKeyframeCursors'
import NextPrevKeyframeCursors from './NextPrevKeyframeCursors'
import {getNearbyKeyframesOfTrack} from './getNearbyKeyframesOfTrack'
import type {KeyframeWithTrack} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Right/collectAggregateKeyframes'
import {emptyObject} from '@dreamerbird/utils'
import {createStudioSheetItemKey} from '@dreamerbird/workbench/utils/createStudioSheetItemKey'
import type {ContextMenuItem} from '@dreamerbird/workbench/uiComponents/chordial/chordialInternals'
import {__private} from '@dreamerbird/core'
import {useI18n} from '@dreamerbird/workbench/i18n'
const {iteratePropType, compoundHasSimpleDescendants, isPropConfigComposite} =
  __private.propTypeUtils

import {capturePropertyEdit} from './propertyKeyframes'
import {useOutlineEditing, useProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'

interface CommonStuff {
  sharedProperty?: boolean
  beingScrubbed: boolean
  contextMenuItems: Array<ContextMenuItem>
  controlIndicators: React.ReactElement
}

/**
 * For compounds that have _no_ sequenced track in all of their descendants
 */
interface AllStatic extends CommonStuff {
  type: 'AllStatic'
}

/**
 * For compounds that have at least one sequenced track in their descendants
 */
interface HasSequences extends CommonStuff {
  type: 'HasSequences'
}

type Stuff = AllStatic | HasSequences

export function useEditingToolsForCompoundProp(
  pointerToProp: Pointer<{}>,
  obj: SheetObject,
  propConfig: PropTypeConfig_Compound<{}>,
): Stuff {
  const {t, language} = useI18n()
  const pathToProp = getPointerParts(pointerToProp).path

  const editor = useOutlineEditing(obj.address)
  const readOnly = useProjectReadOnly(obj.address.projectId)
  const tools = usePrism((): Stuff => {
    // if the compound has no simple descendants, then there isn't much the user can do with it
    if (!compoundHasSimpleDescendants(propConfig)) {
      return {
        type: 'AllStatic',
        beingScrubbed: false,
        contextMenuItems: [],
        controlIndicators: (
          <DefaultOrStaticValueIndicator
            hasStaticOverride={false}
            obj={obj}
            pathToProp={pathToProp}
            propConfig={propConfig}
          />
        ),
      }
    }

    /**
     * TODO This implementation is wrong because {@link stateEditors.studio.ephemeral.projects.stateByProjectId.stateBySheetId.stateByObjectKey.propsBeingScrubbed.flag}
     * does not prune empty objects
     */
    const someDescendantsBeingScrubbed = !!val(
      get(
        getWorkbench()!.atomP.ephemeral.projects.stateByProjectId[
          obj.address.projectId
        ].stateBySheetId[obj.address.sheetId].stateByObjectKey[
          obj.address.objectKey
        ].valuesBeingScrubbed,
        getPointerParts(pointerToProp).path,
      ),
    )

    const contextMenuItems: ContextMenuItem[] = []

    const common: CommonStuff = {
      beingScrubbed: someDescendantsBeingScrubbed,
      contextMenuItems,
      controlIndicators: <></>,
    }

    const validSequencedTracks = val(
      obj.template.getMapOfValidSequenceTracks_forStudio(),
    )

    const possibleSequenceTrackIds = getDeep(
      validSequencedTracks,
      pathToProp,
    ) as undefined | IPropPathToTrackIdTree

    const hasOneOrMoreSequencedTracks =
      possibleSequenceTrackIds !== undefined &&
      Object.keys(possibleSequenceTrackIds).length !== 0 // check if object is empty or undefined
    const listOfDescendantTrackIds: SequenceTrackId[] = []

    const allStaticOverrides = val(
      obj.template.getStaticButNotSequencedOverrides(),
    )
    const staticOverrides = getDeep(
      allStaticOverrides ?? emptyObject,
      pathToProp,
    )

    let hasStatics = staticOverrides !== undefined

    if (hasOneOrMoreSequencedTracks) {
      for (const descendant of iteratePropType(propConfig, [])) {
        if (isPropConfigComposite(descendant.conf)) continue
        const sequencedTrackIdBelongingToDescendant = getDeep(
          possibleSequenceTrackIds,
          descendant.path,
        ) as SequenceTrackId | undefined
        if (typeof sequencedTrackIdBelongingToDescendant !== 'string') {
          hasStatics = true
        } else {
          listOfDescendantTrackIds.push(sequencedTrackIdBelongingToDescendant)
        }
      }
    }

    if (hasStatics || hasOneOrMoreSequencedTracks) {
      contextMenuItems.push({
        type: 'normal',
        label: t('property.resetAll'),
        callback: () => {
          getWorkbench()!.transaction(({unset}) => {
            unset(pointerToProp)
          })
        },
      })
    }

    if (hasOneOrMoreSequencedTracks) {
      contextMenuItems.push({
        type: 'normal',
        label: t('property.makeAllStatic'),
        callback: () => {
          getWorkbench()!.transaction(({stateEditors}) => {
            for (const {path: subPath, conf} of iteratePropType(
              propConfig,
              [],
            )) {
              if (isPropConfigComposite(conf)) continue
              const propAddress = {
                ...obj.address,
                pathToProp: [...pathToProp, ...subPath],
              }
              const pointerToSub = pointerDeep(pointerToProp, subPath)

              stateEditors.coreByProject.historic.sheetsById.sequence.setPrimitivePropAsStatic(
                {
                  ...propAddress,
                  value: obj.getValueByPointer(pointerToSub as $IntentionalAny),
                },
              )
            }
          })
        },
      })
    }

    if (
      !hasOneOrMoreSequencedTracks ||
      (hasOneOrMoreSequencedTracks && hasStatics)
    ) {
      contextMenuItems.push({
        type: 'normal',
        label: t('property.addAllTracks'),
        callback: () => {
          getWorkbench()!.transaction(({stateEditors}) => {
            for (const {path, conf} of iteratePropType(
              propConfig,
              pathToProp,
            )) {
              if (isPropConfigComposite(conf)) continue
              const propAddress = {...obj.address, pathToProp: path}

              stateEditors.coreByProject.historic.sheetsById.sequence.setPrimitivePropAsSequenced(
                propAddress,
              )
            }
          })
        },
      })
    }

    if (hasOneOrMoreSequencedTracks) {
      const controlIndicators = prism.memo(
        `controlIndicators`,
        () => (
          <ControlIndicators
            {...{
              pointerToProp,
              obj,
              possibleSequenceTrackIds,
              listOfDescendantTrackIds,
            }}
          />
        ),
        [possibleSequenceTrackIds, listOfDescendantTrackIds],
      )

      const ret: HasSequences = {
        ...common,
        type: 'HasSequences',
        controlIndicators,
      }

      return ret
    } else {
      return {
        ...common,
        type: 'AllStatic',
        controlIndicators: (
          <DefaultOrStaticValueIndicator
            hasStaticOverride={hasStatics}
            obj={obj}
            pathToProp={pathToProp}
            propConfig={propConfig}
          />
        ),
      }
    }
  }, [pointerToProp, obj, propConfig, t, language])
  if (!readOnly || !editor) return tools
  const tracks = val(obj.template.getMapOfValidSequenceTracks_forStudio())
  const all: Pointer<any>[] = []
  const animated: Pointer<any>[] = []
  const untracked: Pointer<any>[] = []
  for (const {path, conf} of iteratePropType(propConfig, [])) {
    if (isPropConfigComposite(conf)) continue
    const pointer = pointerDeep(pointerToProp, path) as Pointer<any>
    all.push(pointer)
    if (typeof getDeep(tracks, [...pathToProp, ...path]) === 'string')
      animated.push(pointer)
    else untracked.push(pointer)
  }
  const reset = capturePropertyEdit(obj, all)
  const makeStatic = capturePropertyEdit(obj, animated)
  const addTrack = capturePropertyEdit(obj, untracked)
  const contextMenuItems: ContextMenuItem[] = []
  if (
    reset &&
    tools.contextMenuItems.some(
      (item) => item.type === 'normal' && item.label === t('property.resetAll'),
    )
  )
    contextMenuItems.push({
      type: 'normal',
      label: t('property.resetAll'),
      callback: () => {
        void reset.reset()
      },
    })
  if (makeStatic)
    contextMenuItems.push({
      type: 'normal',
      label: t('property.makeAllStatic'),
      callback: () => {
        void makeStatic.makeStatic()
      },
    })
  if (addTrack)
    contextMenuItems.push({
      type: 'normal',
      label: t('property.addAllTracks'),
      callback: () => {
        void addTrack.addTrack()
      },
    })
  return {
    ...tools,
    sharedProperty: contextMenuItems.length > 0,
    contextMenuItems,
    controlIndicators:
      tools.type === 'HasSequences'
        ? React.cloneElement(
            tools.controlIndicators as React.ReactElement<{
              sharedToggle?: () => void
            }>,
            {
              sharedToggle: makeStatic
                ? () => {
                    void capturePropertyEdit(obj, animated)?.toggle()
                  }
                : undefined,
            },
          )
        : tools.controlIndicators,
  }
}

function ControlIndicators({
  pointerToProp,
  obj,
  possibleSequenceTrackIds,
  listOfDescendantTrackIds,
  sharedToggle,
}: {
  sharedToggle?: () => void
  pointerToProp: Pointer<{}>
  obj: SheetObject
  possibleSequenceTrackIds: IPropPathToTrackIdTree
  listOfDescendantTrackIds: SequenceTrackId[]
}) {
  return usePrism(() => {
    const pathToProp = getPointerParts(pointerToProp).path

    const sequencePosition = val(obj.sheet.getSequence().positionPrism)

    /*
    2/10 perf concern:
    When displaying a hierarchy like {props: {transform: {position: {x, y, z}}}},
    we'd be recalculating this variable for both `position` and `transform`. While
    we _could_ be re-using the calculation of `transform` in `position`, I think
    it's unlikely that this optimization would matter.
    */
    const nearbyKeyframesInEachTrack = listOfDescendantTrackIds
      .map((trackId) => ({
        trackId,
        track: val(
          obj.template.project.pointers.historic.sheetsById[obj.address.sheetId]
            .sequence.tracksByObject[obj.address.objectKey].trackData[trackId],
        ),
      }))
      .filter(({track}) => !!track)
      .map((s) => ({
        ...s,
        nearbies: getNearbyKeyframesOfTrack(
          obj,
          {id: s.trackId, data: s.track!, sheetObject: obj},
          sequencePosition,
        ),
      }))

    const hasCur = nearbyKeyframesInEachTrack.find(
      ({nearbies}) => !!nearbies.cur,
    )
    const allCur = nearbyKeyframesInEachTrack.every(
      ({nearbies}) => !!nearbies.cur,
    )

    const closestPrev = nearbyKeyframesInEachTrack.reduce<
      undefined | KeyframeWithTrack
    >((acc, s) => {
      if (s.nearbies.prev) {
        if (
          acc === undefined ||
          s.nearbies.prev.kf.position > acc.kf.position
        ) {
          return s.nearbies.prev
        } else {
          return acc
        }
      } else {
        return acc
      }
    }, undefined)

    const closestNext = nearbyKeyframesInEachTrack.reduce<
      undefined | KeyframeWithTrack
    >((acc, s) => {
      if (s.nearbies.next) {
        if (
          acc === undefined ||
          s.nearbies.next.kf.position < acc.kf.position
        ) {
          return s.nearbies.next
        } else {
          return acc
        }
      } else {
        return acc
      }
    }, undefined)

    const toggle = () => {
      if (allCur) {
        getWorkbench().transaction((api) => {
          api.unset(pointerToProp)
        })
      } else if (hasCur) {
        getWorkbench().transaction((api) => {
          api.set(pointerToProp, val(pointerToProp))
        })
      } else {
        getWorkbench().transaction((api) => {
          api.set(pointerToProp, val(pointerToProp))
        })
      }
    }

    const pr: NearbyKeyframesControls = {
      cur: hasCur
        ? {
            type: 'on',
            itemKey: createStudioSheetItemKey.forCompoundPropAggregateKeyframe(
              obj,
              pathToProp,
              sequencePosition,
            ),
            toggle,
          }
        : {
            toggle,
            type: 'off',
          },
      prev:
        closestPrev !== undefined
          ? {
              position: closestPrev.kf.position,
              itemKey:
                createStudioSheetItemKey.forCompoundPropAggregateKeyframe(
                  obj,
                  pathToProp,
                  closestPrev.kf.position,
                ),
              jump: () => {
                obj.sheet.getSequence().position = closestPrev.kf.position
              },
            }
          : undefined,
      next:
        closestNext !== undefined
          ? {
              position: closestNext.kf.position,
              itemKey:
                createStudioSheetItemKey.forCompoundPropAggregateKeyframe(
                  obj,
                  pathToProp,
                  closestNext.kf.position,
                ),
              jump: () => {
                obj.sheet.getSequence().position = closestNext.kf.position
              },
            }
          : undefined,
    }

    return (
      <NextPrevKeyframeCursors
        {...pr}
        projectId={obj.address.projectId}
        sharedToggle={sharedToggle}
      />
    )
  }, [
    sharedToggle,
    pointerToProp,
    obj,
    possibleSequenceTrackIds,
    listOfDescendantTrackIds,
  ])
}
