// Check-out (spec: docs/specs/stage-1-folios-and-payments.md, flow C), on the demo group: Mr Asante's
// ₦450,000.00 transfer isn't confirmed, so Check out waits; Tunde confirms it from his own session;
// Chiamaka takes his balance (₦14,500.00 on most days, asanteDue) inline and checks him out, under
// 90 seconds from opening the sheet.
// Desktop and phone.
import { expect, type Page, test } from '@playwright/test'
import { asanteDue, seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

test('checks out with the transfer confirmed by a manager and a split-free POS payment', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(180_000)
  const domain = seedDemoGroup(`check-out-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'chiamaka', domain)
  const due = await asanteDue(page)
  await page.goto('/front-desk')
  await page.getByRole('tab', { name: /^Departures/ }).click()
  // Guests who left this morning (with Analytics' history) are already counted.
  await expect(page.getByRole('button', { name: 'Check out Kwame Asante' })).toBeVisible()
  const counted = page.getByRole('button', { name: /^Checked out today · \d+/ })
  const before = (await counted.count())
    ? Number(((await counted.textContent()) ?? '').match(/· (\d+)/)?.[1] ?? 0)
    : 0
  const started = Date.now()
  await page.getByRole('button', { name: 'Check out Kwame Asante' }).click()
  const sheet = page.getByRole('dialog', { name: /^Check out · Kwame Asante/ })
  // Last night's audit already posted his nights (brick 13).
  await expect(sheet.getByText('Every night is already posted.')).toBeVisible()
  await expect(sheet.getByText(/Not confirmed in the bank yet/)).toBeVisible()
  await expect(sheet.getByRole('button', { name: /^Check out Room/ })).toBeDisabled()

  // Tunde confirms the transfer from his own session (his bank app shows it).
  const context = await browser.newContext()
  const gm = await context.newPage()
  await signedIn(gm, 'tunde', domain)
  await gm.goto('/front-desk')
  await gm.getByRole('tab', { name: /^Departures/ }).click()
  await gm.getByRole('link', { name: 'Folio of Kwame Asante' }).first().click()
  await gm.getByRole('button', { name: 'Confirm received' }).first().click()
  await gm.getByRole('button', { name: 'Confirm transfer received' }).click()
  await expect(gm.getByText('Transfer confirmed')).toBeVisible()
  await context.close()

  // Chiamaka takes the balance inline and checks out.
  await expect(sheet.getByText(/Not confirmed in the bank yet/)).toHaveCount(0, { timeout: 15_000 })
  // Esc closes only the payment dialog: the check-out sheet under it stays open.
  await sheet.getByRole('button', { name: 'Take payment' }).click()
  const take = page.getByRole('dialog', { name: 'Take payment · Folio A' })
  await expect(take).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(take).toHaveCount(0)
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Take payment' }).click()
  // Fix brief D1: Cash US$ converts what is owed at the day's rate, never relabels the naira.
  const owed = due.replace(/[₦,]/g, '')
  await take.getByRole('radio', { name: 'Cash US$' }).check()
  await expect(take.getByLabel('Amount in US$')).toHaveValue(/^\d{1,4}\.\d{2}$/)
  await expect(take.getByLabel('Amount in US$')).not.toHaveValue(owed)
  // D3: cash over the balance asks first; with Give change it becomes change, never credit.
  await take.getByRole('radio', { name: 'Cash ₦' }).check()
  await expect(take.getByLabel('Amount', { exact: true })).toHaveValue(owed)
  await take.getByLabel('Amount', { exact: true }).fill('500000')
  await expect(take.getByText(/more than the .* owed\.$/)).toBeVisible()
  // D18: a short RRN is flagged on the RRN, with every other problem at once.
  await take.getByRole('radio', { name: 'POS terminal' }).check()
  await expect(take.getByLabel('Amount', { exact: true })).toHaveValue('500000')
  await take.getByLabel('RRN').fill('4120')
  await take.getByRole('button', { name: /^Take ₦500,000\.00 by POS/ }).click()
  await expect(take.getByLabel('RRN')).toHaveAttribute('aria-invalid', 'true')
  await expect(take.getByText('Enter the 12-digit RRN from the slip.')).toBeVisible()
  await expect(take.getByText('Lower the amount, or keep the extra as credit.')).toBeVisible()
  await take.getByLabel('Amount', { exact: true }).fill(owed)
  await take.getByLabel('RRN').fill('412038877201')
  await take.getByRole('button', { name: `Take ${due} by POS` }).click()
  await expect(
    sheet.getByText('Every folio is at ₦0.00. The room turns dirty for housekeeping.'),
  ).toBeVisible()
  await sheet.getByRole('button', { name: /^Check out Room/ }).click()
  await expect(page.getByText(/^Kwame Asante checked out of /)).toBeVisible()
  expect(Date.now() - started).toBeLessThan(90_000)
  await expect(
    page.getByRole('button', { name: new RegExp(`^Checked out today · ${before + 1}\\b`) }),
  ).toBeVisible()
})

test('check-out waits for a connection', async ({ page, context }, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`check-out-offline-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'chiamaka', domain)
  await page.goto('/front-desk')
  await page.getByRole('tab', { name: /^Departures/ }).click()
  await page.getByRole('link', { name: 'Folio of Kwame Asante' }).first().click()
  await expect(page.getByRole('heading', { name: 'Kwame Asante', level: 1 })).toBeVisible()
  await context.setOffline(true)
  await expect(page.getByText("You're offline.", { exact: true })).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.getByRole('button', { name: 'Check out' }).first()).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Take payment' }).first()).toBeEnabled()
  await context.setOffline(false)
})
