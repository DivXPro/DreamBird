import React, {useState} from 'react'
import {useVal} from '@dreamerbird/react'
import {useT} from '@dreamerbird/workbench/i18n'
import type {IScrub} from '@dreamerbird/core'
import {ClipNumber} from '../animationStrips/ClipNumber'
import {Button, Input} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {
  defaultHandles,
  type ProgressKey,
  sampleProgress,
  setProgressKey,
} from './progress'
import type {CharacterPathTrackObject} from './storage'

export function ProgressEditor({
  object,
  keys,
  onChange,
  onPreview,
  beginShared,
  startMs,
  endMs,
  archive,
  readOnly,
}: {
  object: CharacterPathTrackObject
  keys: ProgressKey[]
  onChange: (keys: ProgressKey[]) => void
  beginShared?: () => (keys: ProgressKey[]) => void
  onPreview?: (keys: ProgressKey[], preview: IScrub) => void
  startMs: number
  endMs: number
  archive?: ProgressKey[]
  readOnly: boolean
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const position = useVal(object.sheet.sequence.pointer.position) * 1000
  const inside = position >= startMs && position <= endMs && endMs > startMs
  const time = inside ? (position - startMs) / (endMs - startMs) : 0
  const value = sampleProgress(keys, time)
  // Keep migrated curves visible across the seam of a closed path.
  const min = keys.reduce((n, k) => Math.min(n, k.value), 0)
  const max = keys.reduce((n, k) => Math.max(n, k.value), 100)
  const y = (v: number) => 85 - (80 * (v - min)) / (max - min)
  const current = keys.findIndex((k) => Math.abs(k.time - time) < 1e-8)
  const index = Math.min(
    keys.length - 2,
    current >= 0 ? current : keys.findIndex((k) => k.time > time) - 1,
  )
  const segment = keys[index]!
  const edit = (at: number, patch: Partial<ProgressKey>) =>
    onChange(keys.map((key, i) => (i === at ? {...key, ...patch} : key)))
  const toggle = () => {
    if (current < 0)
      onChange(setProgressKey(keys, time, Math.max(min, Math.min(max, value))))
    else if (current > 0 && current < keys.length - 1)
      onChange(keys.filter((_, i) => i !== current))
  }
  const percent = (
    name: 'from' | 'to' | 'current',
    at: number,
    number: number,
    disabled = false,
  ) =>
    onPreview && !disabled ? (
      <ClipNumber
        name={name}
        projectId={object.address.projectId}
        label={t(`pg.characterPath.${name}`)}
        value={number}
        min={min}
        max={max}
        precision={5}
        disabled={readOnly}
        beginShared={
          beginShared
            ? () => {
                const commit = beginShared()
                return (v) => commit(setProgressKey(keys, at, v))
              }
            : undefined
        }
        onPreview={(v, preview) =>
          onPreview(setProgressKey(keys, at, v), preview)
        }
      />
    ) : (
      <label>
        {t(`pg.characterPath.${name}`)}
        <Input
          type="number"
          min={min}
          max={max}
          step="any"
          disabled={disabled}
          value={disabled ? '' : Number(number.toFixed(5))}
          onChange={(e) => {
            const next = Number(e.currentTarget.value)
            if (next >= min && next <= max)
              onChange(setProgressKey(keys, at, next))
          }}
        />
      </label>
    )
  return (
    <div className="cs-path-progress">
      <div className="cs-path-clip-timing">
        {percent('from', 0, keys[0]!.value)}
        {percent('to', 1, keys[keys.length - 1]!.value)}
      </div>
      <div className="cs-path-current">
        {percent('current', time, value, !inside)}
        <Button
          aria-label={t('pg.characterPath.key')}
          title={t('pg.characterPath.key')}
          aria-pressed={inside && current >= 0}
          disabled={!inside || current === 0 || current === keys.length - 1}
          onClick={toggle}
        >
          {inside && current >= 0 ? '◆' : '◇'}
        </Button>
      </div>
      <div className="cs-path-picker-field">
        <span>{t('pg.characterPath.interpolation')}</span>
        <Select
          aria-label={t('pg.characterPath.interpolation')}
          value={segment.interpolation}
          disabled={readOnly}
          onValueChange={(v) =>
            edit(index, {interpolation: v as ProgressKey['interpolation']})
          }
        >
          <SelectItem value="linear">{t('pg.characterPath.linear')}</SelectItem>
          <SelectItem value="bezier">{t('pg.characterPath.bezier')}</SelectItem>
          <SelectItem value="hold">{t('pg.characterPath.hold')}</SelectItem>
        </Select>
      </div>
      <Button aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('pg.characterPath.curve')}
      </Button>
      {open && (
        <>
          <svg viewBox="0 0 210 90" className="cs-path-graph" aria-hidden>
            <path d="M5 45H205 M105 5V85" opacity=".25" stroke="currentColor" />
            <polyline
              fill="none"
              stroke="var(--theatre-accent,#79bcff)"
              strokeWidth="1.6"
              points={Array.from({length: 201}, (_, i) =>
                [i + 5, y(sampleProgress(keys, i / 200))].join(','),
              ).join(' ')}
            />
            {inside && (
              <path
                d={`M${5 + time * 200} 0v90`}
                stroke="currentColor"
                opacity=".65"
              />
            )}
            {keys.map((k) => (
              <circle
                key={k.time}
                cx={5 + k.time * 200}
                cy={y(k.value)}
                r={3}
                fill="currentColor"
              />
            ))}
          </svg>
          <div className="cs-path-keys">
            {keys.map((k, i) => (
              <Button
                key={k.time}
                aria-pressed={current === i}
                disabled={!(endMs > startMs)}
                onClick={() => {
                  object.sheet.sequence.position =
                    (startMs + k.time * (endMs - startMs)) / 1000
                }}
              >
                {Number(((k.time * (endMs - startMs)) / 1000).toFixed(3))}s ·{' '}
                {Number(k.value.toFixed(2))}%
              </Button>
            ))}
          </div>
          {segment.interpolation === 'bezier' && (
            <div className="cs-path-handles">
              {[2, 3, 0, 1].map((h) => {
                const at = h >= 2 ? index : index + 1
                const handles = keys[at]!.handles ?? defaultHandles
                const label = ['X₂', 'Y₂', 'X₁', 'Y₁'][h]
                if (onPreview)
                  return (
                    <ClipNumber
                      key={h}
                      name={label!}
                      label={label!}
                      projectId={object.address.projectId}
                      value={handles[h]!}
                      min={h % 2 ? -Infinity : 0}
                      max={h % 2 ? undefined : 1}
                      disabled={readOnly}
                      precision={5}
                      beginShared={
                        beginShared
                          ? () => {
                              const commit = beginShared()
                              return (v) => {
                                const next: typeof handles = [...handles]
                                next[h] = v
                                commit(
                                  keys.map((key, n) =>
                                    n === at ? {...key, handles: next} : key,
                                  ),
                                )
                              }
                            }
                          : undefined
                      }
                      onPreview={(v, preview) => {
                        const next: typeof handles = [...handles]
                        next[h] = v
                        onPreview(
                          keys.map((key, n) =>
                            n === at ? {...key, handles: next} : key,
                          ),
                          preview,
                        )
                      }}
                    />
                  )
                return (
                  <label key={h}>
                    {label}
                    <Input
                      type="number"
                      step="any"
                      min={h % 2 ? undefined : 0}
                      max={h % 2 ? undefined : 1}
                      key={index}
                      defaultValue={handles[h]}
                      required
                      onChange={(e) => {
                        if (!e.currentTarget.validity.valid) return
                        const next: typeof handles = [...handles]
                        next[h] = Number(e.currentTarget.value)
                        edit(at, {handles: next})
                      }}
                    />
                  </label>
                )
              })}
            </div>
          )}
        </>
      )}
      {archive && (
        <Button onClick={() => onChange(archive)}>
          {t('pg.characterPath.restore')}
        </Button>
      )}
    </div>
  )
}
