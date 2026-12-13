// Travel agents (spec: docs/specs/stage-4-travel-agents.md, "Tests"), on the demo group. Desktop:
// Tunde (GM, Victoria Island) adds Lagoon Tours, links it to the Agent net plan, books a guest for
// it with the agency's reference, and finds the booking on the agency's page. Phone: the list and
// Skyline's page with its bookings, with no sideways scroll.
import { expect, type Page, test } from '@playwright/test'
import { lagosDay, outsideFestive, seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function noSidewaysScroll(page: Page) {
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(wide).toBe(false)
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('add an agent, link a plan, book with it and open its bookings', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`agents-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'tunde', domain)

    await page.goto('/guests/agents')
    await expect(page.getByRole('heading', { name: 'Travel agents', level: 1 })).toBeVisible()
    await page.getByRole('button', { name: /New travel agent/ }).click()
    const sheet = page.getByRole('dialog', { name: 'New travel agent' })
    await sheet.getByLabel('Name').fill('Lagoon Tours')
    await sheet.getByLabel('Contact person').fill('Kemi Ade')
    await sheet.getByLabel('Commission % (for your records)').fill('8')
    await sheet.getByRole('button', { name: 'Add travel agent' }).click()
    await expect(page.getByRole('heading', { name: 'Lagoon Tours', level: 1 })).toBeVisible()
    await expect(page.getByText('No bookings from this agent yet.')).toBeVisible()

    // Link the Agent net plan to it.
    await page.goto('/rates/plans')
    await page
      .getByRole('link', { name: /Agent net/ })
      .first()
      .click()
    await page.getByRole('button', { name: 'Link travel agents' }).click()
    const link = page.getByRole('dialog', { name: 'Link travel agents to Agent net' })
    await link.getByLabel('Lagoon Tours').check()
    await link.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText(/Travel agents: .*Lagoon Tours/)).toBeVisible()

    // Book for Lagoon Tours at its rate.
    await page.goto('/reservations?sheet=new')
    const booking = page.getByRole('dialog', { name: 'New reservation' })
    const [arrival, departure] = outsideFestive(lagosDay(24), 2)
    await booking.getByLabel('Arrival').fill(arrival)
    await booking.getByLabel('Departure').fill(departure)
    await booking.getByLabel('Adults').fill('1')
    await booking.getByRole('combobox', { name: 'Travel agent' }).fill('lagoon')
    await booking.getByRole('option', { name: /^Lagoon Tours/ }).click()
    await booking.getByLabel("Agent's reference").fill('LT-1001')
    await booking.getByRole('button', { name: /^Continue/ }).click()
    await expect(booking.getByText("Lagoon Tours's rates").first()).toBeVisible()
    const show = booking.getByRole('button', { name: /plans? for Deluxe King$/ })
    if (await show.isVisible()) await show.click()
    await booking
      .getByRole('radio', { name: /^Agent net/ })
      .first()
      .check()
    await expect(async () => {
      await booking.getByRole('button', { name: 'Continue to guest' }).click()
      await expect(booking.getByLabel('First name')).toBeVisible({ timeout: 1_000 })
    }).toPass({ timeout: 15_000 })
    await booking.getByLabel('First name').fill('Tobi')
    await booking.getByLabel('Last name').fill('Okonkwo')
    await booking.getByRole('textbox', { name: 'Phone', exact: true }).fill('+234 803 555 0177')
    await booking.getByRole('button', { name: 'Continue to review' }).click()
    await expect(booking.getByText('Lagoon Tours · ref LT-1001')).toBeVisible()
    await booking.getByRole('button', { name: /^Book · / }).click()
    await expect(page.getByText(/^Booked VI-\d{4}-\d{4} for Tobi Okonkwo$/)).toBeVisible()
    await expect(page.getByText('ref LT-1001 · commission 8% (not tracked)')).toBeVisible()

    // The agency's page lists it.
    await page.getByRole('link', { name: 'Lagoon Tours' }).click()
    await expect(page.getByRole('heading', { name: 'Lagoon Tours', level: 1 })).toBeVisible()
    await expect(page.getByRole('link', { name: /Tobi Okonkwo/ })).toBeVisible()
    await expect(page.getByText('1 booking · 2 room nights')).toBeVisible()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Desktop has its own test above.')

  test("the list and an agent's bookings fit a phone", async ({ page }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`agents-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'tunde', domain)
    await page.goto('/guests/agents')
    await expect(page.getByRole('heading', { name: 'Travel agents', level: 1 })).toBeVisible()
    await page.getByRole('link', { name: /Skyline Travel & Tours/ }).click()
    await expect(
      page.getByRole('heading', { name: 'Skyline Travel & Tours', level: 1 }),
    ).toBeVisible()
    await expect(page.getByText('SKY-55790')).toBeVisible()
    await expect(page.getByText('2 bookings · 5 room nights')).toBeVisible()
    await noSidewaysScroll(page)
  })
})
