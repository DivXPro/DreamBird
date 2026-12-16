import React, {useLayoutEffect, useState} from 'react'
import {Popover} from '@base-ui/react/popover'
import {Check, GearSix, X, type Icon} from '@phosphor-icons/react'
import {useT} from '@dreamerbird/workbench/i18n'
import {Button} from '../ui/controls'
import {Tooltip} from '../ui/tooltip'
import {ContextBar} from '../ContextBar'

// A drag changes the same Base UI number input as typing. Keep pointer
// capture on that input so crossing the canvas cannot place or commit a tool.
export function startScrub(event: React.PointerEvent<HTMLDivElement>) {
  const field = event.target
  if (
    !(field instanceof HTMLInputElement) ||
    field.type !== 'number' ||
    field.matches(':disabled') ||
    field.readOnly ||
    !event.isPrimary ||
    event.button !== 0 ||
    field === document.activeElement ||
    !Number.isFinite(field.valueAsNumber)
  )
    return
  const start = field.valueAsNumber
  const step = Number(field.step) || 0.01
  const min = field.min === '' ? -Infinity : Number(field.min)
  const max = field.max === '' ? Infinity : Number(field.max)
  const origin = event.clientX
  const id = event.pointerId
  let dragged = false
  event.preventDefault()
  field.setPointerCapture(id)
  const move = (e: PointerEvent) => {
    if (e.pointerId !== id) return
    const dx = e.clientX - origin
    if (!dragged && Math.abs(dx) < 4) return
    dragged = true
    const ticks = Math.trunc(dx / (e.shiftKey ? 24 : 4))
    const value = Math.min(
      max,
      Math.max(min, Number((start + ticks * step).toFixed(9))),
    )
    if (field.valueAsNumber === value) return
    field.valueAsNumber = value
    field.dispatchEvent(new Event('input', {bubbles: true}))
  }
  const finish = (e: PointerEvent) => {
    if (e.pointerId !== id) return
    field.removeEventListener('pointermove', move)
    field.removeEventListener('pointerup', finish)
    field.removeEventListener('lostpointercapture', finish)
    if (e.type === 'pointerup' && !dragged) {
      field.focus({preventScroll: true})
      field.select()
    }
  }
  field.addEventListener('pointermove', move)
  field.addEventListener('pointerup', finish)
  field.addEventListener('lostpointercapture', finish)
}

const BarContext = React.createContext<{
  compact: boolean
  host?: HTMLDivElement | null
}>({compact: false})

// Keep the row, popovers and status inside the same keyboard/preview owner.
// Measure the space between Workbench panels, not the browser window.
export function ModelToolbar({
  label,
  children,
  ref,
}: {
  label: string
  children: React.ReactNode
  ref?: React.Ref<HTMLDivElement>
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    if (!host || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setCompact(entry.contentRect.width < 480)
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [host])
  return (
    <div className="cs-context-position" ref={setHost}>
      <ContextBar
        row="preview"
        label={label}
        ref={ref}
        onPointerDown={startScrub}
      >
        <BarContext.Provider value={{compact, host}}>
          {children}
        </BarContext.Provider>
      </ContextBar>
    </div>
  )
}

export function ToolHint({children}: {children: React.ReactNode}) {
  const {host} = React.useContext(BarContext)
  return (
    <div className={host ? 'cs-context-hint' : 'cs-model-hint'}>{children}</div>
  )
}

export function ToolIcon({icon: Icon, label}: {icon: Icon; label: string}) {
  return (
    <Tooltip content={label}>
      <span className="cs-context-icon" role="img" aria-label={label}>
        <Icon size={16} aria-hidden />
      </span>
    </Tooltip>
  )
}

export function ToolButton({
  icon: Icon,
  label,
  ...props
}: React.ComponentProps<typeof Button> & {icon: Icon; label: string}) {
  const {host} = React.useContext(BarContext)
  if (host === undefined) return <Button {...props}>{label}</Button>
  return (
    <Tooltip content={label}>
      <Button aria-label={label} {...props}>
        <Icon size={15} aria-hidden />
      </Button>
    </Tooltip>
  )
}

export function ToolApply({
  label,
  ...props
}: React.ComponentProps<typeof Button> & {label?: string}) {
  const t = useT()
  return (
    <ToolButton
      icon={Check}
      label={label ?? t('pg.modeling.apply')}
      data-primary
      {...props}
    />
  )
}
export function ToolCancel({
  label,
  ...props
}: React.ComponentProps<typeof Button> & {label?: string}) {
  const t = useT()
  return (
    <ToolButton
      icon={X}
      data-tool-cancel=""
      label={label ?? t('pg.modeling.cancel')}
      {...props}
    />
  )
}

// A single mounted copy keeps drafts, point selection and async previews alive
// while settings are closed. Persistent inspectors and F9 use their normal rows.
export function ToolOptions({
  children,
  secondary,
  defaultOpen,
  label,
}: {
  children?: React.ReactNode
  secondary?: React.ReactNode
  defaultOpen?: boolean
  label?: string
}) {
  const t = useT()
  const {compact, host} = React.useContext(BarContext)
  const title = label ?? t('pg.modeling.parameters')
  if (host === undefined)
    return (
      <>
        {secondary}
        {children}
      </>
    )
  return (
    <>
      {!compact && secondary}
      {(children || (compact && secondary)) && (
        <Popover.Root modal={false} defaultOpen={defaultOpen}>
          <Tooltip content={title}>
            <Popover.Trigger
              className="cs-ui-button"
              aria-label={title}
              data-tool-settings=""
            >
              <GearSix size={16} aria-hidden />
            </Popover.Trigger>
          </Tooltip>
          {host && (
            <Popover.Portal container={host} keepMounted>
              <Popover.Positioner
                sideOffset={7}
                collisionPadding={10}
                className="cs-ui-positioner"
              >
                <Popover.Popup
                  className="cs-ui-popup cs-context-options"
                  aria-label={title}
                  initialFocus={false}
                >
                  <div className="cs-modifier-fields">
                    {compact && secondary}
                    {children}
                  </div>
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          )}
        </Popover.Root>
      )}
    </>
  )
}
