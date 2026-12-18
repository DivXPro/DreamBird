// A local executor may be synchronous (Studio/Saaz) or asynchronous (scene
// authority). Only SharedEdit[] ever crosses a transport boundary.
export type LocalIntent<Edit> =
  | {kind: 'edit'; edits: Edit}
  | {kind: 'undo' | 'redo'}

export function createLocalCommandBus<Edit, Base, Result>(
  execute: (intent: LocalIntent<Edit>, base: Base) => Result,
  currentBase: () => Base,
  busy: (intent: LocalIntent<Edit>) => Result,
  locked: () => boolean = () => false,
) {
  // A synchronous observer (including a persistence adapter) must not open
  // a second commit while the first is still publishing state and history.
  // Asynchronous saves and pending drafts use the executor's longer lock.
  let executing = false
  function dispatch(intent: LocalIntent<Edit>, base: Base) {
    if (executing || locked()) return busy(intent)
    executing = true
    try {
      return execute(intent, base)
    } finally {
      executing = false
    }
  }

  return {
    submit(edits: Edit, base: Base) {
      return dispatch({kind: 'edit', edits}, base)
    },
    undo: () => dispatch({kind: 'undo'}, currentBase()),
    redo: () => dispatch({kind: 'redo'}, currentBase()),
  }
}
