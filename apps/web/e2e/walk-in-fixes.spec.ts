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

    // P2-1: typed digit by digit, day first.
    await page.getByRole('button', { name: 'Change dates' }).click()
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
    await departure.click()
    await page.keyboard.press('Home')
    await page.keyboard.type(`${dd}${mm}${target.getUTCFullYear()}`)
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
    await page.getByRole('button', { name: 'Change rate' }).click()
    await page.getByLabel('Discount (%)').fill('150')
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
    // Once the price is in, the min stay reason shows if the season needs one.
    const checkIn = page.getByRole('button', { name: /^Check in to \d+/ })
    await expect(checkIn).toBeEnabled()
    const minStay = page.getByLabel('Reason for booking through the min stay')
    if (await minStay.isVisible()) await minStay.fill('Walk-in for one night')
    await checkIn.click()
    const phone = page.getByLabel('Phone · finds returning guests')
    await expect(phone).toBeFocused()
    await expect(phone).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByLabel('Last name')).toHaveAttribute('aria-invalid', 'true')
    const alert = page.getByRole('alert').filter({ hasText: /to fix above|Enter a phone/ })
    await expect(alert).toContainText('Enter a phone number, so the hotel can reach the guest.')
    await phone.fill('0803 412 7795')
    await expect(phone).not.toHaveAttribute('aria-invalid', 'true')
    await expect(
      page.getByText('Enter a phone number, so the hotel can reach the guest.'),
    ).toHaveCount(0)
  })
})
