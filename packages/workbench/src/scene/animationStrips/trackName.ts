export const trackNameLimit = 120

export function validTrackName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.trim() === name &&
    name.length <= trackNameLimit &&
    !/[\x00-\x1f\x7f]/.test(name)
  )
}
