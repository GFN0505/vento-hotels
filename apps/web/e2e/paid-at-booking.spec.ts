// Decision 0053 on the demo group: a Non-refundable rate ("Paid in full at booking") is booked only
// with its payment taken in Book's own step, by cash or POS on an open shift.
import { expect, test } from '@playwright/test'
import { outsideFestive, seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'
const lagosToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())
const plusDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'The booking flow is covered on the phone elsewhere.')

  test('a Non-refundable booking takes its payment with Book, and refuses too little', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`paid-booking-${testInfo.project.name}`, PASSWORD)
    await signIn(page, `tunde@${domain}`, PASSWORD)
    await page.getByRole('heading', { name: /^Good/ }).waitFor()
    await page.goto('/cash')
    await page.getByRole('heading', { name: 'Open cashier shift' }).waitFor()
    await page.getByLabel('Notes of ₦1,000').fill('20')
    await page.getByRole('button', { name: /^Open shift · / }).click()
    await expect(page.getByRole('heading', { name: /^Cashier shift \d+ · / })).toBeVisible()

    await page.goto('/reservations')
    await page.getByRole('heading', { name: 'Reservations', level: 1 }).waitFor()
    await page.keyboard.press('n')
    const sheet = page.getByRole('dialog', { name: 'New reservation' })
    const [arrival, departure] = outsideFestive(plusDays(lagosToday(), 12), 2)
    await sheet.getByLabel('Arrival').fill(arrival)
    await sheet.getByLabel('Departure').fill(departure)
    await sheet.getByLabel('Adults').press('Enter')
    const show = sheet.getByRole('button', { name: /plans? for Deluxe King$/ })
    if (await show.isVisible()) await show.click()
    await sheet.getByRole('radio', { name: /^Non-refundable/ }).check()
    await expect(sheet.getByText(/total for the stay/).first()).toBeVisible()
    await expect(async () => {
      await sheet.getByRole('button', { name: 'Continue to guest' }).click()
      await expect(sheet.getByLabel('First name')).toBeVisible({ timeout: 1_000 })
    }).toPass({ timeout: 15_000 })
    await sheet.getByLabel('First name').fill('Bola')
    await sheet.getByLabel('Last name').fill('Paidnow')
    await sheet.getByRole('textbox', { name: 'Phone', exact: true }).fill('0803 412 7797')
    await sheet.getByRole('button', { name: 'Continue to review' }).click()

    const card = sheet.getByRole('region', { name: /^Paid at booking · ₦/ })
    await expect(card).toBeVisible()
    const book = sheet.getByRole('button', { name: /^Book · take ₦/ })
    await expect(book).toBeVisible()
    // Too little books nothing and says what is left to take.
    const amount = card.getByLabel('Amount', { exact: false }).first()
    await amount.fill('1000')
    await book.click()
    await expect(sheet.getByText(/more to take: this rate is paid at booking\./)).toBeVisible()
    await expect(sheet).toBeVisible()
  })
})
