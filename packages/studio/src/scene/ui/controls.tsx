import * as SelectPrimitive from '@radix-ui/react-select'
import React, {useState} from 'react'

export const Input = React.forwardRef<
  HTMLInputElement,
  React.ComponentPropsWithoutRef<'input'>
>(({className, ...props}, ref) => (
  <input
    ref={ref}
    className={['cs-ui-input', className].filter(Boolean).join(' ')}
    {...props}
  />
))
Input.displayName = 'Input'

export const Button = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<'button'>
>(({className, ...props}, ref) => (
  <button
    ref={ref}
    className={['cs-ui-button', className].filter(Boolean).join(' ')}
    {...props}
  />
))
Button.displayName = 'Button'

export function Select({
  label,
  value,
  onValueChange,
  options,
}: {
  label: string
  value: string
  onValueChange: (value: string) => void
  options: readonly {value: string; label: string}[]
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null)
  const root = trigger?.getRootNode()
  const container =
    trigger?.closest('dialog') ??
    (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot
      ? root
      : trigger?.ownerDocument.body)
  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange}>
      <SelectPrimitive.Trigger
        ref={setTrigger}
        aria-label={label}
        className="cs-ui-select-trigger"
      >
        <SelectPrimitive.Value />
        <SelectPrimitive.Icon aria-hidden="true">⌄</SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      {container && (
        <SelectPrimitive.Portal container={container}>
          <SelectPrimitive.Content
            className="cs-ui-select-content"
            position="popper"
            sideOffset={4}
          >
            <SelectPrimitive.Viewport className="cs-ui-select-viewport">
              {options.map((option) => (
                <SelectPrimitive.Item
                  key={option.value}
                  value={option.value}
                  className="cs-ui-select-item"
                >
                  <SelectPrimitive.ItemText>
                    {option.label}
                  </SelectPrimitive.ItemText>
                  <SelectPrimitive.ItemIndicator>
                    ✓
                  </SelectPrimitive.ItemIndicator>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.Viewport>
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
      )}
    </SelectPrimitive.Root>
  )
}
