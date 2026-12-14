import type {Scene} from 'three'

// Export must never silently capture a preview, placeholder or stale mesh.
const checks = new WeakMap<Scene, Set<() => boolean>>()
export function registerSolid(scene: Scene, isExact: () => boolean) {
  let set = checks.get(scene)
  if (!set) checks.set(scene, (set = new Set()))
  set.add(isExact)
  return () => {
    set.delete(isExact)
  }
}
export function hasIncompleteSolid(scene: Scene) {
  for (const ready of checks.get(scene) ?? []) if (!ready()) return true
  return false
}
