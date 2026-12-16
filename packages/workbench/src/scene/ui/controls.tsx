// Workbench's shadcn/ui base-nova controls use scoped styles instead of a global reset.
import React from 'react'
import {Tooltip} from './tooltip'
import {useRender} from '@base-ui/react/use-render'
import {Button as ButtonPrimitive} from '@base-ui/react/button'
import {Input as InputPrimitive} from '@base-ui/react/input'
import {Checkbox as Check} from '@base-ui/react/checkbox'
import {Switch as Toggle} from '@base-ui/react/switch'
import {Slider as Range} from '@base-ui/react/slider'
import {Collapsible} from '@base-ui/react/collapsible'
import {Check as Tick, CaretRight} from '@phosphor-icons/react'

export function Button({
  title,
  ...props
}: React.ComponentPropsWithRef<'button'>) {
  return (
    <Tooltip content={title} side="right">
      <ButtonPrimitive
        className="cs-ui-button"
        data-slot="button"
        type="button"
        {...props}
      />
    </Tooltip>
  )
}
export function Input(props: React.ComponentPropsWithRef<'input'>) {
  return <InputPrimitive className="cs-ui-input" data-slot="input" {...props} />
}
export function Textarea({
  ref,
  ...props
}: React.ComponentPropsWithRef<'textarea'>) {
  return useRender({
    defaultTagName: 'textarea',
    ref,
    props: {'data-slot': 'textarea', className: 'cs-ui-input', ...props},
  })
}
export function Checkbox(props: Check.Root.Props) {
  return (
    <Check.Root data-slot="checkbox" className="cs-ui-check" {...props}>
      <Check.Indicator>
        <Tick size={12} weight="bold" aria-hidden />
      </Check.Indicator>
    </Check.Root>
  )
}
export function Switch(props: Toggle.Root.Props) {
  return (
    <Toggle.Root data-slot="switch" className="cs-ui-switch" {...props}>
      <Toggle.Thumb className="cs-ui-switch-thumb" />
    </Toggle.Root>
  )
}
export function Slider({
  value,
  min,
  max,
  step,
  onValueChange,
  'aria-label': label,
}: {
  value: number
  min: number
  max: number
  step: number
  onValueChange: (value: number) => void
  'aria-label': string
}) {
  return (
    <Range.Root
      data-slot="slider"
      className="cs-ui-slider"
      value={value}
      min={min}
      max={max}
      step={step}
      onValueChange={onValueChange}
    >
      <Range.Control className="cs-slider-control">
        <Range.Track className="cs-slider-track">
          <Range.Indicator className="cs-slider-fill" />
          <Range.Thumb className="cs-slider-thumb" aria-label={label} />
        </Range.Track>
      </Range.Control>
    </Range.Root>
  )
}

export function Disclosure({
  label,
  children,
  ...props
}: Collapsible.Root.Props & {label: React.ReactNode}) {
  return (
    <Collapsible.Root {...props} data-slot="collapsible">
      <Collapsible.Trigger className="cs-model-heading">
        {label}
        <CaretRight size={13} aria-hidden />
      </Collapsible.Trigger>
      <Collapsible.Panel keepMounted>{children}</Collapsible.Panel>
    </Collapsible.Root>
  )
}
