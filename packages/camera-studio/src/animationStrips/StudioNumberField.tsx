import type {ProjectId} from '@dreamerbird/core'
import {BasicNumberInput} from '@dreamerbird/studio/camera-studio'
import React, {useId, useState} from 'react'
import type {MutableRefObject} from 'react'

export function StudioNumberField({
  name,
  label,
  value,
  onCommit,
  projectId,
  inputRef,
  readOnly,
}: {
  name: 'start' | 'duration' | 'repeat'
  label: string
  value: number
  onCommit: (value: number) => void
  projectId?: ProjectId
  inputRef?: MutableRefObject<HTMLInputElement | null>
  readOnly?: boolean
}) {
  const id = useId()
  const [preview, setPreview] = useState<number | null>(null)
  const integer = name === 'repeat'
  const min = integer ? 1 : 0
  const max = integer ? Number.MAX_SAFE_INTEGER : Infinity
  const normalize = (next: number) => (integer ? Math.round(next) : next)

  return (
    <div className="cs-strip-timing-field">
      <label htmlFor={id}>{label}</label>
      <div
        className="cs-strip-timing-number"
        onKeyDown={(event) => {
          if (!readOnly && (event.key === 'Enter' || event.key === 'Escape')) {
            event.preventDefault()
          }
        }}
      >
        <BasicNumberInput
          id={id}
          name={name}
          inputMode={integer ? 'numeric' : 'decimal'}
          inputRef={inputRef}
          projectId={projectId}
          readOnly={readOnly}
          value={preview ?? value}
          range={[min, max]}
          dragSnapSteps={integer ? [1, 1] : [0.1, 0.01]}
          nudge={({deltaX}) => deltaX * (integer ? 0.1 : 0.01)}
          isValid={(next) =>
            integer
              ? Number.isSafeInteger(next) && next >= min
              : name === 'duration'
                ? next > 0
                : next >= min
          }
          temporarilySetValue={(next) => setPreview(normalize(next))}
          discardTemporaryValue={() => setPreview(null)}
          permanentlySetValue={(next) => {
            setPreview(null)
            onCommit(normalize(next))
          }}
        />
      </div>
    </div>
  )
}
