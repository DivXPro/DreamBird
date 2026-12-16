import {useI18n} from '@dreamerbird/workbench/i18n'
import React, {useState} from 'react'
import {Button, Input} from '../ui/controls'
import type {Refinement} from './refine'
import type {ActionEditorSession} from './session'

export function RefineControls({
  session,
  disabled,
}: {
  session: ActionEditorSession
  disabled: boolean
}) {
  const zh = useI18n().language.startsWith('zh')
  const [tolerance, setTolerance] = useState('0.01')
  const [strength, setStrength] = useState('0.5')
  const [exponent, setExponent] = useState('2')
  const [report, setReport] = useState<
    ReturnType<typeof session.refine> | null | undefined
  >()
  const {selectedBone, channels} = session.getSnapshot()
  if (!selectedBone && !channels.length) return null
  function apply(config: Refinement) {
    try {
      setReport(session.refine(config, selectedBone ?? undefined))
    } catch {
      setReport(null)
    }
  }
  function row(
    label: string,
    title: string,
    value: string,
    setValue: (text: string) => void,
    config: Refinement,
    max?: number,
  ) {
    const min = config.operation === 'remap' ? Number.MIN_VALUE : 0
    const number = Number(value)
    return (
      <div className="ae-controls">
        <label>
          {label}
          <Input
            type="number"
            aria-label={label}
            step="any"
            min={min}
            max={max}
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
        </label>
        <Button
          type="button"
          disabled={
            disabled ||
            !value ||
            !Number.isFinite(number) ||
            number < min ||
            number > (max ?? Infinity)
          }
          onClick={() => apply(config)}
        >
          {title}
        </Button>
      </div>
    )
  }
  return (
    <details className="ae-group">
      <summary>{zh ? '关键帧处理' : 'Refine keys'}</summary>
      <p>
        {selectedBone ?? (zh ? '全部已编辑通道' : 'All edited channels')} ·{' '}
        {zh ? '片段范围内' : 'Within strip trim'}
      </p>
      {row(
        zh ? '误差（单位或弧度）' : 'Tolerance (units or rad)',
        zh ? '简化' : 'Simplify',
        tolerance,
        setTolerance,
        {operation: 'simplify', tolerance: Number(tolerance)},
      )}
      {row(
        zh ? '强度（0–1）' : 'Strength (0–1)',
        zh ? '平滑' : 'Smooth',
        strength,
        setStrength,
        {operation: 'smooth', strength: Number(strength)},
        1,
      )}
      {row(
        zh ? '时间指数' : 'Time exponent',
        zh ? '时间重映射' : 'Remap time',
        exponent,
        setExponent,
        {operation: 'remap', exponent: Number(exponent)},
      )}
      <Button
        type="button"
        disabled={disabled}
        onClick={() => apply({operation: 'loop'})}
      >
        {zh ? '首尾闭合' : 'Close loop'}
      </Button>
      {report === null ? (
        <p role="alert">
          {zh
            ? '处理失败，请检查关键帧及参数。'
            : 'Check the channel keys and settings.'}
        </p>
      ) : (
        report && (
          <p role="status">
            {zh ? '关键帧' : 'Keys'} {report.before} → {report.after} ·{' '}
            {zh ? '修改通道' : 'Changed channels'} {report.changedChannels}
          </p>
        )
      )}
    </details>
  )
}
