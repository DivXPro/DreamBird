export function slotHash(slotId: string) {
  let hash = 2166136261
  for (let index = 0; index < slotId.length; index++) {
    hash ^= slotId.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

export function slotKey(slotId: string, meshName: string): string {
  const name = meshName.replace(/[^a-zA-Z0-9_-]/g, '_') || 'mesh'
  return `${name}_${slotHash(slotId)}`
}
