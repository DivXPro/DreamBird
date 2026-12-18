import get from 'lodash-es/get'
import React from 'react'
import type {Prism, Pointer} from '@dreamerbird/dataverse'
import {getPointerParts, prism, val} from '@dreamerbird/dataverse'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type Scrub from '@dreamerbird/workbench/Scrub'
import getDeep from '@dreamerbird/utils/getDeep'
import {usePrismInstance} from '@dreamerbird/react'
import type {
  SerializablePrimitive as SerializablePrimitive,
  Asset,
  File as AssetFile,
} from '@dreamerbird/core/types/public'
import type {PropTypeConfig_AllSimples} from '@dreamerbird/core/types/public'
import type {SequenceTrackId} from '@dreamerbird/core/types/public'
import type {NearbyKeyframes} from './getNearbyKeyframesOfTrack'
import {getNearbyKeyframesOfTrack} from './getNearbyKeyframesOfTrack'
import {
  findPropertyKeyframeAtPosition,
  togglePropertyKeyframe,
  capturePropertyKeys,
  useSharedPropertyKeys,
} from './propertyKeyframes'
import type {NearbyKeyframesControls} from './NextPrevKeyframeCursors'
import NextPrevKeyframeCursors from './NextPrevKeyframeCursors'
import type {ContextMenuItem} from '@dreamerbird/workbench/uiComponents/chordial/chordialInternals'
import {__private} from '@dreamerbird/core'
import type {IScrub} from '@dreamerbird/core'
import type {$IntentionalAny} from '@dreamerbird/core/types/public'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  getProjectUserEditing,
  isProjectReadOnly,
  useProjectReadOnly,
  useTransformEditing,
  useProjectUserEditingCancel,
} from '@dreamerbird/workbench/projectUserEditing'

const {
  keyframeUtils,
  propTypeUtils: {isPropConfSequencable},
} = __private

type PropMenuItem = Extract<ContextMenuItem, {type: 'normal'}> & {label: string}

interface EditingToolsCommon<T> {
  sharedTransform?: boolean
  beginNumericEdit?: () => () => boolean
  value: T
  readOnly: boolean
  beingScrubbed: boolean
  contextMenuItems: PropMenuItem[]
  keyframeControls?: NearbyKeyframesControls

  temporarilySetValue(v: T): void
  discardTemporaryValue(): void
  permanentlySetValue(v: T): void

  getAssetUrl: (asset: Asset | AssetFile) => string | undefined
  createAsset(asset: File): Promise<string | null>
}

interface EditingToolsDefault<T> extends EditingToolsCommon<T> {
  type: 'Default'
  shade: Shade
}

interface EditingToolsStatic<T> extends EditingToolsCommon<T> {
  type: 'Static'
  shade: Shade
}

interface EditingToolsSequenced<T> extends EditingToolsCommon<T> {
  type: 'Sequenced'
  shade: Shade
  /** based on the position of the playhead */
  nearbyKeyframes: NearbyKeyframes
}

type EditingTools<T> =
  | EditingToolsDefault<T>
  | EditingToolsStatic<T>
  | EditingToolsSequenced<T>

const cache = new WeakMap<{}, Prism<EditingTools<$IntentionalAny>>>()

/**
 * Note: we're able to get `obj` and `propConfig` from `pointerToProp`,
 * so the only reason they're still in the arguments list is that
 */
