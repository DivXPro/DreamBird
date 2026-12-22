import {TrackNameField} from '../animationStrips/TrackNameField'
import {useSharedUiEditing} from '../collaboration/sharedUiEditing'
import {capturePathClip} from './sharedPathClip'
import {nanoid} from 'nanoid/non-secure'
import {getWorkbenchSync, val, type IScrub} from '@dreamerbird/core'
import {Atom} from '@dreamerbird/dataverse'
import {Button, Input} from '../ui/controls'
import {X, Trash} from '@phosphor-icons/react'
import {ClipSidebar} from '../animationStrips/ClipSidebar'
import {ClipNumber} from '../animationStrips/ClipNumber'
import {ProgressEditor} from './ProgressEditor'
import {progressRamp} from './progress'
import type {Pointer} from '@dreamerbird/dataverse'
import {useVal} from '@dreamerbird/react'
import {
  PortalContext,
  revealAdditionalSequenceRows,
  SequenceRowIconButton,
  TrackMenu,
  useContextMenu,
  useDrag,
  useRefAndState,
  type AdditionalSequenceRow,
  type SequenceEditorPanelLayout,
} from '../../runtime'
import {useT} from '@dreamerbird/workbench/i18n'
import React, {useCallback, useRef, useState} from 'react'
import {
  animationObjectAddressKey,
  animationStripSelectionB,
  clearAnimationStripSelection,
  selectAnimationStrip,
} from '../animationStrips/stripSelection'
import {AnimationStripDialog} from '../animationStrips/AnimationStripDialog'
import {pathObjectName} from '../CameraPath'
import {
  useCancelUserEdit,
  useUserEditDialog,
  useProjectReadOnly,
  useProjectUserEditing,
} from '../projectUserEditing'
import {usePathsList} from '../pathRegistry'
import {
  CharacterPathOrientationPicker,
  CharacterPathPicker,
} from './CharacterPathEditor'
import {readCharacterPathChoices, readScenePaths} from './index'
import {
  addCharacterPathClip,
  removeCharacterPathClip,
  updateCharacterPathClip,
  type CharacterPathTrackObject,
} from './storage'
import {
  CharacterPathClipOverlapError,
  CharacterPathClipRangeError,
  findCharacterPathClipConflict,
  parseCharacterPathTimeline,
  resolvePathClipDrag,
} from './timeline'
import type {CharacterPathClip} from './timeline'

const snapRadiusPx = 8
const expandedRows = new WeakMap<CharacterPathTrackObject, Atom<boolean>>()
function expansion(object: CharacterPathTrackObject) {
  let atom = expandedRows.get(object)
  if (!atom) {
    atom = new Atom(false)
    expandedRows.set(object, atom)
  }
  return atom
}

function timelineLeft(leftPadding: number, positionMs: number) {
  return `calc(${leftPadding}px + var(--unitSpaceToScaledSpaceMultiplier) * ${
    positionMs / 1000
  }px)`
}

function CharacterPathTrackHeader({
  object,
  supportsOrientation,
}: {
  object: CharacterPathTrackObject
  supportsOrientation: boolean
}) {
  const t = useT()
  const timeline = parseCharacterPathTimeline(
    useVal(object.props.characterPathClips),
  )
  const name =
    (timeline.kind === 'clips' && timeline.document.name) ||
    t('pg.characterPath.track')
  const expanded = useVal(expansion(object).pointer)
  const editing = useProjectUserEditing(object.address.projectId)
  const addDialog = useUserEditDialog(editing)
  const shared = useSharedUiEditing(object, 'path_clip')
  const [adding, setAdding] = useState(false)
  return (
    <>
      <TrackMenu
        projectId={object.address.projectId}
        label={name}
        groups={[
          [
            {
              label: t('pg.characterPath.addClip'),
              navigation: !!shared,
              run: shared ? () => setAdding(true) : addDialog.show,
            },
          ],
        ]}
      >
        <div className="cs-strip-row-header">
          <SequenceRowIconButton
            type="button"
            aria-expanded={expanded}
            aria-label={t('pg.characterPath.progress')}
            onClick={(e) => {
              e.stopPropagation()
              expansion(object).set(!expanded)
            }}
          >
            {expanded ? '▾' : '▸'}
          </SequenceRowIconButton>
          <TrackNameField inline object={object} name={name} />
        </div>
      </TrackMenu>
      {(addDialog.open || (adding && shared)) && (
        <CharacterPathClipDialog
          object={object}
          supportsOrientation={supportsOrientation}
          onClose={() => {
            setAdding(false)
            addDialog.close()
          }}
        />
      )}
    </>
  )
}

