// Pay on the booking site (spec: docs/specs/stage-4-site-payments.md), on the demo group with Demo
// Paystack. Desktop: Tunde switches Victoria Island's deposit to the first night; a guest sees the
// deposit, the fee and the button, pays on Demo Paystack and lands on Paid; Chiamaka sees the
// payment on the reservation, and Bayo Adeyemi's unpaid booking released. Phone: a guest tries
// again before paying the deposit; the pages fit with no sideways scroll.
import { type Browser, expect, type Page, test } from '@playwright/test'
import { SITE_PAYMENT_RULES } from '@vento/shared'
import { lagosDay, roomsAt, seedDemoGroup, signIn, siteOf } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function asGuest(browser: Browser, url: string) {
  const context = await browser.newContext()
  const guest = await context.newPage()
  await guest.goto(url)
  return { guest, close: () => context.close() }
}

async function bookFirstRoom(guest: Page, first: string, last: string, phone: string) {
  await guest
    .getByRole('button', { name: /^Book .+, Best available$/ })
    .first()
    .click()
  await expect(guest.getByRole('heading', { name: 'Your details' })).toBeVisible()
  await guest.getByLabel('First name').fill(first)
  await guest.getByLabel('Last name').fill(last)
  await guest.getByLabel('Phone · WhatsApp').fill(phone)
  await guest.getByRole('radio', { name: /^Guarantee my room/ }).check()
}

async function noSidewaysScroll(page: Page) {
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(wide).toBe(false)
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('a first-night deposit paid on Demo Paystack, seen at the desk', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`site-payments-${testInfo.project.name}`, PASSWORD)
    const site = siteOf(domain, 'vi')
    await signedIn(page, 'tunde', domain)

    // Settings: the seed's first-night deposit.
    await page.goto('/rates/booking-site')
    await expect(page.getByRole('heading', { name: 'Payment' })).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Deposit' })).toBeChecked()
    await expect(page.getByRole('radio', { name: 'First night' })).toBeChecked()
    await page.getByRole('button', { name: 'Save payment' }).click()
    await expect(page.getByText('The site asks for a deposit')).toBeVisible()

    // The guest: the deposit, Paystack's fee (the guest pays it here) and the button.
    const { guest, close } = await asGuest(browser, roomsAt(site, lagosDay(20), lagosDay(23)))
    await expect(guest.getByRole('heading', { name: 'Choose your room' })).toBeVisible()
    await expect(
      guest.getByText(/^Reserve free, or pay ₦[\d,.]+ to guarantee it$/).first(),
    ).toBeVisible()
    await bookFirstRoom(guest, 'Halima', 'Sule', '+234 803 555 0161')
    await expect(
      guest.getByText(/^Pay ₦[\d,.]+ now \(deposit\) · ₦[\d,.]+ at the hotel$/),
    ).toBeVisible()
    await expect(guest.getByText(/^Paystack fee ₦/)).toBeVisible()
    await guest.getByRole('button', { name: /^Confirm and pay ₦/ }).click()

    // Demo Paystack, then Paid.
    const demo = guest.getByRole('group', { name: 'Demo Paystack' })
    await expect(demo).toBeVisible()
    await expect(guest.getByText(/^Pay ₦.+ by \d\d:\d\d to keep this booking\.$/)).toBeVisible()
    await demo.getByRole('button', { name: /^Pay ₦/ }).click()
    await expect(guest.getByRole('heading', { name: "You're booked, Halima" })).toBeVisible()
    await expect(guest.getByText(/^Paid ₦.+ · ₦.+ due at the hotel\./)).toBeVisible()
    await close()

    // The desk: paid on the site on the reservation; Bayo Adeyemi's unpaid booking released.
    await page.context().clearCookies()
    await signedIn(page, 'chiamaka', domain)
    await page.goto('/reservations?view=all&q=Sule')
    await page
      .getByRole('link', { name: /Halima Sule/ })
      .first()
      .click()
    await expect(page.getByText('Paid on the booking site')).toBeVisible()
    await page.goto('/reservations?view=all&q=Adeyemi')
    await page
      .getByRole('link', { name: /Bayo Adeyemi/ })
      .first()
      .click()
    await expect(page.getByText('Released · payment not completed')).toBeVisible()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Desktop has its own test above.')

  test('tries again, then pays the deposit', async ({ page }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`site-payments-${testInfo.project.name}`, PASSWORD)
    const site = siteOf(domain, 'vi')
    await page.goto(roomsAt(site, lagosDay(25), lagosDay(27)))
    await expect(page.getByRole('heading', { name: 'Choose your room' })).toBeVisible()
    await noSidewaysScroll(page)
    await bookFirstRoom(page, 'Musa', 'Danjuma', '+234 806 555 0102')
    await expect(page.getByText(/^Pay ₦[\d,.]+ now \(deposit\)/)).toBeVisible()
    await noSidewaysScroll(page)
    await page.getByRole('button', { name: /^Confirm and pay ₦/ }).click()
    await expect(page.getByRole('group', { name: 'Demo Paystack' })).toBeVisible()
    await noSidewaysScroll(page)
    // A new Paystack transaction: back on this page (Demo Paystack) once it's made. Try again opens
    // at most one per booking every few seconds (sooner is "Paystack is opening your payment"), so
    // the guest comes back to it after that gap, as one back from a failed payment would.
    await page.waitForTimeout(SITE_PAYMENT_RULES.retryGapSeconds * 1000)
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith('/check')),
      page.getByRole('button', { name: 'Try again' }).click(),
    ])
    await page
      .getByRole('group', { name: 'Demo Paystack' })
      .getByRole('button', { name: /^Pay ₦/ })
      .click()
    await expect(page.getByRole('heading', { name: "You're booked, Musa" })).toBeVisible()
    await expect(page.getByText(/^Paid ₦.+ · ₦.+ due at the hotel\./)).toBeVisible()
    await noSidewaysScroll(page)
  })
})
