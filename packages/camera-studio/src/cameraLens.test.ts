import {PerspectiveCamera} from 'three'
import {
  lensFieldOfView,
  parseStoryboardFocalLength,
  registerCameraLens,
  updateCameraLens,
} from './cameraLens'

describe('camera lens', () => {
  const lens = {
    sensorFit: 'HORIZONTAL' as const,
    focalLength: 50,
    sensorWidth: 36,
    sensorHeight: 24,
    fov: 50,
  }

  it('matches Blender sensor fit for landscape and portrait outputs', () => {
    expect(lensFieldOfView(lens, 16 / 9)).toBeCloseTo(22.895, 2)
    expect(
      lensFieldOfView({...lens, sensorFit: 'VERTICAL'}, 16 / 9),
    ).toBeCloseTo(26.991, 2)
    expect(lensFieldOfView({...lens, sensorFit: 'AUTO'}, 9 / 16)).toBeCloseTo(
      39.598,
      2,
    )
    expect(lensFieldOfView({...lens, sensorFit: 'FOV'}, 9 / 16)).toBe(50)
  })

  it('updates the projection with the current lens and aspect', () => {
    const camera = new PerspectiveCamera(50, 16 / 9)
    let focalLength = 50
    const unregister = registerCameraLens(camera, () => ({
      ...lens,
      focalLength,
    }))
    updateCameraLens(camera)
    expect(camera.fov).toBeCloseTo(22.895, 2)
    focalLength = 35
    camera.aspect = 1
    updateCameraLens(camera)
    expect(camera.fov).toBeCloseTo(54.432, 2)
    unregister()
  })

  it('accepts DreamLoom focal length labels', () => {
    for (const value of [14, 18, 24, 35, 50, 85, 135]) {
      expect(parseStoryboardFocalLength(`${value}mm`)).toBe(value)
    }
    expect(parseStoryboardFocalLength('35 mm')).toBe(35)
    expect(parseStoryboardFocalLength('wide angle')).toBeNull()
  })
})
