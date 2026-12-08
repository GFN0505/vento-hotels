// Post to room (spec: docs/specs/stage-3-post-to-room.md), on the demo group. Desktop: Femi bills
// table 5 at Calabash, types room 308, sees the guest's name and posts it; then the desk switches
// room charges off for Ebere Nnamdi and a bill on table 6 is refused with the desk's words; then,
// with no connection, a bill posts to room 308 from the saved list and syncs. Phone: post a bill.

import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

const tile = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name} ₦`) })
const check = (page: Page) => page.getByRole('complementary', { name: 'Check' })
const offlineBanner = (page: Page) =>
  page.getByText("Offline — changes will sync when you're back online.")

async function openCalabash(page: Page) {
  await page.goto('/pos')
  await page.getByRole('button', { name: /^Calabash restaurant/ }).click()
  await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible()
}

// After a reload the tablet may remember its outlet or its open check; end on the table map.
async function tablesAgain(page: Page) {
  const tables = page.getByRole('heading', { name: 'Tables' })
  const outlet = page.getByRole('button', { name: /^Calabash restaurant/ })
  const back = page.getByRole('button', { name: 'Back to tables' })
  await tables.or(outlet).or(back).first().waitFor()
  if (await back.isVisible()) await back.click()
  else if (await outlet.isVisible()) await outlet.click()
  await expect(tables).toBeVisible()
}

async function billTable(page: Page, table: string, phone = false) {
  await page.getByRole('button', { name: new RegExp(`^Table ${table} Free`) }).click()
  await page
    .getByRole('dialog', { name: `Covers for table ${table}` })
    .getByRole('button', { name: 'Open table' })
    .click()
  await page.getByRole('button', { name: 'Drinks', exact: true }).click()
  await tile(page, 'Chapman').click()
  if (phone) await page.getByRole('button', { name: 'Check · 1' }).click()
  await check(page).getByRole('button', { name: 'Bill', exact: true }).click()
  const bill = page.getByRole('dialog', { name: `Bill · Table ${table}` })
  await bill.getByRole('button', { name: 'Print bill' }).click()
  return bill
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('post to room: the guest named, a switched-off room refused, then offline from the saved list', async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.setTimeout(240_000)
    const domain = seedDemoGroup(`room-${testInfo.project.name}`, PASSWORD)
    await signIn(page, `femi@${domain}`, PASSWORD)
    await page.getByRole('heading', { name: /^Good/ }).waitFor()
    await openCalabash(page)

    // Table 7: type the room, the screen names the guest, post.
    const bill = await billTable(page, '5')
    await bill.getByRole('button', { name: 'Post to room' }).click()
    const room = page.getByRole('dialog', { name: 'Post to room' })
    await room.getByLabel('Room number').fill('999')
    await expect(room.getByText('No guest is in house in room 999.')).toBeVisible()
    await room.getByLabel('Room number').fill('308')
    await expect(room.getByText('Room 308 · Ms Ebere Nnamdi · in house')).toBeVisible()
    await room.getByRole('button', { name: 'Post and print' }).click()
    await expect(page.getByText(/Posted to room 308/)).toBeVisible()
    await expect(page.getByRole('button', { name: /^Table 5 Free/ })).toBeVisible({
      timeout: 20_000,
    })

    // The desk turns room charges off for the stay: the next bill is refused with the desk's words.
    const stays = await page.request.post('/rpc/pos/inHouse', {
      data: { json: { propertyId: await viId(page) } },
    })
    const body = (await stays.json()) as {
      json: { rooms: { roomNumber: string; stayId: string }[] }
    }
    const stayId = body.json.rooms.find((row) => row.roomNumber === '308')?.stayId
    expect(stayId).toBeTruthy()
    // The owner, in another browser, is the desk here: Femi can't change a stay.
    const baseURL = testInfo.project.use.baseURL
    const desk = await browser.newPage(baseURL ? { baseURL } : {})
    await signIn(desk, `adaeze@${domain}`, PASSWORD)
    await desk.getByRole('heading', { name: /^Good/ }).waitFor()
    const off = await desk.request.post('/rpc/folios/setRoomCharges', {
      data: { json: { stayId, allowed: false, reason: 'Pays cash only' } },
    })
    expect(off.status()).toBe(200)
    await page.reload()
    await tablesAgain(page)
    const second = await billTable(page, '6')
    await second.getByRole('button', { name: 'Post to room' }).click()
    const blocked = page.getByRole('dialog', { name: 'Post to room' })
    await blocked.getByLabel('Room number').fill('308')
    await expect(
      blocked.getByText("Room 308 can't take room charges. Send the guest to the front desk."),
    ).toBeVisible()
    await expect(blocked.getByRole('button', { name: 'Post and print' })).toBeDisabled()
    await blocked.getByRole('button', { name: 'Cancel' }).click()
    await desk.request.post('/rpc/folios/setRoomCharges', {
      data: { json: { stayId, allowed: true } },
    })

    // Offline: the list is on the tablet; the post queues and syncs.
    // Back on: the sheet reads the list again, then the tablet goes offline with it saved.
    await second.getByRole('button', { name: 'Post to room' }).click()
    const warm = page.getByRole('dialog', { name: 'Post to room' })
    await warm.getByLabel('Room number').fill('308')
    await expect(warm.getByText('Room 308 · Ms Ebere Nnamdi · in house')).toBeVisible()
    await warm.getByRole('button', { name: 'Cancel' }).click()
    await context.setOffline(true)
    await expect(offlineBanner(page)).toBeVisible()
    await second.getByRole('button', { name: 'Post to room' }).click()
    const offRoom = page.getByRole('dialog', { name: 'Post to room' })
    await offRoom.getByLabel('Room number').fill('308')
    await expect(offRoom.getByText('Room 308 · Ms Ebere Nnamdi · in house')).toBeVisible()
    await offRoom.getByRole('button', { name: 'Post and print' }).click()
    await expect(page.getByText(/Posted to room 308/)).toBeVisible()
    await context.setOffline(false)
    await expect(offlineBanner(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Table 6 Free/ })).toBeVisible({
      timeout: 30_000,
    })
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('post a bill to a room on a phone, with no sideways scroll', async ({ page }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`room-phone-${testInfo.project.name}`, PASSWORD)
    await signIn(page, `femi@${domain}`, PASSWORD)
    await page.getByRole('heading', { name: /^Good/ }).waitFor()
    await openCalabash(page)
    const bill = await billTable(page, '10', true)
    await bill.getByRole('button', { name: 'Post to room' }).click()
    const room = page.getByRole('dialog', { name: 'Post to room' })
    await room.getByLabel('Room number').fill('308')
    await expect(room.getByText('Room 308 · Ms Ebere Nnamdi · in house')).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await room.getByRole('button', { name: 'Post and print' }).click()
    await expect(page.getByText(/Posted to room 308/)).toBeVisible()
  })
})

async function viId(page: Page): Promise<string> {
  const hotels = await page.request.post('/rpc/properties/list', {
    data: { json: { pageSize: 100 } },
  })
  const list = (await hotels.json()) as { json: { items: { id: string; name: string }[] } }
  const id = list.json.items.find((item) => item.name === 'Kora Victoria Island')?.id
  if (!id) throw new Error('no Kora Victoria Island')
  return id
}
