import {useSyncExternalStore} from 'react'

type Context = {
  mode?: string
  region?: string
  selectionCount?: number
  operators?: string[]
}
type Layer = Context & {additionalOperators?: string[]}
type Operator = {id: string; run: () => void; enabled?: () => boolean}
type Tool = Context & {
  tool: string
  element?: HTMLElement
  cancel?: () => void
  confirm?: () => void
  nested?: boolean
}
type Scope =
  | 'global'
  | 'capture'
  | 'viewportCapture'
  | 'selection'
  | 'viewport'
  | 'object'
  | 'modeling'
  | 'path'
  | 'pose'
  | 'camera'
  | 'timeline'
  | 'inspector'
  | 'tool'
type Shortcut = {scope: Scope; handler: (event: KeyboardEvent) => void}
type Snapshot = Required<Context> & {tool: string | null; busy: boolean}
const idle: Snapshot = {
  mode: 'object',
  region: 'viewport',
  selectionCount: 0,
  operators: [],
  tool: null,
  busy: false,
}

// Instances keep transient editor state out of project history and serialized scenes.
export function createInteractionManager() {
  const contexts = new Set<{value: Layer; priority: number}>()
  const operators = new Set<Operator>()
  const stack: Tool[] = []
  const subscribers = new Set<() => void>()
  const shortcuts = new Set<Shortcut>()
  let snapshot = idle
  const top = () => stack[stack.length - 1]
  function publish() {
    const base = {...idle}
    const extra: string[] = []
    for (const entry of [...contexts].sort((a, b) => a.priority - b.priority)) {
      const {additionalOperators, ...fields} = entry.value
      if (fields.mode && fields.mode !== base.mode) {
        base.operators = []
        extra.length = 0
      }
      Object.assign(base, fields)
      if (additionalOperators) extra.push(...additionalOperators)
    }
    const active = top()
    const next: Snapshot = {
      mode: active?.mode ?? base.mode,
      region: active?.region ?? base.region,
      selectionCount: active?.selectionCount ?? base.selectionCount,
      tool: active?.tool ?? null,
      busy: !!active,
      operators: active
        ? active.operators ?? []
        : [...new Set([...base.operators, ...extra])],
    }
    if (
      next.mode === snapshot.mode &&
      next.region === snapshot.region &&
      next.selectionCount === snapshot.selectionCount &&
      next.tool === snapshot.tool &&
      next.operators.length === snapshot.operators.length &&
      next.operators.every((v, i) => snapshot.operators[i] === v)
    )
      return
    snapshot = next
    for (const notify of [...subscribers]) notify()
  }
  function subscribe(listener: () => void) {
    subscribers.add(listener)
    return () => {
      subscribers.delete(listener)
    }
  }
  function setContext(value: Layer, priority = 0) {
    const entry = {value, priority}
    contexts.add(entry)
    publish()
    return () => {
      if (contexts.delete(entry)) publish()
    }
  }
  function registerOperator(operator: Operator) {
    const entry = {...operator}
    operators.add(entry)
    return () => {
      operators.delete(entry)
    }
  }
  function invoke(id: string) {
    if (!snapshot.operators.includes(id)) return false
    const action = [...operators].reverse().find((o) => o.id === id)
    if (!action || action.enabled?.() === false) return false
    action.run()
    return true
  }
  // Only the holder may release its lease. Confirm/cancel request the owner to
  // finish; an async preview keeps the lease until commit/rollback has settled.
  function begin(options: Tool) {
    if (top() && !options.nested) return
    const entry = {...options}
    stack.push(entry)
    syncListeners()
    publish()
    const active = () => top() === entry
    function end() {
      const index = stack.indexOf(entry)
      if (index < 0) return
      stack.splice(index, 1)
      syncListeners()
      publish()
    }
    return {
      active,
      end,
      cancel() {
        if (active()) entry.cancel?.()
      },
      confirm() {
        if (active()) entry.confirm?.()
      },
    }
  }
  function activePanel(root?: ParentNode) {
    for (let i = stack.length - 1; i >= 0; i--) {
      const el = stack[i].element
      if (
        el?.hasAttribute('data-model-panel') &&
        (!root || root === el.ownerDocument || root.contains(el))
      )
        return el
    }
    return null
  }
  function capture(event: KeyboardEvent) {
    route(event, true)
  }
  function dispatch(event: KeyboardEvent) {
    route(event, false)
  }
  function route(event: KeyboardEvent, capturing: boolean) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
      return
    const owner = top()
    const {mode, region} = snapshot
    const doc =
      event.view?.document ??
      (typeof document === 'undefined' ? undefined : document)
    const path = event.composedPath()
    const guarded = path.some(
      (el) =>
        el instanceof HTMLElement &&
        (el.isContentEditable ||
          el.matches('input,textarea,select,[role=textbox],[role=combobox]')),
    )
    const popup = doc?.querySelector(
      'dialog[open],[role=alertdialog],.cs-ui-popup[data-open],[data-model-dialog]',
    )
    if (popup) return
    const panelGesture =
      owner?.region === 'timeline' || owner?.region === 'inspector'
    if (capturing && panelGesture && !event.repeat) {
      const action =
        event.key === 'Escape'
          ? owner.cancel
          : event.key === 'Enter'
            ? owner.confirm
            : undefined
      if (action || event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        event.stopImmediatePropagation()
        action?.()
        return
      }
    }
    const order: Scope[] = capturing
      ? owner
        ? ['capture']
        : region === 'viewport'
          ? ['viewportCapture']
          : []
      : owner
        ? ['tool']
        : region === 'timeline' || region === 'inspector'
          ? [region, 'global']
          : [
              'selection',
              ...(mode === 'mesh'
                ? ['modeling' as const]
                : mode === 'pose'
                  ? ['pose' as const]
                  : mode === 'path'
                    ? ['path' as const]
                    : mode === 'camera'
                      ? ['camera' as const]
                      : ['object' as const]),
              'viewport',
              'global',
            ]
    if (
      !owner &&
      guarded &&
      !event
        .composedPath()
        .some(
          (el) =>
            el instanceof HTMLElement &&
            el.matches('.cs-camera-actions [data-slot=select-trigger]'),
        )
    )
      return
    for (const scope of order) {
      for (const item of [...shortcuts].reverse()) {
        if (item.scope !== scope || !shortcuts.has(item)) continue
        item.handler(event)
        if (event.defaultPrevented || event.cancelBubble || top() !== owner)
          return
      }
    }
    if (
      !capturing &&
      !guarded &&
      event.key === 'Tab' &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !path.some(
        (node) =>
          node instanceof HTMLElement &&
          node.matches(
            'dialog, [role=dialog], [role=alertdialog], [data-model-dialog], .cs-ui-popup[data-open]',
          ),
      ) &&
      (event.target === doc?.body ||
        path.some(
          (node) =>
            node instanceof HTMLElement &&
            (node.id === 'theatrejs-studio-root' ||
              node.id === 'theatrejs-faux-shadow-root'),
        ))
    ) {
      event.preventDefault()
    }
    if (
      !capturing &&
      owner &&
      !owner.element?.hasAttribute('data-model-panel') &&
      !guarded &&
      !event.repeat
    ) {
      const action =
        event.key === 'Escape'
          ? owner.cancel
          : event.key === 'Enter'
            ? owner.confirm
            : undefined
      if (action) {
        event.preventDefault()
        action()
      }
    }
  }
  let listening = false
  function syncListeners() {
    if (typeof window === 'undefined') return
    const needed = shortcuts.size > 0 || stack.length > 0
    if (needed === listening) return
    listening = needed
    if (needed) {
      window.addEventListener('keydown', capture, true)
      window.addEventListener('keydown', dispatch)
    } else {
      window.removeEventListener('keydown', capture, true)
      window.removeEventListener('keydown', dispatch)
    }
  }
  function registerShortcuts(scope: Scope, handler: Shortcut['handler']) {
    const entry = {scope, handler}
    shortcuts.add(entry)
    syncListeners()
    return () => {
      shortcuts.delete(entry)
      syncListeners()
    }
  }
  return {
    getSnapshot: () => snapshot,
    // A timeline/inspector hover can mask the viewport's edit mode in the
    // published snapshot. Inspect all layers before accepting a delegated edit.
    hasActiveEdit() {
      if (stack.length) return true
      for (const {
        value: {mode},
      } of contexts) {
        if (
          mode &&
          mode !== 'object' &&
          mode !== 'timeline' &&
          mode !== 'inspector'
        )
          return true
      }
      return false
    },
    subscribe,
    setContext,
    begin,
    activePanel,
    registerOperator,
    invoke,
    registerShortcuts,
    dispatch,
  }
}

// Workbench supports one active scene session. Every registration has a disposer.
const manager = createInteractionManager()
export const {
  getSnapshot: getInteractionSnapshot,
  hasActiveEdit,
  setContext: setInteractionContext,
  begin: beginInteraction,
  activePanel,
  registerOperator,
  invoke: invokeOperator,
  registerShortcuts,
} = manager
export function useInteractionSnapshot() {
  return useSyncExternalStore(
    manager.subscribe,
    manager.getSnapshot,
    manager.getSnapshot,
  )
}
export {guardedMenu} from './guardedMenu'
