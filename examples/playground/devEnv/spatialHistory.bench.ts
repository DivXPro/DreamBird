import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {exampleScene} from '../src/editScene'

async function main() {
  const {
    createLocalEditBus,
    configureSharedModeling,
    exportProjectArchive,
    importProjectArchive,
    importCommand,
    bindEdit,
  } = await import('@dreamerbird/workbench/collaboration')
  configureSharedModeling(
    new WebAssembly.Instance(
      new WebAssembly.Module(
        readFileSync('packages/workbench/src/scene/modeling/kernel.wasm'),
      ),
    ),
  )
  const options = {actorId: 'writer', scene: 'bench', state: exampleScene()}
  const bus = createLocalEditBus(options)
  const bytes = new Uint8Array(4 * 1024 * 1024)
  let seed = 147
  for (let i = 0; i < bytes.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    bytes[i] = 65 + ((seed >>> 24) % 26)
  }
  bytes.set(
    new TextEncoder().encode(
      'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n#',
    ),
  )
  const started = performance.now()
  const imported = await bus.submit(
    [bindEdit('box-a', importCommand('op1', 'obj', bytes))],
    0,
  )
  assert.ok(imported.ok)
  const importMs = performance.now() - started
  const saved = bus.record()
  const history = JSON.stringify(saved.histories)
  assert.doesNotMatch(history, /raw:|upload/)
  const archive = exportProjectArchive(saved)
  assert.ok(archive.byteLength < bytes.length * 1.1)
  assert.ok(archive.byteLength >= bytes.length)
  const timings: number[] = []
  for (let i = 0; i < 5; i++) {
    const start = performance.now()
    const restored = createLocalEditBus({
      ...options,
      restore: importProjectArchive(archive),
    })
    assert.ok((await restored.undo()).ok)
    const reopened = createLocalEditBus({
      ...options,
      restore: importProjectArchive(exportProjectArchive(restored.record())),
    })
    assert.ok((await reopened.redo()).ok)
    assert.deepEqual(reopened.snapshot().state, saved.state)
    timings.push(performance.now() - start)
  }
  console.log(
    JSON.stringify({
      node: process.version,
      bytes: bytes.length,
      historyBytes: Buffer.byteLength(history),
      archiveBytes: archive.byteLength,
      importMs,
      recoveryMs: timings,
      peakKiB: process.resourceUsage().maxRSS,
    }),
  )
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
