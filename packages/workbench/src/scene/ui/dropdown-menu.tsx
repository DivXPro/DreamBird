// shadcn/ui base-nova composition, scoped for the Workbench shadow host.
import React from 'react'
import {Tooltip} from './tooltip'
import {Menu} from '@base-ui/react/menu'
import {CaretRight, Check, type Icon} from '@phosphor-icons/react'

export const DropdownMenu = Menu.Root
export const DropdownMenuTrigger = Menu.Trigger
export const DropdownMenuGroup = Menu.Group
export const DropdownMenuLabel = Menu.GroupLabel
export const DropdownMenuSeparator = Menu.Separator

export function DropdownMenuContent({
  align = 'start',
  side = 'bottom',
  ...props
}: Menu.Popup.Props & Pick<Menu.Positioner.Props, 'align' | 'side'>) {
  return (
    <Menu.Portal>
      <Menu.Positioner
        className="cs-ui-positioner"
        side={side}
        sideOffset={side === 'right' ? 4 : 8}
        align={align}
        collisionPadding={8}
      >
        <Menu.Popup
          data-slot="dropdown-menu-content"
          className="cs-ui-popup"
          {...props}
        />
      </Menu.Positioner>
    </Menu.Portal>
  )
}

export function DropdownMenuItem({children, ...props}: Menu.Item.Props) {
  return (
    <Menu.Item data-slot="dropdown-menu-item" className="cs-ui-item" {...props}>
      {children}
    </Menu.Item>
  )
}

export type MenuAction = {
  id: string
  label: string
  icon?: Icon
  hint?: string
  chord?: string
  disabled?: boolean
  checked?: boolean
  run: () => void
}

export type MenuSection =
  | MenuAction
  | {id: string; label: string; icon: Icon; items: MenuAction[]}

function CommandItem({action}: {action: MenuAction}) {
  const {id, label, icon: Icon, disabled, hint, chord, checked, run} = action
  const props = {
    'data-command': id,
    'aria-label': label,
    'aria-description': hint,
    disabled,
  }
  const content = (
    <>
      {Icon && <Icon size={17} aria-hidden />}
      <span>{label}</span>
      {chord && <kbd>{chord}</kbd>}
    </>
  )
  return (
    <Tooltip content={hint} side="right">
      {checked === undefined ? (
        <DropdownMenuItem {...props} onClick={run}>
          {content}
        </DropdownMenuItem>
      ) : (
        <Menu.CheckboxItem
          {...props}
          className="cs-ui-item"
          data-slot="dropdown-menu-checkbox-item"
          checked={checked}
          onCheckedChange={run}
          closeOnClick={false}
        >
          {content}
          <Menu.CheckboxItemIndicator keepMounted className="cs-menu-check">
            <Check size={14} weight="bold" aria-hidden />
          </Menu.CheckboxItemIndicator>
        </Menu.CheckboxItem>
      )}
    </Tooltip>
  )
}

function MenuEntry({entry}: {entry: MenuSection}) {
  if (!('items' in entry)) return <CommandItem action={entry} />
  const {icon: Icon, label, id, items} = entry
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger
        className="cs-ui-item"
        data-submenu={id}
        aria-label={label}
      >
        <Icon size={17} aria-hidden />
        <span>{label}</span>
        <CaretRight size={12} aria-hidden />
      </Menu.SubmenuTrigger>
      <DropdownMenuContent side="right" aria-label={label}>
        {items.map((action) => (
          <CommandItem key={action.id} action={action} />
        ))}
      </DropdownMenuContent>
    </Menu.SubmenuRoot>
  )
}

export function ToolMenu({
  name,
  label,
  icon: Icon,
  groups,
  groupLabels,
  disabled,
  hint,
  align,
  finalFocus,
}: {
  name: string
  label: string
  icon: Icon
  groups: MenuSection[][]
  groupLabels?: string[]
  disabled?: boolean
  hint?: string
  finalFocus?: Menu.Popup.Props['finalFocus']
  align?: Menu.Positioner.Props['align']
}) {
  const sections = groups
    .map((items, i) => ({items, title: groupLabels?.[i]}))
    .filter((group) => group.items.length)
  return (
    <DropdownMenu modal={false}>
      <Tooltip content={hint ?? label}>
        <DropdownMenuTrigger
          data-slot="dropdown-menu-trigger"
          tabIndex={-1}
          data-tool-menu={name}
          className="cs-toolbar-button cs-tool-menu-trigger"
          aria-label={label}
          disabled={disabled}
        >
          <Icon size={18} aria-hidden />
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent
        align={align}
        finalFocus={finalFocus}
        aria-label={label}
        data-tool-menu-content={name}
      >
        {sections.map(({items, title}, i) => (
          <React.Fragment key={items[0].id}>
            {i > 0 && <DropdownMenuSeparator className="cs-ui-separator" />}
            <DropdownMenuGroup>
              {title && sections.length > 1 && (
                <DropdownMenuLabel className="cs-ui-group-label">
                  {title}
                </DropdownMenuLabel>
              )}
              {items.map((entry) => (
                <MenuEntry key={entry.id} entry={entry} />
              ))}
            </DropdownMenuGroup>
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
