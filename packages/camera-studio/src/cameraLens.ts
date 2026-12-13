import type {PerspectiveCamera} from 'three'

export type SensorFit = 'FOV' | 'AUTO' | 'HORIZONTAL' | 'VERTICAL'

export type CameraLens = {
  sensorFit: SensorFit
  focalLength: number
  sensorWidth: number
  sensorHeight: number
  fov: number
}

export function parseStoryboardFocalLength(value: string): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*mm\s*$/i.exec(value)
  if (!match) return null
  const focalLength = Number(match[1])
  return Number.isFinite(focalLength) && focalLength >= 1 ? focalLength : null
}

export function lensFieldOfView(lens: CameraLens, aspect: number): number {
  if (lens.sensorFit === 'FOV') return lens.fov
  const focal = Math.max(1, lens.focalLength)
  const size = Math.max(
    1,
    lens.sensorFit === 'VERTICAL' ? lens.sensorHeight : lens.sensorWidth,
  )
  const vertical =
    lens.sensorFit === 'VERTICAL' || (lens.sensorFit === 'AUTO' && aspect < 1)
  return (
    (2 * Math.atan(size / (2 * focal * (vertical ? 1 : aspect))) * 180) /
    Math.PI
  )
}

const lenses = new WeakMap<PerspectiveCamera, () => CameraLens | undefined>()

export function registerCameraLens(
  camera: PerspectiveCamera,
  read: () => CameraLens | undefined,
): () => void {
  lenses.set(camera, read)
  return () => lenses.delete(camera)
}

export function updateCameraLens(camera: PerspectiveCamera): void {
  const read = lenses.get(camera)
  if (!read) return
  const lens = read()
  if (!lens) return
  camera.fov = lensFieldOfView(lens, camera.aspect)
  camera.updateProjectionMatrix()
}
