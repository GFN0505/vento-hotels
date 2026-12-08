// Room service by phone (spec: docs/specs/stage-3-room-service.md), on the demo group. Desktop: Femi
// opens Room service, sees the order list (no tables), is refused room 305 (no guest), takes an
// order for room 308 (Ms Ebere Nnamdi) at room-service prices, sends it, bills it and posts it to
// the room with 308 filled in. Then, with no connection, an order for 308 is taken from the saved
// in-house list, sent (the tablet prints the tickets) and syncs. Phone: take and send an order.

import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

const tile = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name} ₦`) })
const check = (page: Page) => page.getByRole('complementary', { name: 'Check' })
const offlineBanner = (page: Page) =>
  page.getByText("Offline — changes will sync when you're back online.")
const list = (page: Page) => page.getByRole('heading', { name: 'Room service orders' })

async function openRoomService(page: Page) {
  await page.goto('/pos')
  await page.getByRole('button', { name: /^Room service/ }).click()
  await expect(list(page)).toBeVisible()
}

async function newOrder(page: Page, room: string) {
  await page.getByRole('button', { name: 'New order' }).click()
  const dialog = page.getByRole('dialog', { name: 'New room-service order' })
  await dialog.getByLabel('Room number').fill(room)
  await expect(dialog.getByText(`Room ${room} · Ms Ebere Nnamdi · in house`)).toBeVisible()
  await dialog.getByRole('button', { name: 'Open order' }).click()
  await expect(page.getByRole('heading', { name: `Room ${room} · Ms Ebere Nnamdi` })).toBeVisible()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('room service: refused empty room, order for 308 sent and posted to the room, then offline', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(240_000)
    const domain = seedDemoGroup(`rs-${testInfo.project.name}`, PASSWORD)
    await signIn(page, `femi@${domain}`, PASSWORD)
    await page.getByRole('heading', { name: /^Good/ }).waitFor()
    await openRoomService(page)
    await expect(page.getByText('No open room-service orders')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Tables' })).toHaveCount(0)

    // A room with no guest is refused.
    await page.getByRole('button', { name: 'New order' }).click()
    const dialog = page.getByRole('dialog', { name: 'New room-service order' })
    await dialog.getByLabel('Room number').fill('305')
    await expect(dialog.getByText('Room 305 has no guest in house.')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Open order' })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Cancel' }).click()

    // Room 308: pepper soup and a Chapman at room-service prices, no covers or seats.
    await newOrder(page, '308')
    await expect(page.getByRole('group', { name: 'Covers' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Soups', exact: true }).click()
    await tile(page, 'Goat meat pepper soup').click()
    await page.getByRole('button', { name: 'Drinks', exact: true }).click()
    await tile(page, 'Chapman').click()
    await expect(check(page).getByText('₦18,500.00').last()).toBeVisible()
    await check(page).getByRole('button', { name: 'Send 2 to kitchen' }).click()
    await expect(check(page).getByText(/^Sent \d\d:\d\d/)).toBeVisible()
    await expect(page.getByText(/^Check \d+ · opened/)).toBeVisible({ timeout: 20_000 })

    // The list shows it with the room, the guest and the total.
    await page.getByRole('button', { name: 'Back to orders' }).click()
    const row = page.getByRole('button', {
      name: /^Room 308 · Ms Ebere Nnamdi · 2 items .* · ₦18,500\.00/,
    })
    await expect(row).toBeVisible()
    await row.click()

    // Bill, then post to room: 308 is filled in.
    await check(page).getByRole('button', { name: 'Bill', exact: true }).click()
    const bill = page.getByRole('dialog', { name: 'Bill · Room 308' })
    await bill.getByRole('button', { name: 'Print bill' }).click()
    await bill.getByRole('button', { name: 'Post to room' }).click()
    const post = page.getByRole('dialog', { name: 'Post to room' })
    await expect(post.getByLabel('Room number')).toHaveValue('308')
    await expect(post.getByText('Room 308 · Ms Ebere Nnamdi · in house')).toBeVisible()
    await post.getByRole('button', { name: 'Post and print' }).click()
    await expect(page.getByText(/Posted to room 308/)).toBeVisible()
    await page.getByRole('button', { name: 'Back to orders' }).or(list(page)).first().waitFor()
    if (await page.getByRole('button', { name: 'Back to orders' }).isVisible()) {
      await page.getByRole('button', { name: 'Back to orders' }).click()
    }
    await expect(page.getByText('No open room-service orders')).toBeVisible({ timeout: 20_000 })

    // Offline: the saved in-house list names the guest; the order queues, prints here, syncs.
    await context.setOffline(true)
    await expect(offlineBanner(page)).toBeVisible()
    await newOrder(page, '308')
    await expect(page.getByText(/^Saved on this device · opened/)).toBeVisible()
    await page.getByRole('button', { name: 'Drinks', exact: true }).click()
    await tile(page, 'Star lager').click()
    await check(page).getByRole('button', { name: 'Send 1 to kitchen' }).click()
    await page
      .getByRole('dialog', { name: 'Kitchen tickets printed here' })
      .getByRole('button', { name: 'Done' })
      .click()
    await context.setOffline(false)
    await expect(offlineBanner(page)).toHaveCount(0)
    await expect(page.getByText(/^Check \d+ · opened/)).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Back to orders' }).click()
    await expect(
      page.getByRole('button', { name: /^Room 308 · Ms Ebere Nnamdi · 1 item .* · ₦4,500\.00/ }),
    ).toBeVisible()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('take a room-service order on a phone, with no sideways scroll', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`rs-phone-${testInfo.project.name}`, PASSWORD)
    await signIn(page, `femi@${domain}`, PASSWORD)
    await page.getByRole('heading', { name: /^Good/ }).waitFor()
    await openRoomService(page)
    await newOrder(page, '308')
    await page.getByRole('button', { name: 'Soups', exact: true }).click()
    await tile(page, 'Goat meat pepper soup').click()
    await page.getByRole('button', { name: 'Check · 1' }).click()
    await check(page).getByRole('button', { name: 'Send 1 to kitchen' }).click()
    await expect(check(page).getByText(/^Sent \d\d:\d\d/)).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await page.getByRole('button', { name: 'Back to orders' }).click()
    await expect(
      page.getByRole('button', { name: /^Room 308 · Ms Ebere Nnamdi · 1 item ·/ }),
    ).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
})
