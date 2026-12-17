import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, existsSync, cpSync} from 'node:fs'
import {resolve, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {collect, writeReport} from './report.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const output = resolve(root, 'scene-results')
mkdirSync(output, {recursive: true})
const dir = mkdtempSync(join(output, 'run-'))
const env = {
  ...process.env,
  SCENE_REPORT_DIR: dir,
  PLAYWRIGHT_JSON_OUTPUT_NAME: join(dir, 'playwright.json'),
}
if (!env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH && existsSync('/usr/bin/chromium'))
  env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = '/usr/bin/chromium'
const errors = []
function run(label, args) {
  console.log('Running ' + label)
  const result = spawnSync(
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    args,
    {cwd: root, env, stdio: 'inherit'},
  )
  if (result.status !== 0)
    errors.push(
      label +
        ' failed • ' +
        (result.error?.message ?? result.signal ?? result.status),
    )
}
console.log('Scene report directory ' + dir)
run('T8 report checks', [
  'exec',
  'node',
  '--test',
  'devEnv/sceneRegression/report.test.mjs',
])
run('Blender, animation, mesh, export and archives', [
  'exec',
  'jest',
  '--runInBand',
  '--json',
  '--outputFile=' + join(dir, 'jest.json'),
  '--runTestsByPath',
  ...[
    'animationTools/t2Blender',
    'animationTools/t3Animation',
    'modeling/t4Modeling',
    'animationStrips/model',
    'videoExport/rootMotion',
    'animationTools/t7Compatibility',
  ].map(
    (file) =>
      'packages/workbench/src/scene/' +
      file +
      '.test.' +
      (file.includes('rootMotion') ? 'tsx' : 'ts'),
  ),
])
run('Playground', [
  '--filter',
  'dreambird-playground',
  'exec',
  'playwright',
  'test',
  '-c',
  'devEnv/playwright.scenes.config.ts',
  '--reporter=list,json',
])
const manifest = JSON.parse(
  readFileSync(join(root, 'tests/scenes/pipe/manifest.json'), 'utf8'),
)
const result = collect(dir, manifest.scenes, errors)
const visual = join(root, 'tests/scenes/visual')
if (existsSync(visual))
  cpSync(visual, join(dir, 'references'), {recursive: true})
writeReport(dir, result)
console.log('Report ' + join(dir, 'index.html'))
if (!result.passed) {
  for (const message of result.failures) console.error(message)
  process.exitCode = 1
}
