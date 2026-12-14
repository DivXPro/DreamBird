import {grabInProgress} from '../modalGrab'
import React, {useLayoutEffect, useRef, useState} from 'react'
import {
  MagnifyingGlass,
  Plus,
  CaretDown,
  CaretUp,
  ArrowsOutCardinal,
  ArrowClockwise,
  ArrowsOut,
  Scissors,
  Eye,
  CirclesThree,
  Knife,
  Cube,
  CubeFocus,
  SlidersHorizontal,
  Stack,
  Polygon,
  Swatches,
  WaveSine,
} from '@phosphor-icons/react'
import {useT} from '@dreamerbird/studio/i18n'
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
const icons: Record<string, typeof Cube> = {
  'object.edit': CubeFocus,
  'object.exit': Cube,
  'transform.translate': ArrowsOutCardinal,
  'transform.rotate': ArrowClockwise,
  'transform.resize': ArrowsOut,
  'mesh.plane_cut': Scissors,
  'mesh.knife': Knife,
  'select.xray': Eye,
  'transform.proportional': CirclesThree,
  'tools.profile': Polygon,
  'tools.modify': Stack,
  'tools.deform': WaveSine,
  'tools.surface': Swatches,
  'operator.adjust': SlidersHorizontal,
}
// Only observe a pinned selection. Hovering vertices must not rebuild Studio.
export function ViewportOperators({
  tools,
  canvas,
  create,
}: {
  tools?: SolidTools
  canvas: {current: HTMLCanvasElement | null}
  create: Create
}) {
  const t = useT()
  const label = (key: string) => t('pg.modeling.' + key)
  const [menu, open] = useState<Menu>()
  const [shelf, toggle] = useState(false)
  const {actions} = useSolidActions(tools)
  const request = tools?.request
  const viewport = tools?.viewport
  const close = () => open(undefined)
  const add = () => open({kind: 'add'})
  const search = () => open({kind: 'search'})
  const suspended = !!(tools?.gesture || tools?.inspecting || request)
  const editing = !!tools?.mode
  const commands = editing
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
  useLayoutEffect(() => {
    if (suspended || menu) return
    const el = canvas.current
    const key = (e: KeyboardEvent) => {
      if (grabInProgress() || !canvas.current) return
      const chord = viewportChord(e)
      const target = e.composedPath()[0]
      if (
        !chord ||
        (target !== el &&
          target !== document.body &&
          !(
            target instanceof HTMLElement &&
            target.closest('[data-solid-tools],.cs-operator-shelf')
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
          : chord === 'T'
            ? () => toggle((v) => !v)
            : !editing && chord === 'Shift+A'
              ? add
              : editing && chord === 'Ctrl+E'
                ? () => open({kind: 'edges'})
                : action?.run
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
      if (!editing || e.defaultPrevented || e.shiftKey || grabInProgress())
        return
      e.preventDefault()
      e.stopImmediatePropagation()
      open({kind: 'context', x: e.clientX, y: e.clientY})
    }
    window.addEventListener('keydown', key, true)
    el?.addEventListener('contextmenu', context, true)
    return () => {
      window.removeEventListener('keydown', key, true)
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
          ].includes(c.id)
        : true,
  )
  const title = label('searchTools')
  return (
    <>
      <div
        data-operator-shelf={shelf ? '' : undefined}
        role="toolbar"
        aria-label={t('pg.toolbar.actions')}
        className="cs-operator-shelf"
      >
        <button
          type="button"
          data-operator="search"
          title={title + ' · F3'}
          aria-label={title}
          aria-keyshortcuts="F3"
          onClick={search}
        >
          <MagnifyingGlass size={18} />
        </button>
        <button
          type="button"
          aria-expanded={shelf}
          title={t('pg.toolbar.actions') + ' · T'}
          aria-label={t('pg.toolbar.actions')}
          aria-keyshortcuts="T"
          onClick={() => toggle((v) => !v)}
        >
          {shelf ? <CaretUp size={16} /> : <CaretDown size={16} />}
        </button>
        {shelf &&
          [
            ...(!editing
              ? [
                  {
                    id: 'add',
                    label: label('addMenu'),
                    chord: 'Shift+A',
                    run: add,
                  },
                ]
              : []),
            ...commands.filter((c) => icons[c.id]),
          ].map((c) => {
            const Icon = c.id === 'add' ? Plus : icons[c.id]
            return (
              <button
                type="button"
                key={c.id}
                data-operator={c.id}
                title={c.label + (c.chord ? ' · ' + c.chord : '')}
                aria-pressed={'active' in c ? c.active : undefined}
                aria-label={c.label}
                onClick={c.run}
              >
                <Icon size={18} />
              </button>
            )
          })}
      </div>
      {menu && <Palette entries={list} menu={menu} close={close} />}
    </>
  )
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
  const ref = useRef<HTMLDialogElement>(null)
  const [query, type] = useState('')
  const [selected, select] = useState(0)
  const filtered = entries.filter((c) =>
    [c.label, c.id, c.chord ?? '']
      .join(' ')
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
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
    const el = ref.current!
    el.showModal()
    if (menu.x !== undefined && menu.y !== undefined) {
      el.style.left =
        Math.max(6, Math.min(menu.x, innerWidth - el.offsetWidth - 8)) + 'px'
      el.style.top =
        Math.max(6, Math.min(menu.y, innerHeight - el.offsetHeight - 8)) + 'px'
    }
    el.querySelector('input')?.focus()
    return () => el.close()
  }, [])
  useLayoutEffect(() => {
    ref.current
      ?.querySelector('[aria-selected=true]')
      ?.scrollIntoView({block: 'nearest'})
  }, [active?.id])
  const run = (a: Action) => {
    ref.current?.close()
    close()
    a.run()
  }
  return (
    <dialog
      ref={ref}
      className="cs-operator-menu"
      data-command-menu={menu.kind}
      aria-label={title}
      onPointerDown={(e) => {
        if (e.target === ref.current) close()
      }}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
        }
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
          <input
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
            <button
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
            </button>
          ))}
          {!filtered.length && (
            <span role="status">{t('pg.modeling.noCommands')}</span>
          )}
        </div>
      </div>
    </dialog>
  )
}
