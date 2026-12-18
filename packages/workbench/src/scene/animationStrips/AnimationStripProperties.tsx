import {BoneMaskOverlay} from './BoneMaskOverlay'
import {getPlacementInstanceForObject} from '../PlacementManager'
import {collectBoneNames} from '../assetLibrary/rig'
import {boneMaskPresets, type BoneMaskPreset} from './boneMask'
import {
  unpackTransform,
  needsBake,
  submitUnpackTransform,
} from './transformConversion'
import {PlaybackCurveEditor} from './PlaybackCurveEditor'
import {TransitionAlignment} from '../animationTools/TransitionAlignment'
import {RootMotionProperties} from './RootMotionProperties'
import {useT} from '@dreamerbird/workbench/i18n'
import {useVal} from '@dreamerbird/react'
import React, {useEffect, useState, useSyncExternalStore} from 'react'
import {Plus, X} from '@phosphor-icons/react'
import {Button, Input, Switch} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {ClipNumber} from './ClipNumber'
import {
  useSharedUiEditing,
  type SharedUiEditing,
} from '../collaboration/sharedUiEditing'
import {useProjectReadOnly, useProjectUserEditing} from '../projectUserEditing'
import {
  inlineObjectActionId,
  AnimationStripOverlapError,
  stripEndMs,
  parseAnimationTracks,
} from './model'
import type {AnimationStrip} from './model'
import {
  commitAnimationStripTiming,
  moveAnimationStripToTrack,
  commitAnimationTrackBlend,
  commitAnimationStripBlend,
} from './storage'
import type {AnimationTracksObject} from './storage'

const clipFields = [
  ['start', 'pg.strips.timelineStart'],
  ['end', 'pg.strips.timelineEnd'],
] as const

const actionFields = [
  ['sourceIn', 'pg.strips.sourceIn'],
  ['sourceOut', 'pg.strips.sourceOut'],
  ['repeat', 'pg.strips.repeat'],
] as const

export function animationStripErrorMessage(
  t: ReturnType<typeof useT>,
  error: unknown,
): string {
  if (error instanceof AnimationStripOverlapError) {
    return t('pg.strips.overlap')
  }
  return t('pg.strips.rangeError')
}