function createPrism<T extends SerializablePrimitive>(
  pointerToProp: Pointer<T>,
  obj: SheetObject,
  propConfig: PropTypeConfig_AllSimples,
): Prism<EditingTools<T>> {
  return prism(() => {
    const pathToProp = getPointerParts(pointerToProp).path

    const final = obj.getValueByPointer(pointerToProp) as T

    const editPropValue = prism.memo(
      'editPropValue',
      () => {
        let currentScrub: Scrub | null = null
        let currentGuard: (() => boolean) | null = null

        return {
          temporarilySetValue(v: T): void {
            if (isProjectReadOnly(obj.address.projectId)) return
            if (!currentScrub) {
              currentScrub = getWorkbench()!.scrub()
              currentGuard = getProjectUserEditing(
                obj.address.projectId,
              ).guard()
            }
            currentScrub.capture((api) => {
              api.set(pointerToProp, v)
            })
          },
          discardTemporaryValue(): void {
            if (currentScrub) {
              currentScrub.discard()
              currentScrub = null
            }
            currentGuard = null
          },
          permanentlySetValue(v: T): void {
            if (currentScrub) {
              if (!currentGuard?.()) {
                currentScrub.discard()
                currentScrub = null
                currentGuard = null
                return
              }
              currentScrub.capture((api) => {
                api.set(pointerToProp, v)
              })
              currentScrub.commit()
              currentScrub = null
              currentGuard = null
            } else {
              if (isProjectReadOnly(obj.address.projectId)) return
              getWorkbench()!.transaction((api) => {
                api.set(pointerToProp, v)
              })
            }
          },
        }
      },
      [],
    )

    const editAssets = {
      createAsset: (asset: File): Promise<string | null> =>
        obj.sheet.project.assetStorage.createAsset(asset),
      getAssetUrl: (asset: Asset | AssetFile) =>
        asset.id
          ? obj.sheet.project.assetStorage.getAssetUrl(asset.id)
          : undefined,
    }

    const beingScrubbed =
      val(
        get(
          getWorkbench()!.atomP.ephemeral.projects.stateByProjectId[
            obj.address.projectId
          ].stateBySheetId[obj.address.sheetId].stateByObjectKey[
            obj.address.objectKey
          ].valuesBeingScrubbed,
          getPointerParts(pointerToProp).path,
        ),
      ) === true

    const contextMenuItems: PropMenuItem[] = []

    const common: EditingToolsCommon<T> = {
      ...editPropValue,
      ...editAssets,
      value: final,
      readOnly: false,
      beingScrubbed,
      contextMenuItems,
    }

    // A path clip document owns its own keyframes. Never sequence the JSON string.
    const isSequencable =
      propConfig.editor !== 'characterPathBinding' &&
      isPropConfSequencable(propConfig)

    if (isSequencable) {
      const toggle = () => togglePropertyKeyframe(obj, pointerToProp)
      const validSequencedTracks = val(
        obj.template.getMapOfValidSequenceTracks_forStudio(),
      )
      const possibleSequenceTrackId = getDeep(validSequencedTracks, pathToProp)

      const isSequenced = typeof possibleSequenceTrackId === 'string'

      if (isSequenced) {
        contextMenuItems.push({
          type: 'normal',
          label: 'property.makeStatic',
          callback: () => {
            getWorkbench()!.transaction(({stateEditors}) => {
              const propAddress = {...obj.address, pathToProp}
              stateEditors.coreByProject.historic.sheetsById.sequence.setPrimitivePropAsStatic(
                {
                  ...propAddress,
                  value: obj.getValueByPointer(pointerToProp) as T,
                },
              )
            })
          },
        })

        const sequenceTrackId = possibleSequenceTrackId as SequenceTrackId
        const nearbyKeyframes = prism.sub(
          'lcr',
          (): NearbyKeyframes => {
            const track = val(
              obj.template.project.pointers.historic.sheetsById[
                obj.address.sheetId
              ].sequence.tracksByObject[obj.address.objectKey].trackData[
                sequenceTrackId
              ],
            )
            const sequence = obj.sheet.getSequence()
            const sequencePosition = val(sequence.positionPrism)
            const currentKey =
              track &&
              findPropertyKeyframeAtPosition(
                keyframeUtils.getSortedKeyframesCached(track.keyframes),
                sequencePosition,
                sequence.closestGridPosition(sequencePosition),
              )
            return getNearbyKeyframesOfTrack(
              obj,
              track && {
                data: track,
                id: sequenceTrackId,
                sheetObject: obj,
              },
              currentKey?.position ?? sequencePosition,
            )
          },
          [sequenceTrackId],
        )

        let shade: Shade

        if (common.beingScrubbed) {
          shade = 'Sequenced_OnKeyframe_BeingScrubbed'
        } else {
          if (nearbyKeyframes.cur) {
            shade = 'Sequenced_OnKeyframe'
          } else if (nearbyKeyframes.prev?.kf.connectedRight === true) {
            shade = 'Sequenced_BeingInterpolated'
          } else {
            shade = 'Sequened_NotBeingInterpolated'
          }
        }

        contextMenuItems.unshift({
          type: 'normal',
          label: nearbyKeyframes.cur ? 'keyframes.remove' : 'keyframes.add',
          callback: toggle,
        })
        const controls: NearbyKeyframesControls = {
          cur: nearbyKeyframes.cur
            ? {
                type: 'on',
                itemKey: nearbyKeyframes.cur.itemKey,
                toggle,
              }
            : {
                type: 'off',
                toggle,
              },
          prev:
            nearbyKeyframes.prev !== undefined
              ? {
                  itemKey: nearbyKeyframes.prev.itemKey,
                  position: nearbyKeyframes.prev.kf.position,
                  jump: () => {
                    obj.sheet.getSequence().position =
                      nearbyKeyframes.prev!.kf.position
                  },
                }
              : undefined,
          next:
            nearbyKeyframes.next !== undefined
              ? {
                  itemKey: nearbyKeyframes.next.itemKey,
                  position: nearbyKeyframes.next.kf.position,
                  jump: () => {
                    obj.sheet.getSequence().position =
                      nearbyKeyframes.next!.kf.position
                  },
                }
              : undefined,
        }

        const ret: EditingToolsSequenced<T> = {
          ...common,
          type: 'Sequenced',
          shade,
          nearbyKeyframes,
          keyframeControls: controls,
        }

        return ret
      }
    }

    const allStaticOverrides = val(obj.template.getStaticValues())

    const staticOverride = getDeep(allStaticOverrides, pathToProp)

    if (typeof staticOverride !== 'undefined') {
      contextMenuItems.push({
        type: 'normal',
        label: 'property.reset',
        callback: () => {
          getWorkbench()!.transaction(({unset: unset}) => {
            unset(pointerToProp)
          })
        },
      })
    }

    if (isSequencable) {
      const addTrack = () => {
        if (isProjectReadOnly(obj.address.projectId)) return
        getWorkbench()!.publicApi.transaction(({sequenceProp}) => {
          sequenceProp(pointerToProp)
        })
      }
      contextMenuItems.push({
        type: 'normal',
        label: 'property.addTrack',
        callback: addTrack,
      })
      contextMenuItems.unshift({
        type: 'normal',
        label: 'keyframes.add',
        callback: () => togglePropertyKeyframe(obj, pointerToProp),
      })
      common.keyframeControls = {
        cur: {
          type: 'unsequenced',
          toggle: () => togglePropertyKeyframe(obj, pointerToProp),
        },
      }
    }

    if (typeof staticOverride !== 'undefined') {
      const ret: EditingToolsStatic<T> = {
        ...common,
        type: 'Static',
        shade: common.beingScrubbed ? 'Static_BeingScrubbed' : 'Static',
      }
      return ret
    }

    const ret: EditingToolsDefault<T> = {
      ...common,
      type: 'Default',
      shade: 'Default',
    }

    return ret
  })
}

