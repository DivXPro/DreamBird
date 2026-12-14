import {FootPlacementProperties} from './FootPlacementProperties'
import React, {useEffect, useState} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {Input} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {useRootMotionInfo} from '../rootMotion/registry'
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
  const info = useRootMotionInfo(object, strip)
  const [bone, setBone] = useState(settings.rootBone ?? '')
  useEffect(
    () => setBone(settings.rootBone ?? ''),
    [settings.rootBone, strip.id],
  )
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
          <Input
            aria-label={t('pg.rootMotion.bone')}
            maxLength={512}
            value={bone}
            disabled={readOnly}
            onChange={(event) => setBone(event.currentTarget.value)}
            onBlur={() => {
              if (bone !== (settings.rootBone ?? ''))
                update({rootBone: bone.trim() || undefined})
            }}
          />
        </label>
      </details>
    </details>
  )
}
