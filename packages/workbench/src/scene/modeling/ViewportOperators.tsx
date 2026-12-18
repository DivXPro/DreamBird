import {ModelDialog} from '../ui/dialog'
import {Button, Input} from '../ui/controls'
import {
  getInteractionSnapshot,
  invokeOperator,
  registerOperator,
  registerShortcuts,
  setInteractionContext,
} from '../interaction'
import React, {useImperativeHandle, useLayoutEffect, useState} from 'react'
import {MagnifyingGlass} from '@phosphor-icons/react'
import {useT} from '@dreamerbird/workbench/i18n'
import {viewportChord} from '../viewportKeymap'
import {creationActions, type Action, type Create} from './operators'
import {primitiveLabels, primitiveNames} from './primitiveLabels'
import {ModelTool} from './ModelTool'
import type {SolidTools} from './useSolidTools'
import {useSolidActions} from './useSolidActions'

type Menu = {
  kind: 'search' | 'context' | 'edges' | 'add'
  x?: number
  y?: number
}
// Only observe a pinned selection. Hovering vertices must not rebuild Workbench.
export function ViewportOperators({
  searchRef,
  tools,
  canvas,
  create,
}: {
  searchRef: React.Ref<() => void>
  tools?: SolidTools
  canvas: {current: HTMLCanvasElement | null}
  create?: Create
}) {
  const t = useT()
  const label = (key: string) => t('pg.modeling.' + key)
  const [menu, open] = useState<Menu>()
  const {actions} = useSolidActions(tools)
  const request = tools?.request
  const viewport = tools?.viewport
  const close = () => open(undefined)
  const add = () => open({kind: 'add'})
  const search = () => open({kind: 'search'})
  const suspended = !!(tools?.gesture || tools?.inspecting || request)
  useImperativeHandle(searchRef, () => search, [])
  const editing = !!tools?.mode
  const commands =
    editing || !create
      ? actions
      : [
          ...creationActions(
            label,
            primitiveLabels().title,
            primitiveNames(),
            create,
          ),
          ...actions,
        ]
  // Commands close over the latest selection. Publish their IDs only when
  // availability changes, independently of updates to the callbacks.
  const ids = commands.map((command) => command.id).join(',')
  useLayoutEffect(() => {
    const operators = ids ? ids.split(',') : []
    return setInteractionContext(
      editing ? {mode: 'mesh', operators} : {additionalOperators: operators},
      5,
    )
  }, [editing, ids])
  useLayoutEffect(() => {
    const unregister = commands.map((command) => registerOperator(command))
    return () => unregister.forEach((off) => off())
  })
  useLayoutEffect(() => {
    if (suspended || menu) return
    const el = canvas.current
    const key = (e: KeyboardEvent) => {
      if (!canvas.current) return
      const chord = viewportChord(e)
      const target = e.composedPath()[0]
      if (
        !chord ||
        (target !== el &&
          target !== document.body &&
          !(
            target instanceof HTMLElement &&
            (target.closest('[data-solid-tools]') ||
              ((chord === 'F9' || chord === 'F3') &&
                target.closest('.cs-toolbar-bar')))
          ))
      )
        return
      // Tab / Escape / digit selection have their own focus-aware mode handler.
      if (chord === 'Tab' || ['1', '2', '3'].includes(chord)) return
      const binding = editing && chord === 'Delete' ? 'X' : chord
      const action = commands.find((c) => c.chord === binding)
      const run =
        chord === 'F3'
          ? search
          : !editing && create && chord === 'Shift+A'
            ? add
            : editing && chord === 'Ctrl+E'
              ? () => open({kind: 'edges'})
              : action && (() => invokeOperator(action.id))
      // Do not reload the editor or open bookmarks while the relevant edge
      // operation is temporarily unavailable (no edge or multiple edges).
      if (
        !run &&
        !(
          editing &&
          ['Ctrl+R', 'Ctrl+B', 'Delete', 'X', 'Ctrl+X'].includes(chord)
        )
      )
        return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (!e.repeat) run?.()
    }
    const context = (e: MouseEvent) => {
      if (
        !editing ||
        e.defaultPrevented ||
        e.shiftKey ||
        getInteractionSnapshot().busy
      )
        return
      e.preventDefault()
      e.stopImmediatePropagation()
      open({kind: 'context', x: e.clientX, y: e.clientY})
    }
    const offKey = registerShortcuts('viewportCapture', key)
    el?.addEventListener('contextmenu', context, true)
    return () => {
      offKey()
      el?.removeEventListener('contextmenu', context, true)
    }
  })
  if (request && tools && viewport)
    return (
      <ModelTool
        request={request}
        faces={tools.faces}
        members={tools.members}
        controller={tools.controller}
        viewport={viewport}
        close={() => tools.open()}
      />
    )
  if (suspended) return null
  const list = commands.filter((c) =>
    menu?.kind === 'add'
      ? c.id.startsWith('add.')
      : menu?.kind === 'edges'
        ? [
            'mesh.subdivideEdges',
            'mesh.edgeSlide',
            'mesh.dissolveEdges',
            'select.loop',
            'select.ring',
            'mesh.bevel',
            'mesh.chamfer',
            'mesh.subdivide',
            'mesh.loopcut',
            'mesh.bridge_faces',
            'mesh.bridge',
            'mesh.gridFill',
            'mesh.fill',
          ].includes(c.id)
        : true,
  )
  return menu ? <Palette entries={list} menu={menu} close={close} /> : null
}

