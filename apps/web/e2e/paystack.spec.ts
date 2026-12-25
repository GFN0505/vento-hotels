// Paystack at the desk (spec: docs/specs/stage-1-paystack-desk-payments.md), on the demo group with
// Demo Paystack: Mr Asante pays his ₦14,500.00 by card (QR) and the row reads Confirmed by Paystack;
// a transfer on his folio waits, holds the check-out sheet, and is paid a
// different amount; another expires; offline, Bank transfer opens the reference form; Kunle
// connects demo Paystack for Kora Abuja. Desktop and phone.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function asanteFolio(page: Page) {
  await page.goto('/front-desk')
  await page.getByRole('tab', { name: /^Departures/ }).click()
  await page.getByRole('link', { name: 'Folio of Kwame Asante' }).first().click()
  await expect(page.getByRole('heading', { name: 'Kwame Asante', level: 1 })).toBeVisible()
}

async function duboisFolio(page: Page) {
  await page.goto('/front-desk')
  await page.getByRole('tab', { name: /^In house/ }).click()
  await page.getByPlaceholder('Guest, room or booking').fill('Dubois')
  await page.getByRole('link', { name: 'Claire Dubois', exact: true }).click()
  await page.getByRole('link', { name: 'Folio', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Claire Dubois', level: 1 })).toBeVisible()
}

test('a card payment by QR confirms itself, with the fee shown first and on the row', async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`paystack-card-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'chiamaka', domain)
  await asanteFolio(page)
  await page.getByRole('button', { name: 'Take payment' }).first().click()
  const take = page.getByRole('dialog', { name: 'Take payment · Folio A' })
  await take.getByRole('radio', { name: 'Card' }).check()
  await take.getByLabel('Amount').fill('14500')
  await expect(take.getByText('Paystack fee ₦322.34 · paid by the guest')).toBeVisible()
  await expect(take.getByText('Guest pays ₦14,822.34')).toBeVisible()
  await take.getByRole('button', { name: 'Show QR' }).click()
  await expect(take.getByRole('img', { name: 'QR code to pay ₦14,822.34 by card' })).toBeVisible()
  await expect(take.getByText(/^Expires in \d+:\d\d$/)).toBeVisible()
  await take.getByRole('button', { name: 'Guest pays ₦14,822.34' }).click()
  await expect(take.getByText('₦14,500.00 received · Confirmed by Paystack')).toBeVisible()
  await take.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('Confirmed by Paystack').first()).toBeVisible()
  await expect(page.getByText('Guest also paid the ₦322.34 Paystack fee').first()).toBeVisible()
})

test('a transfer waits on the folio, holds check-out, and records a different amount', async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`paystack-transfer-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'chiamaka', domain)
  await asanteFolio(page)
  await page.getByRole('button', { name: 'Take payment' }).first().click()
  const take = page.getByRole('dialog', { name: 'Take payment · Folio A' })
  await take.getByRole('radio', { name: 'Bank transfer' }).check()
  await take.getByLabel('Amount').fill('20000')
  await expect(take.getByText('Paystack fee ₦406.10 · paid by the guest')).toBeVisible()
  await take.getByRole('button', { name: 'Show account' }).click()
  await expect(take.getByText('Transfer exactly ₦20,406.10')).toBeVisible()
  await expect(take.getByText('Waiting for the transfer…')).toBeVisible()
  await expect(take.getByRole('button', { name: 'Copy details' })).toBeVisible()
  // Closing the sheet leaves the request waiting on the folio, for everyone who reads it.
  await take.getByRole('button', { name: 'Done' }).click()
  const card = page.getByRole('region', { name: 'Paystack payment' })
  await expect(
    card.getByText(/^Waiting for ₦20,406\.10 · Paystack transfer · asked by Chiamaka Eze/),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Check out' }).first().click()
  const sheet = page.getByRole('dialog', { name: /^Check out · Kwame Asante/ })
  await expect(
    sheet.getByText(
      'A ₦20,406.10 Paystack transfer is still waiting. Wait for it or stop waiting.',
    ),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await card.getByRole('button', { name: 'Guest pays a different amount' }).click()
  await expect(card.getByText(/^Paystack received ₦18,506\.00, not ₦20,406\.10/)).toBeVisible()
  await expect(page.getByText('Different amount').first()).toBeVisible()
})

test("Mrs Dubois' Folio B shows the seed's expired request, nothing posted", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`paystack-expired-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'chiamaka', domain)
  await duboisFolio(page)
  await page
    .getByRole('tab', { name: /Folio B/ })
    .first()
    .click()
  await expect(
    page.getByRole('region', { name: 'Paystack payment' }).getByText(/^No transfer received by/),
  ).toBeVisible()
})

test('a transfer nobody pays expires; Stop waiting asks first', async ({ page }, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`paystack-expire-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'chiamaka', domain)
  await asanteFolio(page)
  await page.getByRole('button', { name: 'Take payment' }).first().click()
  const take = page.getByRole('dialog', { name: 'Take payment · Folio A' })
  await take.getByRole('radio', { name: 'Bank transfer' }).check()
  await take.getByLabel('Amount').fill('5000')
  await take.getByRole('button', { name: 'Show account' }).click()
  await take.getByRole('button', { name: 'Stop waiting' }).click()
  await expect(
    take.getByText(/^Stop waiting for ₦5,177\.67\? If the guest transfers before/),
  ).toBeVisible()
  await take.getByRole('button', { name: 'Keep waiting' }).click()
  await take.getByRole('button', { name: 'Expire now' }).click()
  await expect(take.getByText(/^No transfer received by \d\d:\d\d\./)).toBeVisible()
  await expect(take.getByRole('button', { name: 'Show a new account' })).toBeVisible()
  await take.getByRole('button', { name: 'Take another payment' }).click()
  await expect(take.getByRole('radio', { name: 'Bank transfer' })).toBeVisible()
})

