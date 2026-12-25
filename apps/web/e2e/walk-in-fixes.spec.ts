// The walk-in fixes from the 24 Dec booking and payments test (P2-1, P2-2, P2-3, P2-7) on the
// demo group: a departure typed digit by digit, the room kept or replaced when the dates change, a
// discount that's too high, and an empty form that marks and focuses each problem.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function walkIn(page: Page, domain: string) {
  await page.addInitScript(() => localStorage.setItem('vento.printCard', 'off'))
  await signIn(page, `chiamaka@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await page.goto('/walk-in')
  await expect(page.getByRole('heading', { name: 'Walk-in', level: 1 })).toBeVisible()
}

// A date field reads digits in the browser's own order, which on CI's Linux is month first whatever
// the test's locale: ask a spare field.
async function typesDayFirst(page: Page): Promise<boolean> {
  await page.evaluate(() => {
    const spare = Object.assign(document.createElement('input'), { type: 'date', id: 'spare-date' })
    document.body.append(spare)
    spare.focus()
  })
  await page.keyboard.type('01022026')
  return page.evaluate(() => {
    const spare = document.querySelector<HTMLInputElement>('#spare-date')
    spare?.remove()
    return spare?.value === '2026-02-01'
  })
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Typing into a date field differs on the phone.')
  // Day, month, year, as the tester typed 26122026.
  test.use({ locale: 'en-GB' })

  test('types the departure, keeps or replaces the room, and refuses a 150% discount', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`walk-fixes-${testInfo.project.name}`, PASSWORD)
    await walkIn(page, domain)
    await page.getByRole('button', { name: /^Standard Queen/ }).click()
    const checkIn = page.getByRole('button', { name: /^Check in to \d+/ })
    await expect(checkIn).toBeVisible()
    const roomBefore = (await checkIn.textContent())?.match(/\d+/)?.[0] ?? ''

    // P2-1: typed digit by digit.
    await page.getByRole('button', { name: 'Dates and guests' }).click()
    const departure = page.getByLabel('Departure')
    const arrival = await departure.getAttribute('min').then((min) => {
      const day = new Date(`${min}T00:00:00Z`)
      day.setUTCDate(day.getUTCDate() - 1)
      return day
    })
    const target = new Date(arrival)
    target.setUTCDate(target.getUTCDate() + 2)
    const mm = String(target.getUTCMonth() + 1).padStart(2, '0')
    const dd = String(target.getUTCDate()).padStart(2, '0')
    const dayMonth = (await typesDayFirst(page)) ? `${dd}${mm}` : `${mm}${dd}`
    await departure.click()
    await page.keyboard.press('Home')
    await page.keyboard.type(`${dayMonth}${target.getUTCFullYear()}`)
    await expect(departure).toHaveValue(target.toISOString().slice(0, 10))
    await expect(page.getByText(/· 2 nights ·/)).toBeVisible()

    // P2-2: the room stays if it's still free; otherwise another is named.
    const after = (await checkIn.textContent())?.match(/\d+/)?.[0] ?? ''
    if (after !== roomBefore) {
      await expect(
        page.getByText(
          `Room ${roomBefore} isn’t free for these dates. ${after} is assigned instead.`,
        ),
      ).toBeVisible()
    }
    await expect(checkIn).toBeVisible()

    // P2-3: too high says so on the field, and the total never hangs on "Pricing…".
    await page.getByRole('button', { name: 'Discount or change rate' }).click()
    await page.getByLabel('Discount', { exact: true }).fill('150')
    await expect(page.getByText('Discount must be between 0 and 100%')).toBeVisible()
    await expect(page.getByText('Pricing…')).toHaveCount(0)
  })

  test('an empty walk-in marks every problem, goes to the first, and clears each as fixed', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`walk-checks-${testInfo.project.name}`, PASSWORD)
    await walkIn(page, domain)
    await page.getByRole('button', { name: /^Standard Queen/ }).click()
    const checkIn = page.getByRole('button', { name: /^Check in to \d+/ })
    await expect(checkIn).toBeEnabled()
    // Decision 0054: a one-night walk-in never asks a reason for the season's minimum stay.
    await expect(page.getByLabel('Reason for booking through the min stay')).toHaveCount(0)
    await checkIn.click()
    const phone = page.getByLabel('Phone · finds returning guests')
    await expect(phone).toBeFocused()
    await expect(phone).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByLabel('Last name')).toHaveAttribute('aria-invalid', 'true')
    const alert = page.getByRole('alert').filter({ hasText: /more to fix|Enter a phone/ })
    await expect(alert).toContainText('Enter a phone number, so the hotel can reach the guest.')
    await phone.fill('0803 412 7795')
    await expect(phone).not.toHaveAttribute('aria-invalid', 'true')
    await expect(
      page.getByText('Enter a phone number, so the hotel can reach the guest.'),
    ).toHaveCount(0)
  })

  test('shares the reservation discount panel, shows "from", and keeps the form on leaving', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`walk-more-${testInfo.project.name}`, PASSWORD)
    await walkIn(page, domain)
    const queen = page.getByRole('button', { name: /^Standard Queen/ })
    // P2-6: the card's price is the lowest plan's.
    await expect(queen).toContainText('from ₦')
    await queen.click()
    await expect(page.getByRole('button', { name: /^Check in to \d+/ })).toBeEnabled()

    // P2-4, L-5: the same panel as New reservation, Discount focused, with the member's limit.
    await page.getByRole('button', { name: 'Discount or change rate' }).click()
    const percent = page.getByLabel('Discount', { exact: true })
    await expect(percent).toBeFocused()
    await expect(page.getByLabel('Rate per night')).toBeVisible()
    await expect(page.getByLabel('Amount off stay')).toBeVisible()
    await expect(page.getByText(/^Your limit: \d+%$/)).toBeVisible()
    // L-3: a negative discount marks the field, as 150 does.
    await percent.fill('-10')
    await expect(percent).toHaveAttribute('aria-invalid', 'true')
    await percent.fill('5')
    await expect(
      page.getByText(/Pick a reason\. The price changes once it has one\./),
    ).toBeVisible()

    // P2-9: leaving and coming back keeps what was typed.
    await page.getByLabel('Phone · finds returning guests').fill('0803 412 7796')
    await page.getByLabel('Last name').fill('Draftkept')
    // In the app, as staff leave it (a full reload starts afresh: the draft is in memory only).
    await page.getByRole('link', { name: 'Front desk' }).first().click()
    await expect(page).toHaveURL(/\/front-desk/)
    await expect(page.getByRole('heading', { name: 'Walk-in', level: 1 })).toHaveCount(0)
    await page.goBack()
    await page.getByLabel('Last name').waitFor()
    await expect(
      page.getByText('Your walk-in from earlier is back.', { exact: false }),
    ).toBeVisible()
    await expect(page.getByLabel('Last name')).toHaveValue('Draftkept')
    await expect(page.getByLabel('Phone · finds returning guests')).toHaveValue('0803 412 7796')
  })
})
