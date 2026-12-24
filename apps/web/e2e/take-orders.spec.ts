// Take orders and send (spec: docs/specs/stage-3-take-orders.md), on the demo group. Desktop: the
// owner registers this browser as a tablet at Victoria Island, Femi chooses Calabash as its outlet,
// and Emeka signs in on the lock screen with his PIN: table 4 (3 covers, ₦74,000.00, a Chapman
// removed, Send), table 12 (Grilled tilapia with Fried plantain, ₦27,000.00). Phone: Emeka on his
// own sign-in picks Calabash, opens table 5, adds and sends with no connection, and it syncs when
// the connection is back. No sideways scroll on the phone.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function enterPin(page: Page, pin: string) {
  for (const digit of pin) await page.getByRole('button', { name: digit, exact: true }).click()
}

const tile = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name} ₦`) })

const check = (page: Page) => page.getByRole('complementary', { name: 'Check' })

async function hotelId(page: Page, name: string): Promise<string> {
  const response = await page.request.post('/rpc/properties/list', {
    data: { json: { pageSize: 100 } },
  })
  const body = (await response.json()) as { json: { items: { id: string; name: string }[] } }
  const hotel = body.json.items.find((item) => item.name === name)
  if (!hotel) throw new Error(`no hotel ${name}`)
  return hotel.id
}

async function signOut(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: /^Account:/ }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/sign-in/)
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('a tablet at Calabash: PIN, table 4 and table 12 ordered and sent', async ({
    page,
  }, testInfo) => {
    test.setTimeout(240_000)
    const domain = seedDemoGroup(`orders-${testInfo.project.name}`, PASSWORD)

    // The owner registers this browser as a Restaurant & bar tablet at Victoria Island.
    await signIn(page, `adaeze@${domain}`, PASSWORD)
    await page.getByRole('heading', { name: /^Good/ }).waitFor()
    const vi = await hotelId(page, 'Kora Victoria Island')
    const registered = await page.request.post('/rpc/devices/register', {
      data: { json: { name: 'POS-VI-09', kind: 'pos', propertyId: vi } },
    })
    expect(registered.status()).toBe(200)
    await signOut(page)

    // Femi, on his own sign-in at the tablet, chooses its outlet.
    await signIn(page, `femi@${domain}`, PASSWORD)
    await page.getByRole('heading', { name: /^Good/ }).waitFor()
    await page.goto('/restaurant')
    await page.getByRole('link', { name: 'Orders' }).click()
    await expect(page.getByRole('heading', { name: "Choose this tablet's outlet" })).toBeVisible()
    await page.getByRole('button', { name: /^Calabash restaurant/ }).click()
    await expect(page.getByText('POS-VI-09 opens at Calabash restaurant')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible()
    await signOut(page)

    // The lock screen names the outlet; Emeka's PIN opens the table map.
    await page.goto('/lock')
    await expect(page.getByText('Calabash restaurant', { exact: true })).toBeVisible()
    await expect(page.getByText('Kora Victoria Island · POS-VI-09')).toBeVisible()
    await page.getByRole('button', { name: /Emeka N\./ }).click()
    await enterPin(page, '1586')
    await expect(page).toHaveURL(/\/pos/)
    await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible()
    await expect(page.getByText('Free 13')).toBeVisible()

    // Table 4: 3 covers, the order by seat.
    await page.getByRole('button', { name: 'Table 4 Free · 4' }).click()
    const covers = page.getByRole('dialog', { name: 'Covers for table 4' })
    await covers.getByRole('button', { name: 'Fewer covers' }).click()
    await covers.getByRole('button', { name: 'Open table' }).click()
    await expect(page.getByRole('heading', { name: 'Table 4' })).toBeVisible()
    await page.getByRole('button', { name: 'Seat 1', exact: true }).click()
    await tile(page, 'Jollof rice with chicken').click()
    await page.getByRole('button', { name: 'Seat 2', exact: true }).click()
    await tile(page, 'Jollof rice with chicken').click()
    await page.getByRole('button', { name: 'Seat 3', exact: true }).click()
    await page.getByRole('button', { name: 'Grills', exact: true }).click()
    await tile(page, 'Suya platter').click()
    await page.getByRole('button', { name: 'Soups', exact: true }).click()
    await tile(page, 'Goat meat pepper soup').click()
    await page.getByRole('button', { name: 'Shared', exact: true }).click()
    await page.getByLabel('Find item').fill('lager')
    for (let i = 0; i < 3; i++) await tile(page, 'Star lager').click()
    await page.getByLabel('Find item').fill('')
    await page.getByRole('button', { name: 'Grills', exact: true }).click()
    await tile(page, 'Asun').click()
    await expect(check(page).getByText('₦74,000.00')).toBeVisible()
    await expect(check(page).getByText('Total · includes taxes and service charge')).toBeVisible()

    // A Chapman added by mistake is removed before it's sent.
    await page.getByRole('button', { name: 'Drinks', exact: true }).click()
    await tile(page, 'Chapman').click()
    await expect(check(page).getByText('₦80,000.00')).toBeVisible()
    await check(page)
      .getByRole('button', { name: /^1 Chapman/ })
      .click()
    await check(page).getByRole('button', { name: 'Void' }).click()
    const remove = page.getByRole('dialog', { name: 'Remove Chapman? Why?' })
    await remove.getByText('Guest changed mind').click()
    await remove.getByRole('button', { name: 'Remove Chapman' }).click()
    await expect(page.getByText('Chapman removed')).toBeVisible()
    await expect(check(page).getByText('₦74,000.00')).toBeVisible()

    await check(page).getByRole('button', { name: 'Send 8 to kitchen' }).click()
    await expect(check(page).getByText(/^Sent \d\d:\d\d$/)).toBeVisible()
    await expect(check(page).getByRole('button', { name: 'Nothing new to send' })).toBeDisabled()
    await expect(page.getByText(/^Check \d+ · opened/)).toBeVisible()
    // A sent line can be voided after send or comped (brick 4, voids-and-comps.spec.ts).
    await check(page)
      .getByRole('button', { name: /^1 Asun/ })
      .click()
    await expect(check(page).getByRole('button', { name: 'Comp' })).toBeVisible()

    // Back on the map: table 4 is seated with its covers and total.
    await page.getByRole('button', { name: 'Back to tables' }).click()
    await expect(
      page.getByRole('button', { name: /^Table 4 3 · \d+ min · ₦74,000$/ }),
    ).toBeVisible()
    // Pointing at it shows its check beside the map; a tap opens the order (steps-to-cut 3).
    await page.getByRole('button', { name: /^Table 4 / }).hover()
    const panel = page.getByRole('complementary', { name: 'Selected table' })
    await expect(panel.getByText(/3 covers · Emeka Nwosu · opened/)).toBeVisible()
    await page.getByRole('button', { name: /^Table 4 / }).click()
    await expect(page.getByRole('heading', { name: 'Table 4' })).toBeVisible()
    await page.getByRole('button', { name: 'Back to tables' }).click()

    // Table 12: Grilled tilapia with Fried plantain, Extra pepper and No onions, and a Chapman.
    await page.getByRole('button', { name: 'Table 12 Free · 2' }).click()
    await page
      .getByRole('dialog', { name: 'Covers for table 12' })
      .getByRole('button', { name: 'Open table' })
      .click()
    await expect(page.getByRole('heading', { name: 'Table 12' })).toBeVisible()
    await tile(page, 'Grilled tilapia').click()
    const options = page.getByRole('dialog', { name: 'Grilled tilapia' })
    await options.getByText('Fried plantain').click()
    await options.getByText('Extra pepper').click()
    await options.getByText('No onions').click()
    await options.getByLabel('Note for the kitchen').fill('Well done')
    await options.getByRole('button', { name: 'Add · ₦27,000.00' }).click()
    await expect(
      check(page).getByText('Seat 1 · Fried plantain · Extra pepper · No onions · Well done'),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Drinks', exact: true }).click()
    await tile(page, 'Chapman').click()
    await expect(check(page).getByText('₦33,000.00')).toBeVisible()
    await check(page).getByRole('button', { name: 'Send 2 to kitchen' }).click()
    await expect(check(page).getByText(/^Sent \d\d:\d\d$/)).toBeVisible()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('an order taken and sent with no connection syncs when it is back', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`orders-phone-${testInfo.project.name}`, PASSWORD)
    await signIn(page, `emeka@${domain}`, PASSWORD)
    await page.getByRole('heading', { name: /^Good/ }).waitFor()
    await page.goto('/restaurant')
    await expect(page).toHaveURL(/\/pos/)
    await expect(page.getByRole('heading', { name: 'Choose an outlet' })).toBeVisible()
    await page.getByRole('button', { name: /^Calabash restaurant/ }).click()
    await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible()

    await context.setOffline(true)
    await expect(
      page.getByText("Offline — changes will sync when you're back online."),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Table 5 Free · 4' }).click()
    await page
      .getByRole('dialog', { name: 'Covers for table 5' })
      .getByRole('button', { name: 'Open table' })
      .click()
    await expect(page.getByText(/^Saved on this device · opened/)).toBeVisible()
    await page.getByRole('button', { name: 'Drinks', exact: true }).click()
    await tile(page, 'Star lager').click()
    await tile(page, 'Chapman').click()
    await page.getByRole('button', { name: 'Check · 2' }).click()
    await expect(check(page).getByText('₦10,000.00')).toBeVisible()
    await check(page).getByRole('button', { name: 'Send 2 to kitchen' }).click()
    // Offline, the tablet prints the tickets itself and shows them (kitchen display, brick 3).
    await page
      .getByRole('dialog', { name: 'Kitchen tickets printed here' })
      .getByRole('button', { name: 'Done' })
      .click()
    await expect(check(page).getByText(/^Sent \d\d:\d\d · saved on this device$/)).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)

    // Back online: open, add, add and Send go out in order, once.
    await context.setOffline(false)
    await expect(page.getByText(/^Check \d+ · opened/)).toBeVisible({ timeout: 30_000 })
    await expect(check(page).getByText(/^Sent \d\d:\d\d$/)).toBeVisible()
    await expect(check(page).getByText('₦10,000.00')).toBeVisible()
    await page.getByRole('button', { name: 'Back to tables' }).click()
    await expect(
      page.getByRole('button', { name: /^Table 5 4 · \d+ min · ₦10,000$/ }),
    ).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
})
