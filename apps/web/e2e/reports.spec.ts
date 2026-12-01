// Reports (spec: docs/specs/stage-1-reports.md), on the demo group at Kora Victoria Island.
// Tunde (GM) opens the manager's flash for the last closed day and the discounts by staff.
// Chiamaka (front desk) sees the front office reports but not the flash, opens the guest register
// with foreign nationals only, and downloads it for Excel: the reason first, then the file.
// Desktop and phone.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

test("the GM reads the manager's flash and the discounts", async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const domain = seedDemoGroup(`reports-gm-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'tunde', domain)
  await page.goto('/reports')
  await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible()
  await page.getByRole('link', { name: /^Manager's flash/ }).click()
  await expect(page.getByRole('heading', { name: "Manager's flash" })).toBeVisible()
  await expect(page.getByText('Occupancy', { exact: true })).toBeVisible()
  await expect(page.getByText(/^From night audit's close of /)).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Total revenue' })).toBeVisible()
  await page.getByRole('link', { name: 'Reports', exact: true }).first().click()
  await page.getByRole('link', { name: /^Discounts/ }).click()
  await expect(page.getByRole('heading', { name: 'By staff' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Chiamaka Eze' }).first()).toBeVisible()
})

test('front desk exports the guest register with a reason', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const domain = seedDemoGroup(`reports-desk-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'chiamaka', domain)
  await page.goto('/reports')
  await expect(page.getByRole('link', { name: /^Arrivals/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Manager's flash/ })).toHaveCount(0)
  await page.getByRole('link', { name: /^Guest register/ }).click()
  await expect(page.getByRole('heading', { name: 'Guest register' })).toBeVisible()
  await expect(page.getByText('Foreign nationals', { exact: true })).toBeVisible()
  await page.getByLabel('Foreign nationals only').check()
  await expect(page).toHaveURL(/foreign=true/)
  await expect(page.getByRole('cell', { name: 'Nigerian' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Excel' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export the guest register' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Download register' }).click()
  await expect(dialog.getByText('Say why, in a few words')).toBeVisible()
  await dialog.getByLabel('Why are you exporting it?').fill('Police request, Bar Beach division')
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download register' }).click()
  expect((await download).suggestedFilename()).toMatch(
    /^guest-register-kora-victoria-island-.*\.csv$/,
  )
  await expect(page.getByText('Register exported · recorded')).toBeVisible()
})
