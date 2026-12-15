import {FootPlacementProperties} from './FootPlacementProperties'
import React, {useEffect, useRef, useState} from 'react'
import {Combobox} from '@base-ui/react/combobox'
import {useT} from '@dreamerbird/studio/i18n'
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
  readOnly,
  canEdit,
}: {
  object: AnimationTracksObject
  strip: AnimationStrip
  readOnly: boolean
  canEdit: () => boolean
}) {
  const t = useT()
  const settings: RootMotionSettings = strip.rootMotion ?? {mode: 'original'}
  const inspection = useRootMotionInspection(object, strip)
  const info = inspection.analysis
  const [pending, setPending] = useState<RootMotionSettings | null>(null)
  useEffect(() => setPending(null), [strip.id, strip.rootMotion])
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
  const update = (patch: Partial<RootMotionSettings>) => {
    if (readOnly || !canEdit()) return
    const next = {...settings, ...patch}
    if (next.rootBone === undefined) delete next.rootBone
    if (next.mode === 'original') delete next.footPlacement
    commitAnimationStripRootMotion(object, strip, next)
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
      {inspection && (
        <div className="cs-root-motion-analysis" role="status">
          <div>
            <span>{t('pg.rootMotion.currentControls')}</span>
            <output>
              {inspection.active
                ? t('pg.rootMotion.active')
                : t('pg.rootMotion.inactive')}
            </output>
          </div>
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
          {inspection.diagnostics.map((diagnostic) => (
            <div className="cs-root-motion-diagnostic" key={diagnostic.code}>
              {t(
                `pg.rootMotion.diagnostic.${diagnostic.code}`,
                diagnostic.params,
              )}
            </div>
          ))}
        </div>
      )}
      <details className="cs-motion-actions">
        <summary>{t('pg.rootMotion.quickActions')}</summary>
        <Button
          disabled={readOnly || !inspection?.hasPath}
          onClick={() =>
            setPending({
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
            setPending({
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
            setPending({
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
        <Button disabled={readOnly} onClick={() => setPending({mode: 'auto'})}>
          {t('pg.rootMotion.reset')}
        </Button>
        {pending && (
          <div role="group" aria-label={t('pg.rootMotion.changes')}>
            <div>{t('pg.rootMotion.changes')}</div>
            {Object.keys({...settings, ...pending})
              .filter(
                (key) =>
                  settings[key as keyof RootMotionSettings] !==
                  pending[key as keyof RootMotionSettings],
              )
              .map((key) => (
                <div key={key}>
                  {t(`pg.rootMotion.${key === 'rootBone' ? 'bone' : key}`)}:{' '}
                  {pending[key as keyof RootMotionSettings] === undefined
                    ? '—'
                    : key === 'rootBone'
                      ? pending.rootBone
                      : typeof pending[key as keyof RootMotionSettings] ===
                          'object'
                        ? t('pg.rootMotion.footPlacement')
                        : t(
                            `pg.rootMotion.${
                              pending[key as keyof RootMotionSettings]
                            }`,
                          )}
                </div>
              ))}
            {(settings.horizontal ||
              settings.rotation ||
              settings.synchronization ||
              settings.rootBone ||
              settings.footPlacement) && (
              <div>{t('pg.rootMotion.manualConflict')}</div>
            )}
            <Button
              disabled={readOnly}
              onClick={() => {
                if (canEdit())
                  commitAnimationStripRootMotion(object, strip, pending)
                setPending(null)
              }}
            >
              {t('pg.rootMotion.confirm')}
            </Button>
            <Button onClick={() => setPending(null)}>
              {t('pg.rootMotion.cancel')}
            </Button>
          </div>
        )}
      </details>
      {choice('mode', 'original')}
      {choice('synchronization', 'manual')}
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
      <FootPlacementProperties
        settings={settings.footPlacement}
        disabled={readOnly || settings.mode === 'original'}
        contacts={info?.footPlacement}
        onChange={(footPlacement) => update({footPlacement})}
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
                if (event.key !== 'Escape' || boneOpen) event.stopPropagation()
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
