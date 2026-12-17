import type {PlaywrightTestConfig} from '@playwright/test'
import path from 'node:path'

// Separate ports and artifacts from the normal Playground test suite.
process.env.DREAMBIRD_TEST_PORT ||= '5379'
process.env.DREAMBIRD_BRIDGE_PORT ||= '24697'
const base: PlaywrightTestConfig = require('./playwright.config').default
const config: PlaywrightTestConfig = {
  ...base,
  testMatch: /\/t[1-7]\.e2e\.ts$/,
  snapshotPathTemplate: '{testDir}/../../../tests/scenes/visual/{arg}{ext}',
  updateSnapshots: 'none',
  outputDir: path.resolve(
    process.env.SCENE_REPORT_DIR ||
      path.resolve(__dirname, '../../../scene-results'),
    'browser',
  ),
  use: {...base.use, video: 'off', trace: 'off', screenshot: 'only-on-failure'},
  reporter: 'list',
}
export default config
