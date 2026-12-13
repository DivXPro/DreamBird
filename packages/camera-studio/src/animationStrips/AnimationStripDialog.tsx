import {getStudioSync} from '@dreamerbird/core'
import {revealAdditionalSequenceRows} from '@dreamerbird/studio/camera-studio'
import {selectAnimationStrip} from './stripSelection'
import {useT} from '@dreamerbird/studio/i18n'
import React, {useEffect, useRef, useState} from 'react'
import {
  AnimationAssetBrowser,
  AnimationAssetCard,
  animationAssetLabel,
} from '../assetLibrary/AnimationAssetBrowser'
import {useLibraryEntries, useRigAliases} from '../assetLibrary/library'
import type {AnimationEntry} from '../assetLibrary/types'
import {useProjectUserEditing} from '../projectUserEditing'
import {Button} from '../ui/controls'
import {resolveAnimationDuration} from './assetDuration'
import {animationStripErrorMessage} from './AnimationStripProperties'
import {StudioNumberField} from './StudioNumberField'
import {insertAnimationStrip, insertObjectAnimationStrip} from './storage'
import {objectAnimationChannels} from './model'
import type {AnimationTrackKind, ObjectAnimationChannel} from './model'
import type {AnimationTracksObject} from './storage'

export function AnimationStripDialog({
  label,
  onClose,
  children,
  modal = true,
  anchorTop,
  className,
}: {
  label: string
  onClose: () => void
  children: React.ReactNode
  modal?: boolean
  anchorTop?: number
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!modal) return
    const dialog = ref.current!
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    return () => {
      if (dialog.open && typeof dialog.close === 'function') dialog.close()
    }
  }, [modal])
  return (
    <dialog
      className={['cs-strip-properties cs-strip-dialog', className]
        .filter(Boolean)
        .join(' ')}
      ref={ref}
      aria-label={label}
      open={modal ? undefined : true}
      data-modeless={modal ? undefined : ''}
      style={
        !modal && anchorTop !== undefined
          ? {
              bottom: `calc(100vh - ${anchorTop - 8}px)`,
              maxHeight: Math.max(0, anchorTop - 20),
            }
          : undefined
      }
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (!modal && event.key === 'Escape') {
          event.preventDefault()
          onClose()
        }
      }}
    >
      {children}
    </dialog>
  )
}

const channelLabels: Record<ObjectAnimationChannel, string> = {
  position: 'pg.strips.channelPosition',
  quaternion: 'pg.strips.channelQuaternion',
  scale: 'pg.strips.channelScale',
}

