import React, {useEffect, useState} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {Input} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {
  defaultFootPlacement,
  footPlacementOptions,
  footPlacementRanges,
  type FootPlacementSettings,
} from '../rootMotion/types'

type NumericField = keyof typeof footPlacementRanges
function NumberSetting({
  field,
  value,
  disabled,
  onCommit,
}: {
  field: NumericField
  value: number
  disabled: boolean
  onCommit: (value: number) => void
}) {
  const t = useT()
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const {minimum: min, maximum: max} = footPlacementRanges[field]
  const number = Number(draft)
  const valid =
    draft.trim() !== '' &&
    Number.isFinite(number) &&
    number >= min &&
    number <= max
  return (
    <label>
      {t(`pg.rootMotion.${field}`)}
      <Input
        type="number"
        aria-label={t(`pg.rootMotion.${field}`)}
        aria-invalid={!valid}
        min={min}
        max={max}
        step="any"
        value={draft}
        disabled={disabled}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={() => {
          if (valid) {
            if (number !== value) onCommit(number)
          } else setDraft(String(value))
        }}
      />
    </label>
  )
}
export function FootPlacementProperties({
  settings,
  disabled,
  contacts,
  onChange,
}: {
  settings?: FootPlacementSettings
  disabled: boolean
  contacts?: {leftContacts: number; rightContacts: number}
  onChange: (settings: FootPlacementSettings) => void
}) {
  const t = useT()
  const current = {...defaultFootPlacement, ...settings}
  const active = current.mode !== 'off'
  const update = (patch: Partial<FootPlacementSettings>) =>
    onChange({...current, ...patch})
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
          {current.surface === 'plane' && (
            <NumberSetting
              field="groundHeight"
              value={current.groundHeight}
              disabled={disabled}
              onCommit={(value) => update({groundHeight: value})}
            />
          )}
          {(['strength', 'maxPelvisOffset', 'blendMs'] as const).map(
            (field) => (
              <NumberSetting
                key={field}
                field={field}
                value={current[field]}
                disabled={disabled}
                onCommit={(value) => update({[field]: value})}
              />
            ),
          )}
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
