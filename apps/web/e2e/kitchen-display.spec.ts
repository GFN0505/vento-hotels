// Kitchen display and tickets (spec: docs/specs/stage-3-kitchen-display.md), on the demo group.
// Desktop: the owner registers this browser as a kitchen display for KITCHEN-1 and GRILL-1 in Settings
// › Devices and opens it: the seeded Calabash tables 7, 8 and 14 are there (14 "Printed offline"),
// an order Emeka sends shows within a few seconds with its choices and note, and Bump clears it.
// Phone: Emeka sends with no connection, the tablet shows the tickets it printed, and once he's back
// online the display shows the order as "Printed offline". No sideways scroll on the phone.
import { type Browser, expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

const ticket = (page: Page, table: string, station = 'KITCHEN-1|GRILL-1') =>
  page.getByRole('listitem', {
    name: new RegExp(`^Table ${table} · \\d+ covers? (${station}) · `),
  })

// The owner makes this browser KDS-VI-09 through the register dialog, then opens the display.
async function openDisplay(page: Page, domain: string) {
  await signIn(page, `adaeze@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await page.goto('/settings/devices')
  await page.getByRole('button', { name: 'Register this device' }).click()
  const register = page.getByRole('dialog', { name: 'Register this device' })
  const hotel = register.getByLabel('Hotel')
  if (await hotel.isVisible()) await hotel.selectOption({ label: 'Kora Victoria Island' })
  await register.getByLabel('Name', { exact: true }).fill('KDS-VI-09')
  await register.getByLabel("What it's for").selectOption({ label: 'Kitchen display' })
  await register.getByRole('button', { name: 'Register' }).click()
  await expect(register.getByText('Choose the stations it shows')).toBeVisible()
  await register.getByLabel('KITCHEN-1').check()
  await register.getByLabel('GRILL-1').check()
  await register.getByRole('button', { name: 'Register' }).click()
  await page
    .getByRole('dialog', { name: 'KDS-VI-09 is registered' })
    .getByRole('button', { name: 'Open kitchen display' })
    .click()
  await expect(page).toHaveURL(/\/kitchen$/)
  await expect(page.getByRole('heading', { name: 'Kitchen', level: 1 })).toBeVisible()
}

// Emeka on his own sign-in in a second browser, at Calabash.
async function emekaAtCalabash(browser: Browser, domain: string, isMobile: boolean) {
  const context = await browser.newContext(
    isMobile ? { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true } : {},
  )
  const page = await context.newPage()
  await signIn(page, `emeka@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await page.goto('/pos')
  await page.getByRole('button', { name: /^Calabash restaurant/ }).click()
  await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible()
  return { context, page }
}

async function orderTable(page: Page, table: string, seats: number, isMobile: boolean) {
  await page.getByRole('button', { name: `Table ${table} Free · ${seats}` }).click()
  await page
    .getByRole('dialog', { name: `Covers for table ${table}` })
    .getByRole('button', { name: 'Open table' })
    .click()
  await page.getByRole('button', { name: 'Grills', exact: true }).click()
  await page.getByRole('button', { name: /^Suya platter ₦/ }).click()
  if (isMobile) await page.getByRole('button', { name: 'Check · 1' }).click()
  await page
    .getByRole('complementary', { name: 'Check' })
    .getByRole('button', { name: 'Send 1 to kitchen' })
    .click()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('a kitchen display shows its tickets as they are sent, and Bump clears one', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`kds-${testInfo.project.name}`, PASSWORD)
    await openDisplay(page, domain)
    // Dark by default, nothing chosen on this browser.
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(
      true,
    )

    // The seed's tables, oldest first, with choices, the note and the offline print.
    await expect(ticket(page, '7')).toBeVisible()
    const eight = ticket(page, '8', 'KITCHEN-1')
    await expect(eight.getByText('1 × Grilled tilapia')).toBeVisible()
    await expect(eight.getByText('Fried plantain')).toBeVisible()
    await expect(eight.getByText('No bones for the child')).toBeVisible()
    await expect(ticket(page, '14').getByText('Printed offline')).toBeVisible()
    await expect(page.getByText('₦')).toHaveCount(0)
    await expect(page.getByRole('complementary', { name: 'All day' })).toContainText('Suya platter')

    // Emeka sends table 3 from his tablet: it's on the display within a few seconds.
    const emeka = await emekaAtCalabash(browser, domain, false)
    await orderTable(emeka.page, '3', 4, false)
    await expect(ticket(page, '3').getByText('1 × Suya platter')).toBeVisible({ timeout: 5_000 })

    // Bump: gone from this display.
    await page.getByRole('button', { name: 'Bump Table 7 · KITCHEN-1' }).click()
    await expect(ticket(page, '7')).toHaveCount(0)
    await page.reload()
    await expect(eight).toBeVisible()
    await expect(ticket(page, '7')).toHaveCount(0)
    await emeka.context.close()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('a Send with no connection prints on the tablet and shows as Printed offline', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`kds-phone-${testInfo.project.name}`, PASSWORD)
    await openDisplay(page, domain)
    await expect(ticket(page, '7')).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)

    const emeka = await emekaAtCalabash(browser, domain, true)
    await emeka.context.setOffline(true)
    await expect(
      emeka.page.getByText("Offline — changes will sync when you're back online."),
    ).toBeVisible()
    await orderTable(emeka.page, '5', 4, true)
    const printed = emeka.page.getByRole('dialog', { name: 'Kitchen tickets printed here' })
    await expect(printed).toBeVisible()
    await expect(
      printed.getByText(/If nothing came out of the printer, take these tickets to the kitchen\./),
    ).toBeVisible()
    await expect(
      printed.frameLocator('iframe[title="Kitchen tickets"]').getByText('1 × SUYA PLATTER'),
    ).toBeVisible()
    await printed.getByRole('button', { name: 'Done' }).click()
    // Nothing reaches the display until the tablet is back online.
    await page.waitForTimeout(2_000)
    await expect(ticket(page, '5')).toHaveCount(0)

    await emeka.context.setOffline(false)
    await expect(ticket(page, '5').getByText('Printed offline')).toBeVisible({ timeout: 30_000 })
    await expect(ticket(page, '5').getByText('1 × Suya platter')).toBeVisible()
    await emeka.context.close()
  })
})
