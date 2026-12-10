import { defineConfig } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const apiDir = path.resolve(__dirname, '..', 'wedspace-api')
const webPort = String(process.env.E2E_WEB_PORT || '5174')
const webUrl = process.env.E2E_BASE_URL || `http://localhost:${webPort}`

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.mjs',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  globalSetup: './e2e/setup/global-setup.mjs',
  globalTeardown: './e2e/setup/global-teardown.mjs',
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: webUrl,
    channel: 'chrome',
    headless: true,
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'off',
    launchOptions: {
      args: [
        '--use-gl=angle',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  webServer: [
    {
      command: 'node src/index.js',
      cwd: apiDir,
      url: 'http://localhost:3010/api/ping',
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        DB_NAME: 'wedspace_e2e_test',
        PORT: '3010',
      },
    },
    {
      command: `npm.cmd run dev -- --port ${webPort} --strictPort`,
      cwd: __dirname,
      url: webUrl,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        VITE_E2E_DIAGNOSTICS: 'true',
      },
    },
  ],
})