function CharacterPathTrack({
  object,
  layout,
}: {
  object: CharacterPathTrackObject
  layout: Pointer<SequenceEditorPanelLayout>
}) {
  const state = parseCharacterPathTimeline(
    useVal(object.props.characterPathClips),
  )
  usePathsList(object.sheet)
  const scenePaths = readScenePaths(object.sheet)
  const usable = new Set(
    readCharacterPathChoices(object.sheet).map((entry) => entry.pathKey),
  )
  const selection = useVal(animationStripSelectionB.prism)
  const selectedId =
    selection?.kind === 'path' &&
    selection.objectAddressKey === animationObjectAddressKey(object.address)
      ? selection.stripId
      : null
  const clips = state.kind === 'clips' ? state.document.clips : []
  return (
    <div
      className="cs-strip-row-track"
      onClick={(event) => {
        if (event.target === event.currentTarget) clearAnimationStripSelection()
      }}
    >
      {clips.map((clip) => {
        const path = scenePaths.find(
          (entry) => entry.characterPathId === clip.pathId,
        )
        const missing = !path || !usable.has(path.pathKey)
        return (
          <PathClipSpan
            key={clip.id}
            object={object}
            layout={layout}
            clip={clip}
            name={pathObjectName(path?.pathKey ?? clip.pathKey)}
            missing={missing}
            selected={selectedId === clip.id}
            onSelect={() => {
              selectAnimationStrip(object.address, clip.id, 'path')
              getWorkbenchSync()?.setSelection([object])
            }}
            onRemove={() => {
              removeCharacterPathClip(object, clip.id)
              clearAnimationStripSelection()
            }}
          />
        )
      })}
    </div>
  )
}

