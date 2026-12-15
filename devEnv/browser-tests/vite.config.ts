import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react-swc'
import {getAliasesFromTsConfigForRollup} from '../getAliasesFromTsConfig'
import {definedGlobals} from '../../packages/core/devEnv/definedGlobals'

// Isolated integration fixtures, available only while Playwright runs.
export default defineConfig({
  root: 'fixtures',
  appType: 'mpa',
  plugins: [react()],
  server: {hmr: false},
  resolve: {alias: getAliasesFromTsConfigForRollup()},
  define: definedGlobals,
  optimizeDeps: {exclude: ['@dreamerbird/core', '@dreamerbird/workbench']},
})
