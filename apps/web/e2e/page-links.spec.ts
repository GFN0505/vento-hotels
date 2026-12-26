// Notes that send someone to another page link to it (docs: ux-writing, rule 13). Tunde (GM) goes
// from the booking site's check-in times to Settings › Hotels in a new tab; an unregistered device's
// lock screen leads through sign-in to Settings › Devices.
import { expect, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

test('a note links to the page it names', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const domain = seedDemoGroup(`page-links-${testInfo.project.name}`, PASSWORD)

  await page.goto('/lock')
  await page.getByRole('link', { name: 'Open Settings › Devices' }).click()
  await expect(page).toHaveURL(/\/sign-in\?redirect=/)
  await page.getByLabel('Work email').fill(`adaeze@${domain}`)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible()

  await page.context().clearCookies()
  await signIn(page, `tunde@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await page.goto('/rates/booking-site')
  const link = page.getByRole('link', { name: 'Settings › Hotels (opens in a new tab)' })
  await link.scrollIntoViewIfNeeded()
  const opened = page.context().waitForEvent('page')
  await link.click()
  const hotels = await opened
  await expect(hotels).toHaveURL(/\/settings\/hotels/)
  await expect(
    hotels.getByRole('heading', { name: 'Kora Victoria Island', level: 1 }),
  ).toBeVisible()
  await expect(page).toHaveURL(/\/rates\/booking-site/)
})
