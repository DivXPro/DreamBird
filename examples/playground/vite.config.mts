import {cp} from 'node:fs/promises'
import {homedir} from 'node:os'
import {resolve} from 'node:path'
import {defineConfig, loadEnv} from 'vite'
import react from '@vitejs/plugin-react-swc'
import {createRequire} from 'node:module'
import {definedGlobals} from '../../packages/core/devEnv/definedGlobals'
import {createSceneStateServer} from './devEnv/sceneStateServer'
import {sceneStatePath} from './src/sceneRevisionProtocol'
import {installSharedHost} from './devEnv/sharedHost'

const {getAliasesFromTsConfigForRollup} = createRequire(import.meta.url)(
  '../../devEnv/getAliasesFromTsConfig.js',
) as typeof import('../../devEnv/getAliasesFromTsConfig')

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
      (env.DREAMBIRD_COLLABORATION === '1' || !!process.env.STUDIO_E2E) && {
        name: 'dreambird-shared-host',
        configureServer: installSharedHost,
      },
      {
        name: 'workbench-scene-catalog',
        apply: 'build',
        async writeBundle({dir}) {
          if (!dir)
            throw new Error('Workbench requires a build output directory')
          await cp(
            resolve(__dirname, '../../packages/workbench/assets'),
            resolve(dir, 'catalog'),
            {recursive: true},
          )
        },
      },
      env.VITE_STUDIO_STATE_URL === sceneStatePath && {
        name: 'dreambird-playground-scene-state',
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
      dedupe: ['@react-three/fiber', 'react', 'react-dom'],
      alias: [...getAliasesFromTsConfigForRollup()],
    },
    define: {
      ...definedGlobals,
    },
    optimizeDeps: {
      exclude: ['@dreamerbird/core', '@dreamerbird/workbench'],
    },
  }
})
