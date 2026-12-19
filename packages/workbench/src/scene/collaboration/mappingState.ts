import type {Library} from '../assetLibrary/library'
// The project source owns this reference. No per-session or global mapping
// can leak between independent libraries or survive source detachment.
const projects = new WeakMap<Library, unknown>()
export function setMappingProject(library: Library, state: unknown) {
  if (state === undefined) projects.delete(library)
  else projects.set(library, state)
}
export function mappingProject(library: Library) {
  return projects.get(library)
}
