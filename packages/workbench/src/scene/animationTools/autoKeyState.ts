let enabled = false
const listeners = new Set<() => void>()
export function getAutoKey() {
  return enabled
}
export function subscribeAutoKey(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function setAutoKey(value: boolean) {
  if (enabled === value) return
  enabled = value
  listeners.forEach((listener) => listener())
}
