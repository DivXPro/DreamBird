export const footPlacementOptions = {
  mode: ['off', 'ground', 'lock'],
  surface: ['plane', 'scene'],
  lockSpace: ['world', 'surface'],
} as const

export type FootPlacementSettings = {
  mode: (typeof footPlacementOptions.mode)[number]
  surface?: (typeof footPlacementOptions.surface)[number]
  lockSpace?: (typeof footPlacementOptions.lockSpace)[number]
  groundHeight?: number
  strength?: number
  maxPelvisOffset?: number
  blendMs?: number
}

export const defaultFootPlacement: Required<FootPlacementSettings> = {
  mode: 'off',
  surface: 'plane',
  lockSpace: 'world',
  groundHeight: 0,
  strength: 1,
  maxPelvisOffset: 0.15,
  blendMs: 60,
}

export const footPlacementRanges = {
  groundHeight: {minimum: -10000, maximum: 10000},
  strength: {minimum: 0, maximum: 1},
  maxPelvisOffset: {minimum: 0, maximum: 1},
  blendMs: {minimum: 0, maximum: 500},
}

export type RootMotionSettings = {
  mode: 'auto' | 'inPlace' | 'apply' | 'original'
  rootBone?: string
  horizontal?: 'auto' | 'linear' | 'smooth' | 'lock' | 'preserve'
  vertical?: 'preserve' | 'extract' | 'lock'
  rotation?: 'auto' | 'extract' | 'preserve'
  synchronization?: 'manual' | 'speed' | 'distance'
  footPlacement?: FootPlacementSettings
}

export const defaultRootMotion: RootMotionSettings = {mode: 'auto'}
export const rootMotionOptions: Record<
  Exclude<keyof RootMotionSettings, 'rootBone' | 'footPlacement'>,
  readonly string[]
> = {
  mode: ['auto', 'inPlace', 'apply', 'original'],
  horizontal: ['auto', 'linear', 'smooth', 'lock', 'preserve'],
  vertical: ['preserve', 'extract', 'lock'],
  rotation: ['auto', 'extract', 'preserve'],
  synchronization: ['manual', 'speed', 'distance'],
}

function hasMode(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.prototype.propertyIsEnumerable.call(value, 'mode')
  )
}

function isFootPlacementSettings(
  value: unknown,
): value is FootPlacementSettings {
  if (!hasMode(value)) return false
  return Object.entries(value).every(([key, v]) => {
    if (key === 'mode' || key === 'surface' || key === 'lockSpace') {
      return footPlacementOptions[key].some((option) => option === v)
    }
    if (!Object.prototype.hasOwnProperty.call(footPlacementRanges, key))
      return false
    const {minimum, maximum} =
      footPlacementRanges[key as keyof typeof footPlacementRanges]
    return typeof v === 'number' && v >= minimum && v <= maximum
  })
}

export function isRootMotionSettings(
  value: unknown,
): value is RootMotionSettings {
  if (!hasMode(value)) return false
  return Object.entries(value).every(([key, v]) => {
    if (key === 'footPlacement') {
      return (
        isFootPlacementSettings(v) &&
        (value.mode !== 'original' || v.mode === 'off')
      )
    }
    if (typeof v !== 'string') return false
    if (key === 'rootBone') return v.trim().length > 0 && v.length <= 512
    return (
      Object.prototype.hasOwnProperty.call(rootMotionOptions, key) &&
      rootMotionOptions[key as keyof typeof rootMotionOptions].includes(v)
    )
  })
}
