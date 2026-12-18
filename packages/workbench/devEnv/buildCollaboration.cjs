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
    outfile: 'dist/collaboration.mjs',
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
