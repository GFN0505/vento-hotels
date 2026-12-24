// Quick turns and notes on exceptions (spec: docs/specs/stage-2-quick-turns.md; owner-morning steps
// 3–4), on the demo group, whose seed sold Room 304 at Kora Victoria Island for 2 h 50 min last
// night. Adaeze opens Leakage, reads the quick turn (for information), asks Tunde about it, sees
// "Asked Tunde"; Tunde's bell has the alert, which opens the panel; then she marks it reviewed.
// Desktop and phone.
import { expect, test } from '@playwright/test'
import { lagosDay, naira, seedDemoGroup, signIn, viNights } from './support'

const PASSWORD = 'Demo-pass-42!'

test('the owner asks the GM about the quick turn, then marks it reviewed', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000)
  const domain = seedDemoGroup(`qt-${testInfo.project.name}`, PASSWORD)
  await signIn(page, `adaeze@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await page.goto('/leakage?hotel=all')
  await page.getByRole('button', { name: /^Kora Victoria Island/ }).click()

  // The quick turn, in facts, for information.
  await expect(page.getByRole('heading', { level: 3, name: /^Quick turn/ })).toBeVisible()
  await expect(page.getByText('· revenue, not a reduction')).toBeVisible()
  // Charged last night's Best available Standard Queen price (₦120,000.00 outside the Festive season).
  const night = naira(await viNights(page, 'Best available', 'Standard Queen', lagosDay(-1), 1))
  const line = `Room 304 checked out 2 h 50 min after check-in. Charged ${night} (full night), taxes included. No refund.`
  await expect(page.getByText(line)).toBeVisible()
  await expect(
    page.getByRole('link', { name: new RegExp(`^${line.replace(/[.()]/g, '\\$&')}`) }),
  ).toHaveAttribute('href', /\/reservations\//)

  // Ask Tunde in one line.
  const followUp = page.getByRole('button', { name: `Notes and review: ${line}` })
  await followUp.click()
  const panel = page.getByRole('dialog', { name: 'Quick turn' })
  await expect(panel.getByText('No notes yet.')).toBeVisible()
  await panel
    .getByLabel('Your note')
    .fill("Tunde, please confirm the 304 guest's ID matches the registration card. Thanks.")
  await panel.getByRole('button', { name: 'Ask Tunde' }).click()
  await expect(page.getByText('Note sent to Tunde Bello')).toBeVisible()
  await expect(panel.getByText(/^Adaeze Okafor to Tunde · \d\d:\d\d$/)).toBeVisible()
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByText(/^Asked Tunde · \d\d:\d\d$/)).toBeVisible()

  // Tunde's bell has it; its link opens the exception's panel on Leakage.
  const other = await browser.newContext()
  const gm = await other.newPage()
  await signIn(gm, `tunde@${domain}`, PASSWORD)
  await gm.getByRole('heading', { name: /^Good/ }).waitFor()
  await gm.getByRole('button', { name: /^Notifications, / }).click()
  const alert = gm
    .getByRole('region', { name: 'Notifications' })
    .getByRole('listitem')
    .filter({ hasText: 'Adaeze Okafor asked about Room 304 · Quick turn' })
  await expect(alert).toContainText("Tunde, please confirm the 304 guest's ID")
  await alert.getByRole('link', { name: 'Open the exception' }).click()
  await expect(gm).toHaveURL(/\/leakage\?.*exception=/)
  await expect(
    gm.getByRole('dialog', { name: 'Quick turn' }).getByText(/^Adaeze Okafor to Tunde · /),
  ).toBeVisible()
  await other.close()

  // Then reviewed.
  await followUp.click()
  await panel.getByRole('button', { name: 'Mark reviewed' }).click()
  await expect(page.getByText('Marked reviewed')).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Reopen' })).toBeVisible()
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByText(/^Reviewed by Adaeze · \d\d:\d\d$/)).toBeVisible()
})
