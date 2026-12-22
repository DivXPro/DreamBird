import {TrackNameField} from './TrackNameField'
import {BakeDialog} from '../animationTools/BakeDialog'
import {
  sharedUiEditing,
  useSharedUiEditing,
} from '../collaboration/sharedUiEditing'
import {bakeLabel, local} from '../animationTools/bakeLabel'
import {
  submitUnpackTransform,
  canPackTransform,
  packTransform,
  unpackTransform,
  needsBake,
} from './transformConversion'
import {playbackCurvePath} from './playbackCurve'
import {Button} from '../ui/controls'
import type {DiagnosticCode} from '../rootMotion/inspection'
import {Warning} from '@phosphor-icons/react'
import {useVal, usePrism} from '@dreamerbird/react'
import {val} from '@dreamerbird/dataverse'
import type {Pointer} from '@dreamerbird/dataverse'
import {useI18n, useT, translate} from '@dreamerbird/workbench/i18n'
import {TimelineAddMenu} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/Left/TrackMenu'
import {
  type SequenceEditorPanelLayout,
  TrackMenu,
  revealAdditionalSequenceRows,
  useContextMenu,
  useDrag,
  useRefAndState,
} from '../../runtime'
import React, {useCallback, useEffect, useRef, useState} from 'react'
import {animationAssetLabel} from '../assetLibrary/AnimationAssetBrowser'
import {useAnimationEntriesById} from '../assetLibrary/library'
import {CharacterPathClipDialog} from '../characterPaths/CharacterPathTrackRow'
import type {CharacterPathTrackObject} from '../characterPaths/storage'
import {
  useCancelUserEdit,
  useProjectReadOnly,
  useProjectUserEditing,
  useUserEditDialog,
} from '../projectUserEditing'
import {animationStripErrorMessage} from './AnimationStripProperties'
import {AddAnimationStripDialog} from './AnimationStripDialog'
import {trackNameFor} from './AnimationStripSidebar'
import {
  canRemoveEmptyBoneTrack,
  clampStripEditPosition,
  inlineObjectActionId,
  parseAnimationTracks,
  stripEndMs,
  stripFades,
  validateAnimationStripUpdate,
} from './model'
import type {AnimationStrip, AnimationTrackKind} from './model'
import {resolveStripDrag} from './snap'
import {
  addAnimationTrack,
  createId,
  commitAnimationStripEdit,
  previewAnimationStripEdit,
  removeAnimationStrip,
  removeAnimationTrack,
  moveAnimationStripToTrack,
} from './storage'
import type {AnimationTracksObject} from './storage'
import {
  animationObjectAddressKey,
  animationStripSelectionB,
  clearAnimationStripSelection,
  resolveActiveAnimationTrack,
  selectAnimationStrip,
  selectAnimationTrack,
} from './stripSelection'
import {__private, getWorkbenchSync} from '@dreamerbird/core'
import {outlineSelection} from '@dreamerbird/workbench/selectors'

const snapRadiusPx = 8

function timelineLeft(leftPadding: number, positionMs: number) {
  return `calc(${leftPadding}px + var(--unitSpaceToScaledSpaceMultiplier) * ${
    positionMs / 1000
  }px)`
}

function fadePath(
  strip: Pick<AnimationStrip, 'blendInMs' | 'blendOutMs'>,
  durationMs: number,
) {
  const fadeIn = Math.min(1, (strip.blendInMs ?? 0) / durationMs)
  const fadeOut = Math.min(1, (strip.blendOutMs ?? 0) / durationMs)
  const start = fadeIn ? 100 : 0
  const end = fadeOut ? 100 : 0
  if (fadeIn + fadeOut > 1) {
    const x = fadeIn / (fadeIn + fadeOut)
    const y = 100 * (1 - x / fadeIn)
    return `M 0 ${start} L ${x * 100} ${y} L 100 ${end}`
  }
  return `M 0 ${start} L ${fadeIn * 100} 0 L ${
    (1 - fadeOut) * 100
  } 0 L 100 ${end}`
}

function visibleAnimationTrack(object: AnimationTracksObject) {
  const active = resolveActiveAnimationTrack(object)
  if (!active) return
  const selection = outlineSelection.getValue()
  const [target] = selection
  if (
    selection.length === 1 &&
    __private.instanceTypes.isSheetObject(target) &&
    Object.is(target.publicApi, object)
  )
    return active
}

