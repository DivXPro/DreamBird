export type RootMotionSettings = {
  mode: 'auto' | 'inPlace' | 'apply' | 'original'
  rootBone?: string
  horizontal?: 'auto' | 'linear' | 'smooth' | 'lock' | 'preserve'
  vertical?: 'preserve' | 'extract' | 'lock'
  rotation?: 'auto' | 'extract' | 'preserve'
  synchronization?: 'manual' | 'speed' | 'distance'
}

export const defaultRootMotion: RootMotionSettings = {mode: 'auto'}
export const rootMotionOptions: Record<
  Exclude<keyof RootMotionSettings, 'rootBone'>,
  readonly string[]
> = {
  mode: ['auto', 'inPlace', 'apply', 'original'],
  horizontal: ['auto', 'linear', 'smooth', 'lock', 'preserve'],
  vertical: ['preserve', 'extract', 'lock'],
  rotation: ['auto', 'extract', 'preserve'],
  synchronization: ['manual', 'speed', 'distance'],
}

export function isRootMotionSettings(
  value: unknown,
): value is RootMotionSettings {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !Object.prototype.hasOwnProperty.call(value, 'mode')
  )
    return false
  return Object.entries(value).every(([key, v]) => {
    if (typeof v !== 'string') return false
    if (key === 'rootBone') return v.trim().length > 0 && v.length <= 512
    return (
      Object.prototype.hasOwnProperty.call(rootMotionOptions, key) &&
      rootMotionOptions[key as keyof typeof rootMotionOptions].includes(v)
    )
  })
}
