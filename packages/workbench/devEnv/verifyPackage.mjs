// Check the archive outside the monorepo so aliases, hoisted dependencies
// and unpublished files cannot hide broken imports from the scene entry.
import {execFileSync} from 'node:child_process'
import {mkdtempSync, mkdirSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const temp = mkdtempSync(join(tmpdir(), 'workbench-consumer-'))
try {
  const archive = join(temp, 'workbench.tgz')
  if (!process.argv[2]) {
    execFileSync('pnpm', ['pack', '--out', archive], {cwd: root})
  }
  const pkg = join(temp, 'node_modules/@dreamerbird/workbench')
  mkdirSync(pkg, {recursive: true})
  execFileSync('tar', [
    '-xzf',
    process.argv[2] ?? archive,
    '--strip-components=1',
    '-C',
    pkg,
  ])
  const manifest = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'))
  await build({
    absWorkingDir: temp,
    stdin: {
      contents: "export * from '@dreamerbird/workbench'",
      resolveDir: temp,
    },
    bundle: true,
    write: false,
    format: 'esm',
    external: Object.keys({
      ...manifest.dependencies,
      ...manifest.peerDependencies,
    }),
  })
} finally {
  rmSync(temp, {recursive: true, force: true})
}
