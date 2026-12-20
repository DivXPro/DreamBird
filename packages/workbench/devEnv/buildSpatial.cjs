const {build} = require('esbuild')
const path = require('node:path')

async function buildSpatial() {
  // Both entries must use the same geometry and BVH WeakMaps.
  const {metafile} = await build({
    absWorkingDir: path.resolve(__dirname, '..'),
    entryPoints: {
      spatial: 'src/scene/spatial/index.ts',
      'spatial.node': 'src/scene/spatial/node.ts',
    },
    bundle: true,
    splitting: true,
    metafile: true,
    platform: 'neutral',
    format: 'esm',
    target: 'es2020',
    mainFields: ['module', 'main'],
    external: ['three', 'three-mesh-bvh', 'node:*'],
    outdir: 'dist',
    outExtension: {'.js': '.mjs'},
    chunkNames: 'spatial/[name]-[hash]',
  })
  const seen = new Set()
  function visit(name) {
    if (seen.has(name)) return
    seen.add(name)
    for (const dep of metafile.outputs[name].imports) {
      if (!dep.external) visit(dep.path)
      else if (!/^three(?:$|\/|-mesh-bvh$)/.test(dep.path))
        throw new Error('Unexpected browser dependency ' + dep.path)
    }
  }
  visit('dist/spatial.mjs')
}
buildSpatial().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
