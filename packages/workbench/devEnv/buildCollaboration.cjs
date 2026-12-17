const path = require('node:path')
const esbuild = require('esbuild')
const root = path.resolve(__dirname, '..')
esbuild.buildSync({
  absWorkingDir: root,
  entryPoints: ['src/scene/collaboration/protocol.ts'],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2020',
  outfile: 'dist/collaboration.mjs',
  banner: {
    js: '// DreamBird Workbench · Apache-2.0 · generated from src/scene/collaboration/protocol.ts',
  },
})
