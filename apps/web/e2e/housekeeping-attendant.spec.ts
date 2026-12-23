// The attendant's rooms (spec: docs/specs/stage-2-attendant-rooms.md), on the demo group as Blessing
// Udo (room attendant, Kora Victoria Island): her 8 rooms in order with 502 (an arrival in a dirty
// room) on top and the VIP stayover; Start, the checklist and Done, the next room opening; the board
// saying so for Grace; Start and Do not disturb with no connection, saved on the phone and synced
// when it's back; Settings › Housekeeping's checklists. On phones: "Guest may still be in" and End
// shift, on a phone without sideways scrolling.
import { expect, type Locator, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function myRooms(page: Page, domain: string) {
  await signIn(page, `blessing@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await page.goto('/my-rooms')
  await expect(page.getByRole('heading', { name: 'My rooms · 8' })).toBeVisible()
}

const list = (page: Page) => page.getByRole('list', { name: 'Rooms to clean, in order' })
// "504" from a row, whose text starts "Room 504".
const numberOf = async (item: Locator) =>
  ((await item.textContent())?.match(/Room ([\dA-Z-]+?)(?=[A-Z][a-z]|\s|$)/)?.[1] ?? '') as string
const row = (page: Page, number: string) =>
  list(page)
    .getByRole('listitem')
    .filter({ hasText: new RegExp(`^Room ${number}`) })
// A room later in her list to work out of order: the first stayover, else (the seed's in-house
// guests follow the calendar, so some days none of her rooms has one) the first `instead` room.
async function laterRoom(page: Page, instead: string): Promise<string> {
  const items = list(page).getByRole('listitem')
  const stayover = items.filter({ hasText: 'Stayover' })
  return numberOf(
    (await stayover.count()) ? stayover.first() : items.filter({ hasText: instead }).first(),
  )
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('works her rooms in order: Start, checklist, Done, the board, and offline', async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`hk-attendant-${testInfo.project.name}`, PASSWORD)
    await myRooms(page, domain)

    // 502 first: vacant, dirty, with an arrival today. The VIP stayover reads as such.
    await expect(list(page).getByRole('listitem').first()).toContainText(
      /502\s*Rush.*Vacant · arrival today · Executive King/,
    )
    // The VIP stayover heads the stayovers when the day has one (the order itself is proven in
    // apps/api/src/housekeeping/my-rooms.test.ts).
    const stayovers = list(page).getByRole('listitem').filter({ hasText: 'Stayover' })
    if (await stayovers.count()) await expect(stayovers.first()).toContainText('Stayover · VIP')
    await expect(page.getByText('0 of 8 done')).toBeVisible()

    // Start 502: on top with its timer; the checklist; Done opens the next room.
    await row(page, '502').getByRole('button', { name: 'Start 502' }).click()
    await expect(row(page, '502')).toContainText(/Cleaning · \d+ min/)
    await row(page, '502').getByRole('button', { name: 'Open checklist' }).click()
    await expect(page.getByRole('heading', { name: 'Room 502' })).toBeVisible()
    await expect(page.getByText('Departure clean · arrival today')).toBeVisible()
    await page.getByRole('checkbox', { name: 'Strip and remake bed' }).check()
    await page.getByRole('checkbox', { name: 'Minibar check' }).check()
    await expect(page.getByText('2 of 7')).toBeVisible()
    await page.getByRole('button', { name: 'Room clean · send to inspection' }).click()
    await expect(page.getByText('502 clean · waiting for inspection')).toBeVisible()
    await expect(page.getByRole('heading', { name: /^Room (?!502)\w+$/ })).toBeVisible()
    await page.getByRole('button', { name: 'Back to my rooms' }).click()
    await expect(page.getByText(/^1 of 8 done/)).toBeVisible()
    await expect(page.getByRole('region', { name: 'Done' })).toContainText('502')

    // Grace's board says so.
    const grace = await browser.newPage()
    await signIn(grace, `grace@${domain}`, PASSWORD)
    await grace.getByRole('heading', { name: /^Good/ }).waitFor()
    await grace.goto('/housekeeping')
    await expect(grace.getByRole('button', { name: /^Room 502, Clean,/ })).toHaveAccessibleName(
      /Done · Blessing U\.$/,
    )

    // No connection: Start a later room; saved on the phone.
    const stayover = await laterRoom(page, 'clean already')
    await context.setOffline(true)
    await expect(page.getByText("You're offline.")).toBeVisible()
    await row(page, stayover)
      .getByRole('button', { name: `Start ${stayover}` })
      .click()
    await expect(row(page, stayover)).toContainText('Saved on this device')
    await expect(page.getByText(/1 saved on this device/)).toBeVisible()
    await context.setOffline(false)
    await expect(page.getByText("You're offline.")).toHaveCount(0)
    await expect(row(page, stayover)).not.toContainText('Saved on this device')
    await page.reload()
    await expect(row(page, stayover)).toContainText(/Cleaning · \d+ min/)
    await grace.reload()
    await expect(
      grace.getByRole('button', { name: new RegExp(`^Room ${stayover}, `) }),
    ).toHaveAccessibleName(/In progress · Blessing U\.$/)

    // Checklists in Settings › Housekeeping (Grace).
    await grace.goto('/settings/housekeeping')
    await expect(grace.getByText('Departure 7 · Stayover 6')).toBeVisible()
    await grace.getByRole('button', { name: 'Edit Deluxe King checklists' }).click()
    const dialog = grace.getByRole('dialog', { name: 'Deluxe King checklists' })
    await dialog.getByLabel('Stayover checklist').fill('Make bed\nFresh towels\nFinal look')
    await dialog.getByRole('button', { name: 'Save checklists' }).click()
    await expect(grace.getByText('Deluxe King: checklists saved')).toBeVisible()
    await expect(grace.getByText('Departure 8 (standard) · Stayover 3')).toBeVisible()
    await grace.close()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Desktop has its own test above.')

  test('asks before starting a room whose guest may still be in, and ends the shift', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`hk-attendant-${testInfo.project.name}`, PASSWORD)
    await myRooms(page, domain)
    const dueOut = list(page).getByRole('listitem').filter({ hasText: 'Due out · guest still in' })
    const number = await numberOf(dueOut.first())
    await dueOut
      .first()
      .getByRole('button', { name: `Start ${number}` })
      .click()
    const ask = page.getByRole('dialog', { name: 'Guest may still be in the room. Start anyway?' })
    await ask.getByRole('button', { name: 'Start anyway' }).click()
    await expect(row(page, number)).toContainText(/Cleaning · \d+ min/)
    const done = row(page, number).getByRole('button', { name: `Done ${number}` })
    await expect(done).toHaveCSS('height', '48px')
    await done.click()
    await expect(page.getByText(/^1 of 8 done/)).toBeVisible()

    // Do not disturb from a room's page moves it down the list.
    const stayNumber = await laterRoom(page, 'Due out · guest still in')
    await row(page, stayNumber)
      .getByRole('button', { name: new RegExp(`^Room ${stayNumber}`) })
      .click()
    await page.getByRole('button', { name: 'Do not disturb' }).click()
    await expect(page.getByRole('button', { name: 'Try again · Start' })).toBeVisible()
    await page.getByRole('button', { name: 'Back to my rooms' }).click()
    await expect(list(page).getByRole('listitem').last()).toContainText(stayNumber)
    await expect(list(page).getByRole('listitem').last()).toContainText('Do not disturb')

    await page.getByRole('button', { name: 'End shift' }).click()
    const end = page.getByRole('dialog', { name: 'End shift' })
    await expect(end).toContainText('1 of 8 done')
    await expect(end).toContainText('0 inspected · 1 waiting for inspection')
    await end.getByRole('button', { name: 'Keep working' }).click()
    // No sideways scrolling on the phone.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
})
