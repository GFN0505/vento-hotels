import { defineConfig } from 'vitest/config'
import { stripRealProviderKeys } from './src/test/real-providers.ts'

// Load the repo's .env (if present) so local tests find the services from `pnpm db:up`.
// In CI the same variables come from the workflow instead.
try {
  process.loadEnvFile(new URL('../../.env', import.meta.url))
} catch {
  // No .env: tests that need services are skipped.
}
// Never a real email, SMS or model call from a test, even with live keys in .env (owner).
stripRealProviderKeys(process.env)

// Tests use the fixed development key for guest ID numbers (crypto.ts), unless one is given.
process.env.ALLOW_DEV_GUEST_DATA_KEY ??= 'true'

export default defineConfig({
  test: {
    globalSetup: ['./vitest.global-setup.ts'],
    // Setting up a demo group signs several people in through Better Auth; on a busy machine (or a
    // CI runner running files side by side) that can pass 10 seconds without anything being wrong.
    hookTimeout: 60_000,
  },
})