export function AnimationStripProperties({
  object,
  strip,
  name,
  hint,
  assetDurationMs,
  onClose,
  trackId,
  trackName,
  tracks = [],
  onEditAction,
  skeletal = false,
}: {
  object: AnimationTracksObject
  strip: AnimationStrip
  name: string
  hint: string
  assetDurationMs: number
  onClose: () => void
  trackId?: string
  trackName?: string
  tracks?: readonly {id: string; name: string}[]
  onEditAction?: (strip: AnimationStrip) => void
  skeletal?: boolean
}) {
  const t = useT()
  const editing = useProjectUserEditing(object.address?.projectId)
  const readOnly = useProjectReadOnly(editing)
  const moveApi = useSharedUiEditing(object, 'move_strip')
  const layerApi = useSharedUiEditing(object, 'blend_track')
  const blendApi = useSharedUiEditing(object, 'blend_strip')
  const rootApi = useSharedUiEditing(object, 'root_motion')
  const actionApi = useSharedUiEditing(object, 'action_key')
  const unpackApi = useSharedUiEditing(object, 'unpack_transform')
  const api =
    moveApi ?? layerApi ?? blendApi ?? rootApi ?? actionApi ?? unpackApi
  const ready = useSyncExternalStore(
    api?.subscribe ?? editing.subscribe,
    () => !!api?.ready(),
  )
  const move = ready ? moveApi : undefined
  const layer = ready ? layerApi : undefined
  const blend = ready ? blendApi : undefined
  const root = ready ? rootApi : undefined
  const editAction = !!(ready && actionApi && strip.actionId)
  const revision = api?.revision()
  function setMask(mask: NonNullable<AnimationStrip['mask']>) {
    if (blend)
      void blend.submit(
        [
          {
            object,
            operation: 'blend_strip',
            args: [strip.id],
            options: {
              mask:
                typeof mask === 'string' ? mask : Object.entries(mask.weights),
            },
          },
        ],
        revision!,
      )
    else if (!editing.readOnly) commitAnimationStripBlend(object, strip, {mask})
  }
  function numberEdit(
    api: SharedUiEditing | undefined,
    operation: string,
    args: string[],
    option: string,
    encode: (value: number) => unknown = (value) => value,
  ) {
    if (!api) return {disabled: readOnly}
    return {
      beginShared() {
        const base = api.revision()
        return (value: number) => {
          void api.submit(
            [{object, operation, args, options: {[option]: encode(value)}}],
            base,
          )
        }
      },
    }
  }
  const [error, setError] = useState('')
  const [boneName, setBoneName] = useState('')
  const [customMask, setCustomMask] = useState(false)
  useEffect(() => {
    setCustomMask(false)
    setBoneName('')
  }, [strip.id, JSON.stringify(strip.mask)])
  const instance = getPlacementInstanceForObject(object)?.instance
  const names = instance ? collectBoneNames(instance) : []
  const weights = typeof strip.mask === 'object' ? strip.mask.weights : {}
  const availableBones = [...new Set(names)].filter(
    (name) =>
      name &&
      !Object.prototype.hasOwnProperty.call(weights, name) &&
      !['__proto__', 'prototype', 'constructor'].includes(name),
  )
  const state = parseAnimationTracks(useVal(object.props.animationTracks))
  const track =
    state.kind === 'tracks'
      ? state.document.tracks.find((entry) => entry.id === trackId)
      : undefined
  const repeat = strip.repeat ?? 1
  const values = {
    start: strip.startMs / 1000,
    end: stripEndMs(strip) / 1000,
    sourceIn: strip.sourceInMs / 1000,
    sourceOut: strip.sourceOutMs / 1000,
    repeat,
  }
  const field = ([key, label]: (
    | typeof clipFields
    | typeof actionFields
  )[number]) => (
    <ClipNumber
      key={key}
      projectId={object.address.projectId}
      name={key}
      value={values[key]}
      label={t(label)}
      {...(trackId
        ? numberEdit(
            move,
            'move_strip',
            [strip.id, trackId],
            {
              start: 'start',
              end: 'source_out',
              sourceIn: 'source_in',
              sourceOut: 'source_out',
              repeat: 'repeat',
            }[key],
            (value) =>
              key === 'end'
                ? values.sourceIn + (value - values.start) / repeat
                : value,
          )
        : {disabled: readOnly})}
      integer={key === 'repeat'}
      min={key === 'repeat' ? 1 : 0}
      onError={(cause) =>
        setError(cause ? animationStripErrorMessage(t, cause) : '')
      }
      onPreview={(next, preview) => {
        const ms = next * 1000
        const count = key === 'repeat' ? next : repeat
        commitAnimationStripTiming(
          object,
          strip,
          {
            startMs: key === 'start' ? ms : strip.startMs,
            sourceInMs: key === 'sourceIn' ? ms : strip.sourceInMs,
            sourceOutMs:
              key === 'end'
                ? strip.sourceInMs + (ms - strip.startMs) / repeat
                : key === 'sourceOut'
                  ? ms
                  : strip.sourceOutMs,
            repeat: count === 1 ? undefined : count,
          },
          assetDurationMs,
          preview,
        )
      }}
    />
  )

  return (
    <form
      data-studio-strip-properties=""
      aria-label={t('pg.strips.properties')}
      onSubmit={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <header>
        <strong title={name}>{name}</strong>
        <output>
          {t('pg.strips.duration', {
            seconds: Number((values.end - values.start).toFixed(3)),
          })}
        </output>
        <Button
          className="close"
          onClick={onClose}
          aria-label={t('pg.strips.closeProperties')}
        >
          <X size={14} />
        </Button>
      </header>
      {error && <div role="alert">{error}</div>}
      <details open>
        <summary>{t('pg.strips.time')}</summary>
        <fieldset
          className="cs-clip-pair"
          disabled={readOnly && !move}
          aria-label={t('pg.strips.time')}
        >
          {clipFields.map(field)}
        </fieldset>
        <fieldset
          className="cs-clip-pair"
          disabled={readOnly && !move}
          aria-label={t('pg.strips.actionSection')}
        >
          {actionFields.map(field)}
        </fieldset>
      </details>
      {skeletal && track && (
        <>
          <details open>
            <summary>{t('pg.strips.blending')}</summary>
            <fieldset
              className="cs-clip-pair"
              disabled={readOnly && !layer && !blend}
            >
              <ClipNumber
                projectId={object.address.projectId}
                name="trackInfluence"
                label={t('pg.strips.layerWeight')}
                value={track.influence ?? 1}
                min={0}
                max={1}
                {...numberEdit(layer, 'blend_track', [track.id], 'weight')}
                onPreview={(influence, preview) =>
                  commitAnimationTrackBlend(
                    object,
                    track.id,
                    {influence},
                    preview,
                  )
                }
              />
              <ClipNumber
                projectId={object.address.projectId}
                name="stripInfluence"
                label={t('pg.strips.stripWeight')}
                value={strip.influence ?? 1}
                min={0}
                max={1}
                {...numberEdit(blend, 'blend_strip', [strip.id], 'influence')}
                onPreview={(influence, preview) =>
                  commitAnimationStripBlend(object, strip, {influence}, preview)
                }
              />
              <ClipNumber
                projectId={object.address.projectId}
                name="blendIn"
                label={t('pg.strips.fadeIn')}
                value={(strip.blendInMs ?? 0) / 1000}
                min={0}
                max={(stripEndMs(strip) - strip.startMs) / 1000}
                {...numberEdit(blend, 'blend_strip', [strip.id], 'fade_in')}
                onPreview={(value, preview) =>
                  commitAnimationStripBlend(
                    object,
                    strip,
                    {blendInMs: value * 1000},
                    preview,
                  )
                }
              />
              <ClipNumber
                projectId={object.address.projectId}
                name="blendOut"
                label={t('pg.strips.fadeOut')}
                value={(strip.blendOutMs ?? 0) / 1000}
                min={0}
                max={(stripEndMs(strip) - strip.startMs) / 1000}
                {...numberEdit(blend, 'blend_strip', [strip.id], 'fade_out')}
                onPreview={(value, preview) =>
                  commitAnimationStripBlend(
                    object,
                    strip,
                    {blendOutMs: value * 1000},
                    preview,
                  )
                }
              />
            </fieldset>
            <div className="cs-clip-meta cs-strip-blend-controls">
              <Select
                name="blendMode"
                aria-label={t('pg.strips.blendMode')}
                value={track.blend ?? 'replace'}
                disabled={readOnly && !layer}
                onValueChange={(blend) =>
                  layer
                    ? void layer.submit(
                        [
                          {
                            object,
                            operation: 'blend_track',
                            args: [track.id],
                            options: {mode: blend},
                          },
                        ],
                        revision!,
                      )
                    : !editing.readOnly &&
                      commitAnimationTrackBlend(object, track.id, {
                        blend: blend as 'replace' | 'additive',
                      })
                }
              >
                <SelectItem value="replace">
                  {t('pg.strips.replace')}
                </SelectItem>
                <SelectItem value="additive">
                  {t('pg.strips.additive')}
                </SelectItem>
              </Select>
              <Button
                type="button"
                disabled={readOnly && !layer}
                aria-pressed={track.mute ?? false}
                onClick={() =>
                  layer
                    ? void layer.submit(
                        [
                          {
                            object,
                            operation: 'blend_track',
                            args: [track.id],
                            options: {mute: !track.mute},
                          },
                        ],
                        revision!,
                      )
                    : !editing.readOnly &&
                      commitAnimationTrackBlend(object, track.id, {
                        mute: !track.mute,
                      })
                }
              >
                {t('pg.strips.mute')}
              </Button>
              <Button
                type="button"
                disabled={readOnly && !layer}
                aria-pressed={track.solo ?? false}
                onClick={() =>
                  layer
                    ? void layer.submit(
                        [
                          {
                            object,
                            operation: 'blend_track',
                            args: [track.id],
                            options: {solo: !track.solo},
                          },
                        ],
                        revision!,
                      )
                    : !editing.readOnly &&
                      commitAnimationTrackBlend(object, track.id, {
                        solo: !track.solo,
                      })
                }
              >
                {t('pg.strips.solo')}
              </Button>
            </div>
            <div className="cs-auto-fade">
              {t('pg.strips.autoCrossfade')}
              <Switch
                aria-label={t('pg.strips.autoCrossfade')}
                checked={strip.autoCrossfade ?? false}
                disabled={readOnly && !blend}
                onCheckedChange={(autoCrossfade) =>
                  blend
                    ? void blend.submit(
                        [
                          {
                            object,
                            operation: 'blend_strip',
                            args: [strip.id],
                            options: {auto_crossfade: autoCrossfade},
                          },
                        ],
                        revision!,
                      )
                    : !editing.readOnly &&
                      commitAnimationStripBlend(object, strip, {autoCrossfade})
                }
              />
            </div>
          </details>
          <details open>
            <summary>{t('pg.strips.boneMask')}</summary>
            <div className="cs-mask-source">
              <Select
                name="boneMask"
                aria-label={t('pg.strips.boneMask')}
                value={
                  customMask || typeof strip.mask === 'object'
                    ? 'custom'
                    : strip.mask ?? 'full'
                }
                disabled={readOnly && !blend}
                onValueChange={(mask) => {
                  setCustomMask(mask === 'custom')
                  if (mask !== 'custom') setMask(mask as BoneMaskPreset)
                }}
              >
                {boneMaskPresets.map((mask) => (
                  <SelectItem key={mask} value={mask}>
                    {t(`pg.strips.mask.${mask}`)}
                  </SelectItem>
                ))}
                <SelectItem value="custom">
                  {t('pg.strips.mask.custom')}
                </SelectItem>
              </Select>
              {(customMask || typeof strip.mask === 'object') && (
                <BoneMaskOverlay
                  object={object}
                  strip={strip}
                  readOnly={readOnly && !blend}
                  onMask={blend ? setMask : undefined}
                />
              )}
            </div>
            {(customMask || typeof strip.mask === 'object') && (
              <div
                className="cs-strip-mask-weights"
                aria-label={t('pg.strips.mask.custom')}
              >
                {Object.entries(
                  typeof strip.mask === 'object' ? strip.mask.weights : {},
                ).map(([bone, weight]) => (
                  <div key={bone}>
                    <ClipNumber
                      projectId={object.address.projectId}
                      name={`bone-${bone}`}
                      label={bone}
                      value={weight}
                      min={0}
                      max={1}
                      {...numberEdit(
                        blend,
                        'blend_strip',
                        [strip.id],
                        'mask',
                        (value) => Object.entries({...weights, [bone]: value}),
                      )}
                      onPreview={(value, preview) =>
                        commitAnimationStripBlend(
                          object,
                          strip,
                          {
                            mask: {
                              weights: {
                                ...(typeof strip.mask === 'object'
                                  ? strip.mask.weights
                                  : {}),
                                [bone]: value,
                              },
                            },
                          },
                          preview,
                        )
                      }
                    />
                    <Button
                      type="button"
                      disabled={readOnly && !blend}
                      aria-label={`${t('pg.strips.removeBone')} ${bone}`}
                      onClick={() => {
                        const weights = {
                          ...(typeof strip.mask === 'object'
                            ? strip.mask.weights
                            : {}),
                        }
                        delete weights[bone]
                        if (Object.keys(weights).length) setMask({weights})
                        else {
                          setMask('full')
                          setCustomMask(false)
                        }
                      }}
                    >
                      <X size={14} />
                    </Button>
                  </div>
                ))}
                <div>
                  {names.length ? (
                    <Select
                      name="boneName"
                      aria-label={t('pg.strips.boneName')}
                      value={boneName}
                      disabled={
                        (readOnly && !blend) || availableBones.length === 0
                      }
                      onValueChange={setBoneName}
                    >
                      {availableBones.map((name) => (
                        <SelectItem key={name} value={name}>
                          {name}
                        </SelectItem>
                      ))}
                    </Select>
                  ) : (
                    <Input
                      aria-label={t('pg.strips.boneName')}
                      value={boneName}
                      disabled={readOnly && !blend}
                      onChange={(event) => setBoneName(event.target.value)}
                    />
                  )}
                  <Button
                    type="button"
                    aria-label={t('pg.strips.addBone')}
                    title={t('pg.strips.addBone')}
                    disabled={
                      (readOnly && !blend) ||
                      !boneName.trim() ||
                      Object.keys(weights).length >= 512 ||
                      Object.prototype.hasOwnProperty.call(
                        weights,
                        boneName.trim(),
                      )
                    }
                    onClick={() => {
                      const name = boneName.trim()
                      if (
                        !name ||
                        Object.keys(weights).length >= 512 ||
                        Object.prototype.hasOwnProperty.call(weights, name) ||
                        ['__proto__', 'prototype', 'constructor'].includes(name)
                      )
                        return
                      setMask({weights: {...weights, [name]: 1}})
                      setBoneName('')
                    }}
                  >
                    <Plus size={14} aria-hidden />
                  </Button>
                </div>
              </div>
            )}
          </details>
        </>
      )}
      <PlaybackCurveEditor
        projectId={object.address.projectId}
        value={strip.playbackCurve}
        disabled={readOnly && !(move && trackId)}
        submit={
          move && trackId
            ? (curve) => {
                void move.submit(
                  [
                    {
                      object,
                      operation: 'move_strip',
                      args: [strip.id, trackId],
                      options: {curve: curve ?? 'linear'},
                    },
                  ],
                  revision!,
                )
              }
            : undefined
        }
        synchronized={
          strip.rootMotion?.mode !== 'original' &&
          (strip.rootMotion?.synchronization ?? 'manual') !== 'manual'
        }
        onChange={(playbackCurve, preview) => {
          if (editing.readOnly) return
          const {startMs, sourceInMs, sourceOutMs} = strip
          commitAnimationStripTiming(
            object,
            strip,
            {startMs, sourceInMs, sourceOutMs, playbackCurve},
            assetDurationMs,
            preview,
          )
        }}
      />
      <div className="cs-clip-meta">
        {trackName && tracks.length < 2 && (
          <span title={trackName}>{trackName}</span>
        )}
        {trackId && tracks.length > 1 && (
          <Select
            name="track"
            aria-label={t('pg.strips.moveToTrack')}
            value={trackId}
            disabled={readOnly && !move}
            onValueChange={(id) => {
              if (move && id !== trackId) {
                void move.submit(
                  [{object, operation: 'move_strip', args: [strip.id, id]}],
                  move.revision(),
                )
                return
              }
              if (editing.readOnly || id === trackId) return
              try {
                moveAnimationStripToTrack(object, strip, id, assetDurationMs)
                setError('')
              } catch (cause) {
                setError(animationStripErrorMessage(t, cause))
              }
            }}
          >
            {tracks.map((track) => (
              <SelectItem key={track.id} value={track.id}>
                {track.name}
              </SelectItem>
            ))}
          </Select>
        )}
        {strip.assetId === inlineObjectActionId &&
          (strip.transformKeys || strip.actionId) && (
            <Button
              type="button"
              disabled={readOnly && !(unpackApi && ready)}
              onClick={() => {
                if (unpackApi && revision !== undefined) {
                  void submitUnpackTransform(
                    unpackApi,
                    revision,
                    object,
                    strip,
                  ).then((ok) => {
                    if (ok) onClose()
                    else setError(t('pg.strips.restoreConflict'))
                  })
                  return
                }
                if (editing.readOnly) return
                if (unpackTransform(object, strip)) onClose()
                else setError(t('pg.strips.restoreConflict'))
              }}
            >
              {t(needsBake(strip) ? 'pg.strips.bakeKeys' : 'pg.strips.toKeys')}
            </Button>
          )}
        {!strip.transformKeys && onEditAction && (
          <Button
            disabled={readOnly && !editAction}
            onClick={() => {
              if (!editing.readOnly || editAction) onEditAction(strip)
            }}
          >
            {t('pg.strips.editAction')}
          </Button>
        )}
        {hint && (
          <div className="hint" role="status">
            {hint}
          </div>
        )}
      </div>
      {skeletal && state.kind === 'tracks' && (
        <TransitionAlignment
          object={object}
          document={state.document}
          strip={strip}
          readOnly={readOnly}
          canEdit={() => editing.guard()()}
        />
      )}
      {skeletal && (
        <RootMotionProperties
          submit={
            root
              ? (settings) => {
                  void root.submit(
                    [
                      {
                        object,
                        operation: 'root_motion',
                        args: [settings.mode],
                        options: {
                          strip: strip.id,
                          settings: JSON.stringify(settings),
                        },
                      },
                    ],
                    revision!,
                  )
                }
              : undefined
          }
          object={object}
          strip={strip}
          readOnly={readOnly}
          canEdit={() => editing.guard()()}
        />
      )}
    </form>
  )
}