export function transformMenu(
  object: AnimationTracksObject,
  path?: readonly (string | number)[],
) {
  if (!canPackTransform(object, path)) return []
  const editor = sharedUiEditing(object)
  const base = editor?.revision()
  const allowed = !!editor?.accepts('pack_transform')
  function select(id: string) {
    getWorkbenchSync()?.setSelection([object])
    selectAnimationStrip(object.address, id)
    revealAdditionalSequenceRows(object)
  }
  return [
    {
      label: translate('pg.strips.toStrip'),
      navigation: allowed,
      run: () => {
        if (editor && base !== undefined) {
          if (
            !allowed ||
            !editor.ready() ||
            base !== editor.revision() ||
            !editor.accepts('pack_transform')
          )
            return
          const id = createId()
          void editor
            .submit(
              [
                {
                  object,
                  operation: 'pack_transform',
                  args: [id, path?.join('.') || '*'],
                },
              ],
              base,
            )
            .then((ok) => {
              if (ok) select(id)
            })
          return
        }
        const id = packTransform(object, path)
        if (id) select(id)
      },
    },
  ]
}

export function AddAnimationTrackControl({
  rig,
  targetModelId,
  header,
  object,
  canAddBone,
  canAddPath,
  supportsOrientation,
}: {
  object: AnimationTracksObject
  canAddBone: boolean
  canAddPath: boolean
  supportsOrientation: boolean
  rig: string | null
  targetModelId?: string
  header?: React.ReactElement
}) {
  const {t, language} = useI18n()
  const editing = useProjectUserEditing(object.address?.projectId)
  const readOnly = useProjectReadOnly(editing)
  const state = parseAnimationTracks(useVal(object.props.animationTracks))
  const sharedBake = useSharedUiEditing(object, 'bake_animation')
  const sharedPath = useSharedUiEditing(object, 'path_clip')
  const sharedTrack = useSharedUiEditing(object, 'add_bone_track')
  const sharedClip = useSharedUiEditing(object, 'insert_strip')
  const unreadable = state.kind === 'invalid'
  const [dialog, setDialog] = useState<'bone' | 'path' | 'bake' | null>(null)
  useCancelUserEdit(
    editing,
    useCallback(() => setDialog(null), []),
  )
  const addTrack = (kind: AnimationTrackKind) => {
    if (sharedTrack) {
      if (!sharedTrack.ready()) return
      void sharedTrack
        .submit(
          [{object, operation: 'add_bone_track', args: [createId()]}],
          sharedTrack.revision(),
        )
        .then((ok) => {
          if (ok) revealAdditionalSequenceRows(object)
        })
      return
    }
    if (editing.readOnly) return
    addAnimationTrack(object, kind)
    revealAdditionalSequenceRows(object)
  }
  const packApi = useSharedUiEditing(object, 'pack_transform')
  const packRevision = React.useSyncExternalStore(
    packApi?.subscribe ?? editing.subscribe,
    () => packApi?.revision(),
  )
  const conversions = usePrism(
    () => transformMenu(object),
    [object, language, packApi, packRevision],
  )
  const groups = [
    [
      ...(canAddBone
        ? [
            {
              label: t('pg.strips.addClip'),
              navigation: !!sharedClip,
              run: unreadable ? undefined : () => setDialog('bone'),
            },
          ]
        : []),
      ...(canAddPath
        ? [
            {
              label: t('pg.characterPath.addClip'),
              navigation: !!sharedPath,
              run: () => setDialog('path'),
            },
          ]
        : []),
    ],
    [
      ...(canAddBone
        ? [
            {
              label: t('pg.strips.addBoneTrack'),
              navigation: !!sharedTrack,
              run: unreadable ? undefined : () => addTrack('bone'),
            },
          ]
        : []),
    ],
    conversions,
    [
      {
        label: local('烘焙动画…', 'Bake animation…'),
        navigation: !!sharedBake,
        run: unreadable ? undefined : () => setDialog('bake'),
      },
    ],
  ]
  return (
    <>
      {header ? (
        <TrackMenu
          projectId={object.address.projectId}
          label={object.address.objectKey}
          groups={groups}
        >
          {header}
        </TrackMenu>
      ) : (
        <TimelineAddMenu projectId={object.address.projectId} groups={groups} />
      )}
      {dialog === 'bake' && (!readOnly || sharedBake) && (
        <BakeDialog
          shared={sharedBake}
          object={object}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'bone' && (!readOnly || sharedClip) && (
        <AddAnimationStripDialog
          object={object}
          rig={rig}
          targetModelId={targetModelId}
          onClose={() => setDialog(null)}
        />
      )}
      {canAddPath && dialog === 'path' && (!readOnly || sharedPath) && (
        <CharacterPathClipDialog
          object={object as unknown as CharacterPathTrackObject}
          supportsOrientation={supportsOrientation}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  )
}

export function AnimationStripToolbar({
  object,
  status,
}: {
  object: AnimationTracksObject
  status?: string
}) {
  const t = useT()
  const state = parseAnimationTracks(useVal(object.props.animationTracks))
  const unreadable = state.kind === 'invalid'
  const message = status || (unreadable ? t('pg.strips.unreadable') : '')
  return (
    <div className="cs-strip-row-header">
      {message && (
        <span
          className="cs-strip-row-header-status"
          role="status"
          title={message}
        >
          {message}
        </span>
      )}
    </div>
  )
}

function activateTrack(object: AnimationTracksObject, trackId: string) {
  selectAnimationTrack(object.address, trackId)
  getWorkbenchSync()?.setSelection([object])
}

export type TrackPathWarning = {
  stripId?: string
  key:
    | 'pg.strips.pathRootConflict'
    | 'pg.strips.pathObjectConflict'
    | 'pg.strips.pathCheckSource'
    | 'pg.rootMotion.unresolved'
    | 'pg.rootMotion.speedMismatch'
    | `pg.rootMotion.diagnostic.${DiagnosticCode}`
  vars?: Record<string, string>
}

export function AnimationStripHeader({
  object,
  trackId,
  rig,
  targetModelId,
  trackKind = 'bone',
  pathWarnings = [],
}: {
  object: AnimationTracksObject
  trackId: string
  rig: string | null
  targetModelId?: string
  trackKind?: AnimationTrackKind
  pathWarnings?: TrackPathWarning[]
}) {
  const t = useT()
  const editing = useProjectUserEditing(object.address?.projectId)
  const readOnly = useProjectReadOnly(editing)
  const state = parseAnimationTracks(useVal(object.props.animationTracks))
  const active = usePrism(
    () => visibleAnimationTrack(object)?.track.id === trackId,
    [object, trackId],
  )
  const addDialog = useUserEditDialog(editing)
  const sharedClip = useSharedUiEditing(object, 'insert_strip')
  const sharedRemove = useSharedUiEditing(object, 'remove_bone_track')
  const emptyBone =
    state.kind === 'tracks' &&
    state.document.tracks.some(
      (track) => track.id === trackId && canRemoveEmptyBoneTrack(track),
    )
  const [sharedDialog, setSharedDialog] = useState(false)
  useEffect(() => setSharedDialog(false), [sharedClip, trackId])
  if (state.kind !== 'tracks') return null
  const track = state.document.tracks.find(
    (entry) => entry.id === trackId && (entry.kind ?? 'bone') === trackKind,
  )
  if (!track) return null
  const trackName = trackNameFor(state.document.tracks, track, t)
  const warning = [
    ...new Set(pathWarnings.map(({key, vars}) => t(key, vars))),
  ].join('\n')
  return (
    <>
      <TrackMenu
        projectId={object.address.projectId}
        label={trackName}
        groups={[
          trackKind === 'bone'
            ? [
                {
                  label: t('pg.strips.addClip'),
                  navigation: !!sharedClip,
                  run: sharedClip
                    ? () => setSharedDialog(true)
                    : addDialog.show,
                },
              ]
            : [],
          [
            {
              label: t('pg.strips.removeTrack'),
              destructive: true,
              navigation: !!sharedRemove && emptyBone,
              run: () => {
                if (sharedRemove) {
                  if (!emptyBone || !sharedRemove.ready()) return
                  void sharedRemove.submit(
                    [{object, operation: 'remove_bone_track', args: [trackId]}],
                    sharedRemove.revision(),
                  )
                } else if (!editing.readOnly)
                  removeAnimationTrack(object, trackId)
              },
            },
          ],
        ]}
      >
        <div
          className="cs-strip-row-header"
          data-active={active || undefined}
          aria-current={active || undefined}
          tabIndex={0}
          onClick={() => activateTrack(object, trackId)}
          onKeyDown={(event) => {
            if (
              event.target === event.currentTarget &&
              (event.key === 'Enter' || event.key === ' ')
            ) {
              event.preventDefault()
              event.stopPropagation()
              activateTrack(object, trackId)
            }
          }}
        >
          <div className="cs-strip-row-track-label">
            <TrackNameField
              inline
              object={object}
              trackId={trackId}
              name={trackName}
            />
            {warning && (
              <Button
                className="cs-strip-row-warning"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  const ids = [
                    ...new Set(
                      pathWarnings.flatMap((w) =>
                        w.stripId ? [w.stripId] : [],
                      ),
                    ),
                  ]
                  if (!ids.length) return
                  const selection = animationStripSelectionB.prism.getValue()
                  const index =
                    selection?.kind === 'animation' &&
                    selection.objectAddressKey ===
                      animationObjectAddressKey(object.address)
                      ? ids.indexOf(selection.stripId ?? '')
                      : -1
                  selectAnimationStrip(
                    object.address,
                    ids[(index + 1) % ids.length],
                    'animation',
                    trackId,
                  )
                  getWorkbenchSync()?.setSelection([object])
                }}
                aria-label={warning}
                title={warning}
              >
                <Warning size={14} weight="fill" aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      </TrackMenu>
      {((addDialog.open && !readOnly) || (sharedClip && sharedDialog)) && (
        <AddAnimationStripDialog
          object={object}
          trackId={trackId}
          trackName={trackName}
          rig={rig}
          targetModelId={targetModelId}
          onClose={() => {
            setSharedDialog(false)
            addDialog.close()
          }}
        />
      )}
    </>
  )
}

export function AnimationStripTrack({
  object,
  layout,
  statuses,
  trackId,
  trackKind = 'bone',
  onEditAction,
}: {
  object: AnimationTracksObject
  layout: Pointer<SequenceEditorPanelLayout>
  statuses: ReadonlyMap<string, 'loading' | 'error' | 'ready'>
  trackId: string
  trackKind?: AnimationTrackKind
  onEditAction?: (strip: AnimationStrip) => void
}) {
  const t = useT()
  const assets = useAnimationEntriesById()
  const state = parseAnimationTracks(useVal(object.props.animationTracks))
  const active = usePrism(() => visibleAnimationTrack(object), [object])
  const selectionKey = animationObjectAddressKey(object.address)
  const tracks = state.kind === 'tracks' ? state.document.tracks : []
  const track = tracks.find(
    (entry) => entry.id === trackId && (entry.kind ?? 'bone') === trackKind,
  )
  const allStrips = tracks.flatMap((entry) => entry.strips)
  if (!track) return null
  return (
    <div
      className="cs-strip-row-track"
      data-strip-track-id={trackId}
      data-strip-track-kind={trackKind}
      data-strip-object={selectionKey}
      data-active={active?.track.id === trackId || undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) activateTrack(object, trackId)
      }}
    >
      {track.strips.map((strip) => {
        const asset = assets.get(strip.assetId)
        const isObjectAction =
          trackKind === 'object' && strip.assetId === inlineObjectActionId
        return (
          <Strip
            key={strip.id}
            object={object}
            layout={layout}
            strip={strip}
            fades={
              state.kind === 'tracks'
                ? stripFades(state.document, track, strip)
                : strip
            }
            trackId={trackId}
            trackKind={trackKind}
            strips={allStrips}
            selected={strip.id === active?.strip?.id}
            onSelect={() => {
              selectAnimationStrip(
                object.address,
                strip.id,
                'animation',
                trackId,
              )
              getWorkbenchSync()?.setSelection([object])
            }}
            onEditAction={onEditAction}
            onRemove={() => {
              removeAnimationStrip(object, strip.id)
              if (strip.id === active?.strip?.id) {
                selectAnimationTrack(object.address, trackId)
              }
            }}
            name={
              strip.baked
                ? bakeLabel()
                : isObjectAction
                  ? t('pg.strips.objectAction')
                  : asset?.kind === 'animation'
                    ? animationAssetLabel(asset)
                    : strip.assetId
            }
            assetDurationMs={
              asset?.kind === 'animation' && asset.duration > 0
                ? asset.duration * 1000
                : strip.sourceDurationMs ?? strip.sourceOutMs
            }
            status={isObjectAction ? undefined : statuses.get(strip.assetId)}
          />
        )
      })}
    </div>
  )
}

function Strip({
  object,
  fades,
  layout,
  strip,
  trackId,
  trackKind,
  strips,
  selected,
  onEditAction,
  onSelect,
  onRemove,
  name,
  assetDurationMs,
  status,
}: {
  object: AnimationTracksObject
  layout: Pointer<SequenceEditorPanelLayout>
  strip: AnimationStrip
  fades: ReturnType<typeof stripFades>
  trackId: string
  trackKind: AnimationTrackKind
  strips: readonly AnimationStrip[]
  selected: boolean
  onEditAction?: (strip: AnimationStrip) => void
  onSelect: () => void
  onRemove: () => void
  name: string
  assetDurationMs: number
  status: 'loading' | 'error' | 'ready' | undefined
}) {
  const t = useT()
  const editing = useProjectUserEditing(object.address?.projectId)
  const readOnly = useProjectReadOnly(editing)
  const [nodeRef, node] = useRefAndState<HTMLDivElement | null>(null)
  const [draft, setDraft] = useState<{
    strip: AnimationStrip
    error?: string
    snapMs?: number | null
    offsetY?: number
  } | null>(null)
  const [editError, setEditError] = useState('')
  const active = useRef<{cancel: () => void} | null>(null)
  const contextCancel = useRef<(() => void) | undefined>(undefined)
  const cancelEdit = useCallback(() => {
    active.current?.cancel()
    active.current = null
    contextCancel.current?.()
  }, [])
  useCancelUserEdit(editing, cancelEdit)
  const leftPadding = useVal(layout.scaledSpace.leftPadding)
  const assetHint =
    status === 'error'
      ? t('pg.strips.assetError')
      : status === 'loading'
        ? t('pg.strips.loading')
        : ''
  const actionEditor = useSharedUiEditing(object, 'action_key')
  const removeEditor = useSharedUiEditing(object, 'remove_strip')
  const unpackApi = useSharedUiEditing(object, 'unpack_transform')
  const unpackEditor =
    strip.assetId === inlineObjectActionId &&
    (strip.transformKeys || strip.actionId)
      ? unpackApi
      : undefined
  function remove(base = removeEditor?.revision()) {
    if (!removeEditor) {
      if (!editing.readOnly) onRemove()
      return
    }
    if (!removeEditor.ready() || base !== removeEditor.revision()) return
    void removeEditor.submit(
      [{object, operation: 'remove_strip', args: [strip.id]}],
      base,
    )
  }
  const editAction = strip.transformKeys
    ? undefined
    : onEditAction &&
      (() => {
        if (editing.readOnly && (!strip.actionId || !actionEditor?.ready()))
          return
        onSelect()
        onEditAction(strip)
      })

  const [contextMenu, closeContextMenu] = useContextMenu(
    readOnly && !actionEditor && !removeEditor && !unpackEditor ? null : node,
    {
      projectId: object.address?.projectId,
      readOnlyItems: () => {
        const editor = actionEditor ?? removeEditor ?? unpackEditor
        if (!editor?.ready()) return
        const base = editor.revision()
        return [
          {
            type: 'normal',
            label: t('pg.strips.properties'),
            callback: onSelect,
          },
          ...(actionEditor && strip.actionId && editAction
            ? [
                {
                  type: 'normal' as const,
                  label: t('pg.strips.editAction'),
                  callback: () => {
                    if (
                      actionEditor.ready() &&
                      actionEditor.revision() === base
                    )
                      editAction()
                  },
                },
              ]
            : []),
          ...(unpackEditor
            ? [
                {
                  type: 'normal' as const,
                  label: t(
                    needsBake(strip)
                      ? 'pg.strips.bakeKeys'
                      : 'pg.strips.toKeys',
                  ),
                  callback: () => {
                    void submitUnpackTransform(
                      unpackEditor,
                      base,
                      object,
                      strip,
                    ).then((ok) => {
                      if (ok) clearAnimationStripSelection()
                      else setEditError(t('pg.strips.restoreConflict'))
                    })
                  },
                },
              ]
            : []),
          ...(removeEditor
            ? [
                {
                  type: 'normal' as const,
                  label: t('pg.strips.remove'),
                  callback: () => remove(base),
                },
              ]
            : []),
        ]
      },
      displayName: name,
      items: () => [
        {type: 'normal', label: t('pg.strips.properties'), callback: onSelect},
        ...(editAction
          ? [
              {
                type: 'normal' as const,
                label: t('pg.strips.editAction'),
                callback: editAction,
              },
            ]
          : []),
        ...(strip.assetId === inlineObjectActionId &&
        (strip.transformKeys || strip.actionId)
          ? [
              {
                type: 'normal' as const,
                label: t(
                  needsBake(strip) ? 'pg.strips.bakeKeys' : 'pg.strips.toKeys',
                ),
                callback: () => {
                  if (editing.readOnly) return
                  if (unpackTransform(object, strip))
                    clearAnimationStripSelection()
                  else setEditError(t('pg.strips.restoreConflict'))
                },
              },
            ]
          : []),
        {type: 'separator'},
        {
          type: 'normal',
          label: t('pg.strips.remove'),
          callback: () => {
            if (!editing.readOnly) onRemove()
          },
        },
      ],
    },
  )
  contextCancel.current = closeContextMenu
  const shared = useSharedUiEditing(object, 'move_strip')
  useDrag(readOnly && !shared ? null : node, {
    debugName: 'AnimationStrip',
    lockCSSCursorTo: 'grabbing',
    onDragStart(event) {
      if (editing.readOnly && !shared?.ready()) return false
      const base = shared?.revision()
      const canEdit = shared
        ? () => shared.accepts('move_strip')
        : editing.guard()
      if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey)
        return false
      const edit = 'move'
      const sequence = object.sheet.sequence
      const toUnitSpace = val(layout.scaledSpace.toUnitSpace)
      const initialMs = strip.startMs
      const neighboringEdges = strips
        .filter((other) => other.id !== strip.id)
        .flatMap((other) => [other.startMs, stripEndMs(other)])
      let candidate: number | undefined
      let candidateError = ''
      // The timeline lives in a shadow root. Hit-test lane bounds, since
      // the dragged strip can also be directly beneath the pointer.
      const root = node?.getRootNode() as Document | ShadowRoot | undefined
      const rows = Array.from(
        root?.querySelectorAll<HTMLElement>('[data-strip-track-id]') ?? [],
      )
      const source = node?.closest<HTMLElement>('[data-strip-track-id]')
      const addressKey = animationObjectAddressKey(object.address)
      let targetTrackId = trackId
      let cancelled = false
      const cancel = () => {
        cancelled = true
        setDraft(null)
      }
      active.current = {cancel}
      node?.focus({preventScroll: true})
      setEditError('')
      return {
        onDrag(deltaX, _deltaY, event) {
          if (cancelled || !canEdit()) return
          const row = rows.find((el) => {
            if (!el.isConnected) return false
            const rect = el.getBoundingClientRect()
            return (
              event.clientX >= rect.left &&
              event.clientX < rect.right &&
              event.clientY >= rect.top &&
              event.clientY < rect.bottom
            )
          })
          if (
            row &&
            (row.dataset.stripObject !== addressKey ||
              row.dataset.stripTrackKind !== trackKind)
          ) {
            candidate = undefined
            candidateError = t('pg.strips.rangeError')
            setDraft({strip, error: candidateError})
            return
          }
          targetTrackId = row?.dataset.stripTrackId ?? trackId
          const offsetY =
            row && source
              ? row.getBoundingClientRect().top -
                source.getBoundingClientRect().top
              : 0
          try {
            const result = resolveStripDrag({
              strip,
              edit,
              positionMs: initialMs + toUnitSpace(deltaX) * 1000,
              radiusMs: toUnitSpace(snapRadiusPx) * 1000,
              targetsMs: [
                sequence.position * 1000,
                0,
                val(sequence.pointer.length) * 1000,
                ...neighboringEdges,
              ],
              grid: (timeMs) =>
                sequence.closestGridPosition(timeMs / 1000) * 1000,
              clamp: (timeMs) =>
                clampStripEditPosition(
                  strip,
                  edit,
                  timeMs,
                  assetDurationMs,
                  val(sequence.pointer.length) * 1000,
                ),
              preview: (timeMs) => {
                if (targetTrackId === trackId)
                  return previewAnimationStripEdit(
                    object,
                    strip,
                    edit,
                    timeMs,
                    assetDurationMs,
                  )
                const state = parseAnimationTracks(
                  val(object.props.animationTracks),
                )
                if (state.kind !== 'tracks')
                  throw new Error('Animation track is unavailable')
                return validateAnimationStripUpdate(
                  state.document,
                  {...strip, startMs: timeMs},
                  assetDurationMs,
                  val(sequence.pointer.length) * 1000,
                  targetTrackId,
                )
              },
            })
            candidate = result.candidateMs
            candidateError = ''
            setDraft({
              strip: result.strip,
              snapMs: result.snapMs,
              offsetY,
            })
          } catch (error) {
            candidate = undefined
            candidateError = animationStripErrorMessage(t, error)
            setDraft({strip, error: candidateError})
          }
        },
        onDragEnd(didDrag) {
          active.current = null
          if (!node?.isConnected) return
          setDraft(null)
          if (cancelled || !canEdit() || !didDrag) return
          onSelect()
          if (candidate === undefined) {
            setEditError(candidateError || t('pg.strips.rangeError'))
            return
          }
          try {
            if (shared && base !== undefined) {
              if (targetTrackId === trackId && candidate === initialMs) return
              void shared.submit(
                [
                  {
                    object,
                    operation: 'move_strip',
                    args: [strip.id, targetTrackId],
                    options: {start: candidate / 1000},
                  },
                ],
                base,
              )
            } else if (targetTrackId !== trackId)
              moveAnimationStripToTrack(
                object,
                strip,
                targetTrackId,
                assetDurationMs,
                candidate,
              )
            else
              commitAnimationStripEdit(
                object,
                strip,
                edit,
                candidate,
                assetDurationMs,
              )
          } catch (error) {
            setEditError(animationStripErrorMessage(t, error))
          }
        },
        onClick() {
          if (!cancelled && canEdit() && node?.isConnected) onSelect()
        },
      }
    },
  })
  const displayed = draft?.strip ?? strip
  const duration = (stripEndMs(displayed) - displayed.startMs) / 1000
  const error = Boolean(draft?.error || editError || status === 'error')
  const hint = draft?.error || editError || assetHint
  const label =
    (displayed.repeat ?? 1) > 1 ? `${name} ×${displayed.repeat}` : name
  const title = `${label} (${(displayed.startMs / 1000).toFixed(2)}–${(
    stripEndMs(displayed) / 1000
  ).toFixed(2)}s)${hint ? ` · ${hint}` : ''}`
  return (
    <>
      <div
        className="cs-strip-row-span"
        ref={nodeRef}
        data-error={error ? '' : undefined}
        role="button"
        aria-pressed={selected}
        title={title}
        aria-label={title}
        tabIndex={0}
        onFocus={() => {
          if (!active.current) onSelect()
        }}
        onClick={() => {
          if (editing.readOnly) onSelect()
        }}
        onDoubleClick={
          editAction &&
          ((event) => {
            event.stopPropagation()
            editAction()
          })
        }
        style={{
          left: timelineLeft(leftPadding, displayed.startMs),
          transform: draft?.offsetY
            ? `translateY(${draft.offsetY}px)`
            : undefined,
          width: `calc(var(--unitSpaceToScaledSpaceMultiplier) * ${duration}px)`,
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && active.current) {
            event.stopPropagation()
            active.current.cancel()
          } else if (event.key === 'Escape' && selected) {
            event.stopPropagation()
            clearAnimationStripSelection()
          }
          if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault()
            event.stopPropagation()
            remove()
          }
          if ((event.key === 'Enter' || event.key === ' ') && node) {
            event.preventDefault()
            event.stopPropagation()
            onSelect()
          }
        }}
      >
        {((fades.blendInMs ?? 0) > 0 || (fades.blendOutMs ?? 0) > 0) && (
          <svg
            className="cs-strip-fade-mark"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            data-strip-fades=""
          >
            <path
              d={fadePath(fades, duration * 1000)}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
        {displayed.playbackCurve && (
          <svg
            className="cs-strip-curve-mark"
            viewBox="-1 -1 102 102"
            aria-hidden
          >
            <path
              d={playbackCurvePath(displayed.playbackCurve)}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
        <div className="cs-strip-row-label">{label}</div>
        {error && <span className="cs-strip-row-error-badge">!</span>}
      </div>
      {draft?.snapMs != null && (
        <div
          className="cs-strip-row-snap-guide"
          aria-hidden="true"
          data-snap-guide=""
          style={{left: timelineLeft(leftPadding, draft.snapMs)}}
        />
      )}
      {contextMenu}
    </>
  )
}
