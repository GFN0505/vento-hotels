import { defineConfig, devices } from '@playwright/test'
import { stripRealProviderKeys } from '../api/src/test/real-providers.ts'

// The admin's browser tests run their own API and admin app on separate ports, against the test
// database, beside the hotel app's (3100/5174) and any running `pnpm dev`.
try {
  process.loadEnvFile(new URL('../../.env', import.meta.url))
} catch {
  // CI provides the variables directly.
}
stripRealProviderKeys(process.env)

const API_PORT = 3101
const ADMIN_PORT = 5175
export const ADMIN_URL = `http://localhost:${ADMIN_PORT}`
// Shared with the seeding script, so the staff member's two-step secret decrypts.
export const E2E_AUTH_SECRET = 'e2e-only-secret-that-is-at-least-32-characters'

const testDatabase = process.env.TEST_DATABASE_URL
if (!testDatabase) throw new Error('TEST_DATABASE_URL is not set. Copy .env.example to .env.')

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: ADMIN_URL, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'node ../api/src/server.ts',
      url: `http://localhost:${API_PORT}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        NODE_ENV: 'test',
        DEPLOY_ENV: 'local',
        API_PORT: String(API_PORT),
        DATABASE_URL: testDatabase,
        S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:9100',
        BETTER_AUTH_SECRET: E2E_AUTH_SECRET,
        BETTER_AUTH_URL: 'http://localhost:5174',
        WEB_ORIGIN: 'http://localhost:5174',
        ADMIN_ORIGIN: ADMIN_URL,
        // The scans cover the two-step code step, whatever the local .env says.
        ADMIN_SKIP_TWO_STEP: 'false',
        EMAIL_OUTBOX_DIR: '.data/e2e-outbox',
        VENTO_ALL_FEATURES: 'true',
        ALLOW_DEV_GUEST_DATA_KEY: 'true',
      },
    },
    {
      command:
        'pnpm exec vite build --outDir .data/e2e-dist --emptyOutDir --logLevel warn && pnpm exec vite preview --outDir .data/e2e-dist',
      url: ADMIN_URL,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        NODE_ENV: 'production',
        ADMIN_PORT: String(ADMIN_PORT),
        VITE_API_PROXY: `http://localhost:${API_PORT}`,
      },
    },
  ],
})
