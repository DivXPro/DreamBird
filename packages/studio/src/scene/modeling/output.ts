import {isDependency} from './topology'
import type {Mesh, Scene} from 'three'
import {AgentApiError} from '../agent/errors'
import type {SolidController} from './commands'

type MountedSolid = {controller: SolidController; mesh: Mesh; id: string}
const scenes = new WeakMap<Scene, Map<string, MountedSolid>>()

export function registerSolid(scene: Scene, key: string, solid: MountedSolid) {
  let all = scenes.get(scene)
  if (!all) scenes.set(scene, (all = new Map()))
  all.set(key, solid)
  return () => {
    if (all.get(key) === solid) all.delete(key)
  }
}
export function getSolid(scene: Scene, key: string) {
  return scenes.get(scene)?.get(key)
}

// Pull current values directly after advance. RAF subscriptions can still be
// queued. Finish each animated cutter before resolving its dependants' stamps.
export async function ensureExactGeometry(
  scene: Scene,
  frame: number,
  signal?: AbortSignal,
  onlyKey?: string,
): Promise<void> {
  signal?.throwIfAborted()
  const all = scenes.get(scene)
  const entries = new Map(all)
  const byId = new Map(Array.from(entries, ([key, body]) => [body.id, key]))
  const visiting = new Set<string>(),
    done = new Map<string, string>()
  function invalid(key: string, reason: string) {
    const state = entries.get(key)?.controller.read()
    return new AgentApiError(
      'INVALID_STATE',
      'Exact geometry unavailable for ' +
        key +
        ' at frame ' +
        frame +
        ' (' +
        reason +
        ')',
      {
        details: {
          key,
          frame,
          reason,
          parameters: state?.size,
          nodeId: state?.failedStep,
        },
      },
    )
  }
  async function visit(key: string): Promise<void> {
    if (done.has(key)) return
    if (visiting.has(key)) throw invalid(key, 'cyclic dependency')
    visiting.add(key)
    const body = entries.get(key)
    if (!body || getSolid(scene, key) !== body)
      throw invalid(key, 'placement changed')
    const {controller} = body
    controller.refresh()
    const revision = controller.revision()
    for (const effect of controller.read().shape.effects ?? []) {
      if (isDependency(effect)) {
        const tool = byId.get(effect.source)
        if (tool) await visit(tool)
      }
    }
    signal?.throwIfAborted()
    if (!controller.isExact()) await controller.awaitExact(signal)
    if (!controller.isExact()) throw invalid(key, controller.read().status)
    visiting.delete(key)
    done.set(key, revision)
  }
  if (onlyKey !== undefined) await visit(onlyKey)
  else for (const key of entries.keys()) await visit(key)
  signal?.throwIfAborted()
  for (const [key, revision] of done) {
    const body = entries.get(key)!
    if (
      getSolid(scene, key) !== body ||
      body.controller.revision() !== revision ||
      !body.controller.isExact()
    )
      throw invalid(key, 'superseded')
  }
  if (onlyKey === undefined && entries.size !== (scenes.get(scene)?.size ?? 0))
    throw new AgentApiError(
      'INVALID_STATE',
      'Placements changed during capture',
      {details: {frame}},
    )
}
