import {TrackNameField} from './TrackNameField'
import {bakeLabel} from '../animationTools/bakeLabel'
import {useT} from '@dreamerbird/workbench/i18n'
import React, {useSyncExternalStore} from 'react'
import {X} from '@phosphor-icons/react'
import {useAnimationEntriesById} from '../assetLibrary/library'
import {useSharedUiEditing} from '../collaboration/sharedUiEditing'
import {useProjectReadOnly, useProjectUserEditing} from '../projectUserEditing'
import {Button} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {ClipNumber} from './ClipNumber'
import {ClipSidebar} from './ClipSidebar'
import {AnimationStripProperties} from './AnimationStripProperties'
import {objectChannelsFor} from './model'
import type {
  AnimationStrip,
  AnimationTrack,
  AnimationTrackBlend,
  AnimationTrackState,
  ObjectAnimationChannel,
} from './model'
import type {AnimationTracksObject} from './storage'
import {commitAnimationTrackBlend} from './storage'
import {
  animationObjectAddressKey,
  clearAnimationStripSelection,
  openAnimationStripAction,
  resolveActiveAnimationTrack,
} from './stripSelection'

const channelLabels: Record<ObjectAnimationChannel, string> = {
  position: 'pg.strips.channelPosition',
  quaternion: 'pg.strips.channelQuaternion',
  scale: 'pg.strips.channelScale',
}

export function trackNameFor(
  tracks: readonly AnimationTrack[],
  track: AnimationTrack,
  t: ReturnType<typeof useT>,
) {
  const kind = track.kind ?? 'bone'
  if (track.name) return track.name
  const sameKind = tracks.filter(
    (candidate) => (candidate.kind ?? 'bone') === kind,
  )
  const index = sameKind.findIndex((candidate) => candidate.id === track.id)
  const label = t(
    kind === 'object' ? 'pg.strips.objectTrack' : 'pg.strips.boneTrack',
  )
  return `${label} ${Math.max(index, 0) + 1}`
}

export function renderAnimationStripSidebar(
  object: AnimationTracksObject,
  state: AnimationTrackState,
) {
  if (state.kind !== 'tracks') return null
  const active = resolveActiveAnimationTrack(object, state)
  if (!active) return null

  return (
    <ClipSidebar
      key={JSON.stringify([
        animationObjectAddressKey(object.address),
        active.track.id,
      ])}
    >
      <AnimationTrackProperties
        key={active.track.id}
        object={object}
        tracks={state.document.tracks}
        track={active.track}
        close={!active.strip}
      />
      {active.strip && (
        <SelectedStripProperties
          key={active.strip.id}
          object={object}
          tracks={state.document.tracks}
          track={active.track}
          strip={active.strip}
        />
      )}
    </ClipSidebar>
  )
}