function Palette({
  entries,
  menu,
  close,
}: {
  entries: Action[]
  menu: Menu
  close: () => void
}) {
  const t = useT()
  const [popup, setPopup] = useState<HTMLDivElement | null>(null)
  const [query, type] = useState('')
  const [selected, select] = useState(0)
  const term = query.trim().toLowerCase()
  const filtered = entries.filter((c) =>
    term
      ? [c.label, c.id, c.chord ?? ''].join(' ').toLowerCase().includes(term)
      : !c.searchOnly,
  )
  const active = filtered[selected] ?? filtered[0]
  const title = t(
    'pg.modeling.' +
      (
        {
          add: 'addMenu',
          context: 'editMode',
          edges: 'edge',
          search: 'searchTools',
        } as const
      )[menu.kind],
  )
  useLayoutEffect(() => {
    const el = popup
    if (!el) return
    if (menu.x !== undefined && menu.y !== undefined) {
      el.style.left =
        Math.max(6, Math.min(menu.x, innerWidth - el.offsetWidth - 8)) + 'px'
      el.style.top =
        Math.max(6, Math.min(menu.y, innerHeight - el.offsetHeight - 8)) + 'px'
    }
    el.querySelector('input')?.focus()
  }, [popup, menu.x, menu.y])
  useLayoutEffect(() => {
    popup
      ?.querySelector('[aria-selected=true]')
      ?.scrollIntoView({block: 'nearest'})
  }, [active?.id, popup])
  // Base UI resolves the return target before the next panel is mounted.
  // Only a dismissed menu should return focus to its previous trigger.
  const executed = React.useRef(false)
  const run = (a: Action) => {
    executed.current = true
    close()
    invokeOperator(a.id)
  }
  return (
    <ModelDialog
      ref={setPopup}
      finalFocus={() => !executed.current}
      focusInput
      dismissOnOutside
      className="cs-operator-menu"
      data-command-menu={menu.kind}
      aria-label={title}
      onPointerDown={(e) => {
        if (e.target === popup) close()
      }}
      onDismiss={() => {
        close()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter' && active) {
          e.preventDefault()
          run(active)
        }
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && filtered.length) {
          e.preventDefault()
          select(
            (selected + (e.key === 'ArrowUp' ? -1 : 1) + filtered.length) %
              filtered.length,
          )
        }
      }}
    >
      <div>
        <label>
          <MagnifyingGlass size={16} />
          <Input
            role="combobox"
            aria-expanded="true"
            aria-controls="cs-tool-list"
            aria-activedescendant={active?.id}
            aria-label={title}
            placeholder={title}
            value={query}
            onChange={(e) => {
              type(e.target.value)
              select(0)
            }}
          />
          <kbd>Esc</kbd>
        </label>
        <div role="listbox" id="cs-tool-list" aria-label={title}>
          {filtered.map((action, i) => (
            <Button
              key={action.id}
              id={action.id}
              data-operator={action.id}
              role="option"
              type="button"
              aria-selected={action === active}
              tabIndex={-1}
              onPointerMove={() => select(i)}
              onClick={() => run(action)}
            >
              {action.label}
              <kbd>{action.chord}</kbd>
            </Button>
          ))}
          {!filtered.length && (
            <span role="status">{t('pg.modeling.noCommands')}</span>
          )}
        </div>
      </div>
    </ModelDialog>
  )
}
