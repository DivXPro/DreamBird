import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {initState} from '@dreamerbird/core'

test('the Workbench root is inert and exposes a single workspace API', async () => {
  const studio = await import('@dreamerbird/workbench')
  expect(getWorkbench()).toBeUndefined()
  expect(initState.called).toBe(false)
  const metadata = require('../../package.json')
  expect(studio.WORKBENCH_VERSION).toBe(metadata.version)
  expect(Object.keys(metadata.exports)).not.toContain('./scene')
  expect(Object.keys(metadata.exports)).not.toContain('./runtime')
  for (const entry of [
    'createWorkbench',
    'useWorkbench',
    'WorkbenchViewport',
    'mountWorkbench',
    'resetWorkbench',
    'disposeWorkbench',
  ]) {
    expect(studio).toHaveProperty(entry, expect.any(Function))
  }
  expect(
    Object.keys(studio).filter((key) =>
      /CameraStudio|CameraScene|CAMERA_STUDIO/.test(key),
    ),
  ).toEqual([])
})

test('catalog and sync entry points can load without starting Workbench', async () => {
  const {seedAssetsManifest} = await import(
    '@dreamerbird/workbench/asset-manifest'
  )
  const {loadSceneSyncState} = await import('@dreamerbird/workbench/scene-sync')
  expect(seedAssetsManifest.models.length).toBeGreaterThan(0)
  expect(typeof loadSceneSyncState).toBe('function')
  expect(getWorkbench()).toBeUndefined()
})
