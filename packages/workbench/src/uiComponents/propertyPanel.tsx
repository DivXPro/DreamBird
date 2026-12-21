import React, {useState} from 'react'
import {CaretRight} from '@phosphor-icons/react'

export function PropertyPanelSection({
  title,
  count,
  summary,
  action,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  className,
  children,
  onToggle,
  ...props
}: Omit<React.ComponentProps<'details'>, 'title'> & {
  title: React.ReactNode
  count?: number
  summary?: React.ReactNode
  action?: React.ReactNode
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen)
  const open = controlledOpen ?? internalOpen
  return (
    <details
      {...props}
      className={['cs-property-section', className].filter(Boolean).join(' ')}
      open={open}
      onToggle={(event) => {
        const next = event.currentTarget.open
        if (controlledOpen === undefined) setInternalOpen(next)
        onOpenChange?.(next)
        onToggle?.(event)
      }}
    >
      <summary className="cs-property-section-summary">
        <CaretRight
          className="cs-property-section-chevron"
          size={12}
          weight="bold"
          aria-hidden
        />
        <span className="cs-property-section-title">{title}</span>
        {count !== undefined && (
          <span className="cs-property-section-count">{count}</span>
        )}
        {summary !== undefined && summary !== '' && (
          <span className="cs-property-section-summary-text">{summary}</span>
        )}
        {action && (
          <span
            className="cs-property-section-action"
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
            }}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {action}
          </span>
        )}
      </summary>
      <div className="cs-property-section-body">{children}</div>
    </details>
  )
}

export function PropertyPanelField({
  label,
  htmlFor,
  unit,
  trailing,
  className,
  children,
}: {
  label: React.ReactNode
  htmlFor?: string
  unit?: React.ReactNode
  trailing?: React.ReactNode
  className?: string
  children: React.ReactNode
}) {
  return (
    <div
      className={['cs-property-field', className].filter(Boolean).join(' ')}
      data-property-field
    >
      {htmlFor ? (
        <label className="cs-property-field-label" htmlFor={htmlFor}>
          {label}
        </label>
      ) : (
        <span className="cs-property-field-label">{label}</span>
      )}
      <div className="cs-property-field-control">
        {children}
        {unit && <span className="cs-property-field-unit">{unit}</span>}
      </div>
      {trailing && <div className="cs-property-field-trailing">{trailing}</div>}
    </div>
  )
}