test('offline, Bank transfer opens the reference form', async ({ page, context }, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`paystack-offline-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'chiamaka', domain)
  await asanteFolio(page)
  await page.getByRole('button', { name: 'Take payment' }).first().click()
  const take = page.getByRole('dialog', { name: 'Take payment · Folio A' })
  await expect(take.getByRole('radio', { name: 'Card' })).toBeVisible()
  await context.setOffline(true)
  await expect(take.getByRole('radio', { name: 'Card' })).toHaveCount(0, { timeout: 15_000 })
  await take.getByRole('radio', { name: 'Bank transfer' }).check()
  await expect(
    take.getByText('Paystack needs a connection. Record the transfer with its reference.'),
  ).toBeVisible()
  await expect(take.getByLabel('Session reference')).toBeVisible()
  await context.setOffline(false)
})

test('Kunle connects demo Paystack for Kora Abuja', async ({ page }, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`paystack-connect-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'kunle', domain)
  await page.goto('/settings/payments?hotel=all')
  await page
    .getByRole('button', { name: /Kora Abuja/ })
    .first()
    .click()
  await expect(page.getByText(/^Kora Hotels Abuja Ltd · Not connected$/)).toBeVisible()
  await page.getByRole('button', { name: 'Connect demo Paystack' }).click()
  const sheet = page.getByRole('dialog', { name: 'Connect demo Paystack' })
  await sheet.getByRole('button', { name: 'Connect' }).click()
  await expect(
    page.getByText(/^Connected · Test · Kora Hotels Abuja Ltd · key ending/),
  ).toBeVisible()
  await expect(
    page.getByText('1.5% + ₦100, ₦100 waived under ₦2,500, capped at ₦2,000', { exact: false }),
  ).toBeVisible()
})

// Bug report P1-3: after "Guest already transferred?" focus stayed on the page, so typing the
// reference pressed E and opened Modify reservation on top of Take deposit.
test('typing a reference after switching to it never runs a page shortcut', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000)
  const domain = seedDemoGroup(`paystack-reference-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'chiamaka', domain)
  await page.goto('/reservations?view=all')
  await page.getByRole('searchbox').fill('Nkechi Ude')
  await page.getByRole('link', { name: 'Nkechi Ude' }).first().click()
  await expect(page.getByRole('heading', { name: 'Nkechi Ude' })).toBeVisible()
  await page.getByRole('button', { name: 'Take deposit' }).click()
  const take = page.getByRole('dialog', { name: 'Take deposit' })
  await take.getByRole('radio', { name: 'Bank transfer' }).check()
  await take.getByRole('button', { name: /^Guest already transferred to / }).click()
  await expect(take.getByLabel('Session reference')).toBeFocused()
  await page.keyboard.type('TESTREF0001')
  await expect(take.getByLabel('Session reference')).toHaveValue('TESTREF0001')
  await expect(page.getByRole('dialog', { name: /^Modify reservation/ })).toHaveCount(0)
  // With focus on the page behind the dialog, E and M still do nothing.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('e')
  await page.keyboard.press('m')
  await expect(page.getByRole('dialog', { name: /^Modify reservation/ })).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: /^Room move/ })).toHaveCount(0)
})
