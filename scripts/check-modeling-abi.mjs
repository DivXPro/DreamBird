import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const read = (path) =>
  readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const source = Number(
  read('packages/studio/src/scene/modeling/kernel.ts').match(
    /modelingProtocol\s*=\s*(\d+)/,
  )?.[1],
)
const rust = Number(
  read('packages/modeling/crates/modeling-wasm/src/lib.rs').match(
    /fn abi_version\(\)\s*->\s*u32\s*\{\s*(\d+)/,
  )?.[1],
)
const built = Number(
  read('packages/studio/dist/scene/modeling/kernel.js').match(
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
    '../packages/studio/dist/scene/modeling/kernel.wasm',
    import.meta.url,
  ),
)
assert(
  bytes.equals(
    readFileSync(
      new URL(
        '../packages/studio/src/scene/modeling/kernel.wasm',
        import.meta.url,
      ),
    ),
  ),
  'Packaged WASM differs from the Studio source asset',
)
const {instance} = await WebAssembly.instantiate(bytes)
assert.equal(rust, source, 'Rust ABI differs from TypeScript source')
assert.equal(built, source, 'Built protocol differs from TypeScript source')
assert.equal(
  instance.exports.abi_version(),
  source,
  'Built WASM ABI differs from source',
)
console.log('Built modeling WASM ABI matches source:', source)
