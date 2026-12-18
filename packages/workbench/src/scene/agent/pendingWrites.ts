import type {IProject} from '@dreamerbird/core'

// Asset mutations can outlive the command that returned their job ID. Track
// completion even when the UI has already reported cancellation.
const pending = new WeakMap<IProject, Set<Promise<unknown>>>()

export function trackLegacyWrite(project: IProject, done: Promise<unknown>) {
  const writes = pending.get(project) ?? new Set<Promise<unknown>>()
  pending.set(project, writes)
  writes.add(done)
  const remove = () => writes.delete(done)
  void done.then(remove, remove)
}

export async function settleLegacyWrites(project: IProject) {
  const writes = pending.get(project)
  while (writes?.size) await Promise.allSettled([...writes])
}
