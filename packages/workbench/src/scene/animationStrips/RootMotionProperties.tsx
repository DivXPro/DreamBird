import type {IScrub} from '@dreamerbird/core'
import {FootPlacementProperties} from './FootPlacementProperties'
import React, {useEffect, useRef, useState} from 'react'
import {Combobox} from '@base-ui/react/combobox'
import {useT} from '@dreamerbird/workbench/i18n'
import {Button} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {useRootMotionInspection} from '../rootMotion/registry'
import {rootMotionOptions, type RootMotionSettings} from '../rootMotion/types'
import type {AnimationStrip} from './model'
import {commitAnimationStripRootMotion} from './storage'
import type {AnimationTracksObject} from './storage'

export function RootMotionProperties({
  object,
  strip,
  readOnly: locked,
  submit,
  canEdit,
}: {
  object: AnimationTracksObject
  strip: AnimationStrip
  readOnly: boolean
  submit?: (next: RootMotionSettings) => void
  canEdit: () => boolean
}) {
  const t = useT()
  const readOnly = locked && !submit
  const settings: RootMotionSettings = strip.rootMotion ?? {mode: 'original'}
  const inspection = useRootMotionInspection(object, strip)
  const info = inspection.analysis
  const applyPreset = (next: RootMotionSettings) => {
    if (submit) return submit(next)
    if (!readOnly && canEdit())
      commitAnimationStripRootMotion(object, strip, next)
  }
  const [bone, setBone] = useState(settings.rootBone ?? '')
  const boneRef = useRef(bone)
  const committedBone = useRef(settings.rootBone ?? '')
  boneRef.current = bone
  const [boneOpen, setBoneOpen] = useState(false)
  const [boneAnchor, setBoneAnchor] = useState<HTMLInputElement | null>(null)
  useEffect(() => {
    const value = settings.rootBone ?? ''
    committedBone.current = value
    setBone(value)
  }, [settings.rootBone, strip.id])
  const update = (patch: Partial<RootMotionSettings>, preview?: IScrub) => {
    if (readOnly || (!submit && !canEdit())) return
    const next = {...settings, ...patch}
    if (next.rootBone === undefined) delete next.rootBone
    if (next.mode === 'original') delete next.footPlacement
    if (submit) return submit(next)
    if (preview) commitAnimationStripRootMotion(object, strip, next, preview)
    else commitAnimationStripRootMotion(object, strip, next)
  }
  const choice = (field: keyof typeof rootMotionOptions, fallback: string) => (
    <label>
      {t(`pg.rootMotion.${field}`)}
      <Select
        aria-label={t(`pg.rootMotion.${field}`)}
        value={settings[field] ?? fallback}
        disabled={
          readOnly || (settings.mode === 'original' && field !== 'mode')
        }
        onValueChange={(next) => update({[field]: next})}
      >
        {rootMotionOptions[field].map((item) => (
          <SelectItem key={item} value={item}>
            {t(`pg.rootMotion.${item}`)}
          </SelectItem>
        ))}
      </Select>
    </label>
  )
  return (
    <details open>
      <summary>{t('pg.rootMotion.title')}</summary>
      {choice('mode', 'original')}
      {choice('synchronization', 'manual')}
      <div className="cs-root-motion-analysis" role="status">
        {inspection.diagnostics.map((diagnostic) => (
          <div className="cs-root-motion-diagnostic" key={diagnostic.code}>
            {t(
              `pg.rootMotion.diagnostic.${diagnostic.code}`,
              diagnostic.params,
            )}
          </div>
        ))}
      </div>
      <details className="cs-motion-actions">
        <summary>{t('pg.rootMotion.quickActions')}</summary>
        <div className="cs-motion-presets">
          <Button
            disabled={readOnly || !inspection?.hasPath}
            onClick={() =>
              applyPreset({
                ...settings,
                mode: 'auto',
                horizontal: 'auto',
                rotation: 'auto',
                synchronization:
                  info && info.distance > 0 && info.speed > 0
                    ? 'distance'
                    : 'manual',
              })
            }
          >
            {t('pg.rootMotion.walkPath')}
          </Button>
          {!inspection?.hasPath && (
            <div className="hint">{t('pg.rootMotion.bindPath')}</div>
          )}
          <Button
            disabled={readOnly}
            onClick={() =>
              applyPreset({
                ...settings,
                mode: 'apply',
                horizontal: 'auto',
                rotation: 'auto',
                synchronization: 'manual',
              })
            }
          >
            {t('pg.rootMotion.useAction')}
          </Button>
          <Button
            disabled={readOnly}
            onClick={() =>
              applyPreset({
                ...settings,
                mode: 'inPlace',
                horizontal: 'auto',
                rotation: 'auto',
                synchronization: 'manual',
              })
            }
          >
            {t('pg.rootMotion.playInPlace')}
          </Button>
          <Button
            disabled={readOnly}
            onClick={() => applyPreset({mode: 'auto'})}
          >
            {t('pg.rootMotion.reset')}
          </Button>
          {(settings.horizontal ||
            settings.rotation ||
            settings.synchronization ||
            settings.rootBone ||
            settings.footPlacement) && (
            <div className="hint">{t('pg.rootMotion.manualConflict')}</div>
          )}
        </div>
      </details>
      <details>
        <summary>
          {t('pg.rootMotion.currentControls')} ·{' '}
          {t(
            inspection.active
              ? 'pg.rootMotion.active'
              : 'pg.rootMotion.inactive',
          )}
        </summary>
        <div className="cs-root-motion-analysis">
          {(['x', 'y', 'z', 'yaw'] as const).map((axis) => (
            <div key={axis}>
              <span>
                {axis === 'yaw'
                  ? t('pg.rootMotion.rotation')
                  : axis.toUpperCase()}
              </span>
              <output>
                {inspection.controls[axis]
                  .map((source) => t(`pg.rootMotion.source.${source}`))
                  .join(', ')}
              </output>
            </div>
          ))}
          <div>
            <span>{t('pg.rootMotion.synchronization')}</span>
            <output>{t(`pg.rootMotion.${inspection.synchronization}`)}</output>
          </div>
        </div>
        {info && (
          <div className="cs-root-motion-analysis">
            <div>
              <span>{t('pg.rootMotion.kind')}</span>
              <output>{t(`pg.rootMotion.${info.kind}`)}</output>
            </div>
            <div>
              <span>{t('pg.rootMotion.detectedBone')}</span>
              <output>{info.boneName}</output>
            </div>
            <div>
              <span>{t('pg.rootMotion.distance')}</span>
              <output>{info.distance.toFixed(2)} m</output>
            </div>
            <div>
              <span>{t('pg.rootMotion.speed')}</span>
              <output>{info.speed.toFixed(2)} m/s</output>
            </div>
            <div>
              <span>{t('pg.rootMotion.repeatDistance')}</span>
              <output>
                {(info.distance * (strip.repeat ?? 1)).toFixed(2)} m
              </output>
            </div>
          </div>
        )}
      </details>
      <FootPlacementProperties
        projectId={object.address.projectId}
        settings={settings.footPlacement}
        disabled={readOnly || settings.mode === 'original'}
        shared={!!submit}
        contacts={info?.footPlacement}
        onChange={(footPlacement, preview) => update({footPlacement}, preview)}
      />
      <details>
        <summary>{t('pg.rootMotion.advanced')}</summary>
        {choice('horizontal', 'auto')}
        {choice('vertical', 'preserve')}
        {choice('rotation', 'auto')}
        <label>
          {t('pg.rootMotion.bone')}
          <Combobox.Root<string>
            items={inspection?.boneNames ?? []}
            onOpenChange={setBoneOpen}
            inputValue={bone}
            onInputValueChange={(value) => {
              boneRef.current = value
              setBone(value)
            }}
            onValueChange={(value) => {
              if (value === null || readOnly) return
              boneRef.current = value
              setBone(value)
              if (value !== committedBone.current) {
                committedBone.current = value
                update({rootBone: value})
              }
            }}
            disabled={readOnly}
          >
            <Combobox.Input
              ref={setBoneAnchor}
              className="cs-ui-input"
              aria-label={t('pg.rootMotion.bone')}
              aria-invalid={
                !!settings.rootBone &&
                inspection.status !== 'loading' &&
                !inspection.boneNames.includes(settings.rootBone)
              }
              maxLength={512}
              onBlur={() => {
                const value = boneRef.current.trim()
                if (value !== committedBone.current) {
                  committedBone.current = value
                  update({rootBone: value || undefined})
                }
              }}
              onKeyDown={(event) => {
                event.stopPropagation()
                if (event.nativeEvent.isComposing || boneOpen) return
                if (event.key === 'Escape' || event.key === 'Enter') {
                  event.preventDefault()
                  if (event.key === 'Escape') {
                    boneRef.current = committedBone.current
                    setBone(committedBone.current)
                  }
                  event.currentTarget.blur()
                }
              }}
            />
            <Combobox.Portal
              container={boneAnchor?.closest('dialog') ?? undefined}
            >
              <Combobox.Positioner
                sideOffset={5}
                collisionPadding={8}
                className="cs-ui-positioner"
              >
                <Combobox.Popup
                  className="cs-ui-popup"
                  onKeyDown={(event) => event.stopPropagation()}
                >
                  <Combobox.List>
                    {(name: string) => (
                      <Combobox.Item
                        key={name}
                        value={name}
                        className="cs-ui-item"
                      >
                        {name}
                      </Combobox.Item>
                    )}
                  </Combobox.List>
                </Combobox.Popup>
              </Combobox.Positioner>
            </Combobox.Portal>
          </Combobox.Root>
        </label>
        {settings.rootBone &&
          inspection.status === 'ready' &&
          !inspection.boneNames.includes(settings.rootBone) && (
            <div className="hint" role="status">
              {t('pg.rootMotion.diagnostic.ROOT_UNRESOLVED')}
            </div>
          )}
        <Button
          disabled={readOnly || !settings.rootBone}
          onClick={() => {
            boneRef.current = ''
            committedBone.current = ''
            setBone('')
            update({rootBone: undefined})
          }}
        >
          {t('pg.rootMotion.automaticBone')}
        </Button>
      </details>
    </details>
  )
}
