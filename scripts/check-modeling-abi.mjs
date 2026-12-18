import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const read = (path) =>
  readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const source = Number(
  read('packages/workbench/src/scene/modeling/kernel.ts').match(
    /modelingProtocol\s*=\s*(\d+)/,
  )?.[1],
)
const rust = Number(
  read('packages/modeling/crates/modeling-wasm/src/lib.rs').match(
    /fn abi_version\(\)\s*->\s*u32\s*\{\s*(\d+)/,
  )?.[1],
)
const built = Number(
  read('packages/workbench/dist/scene/modeling/kernel.js').match(
    /modelingProtocol\s*=\s*(\d+)/,
  )?.[1],
)
for (const value of [source, rust, built])
  assert(
    Number.isSafeInteger(value) && value > 0,
    'Could not read modeling ABI version',
  )
const bytes = readFileSync(
  new URL(
    '../packages/workbench/dist/scene/modeling/kernel.wasm',
    import.meta.url,
  ),
)
assert(
  bytes.equals(
    readFileSync(
      new URL(
        '../packages/workbench/src/scene/modeling/kernel.wasm',
        import.meta.url,
      ),
    ),
  ),
  'Packaged WASM differs from the Workbench source asset',
)
// Older assets also identify as ABI 20. Guard the replacement separately
// so an old bundle cannot pass solely by matching the wire protocol.
assert.doesNotMatch(
  read('packages/modeling/Cargo.lock'),
  /^name = "sculta-(?:core|lang)"$/m,
  'Legacy modeling dependency in Cargo.lock',
)
assert.doesNotMatch(
  bytes.toString('latin1'),
  /sculta[-_](?:core|lang)/i,
  'Legacy modeling runtime in the packaged asset',
)
const {instance, module: kernel} = await WebAssembly.instantiate(bytes)
assert.deepEqual(
  WebAssembly.Module.imports(kernel),
  [],
  'Unexpected host import',
)
assert.equal(rust, source, 'Rust ABI differs from TypeScript source')
assert.equal(built, source, 'Built protocol differs from TypeScript source')
assert.equal(
  instance.exports.abi_version(),
  source,
  'Built WASM ABI differs from source',
)
for (const name of ['evaluate_editable_binary', 'evaluate_mesh_binary']) {
  assert.equal(
    typeof instance.exports[name],
    'function',
    'Missing export ' + name,
  )
}
console.log('Built modeling WASM ABI matches source:', source)

// Exercise both transports against the same packaged kernel and control grid.
const {gridTopology} = await import(
  '../examples/playground/devEnv/modeling-bench/m31-grid.mjs'
)
const {encodeTopology, decodeTopology} = await import(
  '../packages/workbench/dist/scene/modeling/topologyBinary.js'
)
const request = {
  mesh: gridTopology(),
  expectedGeneration: 0,
  commands: [{op: 'inspect'}],
}
function inspect(binary) {
  const api = instance.exports
  const input = binary
    ? encodeTopology(request)
    : new TextEncoder().encode(JSON.stringify(request))
  try {
    const ptr = api.reserve_recipe(input.byteLength)
    assert.ok(ptr)
    new Uint8Array(api.memory.buffer, ptr, input.byteLength).set(input)
    assert.equal(
      binary ? api.evaluate_editable_binary() : api.evaluate_editable(),
      1,
    )
    const output = new Uint8Array(
      api.memory.buffer,
      api.response_ptr(),
      api.response_bytes(),
    )
    const result = binary
      ? decodeTopology(output)
      : JSON.parse(new TextDecoder().decode(output))
    assert.equal(result.triangles.length, 10000)
    console.log(binary ? 'DBT1' : 'JSON', {
      requestBytes: input.byteLength,
      responseBytes: output.byteLength,
    })
    return result
  } finally {
    api.release()
  }
}
assert.deepEqual(inspect(true), inspect(false))
