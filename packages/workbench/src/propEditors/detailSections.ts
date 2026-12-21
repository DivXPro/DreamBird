import {useSyncExternalStore, type ComponentType} from 'react'

// Object-specific editors in the inspector live in a separate React root
// from the scene. Keep the registration tied to the actual object instance.
type Section = {
  title: () => string
  Editor: ComponentType
  layout?: 'grouped' | 'sections'
  canCopy?: () => boolean
  canPaste?: () => boolean
  canPasteShared?: () => boolean
}
const sections = new WeakMap<object, Section>()
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function getDetailSection(object: object) {
  return sections.get(object)
}
export function useDetailSection(object: object) {
  return useSyncExternalStore(subscribe, () => sections.get(object))
}
export function registerDetailSection(object: object, section: Section) {
  sections.set(object, section)
  listeners.forEach((fn) => fn())
  return () => {
    if (sections.get(object) !== section) return
    sections.delete(object)
    listeners.forEach((fn) => fn())
  }
}
