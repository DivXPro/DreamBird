import React, {forwardRef, useEffect, useId, useRef, useState} from 'react'
import {usePopover} from '@dreamerbird/studio/runtime'

export type PickerMenuOption = {
  key: string
  label: string
  disabled?: boolean
  hint?: string
  thumbUrl?: string
}

type PickerMenuProps = {
  label: string
  value: string
  current?: string
  options: PickerMenuOption[]
  action?: PickerMenuOption
  message?: string
  disabled?: boolean
  projectId?: Parameters<typeof usePopover>[2]
  onPick: (key: string) => string | void
}

type PickerMenuContentsProps = Pick<
  PickerMenuProps,
  'label' | 'current' | 'options' | 'action' | 'message' | 'onPick'
> & {
  id: string
  close: () => void
  style?: React.CSSProperties
}

const PickerMenuContents = forwardRef<HTMLDivElement, PickerMenuContentsProps>(
  function PickerMenuContents(
    {id, label, current, options, action, message, onPick, close, style},
    ref,
  ) {
    const menu = useRef<HTMLDivElement>(null)
    const [error, setError] = useState('')
    const enabledItems = () =>
      Array.from(
        menu.current?.querySelectorAll<HTMLButtonElement>(
          'button:not(:disabled)',
        ) ?? [],
      )
    useEffect(() => {
      const items = enabledItems()
      const currentItem = items.find(
        (item) => item.getAttribute('aria-checked') === 'true',
      )
      const initial = currentItem ?? items[0] ?? menu.current
      initial?.focus()
    }, [])

    const pick = (key: string) => {
      const error = onPick(key)
      if (error) setError(error)
      else close()
    }
    const showThumbnails = options.some((option) => option.thumbUrl)
    return (
      <div ref={ref} style={style} className="cs-picker-popover">
        <div
          ref={menu}
          role="menu"
          aria-label={label}
          id={id}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === 'Escape' || event.key === 'Tab') {
              event.stopPropagation()
              if (event.key === 'Escape') event.preventDefault()
              close()
              return
            }
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key))
              return
            event.preventDefault()
            event.stopPropagation()
            const items = enabledItems()
            if (items.length === 0) return
            const index = items.indexOf(event.target as HTMLButtonElement)
            const next =
              event.key === 'Home' || (index < 0 && event.key === 'ArrowDown')
                ? 0
                : event.key === 'End' || index < 0
                  ? items.length - 1
                  : (index +
                      (event.key === 'ArrowDown' ? 1 : -1) +
                      items.length) %
                    items.length
            items[next]?.focus()
          }}
        >
          {message && (
            <div className="cs-picker-message" role="status">
              {message}
            </div>
          )}
          {options.map(({key, label, disabled, hint, thumbUrl}) => (
            <button
              className="cs-picker-item"
              key={key}
              type="button"
              role="menuitemradio"
              aria-checked={key === current}
              tabIndex={-1}
              disabled={disabled}
              title={hint ?? label}
              onClick={() => pick(key)}
            >
              {showThumbnails && (
                <span className="cs-picker-thumb">
                  {thumbUrl && <img src={thumbUrl} alt="" draggable={false} />}
                </span>
              )}
              <span className="cs-picker-label">{label}</span>
              {key === current && <span aria-hidden="true">✓</span>}
            </button>
          ))}
          {action && (
            <>
              <div className="cs-picker-separator" role="separator" />
              <button
                className="cs-picker-item"
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => pick(action.key)}
              >
                {action.label}
              </button>
            </>
          )}
        </div>
        {error && (
          <div className="cs-picker-message" role="alert">
            {error}
          </div>
        )}
      </div>
    )
  },
)

export function PickerMenu({
  label,
  value,
  disabled,
  projectId,
  onPick,
  ...contents
}: PickerMenuProps) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const popover = usePopover(
    {debugName: 'PickerMenu', closeWhenPointerIsDistant: false, verticalGap: 4},
    (canEdit) => (
      <PickerMenuContents
        {...contents}
        id={id}
        label={label}
        onPick={(key) => {
          if (!disabled && canEdit()) return onPick(key)
        }}
        close={() => {
          popover.close('picker dismissed')
          trigger.current?.focus()
        }}
      />
    ),
    projectId,
  )
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="cs-picker-trigger"
        title={value}
        aria-label={label}
        aria-describedby={`${id}-value`}
        aria-haspopup="menu"
        aria-expanded={popover.isOpen && !disabled}
        aria-controls={popover.isOpen && !disabled ? id : undefined}
        disabled={disabled}
        onClick={(event) => popover.toggle(event, event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            event.stopPropagation()
            popover.open(undefined, event.currentTarget)
          }
        }}
      >
        <span className="cs-picker-label" id={`${id}-value`}>
          {value}
        </span>
        <svg aria-hidden="true" viewBox="0 0 12 12" width="12" height="12">
          <path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" />
        </svg>
      </button>
      {!disabled && popover.node}
    </>
  )
}