function PathClipSpan({
  object,
  layout,
  clip,
  name,
  missing,
  selected,
  onSelect,
  onRemove,
}: {
  object: CharacterPathTrackObject
  layout: Pointer<SequenceEditorPanelLayout>
  clip: CharacterPathClip
  name: string
  missing: boolean
  selected: boolean
  onSelect: () => void
  onRemove: () => void
}) {
  const t = useT()
  const editing = useProjectUserEditing(object.address?.projectId)
  const locked = useProjectReadOnly(editing)
  const shared = useSharedUiEditing(object, 'path_clip')
  const readOnly = locked && !shared
  const [nodeRef, node] = useRefAndState<HTMLDivElement | null>(null)
  const [draft, setDraft] = useState<{
    clip: CharacterPathClip
    snapMs?: number | null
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
  const [contextMenu, closeContextMenu] = useContextMenu(
    readOnly ? null : node,
    {
      displayName: name,
      items: () => {
        const commit = shared && capturePathClip(shared, object, clip.id)
        const id = nanoid(16)
        const duplicate = shared && capturePathClip(shared, object, id)
        return [
          {
            type: 'normal',
            label: t('pg.strips.properties'),
            callback: onSelect,
          },
          {
            type: 'normal',
            label: t('pg.characterPath.copy'),
            callback: () => {
              if ((!commit && editing.readOnly) || missing) return
              const state = parseCharacterPathTimeline(
                object.value.characterPathClips,
              )
              if (state.kind !== 'clips') return
              const duration = clip.endMs - clip.startMs
              let startMs = clip.endMs
              for (const next of state.document.clips) {
                if (next.startMs >= startMs + duration) break
                startMs = Math.max(startMs, next.endMs)
              }
              const path = readScenePaths(object.sheet).find(
                (p) => p.characterPathId === clip.pathId,
              )
              if (
                !path ||
                startMs + duration >
                  val(object.sheet.sequence.pointer.length) * 1000
              ) {
                setEditError(t('pg.characterPath.timeRange'))
                return
              }
              if (duplicate) {
                void duplicate({
                  action: 'add',
                  pathKey: path.pathKey,
                  startMs,
                  endMs: startMs + duration,
                  progressCurve: clip.progressCurve,
                  orient: clip.orient,
                }).then((ok) => {
                  if (ok) selectAnimationStrip(object.address, id, 'path')
                })
                return
              }
              const copy = addCharacterPathClip(object, {
                ...clip,
                pathKey: path.pathKey,
                startMs,
                endMs: startMs + duration,
              })
              selectAnimationStrip(object.address, copy.id, 'path')
            },
          },
          {type: 'separator'},
          {
            type: 'normal',
            label: t('pg.characterPath.removeClip'),
            callback: () => {
              if (commit)
                void commit({action: 'remove'}).then((ok) => {
                  if (ok) clearAnimationStripSelection()
                })
              else if (!editing.readOnly) onRemove()
            },
          },
        ]
      },
    },
  )
  contextCancel.current = closeContextMenu
  useDrag(readOnly ? null : node, {
    debugName: 'CharacterPathClip',
    lockCSSCursorTo: 'grabbing',
    onDragStart(event) {
      if (editing.readOnly && !shared?.ready()) return false
      const commit = shared && capturePathClip(shared, object, clip.id)
      const canEdit = shared
        ? () => shared.accepts('path_clip')
        : editing.guard()
      if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey)
        return false
      const sequence = object.sheet.sequence
      const lengthMs = val(sequence.pointer.length) * 1000
      const toUnitSpace = val(layout.scaledSpace.toUnitSpace)
      const initialMs = clip.startMs
      const state = parseCharacterPathTimeline(
        val(object.props.characterPathClips),
      )
      if (state.kind !== 'clips') return false
      const document = state.document
      const neighboringEdges = document.clips
        .filter((other) => other.id !== clip.id)
        .flatMap((other) => [other.startMs, other.endMs])
      let candidate: CharacterPathClip | undefined
      let cancelled = false
      const cancel = () => {
        cancelled = true
        setDraft(null)
      }
      active.current = {cancel}
      node?.focus({preventScroll: true})
      setEditError('')
      return {
        onDrag(deltaX) {
          if (cancelled || !canEdit()) return
          const result = resolvePathClipDrag({
            clip,
            positionMs: initialMs + toUnitSpace(deltaX) * 1000,
            radiusMs: toUnitSpace(snapRadiusPx) * 1000,
            targetsMs: [
              sequence.position * 1000,
              0,
              lengthMs,
              ...neighboringEdges,
            ],
            grid: (timeMs) =>
              sequence.closestGridPosition(timeMs / 1000) * 1000,
            sequenceLengthMs: lengthMs,
            timeline: document,
          })
          candidate = result?.clip
          setDraft(result ?? null)
        },
        onDragEnd(didDrag) {
          active.current = null
          if (!node?.isConnected) return
          setDraft(null)
          if (cancelled || !canEdit() || !didDrag) return
          onSelect()
          if (!candidate) {
            setEditError(t('pg.characterPath.overlap'))
            return
          }
          try {
            const timing = {startMs: candidate.startMs, endMs: candidate.endMs}
            if (commit) {
              if (candidate.startMs !== clip.startMs) void commit(timing)
            } else updateCharacterPathClip(object, clip.id, timing)
          } catch (error) {
            setEditError(
              error instanceof CharacterPathClipOverlapError
                ? t('pg.characterPath.overlap')
                : t('pg.characterPath.timeRange'),
            )
          }
        },
        onClick() {
          if (!cancelled && canEdit() && node?.isConnected) onSelect()
        },
      }
    },
  })
  const displayed = draft?.clip ?? clip
  const duration = (displayed.endMs - displayed.startMs) / 1000
  const hint = editError || (missing ? t('pg.characterPath.clipMissing') : '')
  const title = `${name} (${(displayed.startMs / 1000).toFixed(2)}–${(
    displayed.endMs / 1000
  ).toFixed(2)}s)${hint ? ` · ${hint}` : ''}`
  return (
    <>
      <div
        className="cs-strip-row-span"
        ref={nodeRef}
        data-error={missing || editError ? '' : undefined}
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
        onDoubleClick={(event) => {
          event.stopPropagation()
          onSelect()
        }}
        style={{
          left: timelineLeft(leftPadding, displayed.startMs),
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
            if (shared)
              void capturePathClip(
                shared,
                object,
                clip.id,
              )({action: 'remove'}).then((ok) => {
                if (ok) clearAnimationStripSelection()
              })
            else if (!editing.readOnly) onRemove()
          }
          if ((event.key === 'Enter' || event.key === ' ') && node) {
            event.preventDefault()
            event.stopPropagation()
            onSelect()
          }
        }}
      >
        <div className="cs-strip-row-label">{name}</div>
        {(missing || editError) && (
          <span className="cs-strip-row-error-badge">!</span>
        )}
      </div>
      {draft?.snapMs != null && (
        <div
          className="cs-strip-row-snap-guide"
          aria-hidden="true"
          data-snap-guide=""
          style={{left: timelineLeft(leftPadding, draft.snapMs)}}
        />
      )}
      {!readOnly && contextMenu}
    </>
  )
}

