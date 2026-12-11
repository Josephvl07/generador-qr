import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:5197/'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'win32' ? 'chrome' : undefined),
  },
  webServer: {
    command: 'node tests/server.mjs',
    env: { QR_TEST_SERVER: '1' },
    url: baseURL,
    timeout: 25_000,
  },
})
