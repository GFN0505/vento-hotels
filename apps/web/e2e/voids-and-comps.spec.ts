// Voids after send and comps (spec: docs/specs/stage-3-voids-and-comps.md), on the demo group.
// Desktop: on a Calabash tablet Emeka sends table 2, voids the Asun after send with Femi's PIN on the
// same tablet, then with no connection comps the Chapman with Femi's PIN checked on the tablet; it
// syncs when the connection is back. Phone: Femi on his own sign-in voids and comps on his own
// permission, with no PIN (plan ⚑ 6). No sideways scroll on the phone.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'
const FEMI_PIN = '7430'

async function enterPin(page: Page, pin: string) {
  for (const digit of pin) await page.getByRole('button', { name: digit, exact: true }).click()
}

const tile = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name} ₦`) })
const check = (page: Page) => page.getByRole('complementary', { name: 'Check' })

async function signOut(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: /^Account:/ }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/sign-in/)
}

// The owner registers this browser as a tablet at Victoria Island; Femi sets it to Calabash; Emeka
// signs in with his PIN.
async function tabletWithEmeka(page: Page, domain: string, name: string) {
  await signIn(page, `adaeze@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  const response = await page.request.post('/rpc/properties/list', {
    data: { json: { pageSize: 100 } },
  })
  const body = (await response.json()) as { json: { items: { id: string; name: string }[] } }
  const vi = body.json.items.find((item) => item.name === 'Kora Victoria Island')?.id
  const registered = await page.request.post('/rpc/devices/register', {
    data: { json: { name, kind: 'pos', propertyId: vi } },
  })
  expect(registered.status()).toBe(200)
  await signOut(page)
  await signIn(page, `femi@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await page.goto('/restaurant')
  await page.getByRole('link', { name: 'Orders' }).click()
  await page.getByRole('button', { name: /^Calabash restaurant/ }).click()
  await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible()
  await signOut(page)
  await page.goto('/lock')
  await page.getByRole('button', { name: /Emeka N\./ }).click()
  await enterPin(page, '1586')
  await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test("a waiter voids after send and comps with the F&B manager's PIN, online and offline", async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(240_000)
    const domain = seedDemoGroup(`voids-${testInfo.project.name}`, PASSWORD)
    // The tablet's clock runs 3 minutes behind, so the offline comp reaches Vento as a late outbox
    // replay (the server accepts a PIN checked on the tablet only then).
    await page.clock.install({ time: new Date(Date.now() - 3 * 60_000) })
    await tabletWithEmeka(page, domain, 'POS-VI-08')

    await page.getByRole('button', { name: /^Table 2 Free/ }).click()
    await page
      .getByRole('dialog', { name: 'Covers for table 2' })
      .getByRole('button', { name: 'Open table' })
      .click()
    await page.getByRole('button', { name: 'Grills', exact: true }).click()
    await tile(page, 'Asun').click()
    await page.getByRole('button', { name: 'Drinks', exact: true }).click()
    await tile(page, 'Chapman').click()
    await check(page).getByRole('button', { name: 'Send 2 to kitchen' }).click()
    await expect(check(page).getByText(/^Sent \d\d:\d\d$/)).toBeVisible()
    await expect(check(page).getByText('₦16,000.00')).toBeVisible()

    // Void the Asun after send: a reason, then Femi's PIN on this tablet.
    await check(page)
      .getByRole('button', { name: /^1 Asun/ })
      .click()
    await check(page).getByRole('button', { name: 'Void' }).click()
    const voiding = page.getByRole('dialog', { name: 'Void Asun? Why?' })
    await voiding.getByText('Guest changed mind').click()
    await voiding.getByLabel('Note (optional)').fill('Kitchen had not started')
    await voiding.getByText('Femi Adeyemi · F&B manager').click()
    await expect(voiding.getByText('Femi, enter your PIN')).toBeVisible()
    await enterPin(page, '0000')
    await voiding.getByRole('button', { name: 'Approve void' }).click()
    await expect(voiding.getByText(/That PIN didn't match/)).toBeVisible()
    await enterPin(page, FEMI_PIN)
    await voiding.getByRole('button', { name: 'Approve void' }).click()
    await expect(page.getByText('Asun voided. The kitchen gets a VOID ticket.')).toBeVisible()
    await expect(check(page).getByText('₦6,000.00').first()).toBeVisible()
    await expect(check(page).getByRole('button', { name: /^1 Asun/ })).toHaveCount(0)

    // With no connection: comp the Chapman, Femi's PIN checked on the tablet.
    await context.setOffline(true)
    await expect(
      page.getByText("Offline — changes will sync when you're back online."),
    ).toBeVisible()
    await check(page)
      .getByRole('button', { name: /^1 Chapman/ })
      .click()
    await check(page).getByRole('button', { name: 'Comp' }).click()
    const comping = page.getByRole('dialog', { name: 'Comp Chapman? Why?' })
    await comping.getByText('Service delay').click()
    await comping.getByText('Femi Adeyemi · F&B manager').click()
    await enterPin(page, FEMI_PIN)
    await comping.getByRole('button', { name: 'Approve comp' }).click()
    await expect(page.getByText('Chapman comped')).toBeVisible({ timeout: 20_000 })
    await expect(check(page).getByText('Comp · ₦6,000.00 · Service delay')).toBeVisible()
    await expect(check(page).getByText('₦0.00').first()).toBeVisible()

    // Back online it syncs; the server checked Femi again and keeps the comp.
    await context.setOffline(false)
    await expect(
      page.getByText("Offline — changes will sync when you're back online."),
    ).toHaveCount(0)
    await page.getByRole('button', { name: 'Back to tables' }).click()
    await expect(page.getByRole('button', { name: /^Table 2 \d+ · \d+ min$/ })).toBeVisible({
      timeout: 30_000,
    })
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('the F&B manager voids after send and comps on his own permission, with no PIN', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`voids-phone-${testInfo.project.name}`, PASSWORD)
    await signIn(page, `femi@${domain}`, PASSWORD)
    await page.getByRole('heading', { name: /^Good/ }).waitFor()
    await page.goto('/pos')
    await page.getByRole('button', { name: /^Calabash restaurant/ }).click()
    await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible()
    await page.getByRole('button', { name: /^Table 3 Free/ }).click()
    await page
      .getByRole('dialog', { name: 'Covers for table 3' })
      .getByRole('button', { name: 'Open table' })
      .click()
    await page.getByRole('button', { name: 'Drinks', exact: true }).click()
    await tile(page, 'Chapman').click()
    await tile(page, 'Star lager').click()
    await page.getByRole('button', { name: 'Check · 2' }).click()
    await check(page).getByRole('button', { name: 'Send 2 to kitchen' }).click()
    await expect(check(page).getByText(/^Sent \d\d:\d\d$/)).toBeVisible()

    await check(page)
      .getByRole('button', { name: /^1 Star lager/ })
      .click()
    await check(page).getByRole('button', { name: 'Void' }).click()
    const voiding = page.getByRole('dialog', { name: 'Void Star lager? Why?' })
    await expect(voiding.getByText('Approving manager')).toHaveCount(0)
    await voiding.getByText('Entered on the wrong table').click()
    await voiding.getByRole('button', { name: 'Void Star lager' }).click()
    await expect(page.getByText('Star lager voided. The kitchen gets a VOID ticket.')).toBeVisible()

    await check(page)
      .getByRole('button', { name: /^1 Chapman/ })
      .click()
    await check(page).getByRole('button', { name: 'Comp' }).click()
    const comping = page.getByRole('dialog', { name: 'Comp Chapman? Why?' })
    await comping.getByText('Other').click()
    await comping.getByRole('button', { name: 'Comp Chapman' }).click()
    await expect(comping.getByText('Say why in a few words.')).toBeVisible()
    await comping.getByLabel('Why').fill('Birthday')
    await comping.getByRole('button', { name: 'Comp Chapman' }).click()
    await expect(check(page).getByText('Comp · ₦6,000.00 · Other: Birthday')).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
})
