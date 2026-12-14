// Importing the scene must leave Core initialization to the host until boot.
const register = jest.fn()
jest.doMock('@dreamerbird/studio', () => {
  register()
  return {__esModule: true}
})

test('the public scene entry defers registration and shares one implementation', async () => {
  const scene = await import('@dreamerbird/studio/scene')
  expect(register).not.toHaveBeenCalled()
  expect(scene.CAMERA_STUDIO_VERSION).toBe(
    require('../../package.json').version,
  )
  expect(scene.useStudio).toBe(scene.useCameraStudio)
  expect(scene.StudioViewport).toBe(scene.CameraScene)
  expect(scene.mountStudio).toBe(scene.mountCameraStudioDesktop)
  expect(scene.createStudio).toBe(scene.initCameraStudio)
  expect(scene.resetStudio).toBe(scene.resetCameraStudio)
  expect(scene.disposeStudio).toBe(scene.disposeCameraStudio)
})

test('catalog and sync entry points can load without starting Studio', async () => {
  const {seedAssetsManifest} = await import(
    '@dreamerbird/studio/asset-manifest'
  )
  const {loadSceneSyncState} = await import('@dreamerbird/studio/scene-sync')
  expect(seedAssetsManifest.models.length).toBeGreaterThan(0)
  expect(typeof loadSceneSyncState).toBe('function')
  expect(register).not.toHaveBeenCalled()
})
