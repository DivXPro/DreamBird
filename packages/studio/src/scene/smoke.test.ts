import getStudio from '@dreamerbird/studio/getStudio'
import {initState} from '@dreamerbird/core'

test('the Studio root is inert and exposes a single workspace API', async () => {
  const studio = await import('@dreamerbird/studio')
  expect(getStudio()).toBeUndefined()
  expect(initState.called).toBe(false)
  const metadata = require('../../package.json')
  expect(studio.STUDIO_VERSION).toBe(metadata.version)
  expect(Object.keys(metadata.exports)).not.toContain('./scene')
  expect(Object.keys(metadata.exports)).not.toContain('./runtime')
  for (const entry of [
    'createStudio',
    'useStudio',
    'StudioViewport',
    'mountStudio',
    'resetStudio',
    'disposeStudio',
  ]) {
    expect(studio).toHaveProperty(entry, expect.any(Function))
  }
  expect(
    Object.keys(studio).filter((key) =>
      /CameraStudio|CameraScene|CAMERA_STUDIO/.test(key),
    ),
  ).toEqual([])
})

test('catalog and sync entry points can load without starting Studio', async () => {
  const {seedAssetsManifest} = await import(
    '@dreamerbird/studio/asset-manifest'
  )
  const {loadSceneSyncState} = await import('@dreamerbird/studio/scene-sync')
  expect(seedAssetsManifest.models.length).toBeGreaterThan(0)
  expect(typeof loadSceneSyncState).toBe('function')
  expect(getStudio()).toBeUndefined()
})
