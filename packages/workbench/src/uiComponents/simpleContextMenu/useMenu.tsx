import type {VoidFn} from '@dreamerbird/core/types/public'
import React, {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import ContextMenu from './ContextMenu/ContextMenu'
import type {ContextMenuProps} from './ContextMenu/ContextMenu'
import {contextMenuShownContext} from '@dreamerbird/workbench/panels/DetailPanel/DetailPanel'
import {closeAllTooltips} from '@dreamerbird/workbench/uiComponents/Popover/useTooltip'
import {
  getProjectUserEditing,
  useProjectUserEditingCancel,
} from '@dreamerbird/workbench/projectUserEditing'

const emptyNode = <></>

type IState =
  | {
      isOpen: true
      event: undefined | Pick<MouseEvent, 'clientX' | 'clientY'>
      canSelect: () => boolean
      readOnlyItems?: ContextMenuProps['items']
    }
  | {isOpen: false}

export default function useMenu(
  _opts: {
    disabled?: boolean
    displayName?: string
    onOpen?: () => void
    /** Capture command targets at open time, separately from local items. */
    readOnlyItems?: () => ContextMenuProps['items'] | undefined
    projectId?: string
  } & Omit<ContextMenuProps, 'onRequestClose' | 'clickPoint' | 'canSelect'>,
): [
  node: React.ReactNode,
  open: (ev: undefined | Pick<MouseEvent, 'clientX' | 'clientY'>) => void,
  close: VoidFn,
  isOpen: boolean,
] {
  const {onOpen, projectId, readOnlyItems, ...contextMenuProps} = _opts
  const readOnlyItemsRef = useRef(readOnlyItems)
  readOnlyItemsRef.current = readOnlyItems
  const projectIdRef = useRef(projectId)
  projectIdRef.current = projectId

  const [state, setState] = useState<IState>({isOpen: false})

  const close = () =>
    setState((current) => (current.isOpen ? {isOpen: false} : current))
  useProjectUserEditingCancel(projectId, close)
  useLayoutEffect(() => {
    setState((current) =>
      current.isOpen && !current.canSelect() ? {isOpen: false} : current,
    )
  }, [projectId])

  // TODO: this lock is now exported from the detail panel, do refactor it when you get the chance
  const [, addContextMenu] = useContext(contextMenuShownContext)

  useEffect(() => {
    let removeContextMenu: () => void | undefined
    if (state.isOpen) {
      closeAllTooltips()
      onOpen?.()
      removeContextMenu = addContextMenu()
    }

    return () => removeContextMenu?.()
  }, [state.isOpen, onOpen])

  const node = !state.isOpen ? (
    emptyNode
  ) : (
    <ContextMenu
      {...contextMenuProps}
      items={state.readOnlyItems ?? contextMenuProps.items}
      clickPoint={state.event}
      onRequestClose={close}
      canSelect={state.canSelect}
    />
  )

  const open = (ev: undefined | Pick<MouseEvent, 'clientX' | 'clientY'>) => {
    const projectIdAtOpen = projectIdRef.current
    const editing =
      projectIdAtOpen === undefined
        ? undefined
        : getProjectUserEditing(projectIdAtOpen)
    const commands = editing?.readOnly
      ? readOnlyItemsRef.current?.()
      : undefined
    const projectGuard = commands
      ? () => editing?.readOnly === true
      : editing?.guard()
    const canSelect = () =>
      projectIdAtOpen === projectIdRef.current && (projectGuard?.() ?? true)
    if (!canSelect()) return
    setState({isOpen: true, event: ev, canSelect, readOnlyItems: commands})
  }

  return [node, open, close, state.isOpen]
}
