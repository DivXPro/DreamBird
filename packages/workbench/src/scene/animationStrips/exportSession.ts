import type {ISequence, ISheetObject} from '@dreamerbird/core'
import type {AnimationClip} from 'three'
import {AgentApiError} from '../agent/errors'
import type {RootMotionDiagnostic} from '../rootMotion/inspection'
import type {AnimationTrackState} from './model'

export type AnimationStripSnapshot = {
  characterPathClips?: string
  state: AnimationTrackState
  clips: ReadonlyMap<string, AnimationClip>
  supportStartMs?: number
  validatePaths?: (fromMs: number) => void
  warnings?: RootMotionDiagnostic[]
}

type Prepare = (
  startMs: number,
  endMs: number,
  signal: AbortSignal,
) => Promise<AnimationStripSnapshot>

type AnimationObject = Pick<ISheetObject, 'sheet'>
const sources = new WeakMap<ISequence, Map<AnimationObject, Prepare>>()
const active = new WeakMap<
  ISequence,
  ReadonlyMap<AnimationObject, AnimationStripSnapshot>
>()

export function registerAnimationStripExport(
  object: AnimationObject,
  prepare: Prepare,
): () => void {
  const sequence = object.sheet.sequence
  const entries = sources.get(sequence) ?? new Map<AnimationObject, Prepare>()
  sources.set(sequence, entries)
  entries.set(object, prepare)
  return () => {
    if (entries.get(object) === prepare) entries.delete(object)
  }
}

export function getAnimationStripSnapshot(
  object: AnimationObject,
): AnimationStripSnapshot | undefined {
  return active.get(object.sheet.sequence)?.get(object)
}

export async function prepareAnimationStripExport(
  sequence: ISequence,
  startMs: number,
  endMs: number,
  signal: AbortSignal,
  onWarnings?: (warnings: RootMotionDiagnostic[]) => void,
): Promise<() => () => void> {
  const entries = [...(sources.get(sequence) ?? [])]
  // Shared library loads can outlive a cancelled job. Do not block cancellation
  // on them or publish a snapshot when a late load finally resolves.
  const cancelled = () => new AgentApiError('JOB_CANCELLED', '预演导出已取消')
  if (signal.aborted) throw cancelled()
  let onAbort: () => void
  const abort = new Promise<never>((_, reject) => {
    onAbort = () => reject(cancelled())
    signal.addEventListener('abort', onAbort, {once: true})
  })
  const pending = Promise.all(
    entries.map(
      async ([object, prepare]) =>
        [object, await prepare(startMs, endMs, signal)] as const,
    ),
  )
  const snapshots = new Map(
    await Promise.race([pending, abort]).finally(() =>
      signal.removeEventListener('abort', onAbort),
    ),
  )
  if (signal.aborted) throw cancelled()

  // A moving support is picked by raycast only at touchdown. Check candidate
  // placements back to the earliest possible surface lock across all actors.
  let supportStart = startMs
  const warnings: RootMotionDiagnostic[] = []
  for (const snapshot of snapshots.values()) {
    supportStart = Math.min(supportStart, snapshot.supportStartMs ?? startMs)
    if (snapshot.warnings) warnings.push(...snapshot.warnings)
  }
  for (const snapshot of snapshots.values())
    snapshot.validatePaths?.(supportStart)
  if (warnings.length) {
    onWarnings?.(warnings)
    console.warn('[exports.rootMotion]', warnings)
  }
  return () => {
    active.set(sequence, snapshots)
    return () => {
      if (active.get(sequence) === snapshots) active.delete(sequence)
    }
  }
}
