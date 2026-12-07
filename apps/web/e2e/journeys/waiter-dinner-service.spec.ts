// Dinner service with a power cut (docs/journeys/waiter-dinner-service.md, "Becomes tests"), on the
// demo seed. Stage 3 brick 2 makes steps 1–3 and 7's ordering real: Emeka's PIN on a Calabash tablet
// registered for this run, table 4's order by seat (₦74,000.00) sent to the kitchen, and orders taken
// with no connection that sync once it is back. Tickets per station (KITCHEN-1, GRILL-1, BAR-2) are
// proven in apps/api/src/pos/orders.test.ts; the kitchen display and printing are brick 3. The other
// steps wait for their bricks. One serial run on the desktop project.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from '../support'

const PASSWORD = 'Demo-pass-42!'

test.describe.configure({ mode: 'serial' })
test.skip(({ isMobile }) => isMobile, 'One run, on the tablet-sized desktop project.')

let page: Page
const tile = (name: string) => page.getByRole('button', { name: new RegExp(`^${name} ₦`) })
const check = () => page.getByRole('complementary', { name: 'Check' })

test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(180_000)
  const domain = seedDemoGroup(`waiter-${testInfo.project.name}`, PASSWORD)
  page = await browser.newPage({ viewport: { width: 1194, height: 834 } })
  // The Calabash tablet: registered by the owner, its outlet chosen by Femi.
  await signIn(page, `adaeze@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  const hotels = await page.request.post('/rpc/properties/list', {
    data: { json: { pageSize: 100 } },
  })
  const body = (await hotels.json()) as { json: { items: { id: string; name: string }[] } }
  const vi = body.json.items.find((hotel) => hotel.name === 'Kora Victoria Island')?.id
  await page.request.post('/rpc/devices/register', {
    data: { json: { name: 'POS-VI-08', kind: 'pos', propertyId: vi } },
  })
  for (const who of ['adaeze', 'femi']) {
    if (who === 'femi') {
      await signIn(page, `femi@${domain}`, PASSWORD)
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      await page.goto('/pos')
      await page.getByRole('button', { name: /^Calabash restaurant/ }).click()
      await page.getByRole('heading', { name: 'Tables' }).waitFor()
    }
    await page.goto('/')
    await page.getByRole('button', { name: /^Account:/ }).click()
    await page.getByRole('button', { name: 'Sign out' }).click()
    await page.waitForURL(/\/sign-in/)
  }
})

test.afterAll(() => page?.close())

test('1 · Emeka signs in with his PIN and sees the Calabash table map', async () => {
  await page.goto('/lock')
  await expect(page.getByText('Calabash restaurant', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /Emeka N\./ }).click()
  for (const digit of '1586') await page.getByRole('button', { name: digit, exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible()
  for (const area of ['Main hall', 'Terrace', 'Private room']) {
    await expect(page.getByRole('region', { name: area })).toBeVisible()
  }
  await expect(page.getByText('Free 13')).toBeVisible()
})

test('2 · table 4 orders for 3 covers, seat by seat: ₦74,000.00', async () => {
  await page.getByRole('button', { name: 'Table 4 Free · 4' }).click()
  const covers = page.getByRole('dialog', { name: 'Covers for table 4' })
  await covers.getByRole('button', { name: 'Fewer covers' }).click()
  await covers.getByRole('button', { name: 'Open table' }).click()
  // The check exists on the tablet straight away.
  await expect(page.getByRole('heading', { name: 'Table 4' })).toBeVisible()
  const pick = (name: string) => page.getByRole('button', { name, exact: true })
  await pick('Seat 1').click()
  await tile('Jollof rice with chicken').click()
  await pick('Seat 2').click()
  await tile('Jollof rice with chicken').click()
  await pick('Seat 3').click()
  await pick('Grills').click()
  await tile('Suya platter').click()
  await pick('Soups').click()
  await tile('Goat meat pepper soup').click()
  await pick('Shared').click()
  await pick('Drinks').click()
  for (let i = 0; i < 3; i++) await tile('Star lager').click()
  await pick('Grills').click()
  await tile('Asun').click()
  await expect(check().getByText('Seat 3', { exact: true }).first()).toBeVisible()
  await expect(check().getByText('₦74,000.00')).toBeVisible()
})

test('3 · Send: every line turns Sent', async () => {
  await check().getByRole('button', { name: 'Send 8 to kitchen' }).click()
  await expect(check().getByText(/^Sent \d\d:\d\d$/)).toBeVisible()
  await expect(check().getByRole('button', { name: 'Nothing new to send' })).toBeDisabled()
  await expect(page.getByText(/^Check \d+ · opened/)).toBeVisible()
})

test.fixme('4 · void after send needs Femi’s PIN and is an exception (brick 4)', async () => {})
test.fixme('5 · Calabash table 12 posts ₦27,000.00 to Folio A, not Folio B', async () => {})
test.fixme('6 · split table 4 by seat and pay (brick 5)', async () => {})

test('7 · power and internet cut: orders keep going and sync when it is back', async () => {
  await page.getByRole('button', { name: 'Back to tables' }).click()
  await page.context().setOffline(true)
  await expect(page.getByText("Offline — changes will sync when you're back online.")).toBeVisible()
  await page.getByRole('button', { name: 'Table 11 Free · 4' }).click()
  await page
    .getByRole('dialog', { name: 'Covers for table 11' })
    .getByRole('button', { name: 'Open table' })
    .click()
  await page.getByRole('button', { name: 'Drinks', exact: true }).click()
  await tile('Chapman').click()
  await check().getByRole('button', { name: 'Send 1 to kitchen' }).click()
  await expect(check().getByText(/^Sent \d\d:\d\d · saved on this device$/)).toBeVisible()
  await page.context().setOffline(false)
  await expect(page.getByText(/^Check \d+ · opened/)).toBeVisible({ timeout: 30_000 })
  await expect(check().getByText(/^Sent \d\d:\d\d$/)).toBeVisible()
})

test.fixme('8 · Bill B on the POS terminal while offline (brick 5)', async () => {})
test.fixme('9 · Mr Mensah charges dinner to his room, offline (brick 6)', async () => {})
test.fixme('10 · two offline checks for table 9 both exist and need attention', async () => {})
test.fixme('11 · back online, the queue drains and the folio is right (bricks 5–6)', async () => {})
test.fixme('12 · close: blind count and outlet takings (brick 7)', async () => {})
test.fixme('13 · open bills block night audit (brick 8)', async () => {})
