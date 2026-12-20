const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const model = fs.readFileSync(path.join(root, 'src/scene/scene.glb'))
fs.writeFileSync(path.join(root, 'dist/scene/scene.glb'), model)

// A JavaScript URL module can be optimized by consumer bundlers that have no
// GLB loader. CameraScene imports it only when the demo model is enabled.
const url = `data:model/gltf-binary;base64,${model.toString('base64')}`
fs.writeFileSync(
  path.join(root, 'dist/scene/demoModelUrl.js'),
  `export default ${JSON.stringify(url)}\n`,
)

// Keep colocated tests in the TypeScript check, out of the published archive.
fs.writeFileSync(
  path.join(root, 'dist/scene/.npmignore'),
  '*.test.*\n/spatial/benchmarks/\n/spatial/tests/\n',
)

fs.cpSync(
  path.join(root, 'src/scene/modeling/kernel.wasm'),
  path.join(root, 'dist/scene/modeling/kernel.wasm'),
)
require('./buildCollaboration.cjs')

// The scene entry ships as separate JS modules. Inline private workspace
// utilities at this boundary so external hosts can load the same color math.
require('esbuild').buildSync({
  absWorkingDir: root,
  entryPoints: ['src/scene/collaboration/snapshotColor.ts'],
  bundle: true,
  format: 'esm',
  target: 'es2020',
  outfile: 'dist/scene/collaboration/snapshotColor.js',
})