function AnimationTrackProperties({
  object,
  tracks,
  track,
  close,
}: {
  object: AnimationTracksObject
  tracks: readonly AnimationTrack[]
  track: AnimationTrack
  close: boolean
}) {
  const t = useT()
  const [expanded, setExpanded] = React.useState<boolean>()
  const showTrack = expanded ?? close
  const editing = useProjectUserEditing(object.address.projectId)
  const readOnly = useProjectReadOnly(editing)
  const api = useSharedUiEditing(object, 'blend_track')
  const ready = useSyncExternalStore(
    api?.subscribe ?? editing.subscribe,
    () => !!api?.ready(),
  )
  const layer = ready ? api : undefined
  const revision = layer?.revision()
  const disabled = readOnly && !layer
  const name = trackNameFor(tracks, track, t)
  const kind = track.kind ?? 'bone'

  function applyBlend({
    mode,
    ...flags
  }: Pick<AnimationTrackBlend, 'mute' | 'solo'> & {
    mode?: AnimationTrackBlend['blend']
  }) {
    if (layer && revision !== undefined) {
      void layer.submit(
        [
          {
            object,
            operation: 'blend_track',
            args: [track.id],
            options: mode ? {...flags, mode} : flags,
          },
        ],
        revision,
      )
    } else if (!editing.readOnly) {
      commitAnimationTrackBlend(object, track.id, {
        ...flags,
        ...(mode ? {blend: mode} : {}),
      })
    }
  }

  return (
    <div
      data-animation-track-properties=""
      data-track-id={track.id}
      data-track-kind={kind}
      role="group"
      aria-label={name}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation()
          clearAnimationStripSelection()
        }
      }}
    >
      <header>
        {kind === 'bone' && (
          <button
            className="track-toggle"
            type="button"
            aria-label={name}
            aria-expanded={showTrack}
            onClick={() => setExpanded(!showTrack)}
          >
            <span aria-hidden="true">{showTrack ? '⌄' : '›'}</span>
          </button>
        )}
        <TrackNameField
          inline={false}
          object={object}
          trackId={track.id}
          name={name}
        />
        {close && (
          <Button
            className="close"
            onClick={clearAnimationStripSelection}
            aria-label={t('pg.strips.closeProperties')}
          >
            <X size={14} />
          </Button>
        )}
      </header>
      {kind === 'bone' && (
        <div hidden={!showTrack} className="track-options">
          <ClipNumber
            projectId={object.address.projectId}
            name="trackInfluence"
            label={t('pg.strips.layerWeight')}
            value={track.influence ?? 1}
            min={0}
            max={1}
            disabled={disabled}
            beginShared={
              layer &&
              (() => {
                const base = layer.revision()
                return (weight) => {
                  void layer.submit(
                    [
                      {
                        object,
                        operation: 'blend_track',
                        args: [track.id],
                        options: {weight},
                      },
                    ],
                    base,
                  )
                }
              })
            }
            onPreview={(influence, preview) =>
              commitAnimationTrackBlend(object, track.id, {influence}, preview)
            }
          />
          <div className="cs-clip-meta cs-strip-blend-controls">
            <Select
              name="blendMode"
              aria-label={t('pg.strips.blendMode')}
              value={track.blend ?? 'replace'}
              disabled={disabled}
              onValueChange={(mode) =>
                applyBlend({mode: mode as AnimationTrackBlend['blend']})
              }
            >
              <SelectItem value="replace">{t('pg.strips.replace')}</SelectItem>
              <SelectItem value="additive">
                {t('pg.strips.additive')}
              </SelectItem>
            </Select>
            <Button
              type="button"
              disabled={disabled}
              aria-pressed={track.mute ?? false}
              onClick={() => applyBlend({mute: !track.mute})}
            >
              {t('pg.strips.mute')}
            </Button>
            <Button
              type="button"
              disabled={disabled}
              aria-pressed={track.solo ?? false}
              onClick={() => applyBlend({solo: !track.solo})}
            >
              {t('pg.strips.solo')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function SelectedStripProperties({
  object,
  tracks,
  track,
  strip,
}: {
  object: AnimationTracksObject
  tracks: readonly AnimationTrack[]
  track: AnimationTrack
  strip: AnimationStrip
}) {
  const t = useT()
  const asset = useAnimationEntriesById().get(strip.assetId)
  const isObjectTrack = track.kind === 'object'
  const sameKind = tracks.filter(
    (candidate) => (candidate.kind ?? 'bone') === (track.kind ?? 'bone'),
  )
  const destinations = sameKind.map((track) => ({
    id: track.id,
    name: trackNameFor(tracks, track, t),
  }))
  const name = strip.baked
    ? bakeLabel()
    : isObjectTrack
      ? t('pg.strips.objectAction')
      : asset?.kind === 'animation'
        ? asset.name
        : strip.assetId
  const hint = isObjectTrack
    ? objectChannelsFor(strip)
        .map((channel) => t(channelLabels[channel]))
        .join(' · ')
    : ''
  const assetDurationMs =
    asset?.kind === 'animation' && asset.duration > 0
      ? asset.duration * 1000
      : strip.sourceDurationMs ?? strip.sourceOutMs

  return (
    <AnimationStripProperties
      object={object}
      strip={strip}
      skeletal={!isObjectTrack}
      name={name}
      hint={hint}
      assetDurationMs={assetDurationMs}
      onClose={clearAnimationStripSelection}
      trackId={track.id}
      tracks={destinations}
      onEditAction={() =>
        openAnimationStripAction(
          animationObjectAddressKey(object.address),
          strip,
        )
      }
    />
  )
}
