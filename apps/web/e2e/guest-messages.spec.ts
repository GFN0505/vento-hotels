// Guest messages (spec: docs/specs/stage-4-guest-messages.md), on the demo group. Desktop: Tunde
// (GM) edits the confirmation's SMS and sends himself a test; a guest books on Victoria Island's
// site and the confirmation is in the log; Send again on Ngozi Eze's failed SMS. Phone: the log
// with Mr Mensah's read pre-arrival message, Send again, and the templates with no sideways scroll.
import { type Browser, expect, type Page, test } from '@playwright/test'
import { lagosDay, seedDemoGroup, signIn, siteOf } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function sendAgainToNgozi(page: Page) {
  await page.goto('/guests/messages?q=Ngozi')
  await expect(page.getByRole('heading', { name: 'Message log', level: 1 })).toBeVisible()
  const failed = page.locator('tr').filter({ hasText: 'Number not reachable' })
  await failed.getByRole('button', { name: 'Send again' }).click()
  await expect(page.getByText('Sending again to Ngozi Eze')).toBeVisible()
  await expect(page.getByText('Number not reachable')).toHaveCount(0)
}

async function bookOnSite(browser: Browser, site: string) {
  const context = await browser.newContext()
  const guest = await context.newPage()
  await guest.goto(`${site}?in=${lagosDay(5)}&out=${lagosDay(7)}&adults=2&children=0&step=rooms`)
  await guest
    .getByRole('button', { name: /^Book .+, Best available$/ })
    .first()
    .click()
  await guest.getByLabel('First name').fill('Kemi')
  await guest.getByLabel('Last name').fill('Bankole')
  await guest.getByLabel('Phone · WhatsApp').fill('+234 803 555 0142')
  await guest.getByLabel(/^Email/).fill('kemi.bankole@example.com')
  await guest.getByRole('button', { name: 'Confirm booking · Pay at the hotel' }).click()
  await expect(guest.getByRole('heading', { name: "You're booked, Kemi" })).toBeVisible()
  await context.close()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('edit a template and send a test, a site booking in the log, and Send again', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`messages-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'tunde', domain)

    await page.goto('/guests/messages/templates')
    await expect(page.getByRole('heading', { name: 'Message templates', level: 1 })).toBeVisible()
    const confirmation = page.getByRole('region', { name: 'Confirmation' })
    await expect(confirmation.getByText('Approved by Meta')).toBeVisible()
    await confirmation
      .getByLabel('SMS', { exact: true })
      .fill('Hello {guest_first_name}, you are booked at {hotel_name}. Ref {reservation_number}.')
    await confirmation.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Confirmation saved')).toBeVisible()
    await confirmation.getByRole('button', { name: 'Send me a test' }).click()
    const dialog = page.getByRole('dialog', { name: 'Send me a test: Confirmation' })
    await expect(dialog.getByLabel('Your email')).toHaveValue(`tunde@${domain}`)
    await dialog.getByRole('button', { name: 'Send test' }).click()
    await expect(page.getByText(/^Test sent by Email/)).toBeVisible()

    // The demo's site asks a deposit (brick 2); pay at the hotel keeps the guest's steps short.
    await page.goto('/rates/booking-site')
    await page.getByRole('radio', { name: 'At the hotel' }).check()
    await page.getByRole('button', { name: 'Save payment' }).click()
    await expect(page.getByText('Guests pay at the hotel')).toBeVisible()
    await bookOnSite(browser, siteOf(domain, 'vi'))

    await page.goto('/guests/messages?q=Kemi')
    const kemi = page.locator('tr').filter({ hasText: 'Kemi Bankole' })
    await expect(kemi.filter({ hasText: 'Confirmation' }).first()).toBeVisible()
    await expect(kemi.getByText('kemi.bankole@example.com')).toHaveCount(0)

    await sendAgainToNgozi(page)
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Desktop has its own test above.')

  test('the log with a read pre-arrival message, Send again, and the templates', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`messages-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'tunde', domain)

    await page.goto('/guests/messages?kind=pre_arrival')
    const mensah = page.locator('tr').filter({ hasText: 'Daniel Mensah' })
    await expect(mensah.getByText('Read', { exact: true })).toBeVisible()
    await sendAgainToNgozi(page)

    await page
      .getByRole('navigation', { name: 'Messages' })
      .getByRole('link', { name: 'Templates' })
      .click()
    await expect(page.getByRole('heading', { name: 'Message templates', level: 1 })).toBeVisible()
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    )
    expect(wide).toBe(false)
  })
})
