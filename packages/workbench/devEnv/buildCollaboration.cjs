const path = require('node:path')
const esbuild = require('esbuild')
const root = path.resolve(__dirname, '..')
esbuild
  .build({
    absWorkingDir: root,
    entryPoints: ['src/scene/collaboration/protocol.ts'],
    bundle: true,
    metafile: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    // Use the renderer-free translator in the headless protocol bundle.
    alias: {'@dreamerbird/workbench/i18n': './src/i18n/core.ts'},
    external: ['draco3dgltf', '@gltf-transform/*', 'three-stdlib', 'node:*'],
    plugins: [
      {
        name: 'three-math',
        setup(build) {
          build.onResolve({filter: /^three$/}, () => ({
            path: path.join(root, 'src/scene/collaboration/domainMath.ts'),
          }))
        },
      },
    ],
    target: 'es2020',
    splitting: true,
    outdir: 'dist',
    entryNames: 'collaboration',
    chunkNames: 'collaboration/[name]-[hash]',
    outExtension: {'.js': '.mjs'},
    banner: {
      js: '// DreamBird Workbench · Apache-2.0 · generated from src/scene/collaboration/protocol.ts',
    },
  })
  .then(({metafile}) => {
    const ui = Object.keys(metafile.inputs).find((file) =>
      /(?:^|\/)(?:react(?:-dom)?|@react-three\/fiber|poseSession\.tsx?)(?:\/|$)/.test(
        file,
      ),
    )
    if (ui)
      throw new Error('Unexpected UI dependency in collaboration SDK: ' + ui)
  })
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
