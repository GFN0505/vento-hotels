// Helpers for the admin's browser tests: a seeded staff member, signing in with a code from the
// shared development secret, and the same accessibility bar as the hotel app (UX-STANDARD §5).
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'
import { DEMO_TOTP_SECRET } from '../../api/src/seed/staff.ts'
import { totpCode } from '../../api/src/test/totp.ts'
import { E2E_AUTH_SECRET } from '../playwright.config'

export const PASSWORD = 'Correct-horse-42!'

function testEnv(extra: Record<string, string> = {}) {
  return {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_GUEST_DATA_KEY: 'true',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    BETTER_AUTH_SECRET: E2E_AUTH_SECRET,
    ...extra,
  }
}

export function seedStaff(tag: string, options: { twoStep?: boolean } = {}): string {
  const email = `${tag}-${Date.now().toString(36)}@vento.example`
  const args = [fileURLToPath(new URL('./seed-staff.ts', import.meta.url)), email]
  if (options.twoStep === false) args.push('--no-two-step')
  execFileSync('node', args, { env: testEnv({ STAFF_PASSWORD: PASSWORD }), stdio: 'pipe' })
  return email
}

// A hotel group to look at, from the hotel app's demo seed (its own slug, so runs never clash).
export function seedGroup(tag: string): string {
  const slug = `kora-admin-${tag}-${Date.now().toString(36)}`
  execFileSync('node', [fileURLToPath(new URL('../../api/src/seed/cli.ts', import.meta.url))], {
    env: testEnv({
      DEMO_PASSWORD: PASSWORD,
      DEMO_SLUG: slug,
      DEMO_EMAIL_DOMAIN: `${slug}.example`,
      DEMO_ANALYTICS_HISTORY: 'false',
      // The Ask Vento usage page's figures and busiest people.
      DEMO_ASK_VENTO_HISTORY: 'true',
    }),
    stdio: 'pipe',
  })
  return slug
}

export async function signIn(page: Page, email: string) {
  await page.goto('/sign-in')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByLabel('Code').fill(totpCode(DEMO_TOTP_SECRET, Date.now()))
  await page.getByRole('button', { name: 'Confirm' }).click()
  await page.getByRole('heading', { name: 'Groups' }).waitFor()
}

export async function switchToDarkMode(page: Page) {
  await page.evaluate(() => localStorage.setItem('vento.theme', 'dark'))
  await page.reload()
}

export async function expectAccessible(page: Page) {
  const settled = () =>
    page.waitForFunction(() =>
      document
        .getAnimations()
        .every(
          (a) =>
            a.playState !== 'running' ||
            a.effect?.getTiming().iterations === Number.POSITIVE_INFINITY,
        ),
    )
  await settled()
  await new Promise((resolve) => setTimeout(resolve, 300))
  await settled()
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  const problems = results.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.map((n) => n.target.join(' ')).join('\n    ')}`,
  )
  expect(problems, `Accessibility problems on ${page.url()}`).toEqual([])
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow, `Page scrolls sideways on ${page.url()}`).toBeLessThanOrEqual(0)
}