export function CharacterPathClipDialog({
  object,
  clip,
  supportsOrientation,
  onClose,
}: {
  object: CharacterPathTrackObject
  clip?: CharacterPathClip
  supportsOrientation: boolean
  onClose: () => void
}) {
  const t = useT()
  const editing = useProjectUserEditing(object.address?.projectId)
  const locked = useProjectReadOnly(editing)
  const shared = useSharedUiEditing(object, 'path_clip')
  const [initialShared] = useState(shared)
  const readOnly = (locked && !shared) || shared !== initialShared
  const [newId] = useState(() => nanoid(16))
  const [create] = useState(
    () => shared && capturePathClip(shared, object, newId),
  )
  const [canCommit] = useState(() => editing.guard())
  const [portalHost, setPortalHost] = useState<HTMLDivElement | null>(null)
  usePathsList(object.sheet)
  const choices = readCharacterPathChoices(object.sheet)
  const boundPathKey = clip
    ? readScenePaths(object.sheet).find(
        (entry) => entry.characterPathId === clip.pathId,
      )?.pathKey
    : undefined
  const currentPathKey = boundPathKey ?? clip?.pathKey
  const timeline = parseCharacterPathTimeline(
    useVal(object.props.characterPathClips),
  )
  const modelOrient =
    useVal(
      supportsOrientation ? object.props.characterPathOrient : undefined,
    ) ?? true
  const sequenceLength = useVal(object.sheet.sequence.pointer.length)
  const [newPathKey, setPathKey] = useState(() => {
    return choices.length === 1 ? choices[0]!.pathKey : ''
  })
  const [start, setStart] = useState(() => {
    const sequence = object.sheet.sequence
    return String(
      Number(sequence.closestGridPosition(sequence.position).toFixed(9)),
    )
  })
  const [duration, setDuration] = useState('1')
  const [newCurve, setCurve] = useState(progressRamp)
  const [newOrient, setOrient] = useState<CharacterPathClip['orient']>(null)
  const [error, setError] = useState('')
  const pathKey = currentPathKey ?? newPathKey
  const startMs = clip?.startMs ?? (start.trim() ? Number(start) * 1000 : NaN)
  const endMs = clip?.endMs ?? startMs + Number(duration) * 1000
  const progressCurve = clip?.progressCurve ?? newCurve
  const orient = clip ? clip.orient : newOrient
  function report(cause: unknown) {
    setError(
      cause === null
        ? ''
        : cause instanceof CharacterPathClipOverlapError
          ? t('pg.characterPath.overlap')
          : t('pg.characterPath.timeRange'),
    )
  }
  function update(
    patch: Partial<Parameters<typeof updateCharacterPathClip>[2]>,
    preview?: IScrub,
  ) {
    if (!clip || readOnly) return
    if (shared) {
      void capturePathClip(shared, object, clip.id)(patch)
      return
    }
    if (!canCommit()) return
    try {
      updateCharacterPathClip(
        object,
        clip.id,
        {startMs, endMs, ...patch},
        preview,
      )
      setError('')
    } catch (cause) {
      if (preview) throw cause
      report(cause)
    }
  }
  const validPath = choices.some((entry) => entry.pathKey === pathKey)
  const validTime =
    Number.isFinite(startMs) &&
    Number.isFinite(endMs) &&
    startMs >= 0 &&
    endMs > startMs &&
    endMs <= sequenceLength * 1000
  const overlap =
    validTime &&
    timeline.kind !== 'invalid' &&
    Boolean(
      findCharacterPathClipConflict(timeline.document, {
        id: clip?.id ?? '',
        pathId: clip?.pathId ?? '',
        pathKey,
        startMs,
        endMs,
        progressCurve,
        orient,
      }),
    )
  const title = t(
    clip ? 'pg.characterPath.editClip' : 'pg.characterPath.addClip',
  )
  const validationMessage =
    error ||
    (overlap
      ? t('pg.characterPath.overlap')
      : !validTime
        ? t('pg.characterPath.timeRange')
        : '')
  const form = (
    <form
      data-studio-strip-properties={clip ? '' : undefined}
      aria-label={title}
      onChange={clip ? undefined : () => setError('')}
      onKeyDown={(event) => {
        if (clip && event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation()
          onClose()
        }
      }}
      onSubmit={(event) => {
        event.preventDefault()
        if (clip || !validPath || !validTime || overlap || readOnly) return
        if (create) {
          void create({
            action: 'add',
            pathKey,
            startMs,
            endMs,
            progressCurve,
            orient: supportsOrientation ? orient : null,
          }).then((ok) => {
            if (!ok) return
            getWorkbenchSync()?.setSelection([object])
            selectAnimationStrip(object.address, newId, 'path')
            revealAdditionalSequenceRows(object)
            onClose()
          })
          return
        }
        if (!canCommit()) return
        try {
          const added = addCharacterPathClip(object, {
            pathKey,
            startMs,
            endMs,
            progressCurve,
            orient: supportsOrientation ? orient : undefined,
          })
          getWorkbenchSync()?.setSelection([object])
          selectAnimationStrip(object.address, added.id, 'path')
          revealAdditionalSequenceRows(object)
          onClose()
        } catch (cause) {
          setError(
            cause instanceof CharacterPathClipOverlapError
              ? t('pg.characterPath.overlap')
              : cause instanceof CharacterPathClipRangeError
                ? t('pg.characterPath.timeRange')
                : cause instanceof Error
                  ? cause.message
                  : String(cause),
          )
        }
      }}
    >
      <header>
        <strong title={pathKey}>
          {clip ? pathObjectName(pathKey) : title}
        </strong>
        {clip && (
          <Button
            className="cs-clip-remove"
            title={t('pg.characterPath.removeClip')}
            aria-label={t('pg.characterPath.removeClip')}
            disabled={readOnly}
            onClick={() => {
              if (shared) {
                void capturePathClip(
                  shared,
                  object,
                  clip.id,
                )({action: 'remove'}).then((ok) => {
                  if (ok) onClose()
                })
                return
              }
              if (!canCommit()) return
              removeCharacterPathClip(object, clip.id)
              onClose()
            }}
          >
            <Trash size={14} />
          </Button>
        )}
        {clip ? (
          <Button
            type="button"
            className="close"
            aria-label={t('pg.strips.closeProperties')}
            onClick={onClose}
          >
            <X size={14} />
          </Button>
        ) : (
          <span title={object.address.objectKey}>
            {object.address.objectKey}
          </span>
        )}
      </header>
      {clip && validationMessage && <div role="alert">{validationMessage}</div>}
      <fieldset disabled={readOnly} className="cs-path-clip-fields">
        <div className="cs-path-picker-field">
          <span>{t('pg.characterPath.path')}</span>
          <CharacterPathPicker
            sheet={object.sheet}
            projectId={shared ? undefined : object.address?.projectId}
            label={t('pg.characterPath.path')}
            placeholder={t('pg.characterPath.choose')}
            pathKey={pathKey}
            missing={Boolean(pathKey) && !validPath}
            onPick={(key) => {
              if (clip) {
                if (key !== boundPathKey) update({pathKey: key})
              } else {
                setPathKey(key)
                setError('')
              }
            }}
          />
        </div>
        {clip ? (
          <div className="cs-clip-pair">
            <ClipNumber
              projectId={object.address.projectId}
              name="start"
              label={t('pg.characterPath.clipStart')}
              value={startMs / 1000}
              beginShared={
                shared
                  ? () => {
                      const commit = capturePathClip(shared, object, clip.id)
                      return (seconds) =>
                        void commit({
                          startMs: seconds * 1000,
                          endMs: seconds * 1000 + endMs - startMs,
                        })
                    }
                  : undefined
              }
              disabled={readOnly}
              onError={report}
              onPreview={(seconds, preview) =>
                update(
                  {
                    startMs: seconds * 1000,
                    endMs: seconds * 1000 + (endMs - startMs),
                  },
                  preview,
                )
              }
            />
            <ClipNumber
              projectId={object.address.projectId}
              name="duration"
              label={t('pg.characterPath.clipDuration')}
              value={(endMs - startMs) / 1000}
              beginShared={
                shared
                  ? () => {
                      const commit = capturePathClip(shared, object, clip.id)
                      return (seconds) =>
                        void commit({endMs: startMs + seconds * 1000})
                    }
                  : undefined
              }
              disabled={readOnly}
              onError={report}
              onPreview={(seconds, preview) =>
                update({endMs: startMs + seconds * 1000}, preview)
              }
            />
          </div>
        ) : (
          <div className="cs-path-clip-timing">
            <label>
              {t('pg.characterPath.clipStart')}
              <Input
                required
                type="number"
                min="0"
                max={sequenceLength}
                step="any"
                value={start}
                onChange={(event) => setStart(event.currentTarget.value)}
              />
            </label>
            <label>
              {t('pg.characterPath.clipDuration')}
              <Input
                required
                type="number"
                min="0"
                step="any"
                value={duration}
                onChange={(event) => setDuration(event.currentTarget.value)}
              />
            </label>
          </div>
        )}
        <ProgressEditor
          object={object}
          keys={progressCurve}
          beginShared={
            shared && clip
              ? () => {
                  const commit = capturePathClip(shared, object, clip.id)
                  return (progressCurve) => void commit({progressCurve})
                }
              : undefined
          }
          onChange={clip ? (keys) => update({progressCurve: keys}) : setCurve}
          onPreview={
            clip
              ? (keys, preview) => update({progressCurve: keys}, preview)
              : undefined
          }
          startMs={startMs}
          endMs={endMs}
          readOnly={readOnly}
          archive={
            timeline.kind === 'invalid'
              ? undefined
              : timeline.document.archivedCurve
          }
        />
        {supportsOrientation && (
          <div className="cs-path-picker-field">
            <span>{t('pg.characterPath.clipOrientation')}</span>
            <CharacterPathOrientationPicker
              label={t('pg.characterPath.clipOrientation')}
              value={orient}
              allowInheritance
              projectId={shared ? undefined : object.address?.projectId}
              onPick={(value) => {
                if (clip) update({orient: value})
                else {
                  setOrient(value)
                  setError('')
                }
              }}
            />
            {orient === null && (
              <small>
                {t('pg.characterPath.inheritedOrientationHint', {
                  orientation: t(
                    modelOrient
                      ? 'pg.characterPath.orient'
                      : 'pg.characterPath.useModelRotation',
                  ),
                })}
              </small>
            )}
          </div>
        )}
        {!clip && validationMessage && (
          <div role="alert">{validationMessage}</div>
        )}
      </fieldset>
      {!clip && (
        <footer>
          <Button type="button" onClick={onClose}>
            {t('pg.characterPath.cancel')}
          </Button>
          <Button
            type="submit"
            disabled={readOnly || !validPath || !validTime || overlap}
          >
            {t('pg.characterPath.addClip')}
          </Button>
        </footer>
      )}
    </form>
  )
  if (clip)
    return (
      <ClipSidebar>
        <div data-animation-track-properties="" data-track-kind="path">
          <header>
            <TrackNameField
              inline={false}
              object={object}
              name={
                (timeline.kind === 'clips' && timeline.document.name) ||
                t('pg.characterPath.track')
              }
            />
          </header>
        </div>
        {form}
      </ClipSidebar>
    )
  return (
    <AnimationStripDialog
      label={title}
      onClose={onClose}
      className="cs-path-clip-dialog"
    >
      <div ref={setPortalHost} className="cs-picker-dialog-portal" />
      <PortalContext.Provider value={portalHost}>{form}</PortalContext.Provider>
    </AnimationStripDialog>
  )
}

