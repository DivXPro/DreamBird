import React from 'react'
import type {IScrub, ProjectId} from '@dreamerbird/core'
import {useT} from '@dreamerbird/workbench/i18n'
import {ClipNumber} from './ClipNumber'
import {Select, SelectItem} from '../ui/select'
import {
  defaultFootPlacement,
  footPlacementOptions,
  footPlacementRanges,
  type FootPlacementSettings,
} from '../rootMotion/types'

type NumericField = keyof typeof footPlacementRanges
export function FootPlacementProperties({
  projectId,
  settings,
  disabled,
  shared,
  contacts,
  onChange,
}: {
  projectId: ProjectId
  settings?: FootPlacementSettings
  disabled: boolean
  shared?: boolean
  contacts?: {leftContacts: number; rightContacts: number}
  onChange: (settings: FootPlacementSettings, preview?: IScrub) => void
}) {
  const t = useT()
  const current = {...defaultFootPlacement, ...settings}
  const active = current.mode !== 'off'
  const update = (patch: Partial<FootPlacementSettings>) =>
    onChange({...current, ...patch})
  const number = (field: NumericField) => (
    <ClipNumber
      key={field}
      projectId={projectId}
      name={field}
      label={t(`pg.rootMotion.${field}`)}
      value={current[field]}
      disabled={disabled}
      min={footPlacementRanges[field].minimum}
      max={footPlacementRanges[field].maximum}
      beginShared={shared ? () => (next) => update({[field]: next}) : undefined}
      onPreview={(next, preview) =>
        onChange({...current, [field]: next}, preview)
      }
    />
  )
  const choice = (field: keyof typeof footPlacementOptions) => (
    <label>
      {t(`pg.rootMotion.${field === 'mode' ? 'footMode' : field}`)}
      <Select
        aria-label={t(`pg.rootMotion.${field === 'mode' ? 'footMode' : field}`)}
        value={current[field]}
        disabled={disabled || (field === 'surface' && !active)}
        onValueChange={(value) => update({[field]: value})}
      >
        {footPlacementOptions[field].map((item) => (
          <SelectItem key={item} value={item}>
            {t(
              `pg.rootMotion.${
                field === 'lockSpace' ? 'lockSpace.' : ''
              }${item}`,
            )}
          </SelectItem>
        ))}
      </Select>
    </label>
  )
  return (
    <details open>
      <summary>{t('pg.rootMotion.footPlacement')}</summary>
      {choice('mode')}
      {active && (
        <>
          {choice('surface')}
          {current.mode === 'lock' &&
            current.surface === 'scene' &&
            choice('lockSpace')}
          {current.surface === 'plane' && number('groundHeight')}
          {(['strength', 'maxPelvisOffset', 'blendMs'] as const).map(number)}
          {contacts ? (
            <div className="cs-root-motion-analysis">
              <div>
                <span>{t('pg.rootMotion.leftContacts')}</span>
                <output>{contacts.leftContacts}</output>
              </div>
              <div>
                <span>{t('pg.rootMotion.rightContacts')}</span>
                <output>{contacts.rightContacts}</output>
              </div>
            </div>
          ) : (
            <div className="hint" role="status">
              {t('pg.rootMotion.contactsUnavailable')}
            </div>
          )}
        </>
      )}
    </details>
  )
}
