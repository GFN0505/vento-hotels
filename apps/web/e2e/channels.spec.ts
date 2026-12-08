// Channel manager (spec: docs/specs/stage-4-channel-send.md), on the demo group with Demo channels.
// Desktop: Tunde (GM) sees Victoria Island connected and mapped, the sync log with the retried
// push; Chiamaka sells an Executive King at the desk and the push shows in the log and the Rate
// calendar says channels are up to date. Phone: disconnect with a reason, connect again (the
// mapping is kept), Full resync, with no sideways scroll.
import { expect, type Page, test } from '@playwright/test'
import { lagosDay, outsideFestive, seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function sellExecutiveKing(page: Page) {
  const [arrival, departure] = outsideFestive(lagosDay(20), 1)
  await page.goto('/reservations')
  await page.getByRole('heading', { name: 'Reservations', level: 1 }).waitFor()
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog', { name: 'New reservation' })
  await sheet.getByLabel('Arrival').fill(arrival)
  await sheet.getByLabel('Departure').fill(departure)
  await sheet.getByLabel('Adults').fill('1')
  await sheet.getByLabel('Adults').press('Enter')
  await expect(sheet.getByText('Left per night').first()).toBeVisible()
  const show = sheet.getByRole('button', { name: /plans? for Executive King$/ })
  if (await show.isVisible()) await show.click()
  await sheet
    .getByRole('radio', { name: /^Best available/ })
    .first()
    .check()
  await expect(sheet.getByText(/total for the stay/).first()).toBeVisible()
  await expect(async () => {
    await sheet.getByRole('button', { name: 'Continue to guest' }).click()
    await expect(sheet.getByLabel('First name')).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await sheet.getByLabel('First name').fill('Femi')
  await sheet.getByLabel('Last name').fill('Adebayo')
  await sheet.getByRole('textbox', { name: 'Phone', exact: true }).fill('+234 803 555 0199')
  await sheet.getByRole('button', { name: 'Continue to review' }).click()
  await sheet.getByRole('button', { name: /^Book · / }).click()
  await expect(page.getByRole('heading', { name: 'Femi Adebayo' })).toBeVisible()
  return arrival
}

// "28 Dec 2026", as the sync log writes a night (formatRateDate).
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')
const night = (date: string) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return `${d} ${MONTHS[m - 1]} ${y}`
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('connected and mapped, a desk booking pushed, the log and the calendar line', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`channels-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'tunde', domain)

    await page.goto('/rates/channels')
    await expect(page.getByRole('heading', { name: 'Channels', level: 1 })).toBeVisible()
    await expect(page.getByText('Connected · Demo channels')).toBeVisible()
    const booking = page.getByRole('region', { name: 'Booking.com' })
    await expect(booking.getByRole('checkbox', { name: /Executive King/ }).first()).toBeChecked()

    await page.getByRole('tab', { name: 'Sync log' }).click()
    await expect(page.getByText(/^Sent on attempt 2\./)).toBeVisible()
    await expect(page.getByRole('cell', { name: /Full resync/ })).toBeVisible()

    const desk = await browser.newContext()
    const chiamaka = await desk.newPage()
    await signedIn(chiamaka, 'chiamaka', domain)
    const sold = await sellExecutiveKing(chiamaka)
    await desk.close()

    // Debounced a few seconds, then sent: the log shows it.
    await expect(async () => {
      await page.reload()
      const row = page
        .locator('tr')
        .filter({ hasText: `Executive King · ${night(sold)}` })
        .first()
      await expect(row.getByText('Sent', { exact: true })).toBeVisible({ timeout: 2_000 })
      await expect(row.getByText('availability')).toBeVisible({ timeout: 1_000 })
    }).toPass({ timeout: 60_000 })

    await page.goto('/rates/calendar')
    await expect(page.getByText(/^Channels up to date · /)).toBeVisible()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Desktops have their own test above.')

  test('disconnect with a reason, connect again with the mapping kept, and a full resync', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000)
    const domain = seedDemoGroup(`channels-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'tunde', domain)
    await page.goto('/rates/channels')
    await expect(page.getByText('Connected · Demo channels')).toBeVisible()

    await page.getByRole('button', { name: 'Disconnect' }).click()
    const dialog = page.getByRole('dialog', { name: 'Disconnect channels?' })
    await dialog.getByLabel('Why are you disconnecting?').fill('Changing the Channex account')
    await dialog.getByRole('button', { name: 'Disconnect' }).click()
    await expect(
      page.getByText('Disconnected. Nothing more is sent to your channels.'),
    ).toBeVisible()
    await expect(page.getByText(/“Changing the Channex account”/)).toBeVisible()

    await page.getByRole('radio', { name: 'Demo channels' }).check()
    await page.getByRole('button', { name: 'Connect' }).click()
    await expect(page.getByText('Connected to Demo channels')).toBeVisible()
    const booking = page.getByRole('region', { name: 'Booking.com' })
    await expect(booking.getByRole('checkbox', { name: /Deluxe King/ }).first()).toBeChecked()

    await page.getByRole('button', { name: 'Full resync' }).click()
    await page
      .getByRole('dialog', { name: 'Full resync?' })
      .getByRole('button', { name: 'Full resync' })
      .click()
    await expect(page.getByText('Full resync queued.')).toBeVisible()

    const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    expect(wide).toBe(false)
  })
})
