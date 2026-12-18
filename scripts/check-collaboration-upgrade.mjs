import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const candidate = fileURLToPath(new URL('..', import.meta.url))
assert(process.argv[2], 'Pass the path to a built ABI 24 checkout')
const baseline = resolve(process.argv[2])
assert.notEqual(baseline, resolve(candidate))
const tmp = mkdtempSync(join(tmpdir(), 'collaboration-upgrade-'))
const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
const run = (cmd, args, cwd) => execFileSync(cmd, args, {cwd, stdio: 'inherit'})
const packages = ['dataverse', 'core', 'react', 'r3f', 'workbench']
try {
  run('node', ['packages/workbench/devEnv/buildAssets.cjs'], baseline)
  const fixture = execFileSync(
    join(baseline, 'node_modules/.bin/tsx'),
    [
      '-e',
      "import {domainFixture} from './packages/workbench/src/scene/collaboration/domainFixture'; console.log(JSON.stringify(domainFixture()))",
    ],
    {cwd: baseline, encoding: 'utf8'},
  )
  writeFileSync(join(tmp, 'fixture.json'), fixture)
  const versions = [baseline, candidate].map(
    (root) => read(join(root, 'packages/workbench/package.json')).version,
  )
  for (const [label, root] of [
    ['old', baseline],
    ['new', candidate],
  ]) {
    const dir = join(tmp, label)
    mkdirSync(dir)
    const dependencies = {},
      overrides = {}
    for (const pkg of packages) {
      const name = '@dreamerbird/' + pkg
      const tar = join(dir, pkg + '.tgz')
      run(
        'pnpm',
        ['--config.ignore-scripts=true', 'pack', '--out', tar],
        join(root, 'packages', pkg),
      )
      overrides[name] = dependencies[name] = 'file:./' + pkg + '.tgz'
    }
    for (const pkg of [
      'react',
      'react-dom',
      '@types/react',
      '@types/react-dom',
      '@react-three/fiber',
      'three',
    ])
      dependencies[pkg] = read(
        join(
          candidate,
          'examples/playground/node_modules',
          pkg,
          'package.json',
        ),
      ).version
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        private: true,
        type: 'module',
        dependencies,
        pnpm: {overrides},
      }),
    )
    run(
      'pnpm',
      [
        'install',
        '--prefer-offline',
        '--ignore-scripts',
        '--reporter=append-only',
      ],
      dir,
    )
    assert.equal(
      read(join(dir, 'node_modules/@dreamerbird/workbench/package.json'))
        .version,
      versions[label === 'old' ? 0 : 1],
    )
    const wasm = readFileSync(
      join(
        dir,
        'node_modules/@dreamerbird/workbench/dist/scene/modeling/kernel.wasm',
      ),
    )
    const {instance} = await WebAssembly.instantiate(wasm)
    assert.equal(instance.exports.abi_version(), label === 'old' ? 24 : 25)
  }
  const consumer = readFileSync(
    new URL('./collaboration-upgrade-consumer.mjs', import.meta.url),
  )
  for (const label of ['old', 'new'])
    writeFileSync(join(tmp, label, 'consumer.mjs'), consumer)
  for (const label of ['old', 'new'])
    run(
      'node',
      [
        'consumer.mjs',
        label,
        join(tmp, 'record.json'),
        join(tmp, 'fixture.json'),
      ],
      join(tmp, label),
    )
  console.log(
    'Collaboration upgrade verified: ABI 24 → 25, old record, edit, undo and archive reopen',
  )
} finally {
  rmSync(tmp, {recursive: true, force: true})
}