export function AddAnimationStripDialog({
  object,
  trackId,
  trackName,
  rig,
  trackKind = 'bone',
  onClose,
}: {
  object: AnimationTracksObject
  trackId?: string
  trackName?: string
  rig: string | null
  trackKind?: AnimationTrackKind
  onClose: () => void
}) {
  const t = useT()
  const editing = useProjectUserEditing(object.address?.projectId)
  const [canCommit] = useState(() => editing.guard())
  const isObjectTrack = trackKind === 'object'
  const entries = useLibraryEntries('animation')
  const compatible = entries.filter(
    (entry): entry is AnimationEntry =>
      entry.kind === 'animation' && entry.rig === rig,
  )
  const rigAliases = useRigAliases()
  const searchRef = useRef<HTMLInputElement>(null)
  const startRef = useRef<HTMLInputElement>(null)
  const [assetId, setAssetId] = useState('')
  const [start, setStart] = useState(() => {
    const sequence = object.sheet.sequence
    return Number(sequence.closestGridPosition(sequence.position).toFixed(9))
  })
  const [duration, setDuration] = useState(isObjectTrack ? 1 : 0)
  const [repeat, setRepeat] = useState(1)
  const [channels, setChannels] = useState<ObjectAnimationChannel[]>([])
  const [error, setError] = useState('')
  const [resolvingDuration, setResolvingDuration] = useState(false)
  const [resolvedDuration, setResolvedDuration] = useState(0)
  const asset = compatible.find((entry) => entry.id === assetId)
  const choosingAction = !isObjectTrack && !asset
  const assetDuration = asset?.duration || resolvedDuration
  const canAdd =
    Number.isFinite(duration) &&
    duration > 0 &&
    (isObjectTrack ? channels.length > 0 : Boolean(asset && assetDuration > 0))
  const label = t(
    isObjectTrack ? 'pg.strips.addObjectClip' : 'pg.strips.addClip',
  )
  const finish = (id: string) => {
    getStudioSync()?.setSelection([object])
    selectAnimationStrip(object.address, id)
    revealAdditionalSequenceRows(object)
    onClose()
  }
  const insertAction = (entry: AnimationEntry, seconds: number) => {
    if (!canCommit()) return
    try {
      const id = insertAnimationStrip(
        object,
        trackId,
        entry.id,
        seconds * 1000,
        {
          startMs: start * 1000,
          sourceInMs: 0,
          sourceOutMs: seconds * 1000,
        },
      )
      finish(id)
    } catch (cause) {
      setError(animationStripErrorMessage(t, cause))
    }
  }
  useEffect(() => {
    if (!isObjectTrack) {
      const field = choosingAction ? searchRef : startRef
      field.current?.focus()
    }
  }, [choosingAction, isObjectTrack])
  useEffect(() => {
    if (!asset || asset.kind !== 'animation' || asset.duration > 0) {
      setResolvingDuration(false)
      return
    }
    let cancelled = false
    setDuration(0)
    setResolvingDuration(true)
    setError('')
    void resolveAnimationDuration(asset).then(
      (resolved) => {
        if (cancelled || !canCommit()) return
        setResolvedDuration(resolved)
        setDuration(Number(resolved.toFixed(9)))
        if (!trackId) insertAction(asset, resolved)
        setResolvingDuration(false)
      },
      () => {
        if (cancelled || !canCommit()) return
        setError(t('pg.strips.assetError'))
        setResolvingDuration(false)
      },
    )
    return () => {
      cancelled = true
    }
  }, [asset, canCommit, t])
  return (
    <AnimationStripDialog
      label={label}
      onClose={onClose}
      className={
        choosingAction
          ? 'cs-strip-add-dialog cs-strip-asset-dialog'
          : 'cs-strip-add-dialog'
      }
    >
      <header>
        <strong>{label}</strong>
        <span>
          {object.address.objectKey}
          {trackName && ' · ' + trackName}
        </span>
      </header>
      {!isObjectTrack && (
        <div hidden={!choosingAction}>
          {compatible.length === 0 ? (
            <p className="cs-strip-empty-actions" role="status">
              {t('pg.strips.noActionsHint')}
            </p>
          ) : (
            <AnimationAssetBrowser
              entries={compatible}
              searchRef={searchRef}
              renderCard={(entry) => (
                <AnimationAssetCard
                  key={entry.id}
                  entry={entry}
                  rigLabel={rigAliases[entry.rig]}
                  onPick={() => {
                    if (!canCommit()) return
                    setAssetId(entry.id)
                    setResolvedDuration(0)
                    setDuration(entry.duration > 0 ? entry.duration : 0)
                    setError('')
                    if (!trackId && entry.duration > 0)
                      insertAction(entry, entry.duration)
                  }}
                />
              )}
            />
          )}
          <footer>
            <Button type="button" onClick={onClose}>
              {t('pg.strips.cancel')}
            </Button>
          </footer>
        </div>
      )}
      {!choosingAction && (
        <form
          onChange={() => setError('')}
          onSubmit={(event) => {
            event.preventDefault()
            if (!canAdd || resolvingDuration || !canCommit()) return
            const timing = {
              startMs: start * 1000,
              sourceInMs: 0,
              sourceOutMs: duration * 1000,
              ...(repeat !== 1 ? {repeat} : {}),
            }
            try {
              if (isObjectTrack) {
                finish(
                  insertObjectAnimationStrip(object, trackId, timing, channels),
                )
              } else if (asset) {
                finish(
                  insertAnimationStrip(
                    object,
                    trackId,
                    asset.id,
                    assetDuration * 1000,
                    timing,
                  ),
                )
              }
            } catch (error) {
              setError(animationStripErrorMessage(t, error))
              return
            }
          }}
        >
          <div className="cs-strip-add-fields">
            {asset && (
              <div className="cs-strip-selected-asset">
                <span title={asset.name}>{animationAssetLabel(asset)}</span>
                <Button type="button" onClick={() => setAssetId('')}>
                  {t('pg.strips.pickAsset')}
                </Button>
              </div>
            )}
            {isObjectTrack ? (
              <fieldset>
                <legend>{t('pg.strips.channels')}</legend>
                {objectAnimationChannels.map((channel) => (
                  <label key={channel}>
                    <input
                      type="checkbox"
                      value={channel}
                      checked={channels.includes(channel)}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked
                        setChannels((current) =>
                          checked
                            ? [...current, channel]
                            : current.filter((entry) => entry !== channel),
                        )
                      }}
                    />
                    {t(channelLabels[channel])}
                  </label>
                ))}
              </fieldset>
            ) : null}
            {(!resolvingDuration || trackId) && (
              <section>
                <StudioNumberField
                  name="start"
                  label={t('pg.strips.timelineStart')}
                  value={start}
                  projectId={object.address?.projectId}
                  inputRef={startRef}
                  onCommit={setStart}
                />
                <StudioNumberField
                  name="duration"
                  label={t('pg.strips.clipLength')}
                  value={duration}
                  projectId={object.address?.projectId}
                  readOnly={resolvingDuration}
                  onCommit={setDuration}
                />
                <StudioNumberField
                  name="repeat"
                  label={t('pg.strips.repeat')}
                  value={repeat}
                  projectId={object.address?.projectId}
                  onCommit={setRepeat}
                />
              </section>
            )}
            {resolvingDuration && <p role="status">{t('pg.strips.loading')}</p>}
            {error && <p role="alert">{error}</p>}
          </div>
          <footer>
            <Button type="button" onClick={onClose}>
              {t('pg.strips.cancel')}
            </Button>
            <Button type="submit" disabled={!canAdd}>
              {label}
            </Button>
          </footer>
        </form>
      )}
    </AnimationStripDialog>
  )
}
