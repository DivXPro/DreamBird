// Exercise an external host against the actual tarballs, outside the workspace.
// No source aliases, workspace symlinks, registry versions of local dependencies or publishing.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {publishablePackages} from './publishablePackages.mjs'

const repo = fileURLToPath(new URL('..', import.meta.url))
const read = (path) => readFileSync(path, 'utf8')
const json = (path) => JSON.parse(read(path))
const workspace = (name) => join(repo, 'packages', name.split('/')[1])
const version = json(join(repo, 'packages/workbench/package.json')).version
for (const name of publishablePackages) {
  const manifest = json(join(workspace(name), 'package.json'))
  assert.equal(manifest.name, name)
  assert.equal(manifest.version, version, name)
  assert(!manifest.private, name)
}

const dir = mkdtempSync(join(tmpdir(), 'theatre-modeling-'))
const run = (args, cwd = dir) =>
  execFileSync('pnpm', args, {
    cwd,
    stdio: ['ignore', args.includes('pack') ? 'ignore' : 'inherit', 'inherit'],
  })
try {
  const dependencies = {}
  const overrides = {}
  for (const local of ['dataverse', 'core', 'react', 'r3f', 'workbench']) {
    const name = '@dreamerbird/' + local
    assert(publishablePackages.includes(name), name)
    run(
      [
        '--config.ignore-scripts=true',
        'pack',
        '--out',
        join(dir, local + '.tgz'),
      ],
      workspace(name),
    )
    overrides[name] = dependencies[name] = 'file:./' + local + '.tgz'
  }
  for (const pkg of [
    'react',
    'react-dom',
    '@types/react',
    '@types/react-dom',
    '@react-three/fiber',
    'three',
    'typescript',
    'vite',
  ]) {
    dependencies[pkg] = json(
      join(repo, 'examples/playground/node_modules', pkg, 'package.json'),
    ).version
  }
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({private: true, dependencies, pnpm: {overrides}}),
  )
  run([
    'install',
    '--prefer-offline',
    '--ignore-scripts',
    '--reporter=append-only',
  ])
  for (const name of Object.keys(overrides)) {
    const installed = json(join(dir, 'node_modules', name, 'package.json'))
    assert.equal(installed.version, version, name)
    for (const [dep, resolved] of Object.entries({
      ...installed.dependencies,
      ...installed.peerDependencies,
    })) {
      if (publishablePackages.includes(dep))
        assert.equal(resolved, version, dep)
    }
  }
  const workbench = join(dir, 'node_modules/@dreamerbird/workbench')
  const manifest = json(join(workbench, 'package.json'))
  assert.equal(manifest.license, 'Apache-2.0')
  assert.equal(manifest.version, version)
  for (const entry of Object.values(manifest.exports)) {
    for (const file of typeof entry === 'string'
      ? [entry]
      : Object.values(entry)) {
      assert(existsSync(join(workbench, file.replace(/\*$/, ''))), file)
    }
  }
  // Both the bundled panels and the compiled scene must reference the same
  // module. A second embedded copy would dispatch keyboard events twice.
  const dist = join(workbench, 'dist')
  for (const file of ['interaction.js', 'interaction.d.ts','localCommandBus.js','localCommandBus.d.ts'])
    assert(existsSync(join(dist, file)), file)
  assert.match(read(join(dist, 'runtime.js')), /['"]\.\/interaction\.js['"]/)
  assert.match(
    read(join(dist, 'scene/interaction.js')),
    /['"]\.\.\/interaction(\.js)?['"]/,
  )
  const modeling = join(workbench, 'dist/scene/modeling')
  assert(!readdirSync(modeling).some((file) => file.includes('.test.')))
  for (const file of ['modeling.worker.js', 'runtime.d.ts', 'kernel.js'])
    assert(existsSync(join(modeling, file)), file)
  for (const file of [
    'LICENSE',
    'LICENSE.fullbody-pose-maker',
    'LICENSE.modeling-mpl',
    'LICENSE.modeling-glam',
    'LICENSE.modeling-json',
    'LICENSE.scene-apache',
    'NOTICE.scene.md',
  ]) {
    assert.equal(
      read(join(workbench, file)),
      read(join(workspace(manifest.name), file)),
      file,
    )
  }
  const notice = read(join(workbench, 'NOTICE.scene.md'))
  const lock = read(join(repo, 'packages/modeling/Cargo.lock'))
  // Cargo omits "source" for path dependencies, including vendored crates.
  const missingNotices = []
  for (const [, name, release] of lock.matchAll(
    /\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"/g,
  )) {
    if (name === 'modeling-core' || name === 'modeling-wasm') continue
    const dependency = name + ' ' + release
    if (!notice.includes(dependency)) missingNotices.push(dependency)
  }
  const wasm = readFileSync(join(modeling, 'kernel.wasm'))
  assert(
    wasm.equals(
      readFileSync(
        join(workspace(manifest.name), 'src/scene/modeling/kernel.wasm'),
      ),
    ),
  )
  const {instance} = await WebAssembly.instantiate(wasm)
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import {readFileSync} from 'node:fs'
    import {RuntimeRegistry, runtimeEdit, listRuntime, sampleRuntime, scanAssetHealth, matchSkeletons, createSharedAuthority, createHeadlessSession, sharedCapabilities, configureSharedModeling, packGeometry, unpackGeometry, geometryId, geometryIds}
      from '@dreamerbird/workbench/collaboration'
    const wasm = readFileSync(new URL(import.meta.resolve('@dreamerbird/workbench/collaboration/kernel.wasm')))
    configureSharedModeling((await WebAssembly.instantiate(wasm)).instance)
    const chunks = new Map()
    const document = JSON.stringify({base:{kind:'mesh',data:[Array.from({length:1024},(_,i)=>i),[],[]]},modifiers:[]})
    const packed = packGeometry({modelingDocument:document}, (id,bytes) => {
      if (geometryId(bytes)!==id) throw Error('Invalid geometry digest')
      chunks.set(id,bytes)
    })
    if (!geometryIds(packed).length || unpackGeometry(packed,id=>chunks.get(id)).modelingDocument!==document)
      throw Error('Invalid geometry round trip')
    const actor = {scene:'test', type:'human', id:'user', session:'node'}
    const state = {sheetsById:{Scene:{staticOverrides:{byObject:{Placements:{list:'[]'}}}}}}
    state.sheetsById.Scene.sequence = {type:'PositionalSequence',length:2,subUnitsPerUnit:30,tracksByObject:{}}
    const runtime = new RuntimeRegistry()
    const access = {reads:['transform'],writes:['transform']}
    runtime.register({...access,id:'demo',version:'1.0.0',mode:'deterministic',property:'position.x',inputs:{}},['base','time','+'],access)
    const host = createSharedAuthority({scene:'test',state,now:Date.now,ttl:5000,domainContext:{runtime}})
    const client = createHeadlessSession({transport:{async send(request){return host.handle(actor,request)}}})
    await client.join()
    if (client.view().snapshot?.revision !== 0 || sharedCapabilities.position !== 'parallel')
      throw Error('Invalid collaboration entry')
    const create = {uid:'external',source:'target = mesh(name="External")'}
    const plan = await client.preflight([create], 0)
    if (!plan.ok || !plan.scope.exclusive || host.record().reservedFence !== 0)
      throw Error('Unexpected external preflight')
    const created = await client.pipe({...create, base:0})
    const moved = await client.pipe({uid:'external',source:'target | position(1,2,3)',base:1})
    if (!created.ok || !moved.ok || moved.receipt.revision !== 2 ||
        client.targets()[0]?.position.join(',') !== '1,2,3')
      throw Error('External Pipe transaction failed')
    const undone = await client.undo()
    if (!undone.ok || undone.receipt.linkedRevision !== 2 || host.record().audit.length !== 3)
      throw Error('External personal history failed')
    const edit = runtimeEdit('demo01',{action:'run',target:'external',extension:'demo',version:'1.0.0',start:0,end:1,seed:2,fps:10,inputs:{}})
    const result = await client.pipe({...edit,base:3})
    const snapshot = host.record().state
    const [record] = listRuntime(snapshot,{runtime})
    if (!result.ok || !record || record.missing || sampleRuntime(record,0.5)!==0.5 ||
        scanAssetHealth(snapshot).length || typeof matchSkeletons!=='function')
      throw Error('External runtime or asset SDK failed: '+JSON.stringify(result))
    await client.close()
  `,
    ],
    {cwd: dir, timeout: 15000},
  )
  const abi = instance.exports.abi_version()
  assert.equal(
    abi,
    Number(
      read(join(modeling, 'kernel.js')).match(/modelingProtocol = (\d+)/)?.[1],
    ),
  )
  console.log({
    version,
    abi,
    sha256: createHash('sha256').update(wasm).digest('hex'),
  })
  copyFileSync(join(repo, 'scripts/modeling-consumer.ts'), join(dir, 'main.ts'))
  writeFileSync(
    join(dir, 'index.html'),
    '<style>html,body,#root{margin:0;width:100%;height:100%}</style><div id="root"></div><script type="module" src="/main.ts"></script>',
  )
  run([
    'exec',
    'tsc',
    '--noEmit',
    '--strict',
    '--skipLibCheck',
    '--module',
    'ESNext',
    '--target',
    'ES2022',
    '--moduleResolution',
    'bundler',
    'main.ts',
  ])
  run(['exec', 'vite', 'build', '--minify', 'false', '--logLevel', 'warn'])
  await browserCheck(dir, version, abi)
  assert.equal(
    missingNotices.length,
    0,
    'Review license and source notices for ' + missingNotices.join(', '),
  )
  // Retain exactly the tarballs and lockfile tested above, never a repack.
  const output = process.env.DREAMBIRD_VERIFIED_PACKAGES
  if (output) {
    mkdirSync(output)
    const hashes = {}
    for (const file of [
      'package.json',
      'pnpm-lock.yaml',
      ...readdirSync(dir)
        .filter((name) => name.endsWith('.tgz'))
        .sort(),
    ]) {
      const source = join(dir, file)
      hashes[file] = createHash('sha256')
        .update(readFileSync(source))
        .digest('hex')
      copyFileSync(source, join(output, file))
    }
    writeFileSync(
      join(output, 'verification.json'),
      JSON.stringify(
        {
          version,
          abi,
          commit: execFileSync('git', ['rev-parse', 'HEAD'], {
            cwd: repo,
            encoding: 'utf8',
          }).trim(),
          hashes,
        },
        null,
        2,
      ) + '\n',
    )
  }
} finally {
  rmSync(dir, {recursive: true, force: true})
}

async function browserCheck(dir, version, abi) {
  const {preview} = await import('vite')
  const {chromium} = await import('@playwright/test')
  const server = await preview({
    root: dir,
    configFile: false,
    preview: {host: '127.0.0.1', port: 0},
  })
  let browser
  try {
    const url = 'http://127.0.0.1:' + server.httpServer.address().port
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
      args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
    })
    const page = await browser.newPage({viewport: {width: 1280, height: 820}})
    const errors = []
    const workers = []
    let failed = false
    let loads = 0
    page.on('worker', (worker) => workers.push(worker.url()))
    page.on('pageerror', (error) => {
      console.error(error)
      errors.push(error.message)
    })
    await page.context().route('**/*', (route) => {
      const request = route.request().url()
      if (!request.startsWith(url + '/')) return route.abort()
      if (request.endsWith('.wasm')) {
        loads++
        if (failed) return route.fulfill({status: 503, body: 'unavailable'})
      }
      return route.continue()
    })
    async function probe(mode) {
      failed = mode === 'failed'
      await page.goto(url + '/?' + mode, {timeout: 90000})
      await page.waitForFunction(() => !!window.probe)
      const result = await page.evaluate(() =>
        Promise.race([
          window.probe,
          new Promise((_, reject) =>
            setTimeout(
              () => reject(Error('Timed out waiting for host')),
              60000,
            ),
          ),
        ]),
      )
      console.log(mode, result)
      assert.equal(result.workbench, version)
      assert.equal(result.version, abi)
      return result
    }
    assert.equal((await probe('legacy')).readOnlyReason, 'MODELING_DISABLED')
    assert.equal(loads, 0)
    const initial = await probe('create')
    assert.equal(initial.stats.triangles, 12)
    assert.equal(initial.assetKind, 'model')
    assert(
      workers.some((url) => url.includes('modeling.worker')),
      JSON.stringify(workers),
    )
    assert(loads > 0)
    const off = await probe('off')
    assert.equal(off.inputHash, initial.inputHash)
    assert.equal(off.edit, 'CAPABILITY_UNAVAILABLE')
    assert.equal(off.height, 3)
    const beforeFailure = loads
    const broken = await probe('failed')
    assert(loads > beforeFailure)
    assert.equal(broken.code, 'INVALID_STATE')
    assert.equal(broken.retained, true)
    assert.equal(broken.assetKind, 'model')
    const restored = await probe('restore')
    assert.equal(restored.inputHash, initial.inputHash)
    assert.equal(restored.edit, 'edited')
    assert.equal(restored.height, 5)
    console.log('Worker and WebAssembly requests', workers.length, loads)
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    server.httpServer.close()
  }
}
