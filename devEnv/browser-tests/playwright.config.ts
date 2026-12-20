import {defineConfig, devices} from '@playwright/test'

const port = Number(process.env.DREAMBIRD_BROWSER_TEST_PORT || 5200)

export default defineConfig({
  testDir: './fixtures',
  testMatch: '**/*.e2e.ts',
  // A cold Vite start prebundles the editor and R3F before the first page.
  timeout: 90_000,
  expect: {timeout: 10_000},
  forbidOnly: !!process.env.CI,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  outputDir: '../../.tmp/browser-tests',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
          args:
            process.platform === 'darwin'
              ? process.env.DB01_GPU === 'hardware'
                ? [
                    '--enable-gpu',
                    '--disable-software-rasterizer',
                    '--use-angle=metal',
                  ]
                : []
              : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
        },
      },
    },
  ],
  webServer: {
    command: `pnpm exec vite --port ${port} --strictPort`,
    port,
  },
})