function PathClipSidebar(props: {
  object: CharacterPathTrackObject
  clip: CharacterPathClip
  supportsOrientation: boolean
}) {
  const editing = useProjectUserEditing(props.object.address.projectId)
  const readOnly = useProjectReadOnly(editing)
  return (
    <CharacterPathClipDialog
      {...props}
      key={String(readOnly)}
      onClose={clearAnimationStripSelection}
    />
  )
}

export function characterPathSequenceRows(
  object: CharacterPathTrackObject,
  supportsOrientation: boolean,
): AdditionalSequenceRow[] {
  const state = parseCharacterPathTimeline(val(object.props.characterPathClips))
  if (state.kind === 'clips') {
    return [
      {
        id: 'character-path-track',
        renderSidebar: () => {
          const selection = val(animationStripSelectionB.pointer)
          if (
            selection?.kind !== 'path' ||
            selection.objectAddressKey !==
              animationObjectAddressKey(object.address)
          )
            return null
          const clip = state.document.clips.find(
            (entry) => entry.id === selection.stripId,
          )
          if (!clip) return null
          return (
            <PathClipSidebar
              key={JSON.stringify([selection.objectAddressKey, clip.id])}
              object={object}
              clip={clip}
              supportsOrientation={supportsOrientation}
            />
          )
        },
        renderHeader: () => (
          <CharacterPathTrackHeader
            object={object}
            supportsOrientation={supportsOrientation}
          />
        ),
        renderTrack: (layout) => (
          <CharacterPathTrack object={object} layout={layout} />
        ),
      },
      ...(val(expansion(object).pointer)
        ? [
            {
              id: 'character-path-progress',
              renderHeader: () => <ProgressHeader />,
              renderTrack: (layout: Pointer<SequenceEditorPanelLayout>) => (
                <ProgressTrack
                  object={object}
                  clips={state.document.clips}
                  layout={layout}
                />
              ),
            },
          ]
        : []),
    ]
  }
  return []
}

