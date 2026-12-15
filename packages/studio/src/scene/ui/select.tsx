import React from 'react'
import {Tooltip} from './tooltip'
import {Select as Primitive} from '@base-ui/react/select'
import {CaretDown, Check} from '@phosphor-icons/react'

type Item = {
  value: string | number
  children: React.ReactNode
  disabled?: boolean
}
export function SelectItem({value, children, disabled}: Item) {
  return (
    <Primitive.Item
      data-slot="select-item"
      className="cs-ui-item"
      disabled={disabled}
      value={String(value)}
      data-value={value}
    >
      <Primitive.ItemText>{children}</Primitive.ItemText>
      <Primitive.ItemIndicator>
        <Check size={14} weight="bold" aria-hidden />
      </Primitive.ItemIndicator>
    </Primitive.Item>
  )
}
export function SelectGroup({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <Primitive.Group>
      <Primitive.GroupLabel className="cs-ui-group-label">
        {label}
      </Primitive.GroupLabel>
      {children}
    </Primitive.Group>
  )
}

// Supply the selected label before the portal opens, including dynamic operands.
function options(
  children: React.ReactNode,
): Array<{value: string; label: React.ReactNode}> {
  return React.Children.toArray(children).flatMap((child) => {
    if (!React.isValidElement<Item>(child)) return []
    if (child.type === SelectItem)
      return [{value: String(child.props.value), label: child.props.children}]
    return options(child.props.children)
  })
}
export function Select({
  value,
  onValueChange,
  children,
  disabled,
  className,
  title,
  name,
  ...props
}: Omit<React.ComponentPropsWithoutRef<'button'>, 'value' | 'onChange'> & {
  value: string | number
  onValueChange: (value: string) => void
}) {
  const items = options(children)
  const [trigger, setTrigger] = React.useState<HTMLElement | null>(null)
  const root = trigger?.getRootNode()
  // Keep focus and the popup in the same tree in embedded Studio hosts.
  const container =
    trigger?.closest('dialog') ??
    (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot
      ? root
      : undefined)
  return (
    <Primitive.Root<string>
      value={String(value)}
      items={items}
      disabled={disabled}
      name={name}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next)
      }}
    >
      <Tooltip content={title}>
        <Primitive.Trigger
          ref={setTrigger}
          data-slot="select-trigger"
          data-name={name}
          data-value={value}
          className={['cs-ui-select-trigger', className]
            .filter(Boolean)
            .join(' ')}
          {...props}
        >
          <Primitive.Value className="cs-ui-select-label" />
          <Primitive.Icon className="cs-ui-caret">
            <CaretDown size={12} aria-hidden />
          </Primitive.Icon>
        </Primitive.Trigger>
      </Tooltip>
      <Primitive.Portal container={container}>
        <Primitive.Positioner
          alignItemWithTrigger={false}
          sideOffset={5}
          collisionPadding={8}
          className="cs-ui-positioner"
        >
          <Primitive.Popup
            data-slot="select-content"
            className="cs-ui-popup"
            onKeyDown={(event) => {
              // Focus can stay on the selected option during the exit transition.
              // Only the open list owns the next keystroke.
              if (event.currentTarget.hasAttribute('data-open'))
                event.stopPropagation()
            }}
          >
            <Primitive.List>{children}</Primitive.List>
          </Primitive.Popup>
        </Primitive.Positioner>
      </Primitive.Portal>
    </Primitive.Root>
  )
}
