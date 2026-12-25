// Pay by transfer (decision 0055, spec: docs/specs/stage-6-pay-by-transfer.md), on the demo group:
// Kora Abuja has no Paystack and asks the first night by transfer. A guest books, sees the account,
// the amount and the description, and presses "I've paid" (WhatsApp opens; the page thanks them).
// Adaeze, at Kora Abuja, finds Chidi Nwosu (who said he'd paid) first on Transfers to confirm, and
// the dialog asks for the reference and the tick, then for her shift. The confirm itself, the money
// and the release are covered by apps/api/src/transfer-holds/transfer-holds.test.ts. Desktop and
// phone; the guest's pages fit a phone with no sideways scroll.
import { expect, type Page, test } from '@playwright/test'
import { lagosDay, roomsAt, seedDemoGroup, signIn, siteOf } from './support'

const PASSWORD = 'Demo-pass-42!'

async function noSidewaysScroll(page: Page) {
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(wide).toBe(false)
}

test('a guest pays by transfer and the desk checks the bank before confirming', async ({
  page,
  isMobile,
}, testInfo) => {
  test.setTimeout(180_000)
  const domain = seedDemoGroup(`pay-by-transfer-${testInfo.project.name}`, PASSWORD)
  const site = siteOf(domain, 'abuja')

  // The guest first, on this page's own device (signed out). WhatsApp is never really opened.
  const guest = page
  await page.context().route('https://wa.me/**', (route) => route.fulfill({ body: 'WhatsApp' }))
  await guest.goto(roomsAt(site, lagosDay(30), lagosDay(32)))
  await expect(guest.getByRole('heading', { name: 'Choose your room' })).toBeVisible()
  await guest
    .getByRole('button', { name: /^Book .+, Best available$/ })
    .first()
    .click()
  await expect(guest.getByRole('heading', { name: 'Your details' })).toBeVisible()
  await guest.getByLabel('First name').fill('Aisha')
  await guest.getByLabel('Last name').fill('Lawal')
  await guest.getByLabel('Phone · WhatsApp').fill('+234 803 555 0177')
  // Reserve free is picked first; the guarantee brings the transfer (decision 0056).
  await expect(
    guest.getByRole('button', { name: 'Confirm booking · Pay at the hotel' }),
  ).toBeVisible()
  await guest.getByRole('radio', { name: /^Guarantee my room/ }).check()
  await expect(
    guest.getByText(/^Pay ₦[\d,.]+ now by bank transfer \(deposit\) · ₦[\d,.]+ at the hotel$/),
  ).toBeVisible()
  await expect(
    guest.getByText('We hold your booking for 2 hours while you transfer.'),
  ).toBeVisible()
  if (isMobile) await noSidewaysScroll(guest)
  await guest.getByRole('button', { name: 'Confirm booking · Pay by transfer' }).click()

  await expect(guest.getByRole('heading', { name: 'Almost done, Aisha' })).toBeVisible()
  await expect(guest.getByRole('heading', { name: 'Pay by bank transfer' })).toBeVisible()
  await expect(guest.getByText('0690001122')).toBeVisible()
  await expect(guest.getByText('Kora Hotels Abuja Ltd').first()).toBeVisible()
  await expect(guest.getByText(/as your transfer description/)).toBeVisible()
  if (isMobile) await noSidewaysScroll(guest)
  const paid = guest.getByRole('link', { name: "I've paid" })
  await expect(paid).toHaveAttribute('href', /^https:\/\/wa\.me\/\d+\?text=/)
  const opened = guest.waitForEvent('popup')
  await paid.click()
  await (await opened).close()
  await expect(
    guest.getByText(
      'Thanks. The hotel will check its account and confirm your booking. Keep this page: it updates when they do.',
    ),
  ).toBeVisible()
  await page.context().clearCookies()

  // The desk at Kora Abuja: the guests who said they paid first.
  await signIn(page, `adaeze@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'Kora Abuja' })
  await page.goto('/transfers')
  await expect(page.getByRole('heading', { name: 'Transfers to confirm', level: 1 })).toBeVisible()
  const confirms = page.getByRole('button', { name: /^Confirm payment from / })
  await expect(confirms.first()).toHaveAccessibleName(/^Confirm payment from Chidi Nwosu/)
  await expect(
    page.getByRole('button', { name: /^Confirm payment from Aisha Lawal/ }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: /^Confirm payment from Funke Bello/ }),
  ).toBeVisible()

  await confirms.first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('In the bank account, look for')).toBeVisible()
  const submit = dialog.getByRole('button', {
    name: "Confirm payment — I've seen this in the bank account",
  })
  await submit.click()
  // Nothing goes until the reference is typed and the box ticked.
  await expect(dialog.locator('[aria-invalid="true"]').first()).toBeVisible()
  await dialog.getByLabel('Session reference').fill('000013261225101500009876')
  await dialog.getByRole('checkbox').check()
  await submit.click()
  // Adaeze has no shift open at Kora Abuja: a transfer is taken on a shift, like any payment.
  await expect(page.getByText('Open a shift to take payments.').first()).toBeVisible()
})
