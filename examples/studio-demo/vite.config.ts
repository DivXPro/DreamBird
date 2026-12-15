import {cp, readFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {resolve} from 'node:path'
import {defineConfig, loadEnv} from 'vite'
import react from '@vitejs/plugin-react-swc'
import {getAliasesFromTsConfigForRollup} from '../../devEnv/getAliasesFromTsConfig'
import {definedGlobals} from '../../packages/core/devEnv/definedGlobals'
import {createSceneStateServer} from './devEnv/sceneStateServer'
import {sceneStatePath} from './src/sceneRevisionProtocol'

// Playground 使用仓库源码:@dreamerbird/* 别名从
// tsconfig.base.json 的 paths 派生(getAliasesFromTsConfigForRollup),
// 不手写死路径;产物包发布形态下不需要这段(走 node_modules 与 exports)。
export default defineConfig(({mode}) => {
  const env = loadEnv(mode, __dirname, '')
  // Existing demo snapshots stay in the original user data directory.
  const sceneFile = resolve(
    env.STUDIO_DEMO_STATE_FILE ||
      resolve(homedir(), '.camera-host-demo', 'scene.json'),
  )
  return {
    // A host reload invalidates the active Agent session during a test.
    server: process.env.STUDIO_E2E ? {hmr: false} : undefined,
    build: {
      rollupOptions: {
        input: {
          web: resolve(__dirname, 'index.html'),
          desktop: resolve(__dirname, 'desktop.html'),
        },
      },
    },
    plugins: [
      react(),
      {
        name: 'studio-favicon',
        async transformIndexHtml() {
          const logo = await readFile(
            resolve(__dirname, '../../packages/studio/src/assets/logo.svg'),
          )
          return [
            {
              tag: 'link',
              attrs: {
                rel: 'icon',
                type: 'image/svg+xml',
                href: 'data:image/svg+xml;base64,' + logo.toString('base64'),
              },
            },
          ]
        },
      },
      {
        name: 'studio-scene-catalog',
        apply: 'build',
        async writeBundle({dir}) {
          if (!dir) throw new Error('Studio requires a build output directory')
          await cp(
            resolve(__dirname, '../../packages/studio/assets'),
            resolve(dir, 'catalog'),
            {recursive: true},
          )
        },
      },
      env.VITE_STUDIO_STATE_URL === sceneStatePath && {
        name: 'studio-demo-scene-state',
        configureServer(server) {
          const {middleware, attach} = createSceneStateServer(sceneFile)
          server.middlewares.use(middleware)
          if (server.httpServer) attach(server.httpServer)
        },
        configurePreviewServer(server) {
          const {middleware, attach} = createSceneStateServer(sceneFile)
          server.middlewares.use(middleware)
          attach(server.httpServer)
        },
      },
    ],
    assetsInclude: ['**/*.gltf', '**/*.glb', '**/*.fbx'],
    resolve: {
      alias: [...getAliasesFromTsConfigForRollup()],
    },
    define: {
      ...definedGlobals,
    },
    optimizeDeps: {
      exclude: ['@dreamerbird/core', '@dreamerbird/studio'],
    },
  }
})
