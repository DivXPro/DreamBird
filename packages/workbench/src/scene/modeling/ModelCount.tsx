import React from 'react'
import {Minus, Plus} from '@phosphor-icons/react'
import {Button, Input} from '../ui/controls'

export function ModelCount({
  label,
  min,
  max,
  value,
  onChange,
  disabled,
  input,
  ...props
}: {
  label: string
  min: number
  max: number
  value: number
  onChange: (n: number) => void
  disabled?: boolean
  input?: React.ReactNode
  name: string
}) {
  return (
    <div className="cs-modifier-row">
      <span>{label}</span>
      <div className="cs-modifier-value cs-modifier-count">
        <Button
          aria-label={label + ' −1'}
          disabled={disabled || !Number.isInteger(value) || value <= min}
          onClick={() => onChange(value - 1)}
        >
          <Minus size={14} aria-hidden />
        </Button>
        {input ?? (
          <Input
            {...props}
            type="number"
            min={min}
            max={max}
            step={1}
            aria-label={label}
            disabled={disabled}
            value={Number.isFinite(value) ? value : ''}
            onChange={(e) => onChange(e.currentTarget.valueAsNumber)}
          />
        )}
        <Button
          aria-label={label + ' +1'}
          disabled={disabled || !Number.isInteger(value) || value >= max}
          onClick={() => onChange(value + 1)}
        >
          <Plus size={14} aria-hidden />
        </Button>
      </div>
    </div>
  )
}
