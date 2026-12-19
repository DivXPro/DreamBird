import type {ISheetObject} from '@dreamerbird/core'
import {getAdditionalSequenceRows} from '@dreamerbird/workbench/panels/SequenceEditorPanel/additionalRows'
import React, {useContext, useRef, useState} from 'react'
import {ContextMenu} from '@base-ui/react/context-menu'
import {Menu} from '@base-ui/react/menu'
import {PortalContext} from 'reakit'
import {
  getProjectUserEditing,
  useProjectReadOnly,
  useProjectUserEditingCancel,
} from '@dreamerbird/workbench/projectUserEditing'

type TrackAction = {
  label: string
  run?: () => void
  destructive?: boolean
  navigation?: boolean
  shared?: boolean
}

/** The toolbar and the associated object row share the same actions. */
export function TrackMenu({
  projectId,
  label,
  groups,
  children,
  property,
  toolbar = false,
}: {
  projectId: string
  label: string
  groups: TrackAction[][]
  children: React.ReactElement
  property?: {
    sheetObject: {publicApi: Pick<ISheetObject, 'address'>}
    pathToProp: readonly (string | number)[]
  }
  toolbar?: boolean
}) {
  const portal = useContext(PortalContext)
  const readOnly = useProjectReadOnly(projectId)
  const [open, setOpen] = useState(false)
  const guard = useRef<(() => boolean) | null>(null)
  useProjectUserEditingCancel(projectId, () => {
    guard.current = null
    setOpen(false)
  })
  const extra: TrackAction[] =
    (open || readOnly) && property
      ? getAdditionalSequenceRows(property.sheetObject.publicApi).flatMap(
          (row) => row.propertyActions?.(property.pathToProp) ?? [],
        )
      : []
  const sections = [extra, ...groups]
    .map((group) =>
      group.filter((action) => !readOnly || action.navigation || action.shared),
    )
    .filter((group) => group.length)
  const disabled = !sections.some((group) => group.some((action) => action.run))
  const onOpenChange = (next: boolean) => {
    if (next) guard.current = getProjectUserEditing(projectId).guard()
    setOpen(next)
  }
  const popup = (
    <Menu.Popup className="cs-ui-popup cs-track-menu" aria-label={label}>
      {sections.map((section, index) => (
        <React.Fragment key={index}>
          {index > 0 && <Menu.Separator className="cs-ui-separator" />}
          {section.map(({label, run, destructive, navigation, shared}) => (
            <Menu.Item
              key={label}
              className="cs-ui-item"
              data-destructive={destructive || undefined}
              disabled={!run}
              onClick={() => {
                if (navigation || (shared && readOnly) || guard.current?.())
                  run?.()
              }}
            >
              {label}
            </Menu.Item>
          ))}
        </React.Fragment>
      ))}
    </Menu.Popup>
  )
  if (toolbar) {
    return (
      <Menu.Root
        modal={false}
        disabled={disabled}
        open={open}
        onOpenChange={onOpenChange}
      >
        <Menu.Trigger render={children} />
        <Menu.Portal container={portal}>
          <Menu.Positioner
            className="cs-ui-positioner"
            align="start"
            sideOffset={4}
            collisionPadding={6}
          >
            {popup}
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    )
  }
  return (
    <ContextMenu.Root
      disabled={disabled}
      open={open}
      onOpenChange={onOpenChange}
    >
      <ContextMenu.Trigger
        render={children}
        data-track-menu={label}
        aria-haspopup={disabled ? undefined : 'menu'}
        tabIndex={disabled ? undefined : 0}
        onKeyDown={(event) => {
          if (
            disabled ||
            (event.key !== 'ContextMenu' &&
              !(event.shiftKey && event.key === 'F10'))
          )
            return
          event.preventDefault()
          event.stopPropagation()
          const row = event.currentTarget
          const {left, bottom} = row.getBoundingClientRect()
          row.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              button: 2,
              clientX: left + 16,
              clientY: bottom,
            }),
          )
        }}
      />
      <ContextMenu.Portal container={portal}>
        <ContextMenu.Positioner
          className="cs-ui-positioner"
          collisionPadding={6}
          sideOffset={2}
        >
          {popup}
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
