import React, {useState} from 'react'
import {Input, Slider} from './controls'

export function ColorField({
  value,
  onValueChange,
  'aria-label': label,
}: {
  value: string
  onValueChange: (hex: string) => void
  'aria-label': string
}) {
  const [draft, setDraft] = useState<string>()
  return (
    <div className="cs-color-field" role="group" aria-label={label}>
      <div>
        <span aria-hidden style={{backgroundColor: value}} />
        <Input
          data-color-hex=""
          aria-label={label}
          maxLength={7}
          value={draft ?? value}
          onBlur={() => setDraft(undefined)}
          onChange={(e) => {
            const text = e.target.value
            setDraft(text)
            if (/^#?[a-f\d]{6}$/i.test(text))
              onValueChange('#' + text.slice(-6))
          }}
        />
      </div>
      {['R', 'G', 'B'].map((channel, i) => {
        const start = 2 * i + 1
        const amount = parseInt(value.slice(start, start + 2), 16)
        return (
          <div key={channel}>
            {channel}
            <Slider
              min={0}
              max={255}
              step={1}
              value={amount}
              aria-label={label + ' ' + channel}
              onValueChange={(next) => {
                setDraft(undefined)
                onValueChange(
                  value.slice(0, start) +
                    next.toString(16).padStart(2, '0') +
                    value.slice(start + 2),
                )
              }}
            />
            <output>{amount}</output>
          </div>
        )
      })}
    </div>
  )
}
