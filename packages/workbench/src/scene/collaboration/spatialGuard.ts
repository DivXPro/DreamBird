export type SpatialGuard = {
  readonly revision?: string
  readonly verify?: () => boolean
  readonly live: boolean
}
export function spatialCurrent(guard?: SpatialGuard, authority?: () => string) {
  try {
    if (guard?.live && guard.verify?.() !== true) return false
    if (
      guard?.revision !== undefined &&
      (typeof guard.revision !== 'string' ||
        !guard.revision.trim() ||
        guard.revision.length > 256)
    )
      return false
    if (authority) {
      return guard?.revision !== undefined && guard.revision === authority()
    }
    return true
  } catch {
    return false
  }
}
export const expiredSpatial = {
  ok: false,
  code: 'CONFLICT',
  message: '空间资源、动画姿势或采样时间已变化，请重新计算',
} as const
