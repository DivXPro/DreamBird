import {grabInProgress} from '../modalGrab'
import React, {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  MagnifyingGlass,
  Plus,
  CaretDown,
  CaretUp,
  ArrowsOutCardinal,
  ArrowClockwise,
  ArrowsOut,
  Scissors,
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
import {
  operator,
  toolsFor,
  groupTools,
  creationTools,
  type CreationTool,
} from './operators'
import {primitiveLabels} from './primitiveLabels'
import {ModelTool, type ModelToolRequest} from './ModelTool'
import {selectMode, type SolidTools} from './useSolidTools'
import {deformTools, solidTools} from './viewportControls'
import {operationGroup, quickKinds} from './modifierTools'
import {maxEffects, type Effect} from './document'
import {ModifierEditor} from './ModifierEditor'
import type {SolidController} from './commands'

type Action = {id: string; label: string; chord?: string; run: () => void}
type Menu = {
  kind: 'search' | 'context' | 'edges' | 'add'
  x?: number
  y?: number
}
const idle = () => () => {}
const icons: Record<string, typeof Cube> = {
  'object.edit': CubeFocus,
  'object.exit': Cube,
  'transform.translate': ArrowsOutCardinal,
  'transform.rotate': ArrowClockwise,
  'transform.resize': ArrowsOut,
  'mesh.plane_cut': Scissors,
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
  create: (kind: CreationTool) => void
}) {
  const t = useT()
  const label = (key: string) => t('pg.modeling.' + key)
  const [menu, open] = useState<Menu>()
  const [shelf, toggle] = useState(false)
  const [request, setTool] = useState<ModelToolRequest>()
  const [adjust, setAdjust] = useState<Effect>()
  const faces = tools?.faces
  const pinned = useSyncExternalStore(faces?.subscribe ?? idle, () =>
    faces?.read()?.pinned ? faces.read() : null,
  )
  const controller = tools?.controller
  const revision = useSyncExternalStore(
    controller?.subscribe ?? idle,
    () => controller?.revision(),
  )
  // Saving and history replay detach the editable binding. Never resurrect a
  // dialog with its previous draft when that binding becomes ready again.
  useLayoutEffect(() => {
    if (!controller) {
      setTool(undefined)
      setAdjust(undefined)
    }
  }, [controller])
  const viewport = tools?.viewport
  const mode = tools?.mode
  const commands: Action[] = []
  const close = () => open(undefined)
  const add = () => open({kind: 'add'})
  const search = () => open({kind: 'search'})
  const suspended = !!(tools?.gesture || tools?.inspecting || request || adjust)
  const editing = !!mode
  if (!editing) {
    const labels = {
      box: label('add'),
      primitive: primitiveLabels().title,
      sketch: label('draw'),
    }
    for (const kind of creationTools)
      commands.push({
        id: 'add.' + kind,
        label: labels[kind],
        run: () => create(kind),
      })
  }
  if (tools && faces && controller && !suspended) {
    commands.push({
      id: editing ? 'object.exit' : 'object.edit',
      label: label(editing ? 'objectMode' : 'editMode'),
      chord: 'Tab',
      run: () => (editing ? faces.stop() : selectMode(faces, 'face')),
    })
    const last = controller.lastEdit()
    const group =
      last?.kind === 'operation' && viewport
        ? operationGroup(last.op)
        : undefined
    if (last && (group || quickKinds.includes(last.kind)))
      commands.push({
        id: 'operator.adjust',
        label: label('adjustLast'),
        chord: 'F9',
        run: () => {
          if (controller.lastEdit() !== last) return
          faces.stop()
          if (group && last.kind === 'operation') setTool({group, edit: last})
          else setAdjust(last)
        },
      })
    const room = (controller.read().shape.effects?.length ?? 0) < maxEffects
    for (const tool of toolsFor(pinned ?? faces.read())) {
      if (!room && tool !== 'P') continue
      const item = operator(tool)
      commands.push({
        ...item,
        label: label(item.label),
        run: () => tools.start(tool),
      })
    }
    if (viewport && room) {
      const show = (tool: ModelToolRequest) => {
        if (!controller.isExact()) return
        if (tool.group !== 'surface') faces.stop()
        setTool(tool)
      }
      for (const group of groupTools) {
        commands.push({
          id: 'tools.' + group,
          label: label('recipeGroup.' + group),
          run: () => show({group}),
        })
      }
      for (const op of [...solidTools, ...deformTools]) {
        commands.push({
          id: 'mesh.' + op,
          label: label(op),
          run: () =>
            show({
              group: solidTools.includes(op) ? 'modify' : 'deform',
              initialOp: op,
            }),
        })
      }
    }
  }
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
      if (chord === 'Tab') return
      const action = commands.find((c) => c.chord === chord)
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
      if (!run && !(editing && (chord === 'Ctrl+R' || chord === 'Ctrl+B')))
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
        controller={tools.controller}
        viewport={viewport}
        close={() => setTool(undefined)}
      />
    )
  if (adjust && controller && revision)
    return (
      <AdjustLast
        controller={controller}
        initial={adjust}
        revision={revision}
        close={() => setAdjust(undefined)}
      />
    )
  if (suspended) return null
  const list = commands.filter((c) =>
    menu?.kind === 'add'
      ? c.id.startsWith('add.')
      : menu?.kind === 'edges'
        ? [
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

function AdjustLast({
  controller,
  initial,
  revision,
  close,
}: {
  controller: SolidController
  initial: Effect
  revision: string
  close: () => void
}) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const [source] = useState(() => ({...controller.read(), revision}))
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      className="cs-operator-menu cs-operator-adjust"
      ref={ref}
      data-adjust-last={initial.id}
      aria-label={t('pg.modeling.adjustLast')}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <strong>{t('pg.modeling.adjustLast')}</strong>
      <ModifierEditor
        initial={initial}
        shape={source.shape}
        size={source.size}
        disabled={source.revision !== revision}
        save={(shape) =>
          controller.lastEdit() === initial
            ? controller.change(
                {shape, size: source.size},
                true,
                source.revision,
              )
            : Promise.resolve(false)
        }
        close={close}
      />
    </dialog>
  )
}