function getPrism<T extends SerializablePrimitive>(
  pointerToProp: Pointer<T>,
  obj: SheetObject,
  propConfig: PropTypeConfig_AllSimples,
): Prism<EditingTools<T>> {
  if (cache.has(pointerToProp)) {
    return cache.get(pointerToProp)!
  } else {
    const d = createPrism(pointerToProp, obj, propConfig)
    cache.set(pointerToProp, d)
    return d
  }
}

/**
 * Notably, this uses the {@link Scrub} API to support
 * indicating in the UI which pointers (values/props) are being
 * scrubbed. See how impl of {@link Scrub} manages
 * `state.flagsTransaction` to keep a list of these touched paths
 * for the UI to be able to recognize. (e.g. to highlight the
 * item in r3f as you change its scale).
 */
export function useEditingToolsForSimplePropInDetailsPanel<
  T extends SerializablePrimitive,
>(
  pointerToProp: Pointer<T>,
  obj: SheetObject,
  propConfig: PropTypeConfig_AllSimples,
  detailLabel?: string,
): EditingTools<T> & {controlIndicators: React.ReactElement | null} {
  const t = useT()
  const der = getPrism(pointerToProp, obj, propConfig)
  const tools = usePrismInstance(der)
  const readOnly = useProjectReadOnly(obj.address.projectId)
  const {path} = getPointerParts(pointerToProp)
  const [field, axis] = path
  const operation =
    field === 'rotation'
      ? 'rotate'
      : field === 'scale' || field === 'position'
        ? field
        : undefined
  const transforms = useTransformEditing(
    obj.publicApi,
    readOnly &&
      path.length === 2 &&
      ['x', 'y', 'z'].includes(String(axis)) &&
      tools.type !== 'Sequenced'
      ? operation
      : undefined,
  )
  const preview = React.useRef<IScrub | undefined>(undefined)
  React.useLayoutEffect(
    () => () => {
      preview.current?.discard()
      preview.current = undefined
    },
    [transforms, obj, field, axis],
  )
  useProjectUserEditingCancel(obj.address.projectId, () => {
    tools.discardTemporaryValue()
  })

  const shared = useSharedPropertyKeys(obj, [pointerToProp])
  const keyable = readOnly && shared && propConfig.type === 'number'
  const [draft, setDraft] = React.useState<T | undefined>()
  const gesture =
    React.useRef<ReturnType<typeof capturePropertyKeys>>(undefined)
  React.useLayoutEffect(() => {
    gesture.current = undefined
    setDraft(undefined)
    return () => {
      gesture.current = undefined
    }
  }, [keyable, obj, pointerToProp, tools.type])
  const controlIndicators = tools.keyframeControls ? (
    <NextPrevKeyframeCursors
      {...tools.keyframeControls}
      projectId={obj.address.projectId}
      detailLabel={detailLabel}
      sharedToggle={keyable ? tools.keyframeControls.cur.toggle : undefined}
    />
  ) : null

  if (keyable && tools.type === 'Sequenced') {
    const capture = () => capturePropertyKeys(obj, [pointerToProp])
    const discard = () => {
      gesture.current = undefined
      setDraft(undefined)
    }
    return {
      ...tools,
      value: gesture.current?.valid() ? draft ?? tools.value : tools.value,
      controlIndicators,
      contextMenuItems: [],
      readOnly: false,
      beginNumericEdit() {
        const start = (gesture.current = capture())
        return () => !!start && gesture.current === start && start.valid()
      },
      temporarilySetValue(v) {
        gesture.current ??= capture()
        if (gesture.current?.valid()) setDraft(v)
      },
      discardTemporaryValue: discard,
      permanentlySetValue(v) {
        const start = gesture.current ?? capture()
        discard()
        if (typeof v === 'number') void start?.set(v)
      },
    }
  }
  if (transforms && operation) {
    const setValue = (v: T) => {
      preview.current ??= transforms.begin([obj.publicApi], operation)
      preview.current?.capture(({set}) => set(pointerToProp, v))
    }
    return {
      ...tools,
      controlIndicators,
      contextMenuItems: [],
      readOnly: false,
      sharedTransform: true,
      temporarilySetValue: setValue,
      discardTemporaryValue() {
        preview.current?.discard()
        preview.current = undefined
      },
      permanentlySetValue(v) {
        setValue(v)
        preview.current?.commit()
        preview.current = undefined
      },
    }
  }
  if (!readOnly) {
    return {
      ...tools,
      controlIndicators,
      contextMenuItems: tools.contextMenuItems.map((item) => ({
        ...item,
        label: t(item.label),
      })),
    }
  }

  return {
    ...tools,
    controlIndicators,
    readOnly: true,
    temporarilySetValue() {},
    permanentlySetValue() {},
    createAsset: async () => null,
    contextMenuItems: [],
  }
}

export function propertyAnimationState<T extends SerializablePrimitive>(
  tools: EditingTools<T>,
) {
  if (tools.type !== 'Sequenced') return 'static'
  const {cur, prev, next} = tools.nearbyKeyframes
  return cur ? 'keyed' : prev || next ? 'animated' : 'static'
}

type Shade =
  | 'Default'
  | 'Static'
  | 'Static_BeingScrubbed'
  | 'Sequenced_OnKeyframe'
  | 'Sequenced_OnKeyframe_BeingScrubbed'
  | 'Sequenced_BeingInterpolated'
  | 'Sequened_NotBeingInterpolated'
