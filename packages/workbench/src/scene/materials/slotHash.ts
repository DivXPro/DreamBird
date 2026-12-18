export function slotHash(slotId: string) {
  let hash = 2166136261
  for (let index = 0; index < slotId.length; index++) {
    hash ^= slotId.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}
