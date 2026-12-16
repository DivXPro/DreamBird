import {useSyncExternalStore} from 'react'

let visible = false
const listeners = new Set<() => void>()
export const motionPathsVisible = () => visible
export function setMotionPathsVisible(next: boolean) {
  if (visible === next) return
  visible = next
  listeners.forEach((listener) => listener())
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function useMotionPathsVisible() {
  return useSyncExternalStore(subscribe, motionPathsVisible)
}