function ProgressHeader() {
  const t = useT()
  return (
    <div className="cs-strip-row-header" style={{paddingLeft: 18}}>
      <span>{t('pg.characterPath.progress')}</span>
    </div>
  )
}

function ProgressTrack({
  object,
  clips,
  layout,
}: {
  object: CharacterPathTrackObject
  clips: CharacterPathClip[]
  layout: Pointer<SequenceEditorPanelLayout>
}) {
  const left = useVal(layout.scaledSpace.leftPadding)
  const sequence = object.sheet.sequence
  const editing = useProjectUserEditing(object.address.projectId)
  const locked = useProjectReadOnly(editing)
  const shared = useSharedUiEditing(object, 'path_clip')
  const readOnly = locked && !shared
  return (
    <div className="cs-strip-row-track">
      {clips.map((clip) =>
        clip.progressCurve.map((key, i) => {
          const duration = clip.endMs - clip.startMs
          const timeMs = clip.startMs + key.time * duration
          const inside = i > 0 && i < clip.progressCurve.length - 1
          const select = () => {
            selectAnimationStrip(object.address, clip.id, 'path')
            sequence.position = timeMs / 1000
          }
          return (
            <Button
              key={clip.id + '-' + i}
              className="cs-path-key"
              style={{left: timelineLeft(left, timeMs)}}
              title={`${(timeMs / 1000).toFixed(3)}s · ${Number(
                key.value.toFixed(3),
              )}%`}
              aria-label={`${pathObjectName(clip.pathKey)} · ${key.value}%`}
              onClick={select}
              onKeyDown={(e) => {
                if (
                  !inside ||
                  readOnly ||
                  (editing.readOnly && !shared) ||
                  !['Delete', 'Backspace'].includes(e.key)
                )
                  return
                e.stopPropagation()
                e.preventDefault()
                const progressCurve = clip.progressCurve.filter(
                  (_, n) => n !== i,
                )
                if (shared)
                  void capturePathClip(shared, object, clip.id)({progressCurve})
                else
                  updateCharacterPathClip(object, clip.id, {
                    startMs: clip.startMs,
                    endMs: clip.endMs,
                    progressCurve,
                  })
              }}
              onPointerDown={(e) => {
                if (readOnly || !inside || e.button !== 0) return
                e.stopPropagation()
                const button = e.currentTarget
                const start = e.clientX
                const commit =
                  shared && capturePathClip(shared, object, clip.id)
                const canEdit = shared
                  ? () => shared.accepts('path_clip')
                  : editing.guard()
                const units = val(layout.scaledSpace.toUnitSpace)
                button.setPointerCapture(e.pointerId)
                button.onpointermove = (event) => {
                  button.style.transform = `translateX(${
                    event.clientX - start
                  }px)`
                }
                button.onlostpointercapture = () => {
                  button.onpointermove =
                    button.onpointerup =
                    button.onlostpointercapture =
                      null
                  button.style.transform = ''
                }
                button.onpointerup = (event) => {
                  const delta = event.clientX - start
                  if (Math.abs(delta) < 3 || !canEdit()) return
                  const ms =
                    sequence.closestGridPosition(timeMs / 1000 + units(delta)) *
                    1000
                  const time = (ms - clip.startMs) / duration
                  if (
                    time <= clip.progressCurve[i - 1]!.time ||
                    time >= clip.progressCurve[i + 1]!.time
                  )
                    return
                  const progressCurve = clip.progressCurve.map((k, n) =>
                    i === n ? {...k, time} : k,
                  )
                  if (commit) void commit({progressCurve})
                  else
                    updateCharacterPathClip(object, clip.id, {
                      startMs: clip.startMs,
                      endMs: clip.endMs,
                      progressCurve,
                    })
                  selectAnimationStrip(object.address, clip.id, 'path')
                  sequence.position = ms / 1000
                }
              }}
            >
              ◆
            </Button>
          )
        }),
      )}
    </div>
  )
}
