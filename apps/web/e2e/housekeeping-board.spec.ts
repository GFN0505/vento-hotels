// The room status board (spec: docs/specs/stage-2-room-status-board.md), on the demo group as Grace
// Akpan (housekeeping supervisor, Kora Victoria Island): every room by floor, Rush for Mr Mensah's
// 502, a chip in the URL, the room card, Mark clean with Undo, select and mark in bulk, a change from
// another device within seconds, a mark offline synced later, and All hotels asking for a hotel. On
// phones: select two rooms and mark them, with no sideways scrolling.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function boardOf(page: Page) {
  await page.goto('/housekeeping')
  await expect(page.getByRole('heading', { name: 'Housekeeping', level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Floor 5' })).toBeVisible()
}

const tile = (page: Page, number: string) =>
  page.getByRole('button', { name: new RegExp(`^Room ${number}, `) })

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('shows every room by floor, filters, marks one and many, and refreshes', async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`hk-board-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'grace', domain)
    await boardOf(page)
    await expect(
      page.getByText(
        /^\d+ \w{3} \d{4} · \d+ rooms on floors \d+–\d+ · \d+ empty rooms? with an arrival due$/,
      ),
    ).toBeVisible()
    // Mr Mensah arrives today in 502, still dirty: Rush. 503 is out of order (AC).
    await expect(tile(page, '502')).toHaveAccessibleName(/^Room 502, Dirty, Vacant · arrival, Rush/)
    await expect(tile(page, '503')).toHaveAccessibleName(/^Room 503, Out of order, /)
    await page.getByRole('button', { name: /^Rush \d+$/ }).click()
    await expect(page).toHaveURL(/show=rush/)
    await expect(tile(page, '502')).toBeVisible()
    await expect(tile(page, '503')).toHaveCount(0)
    await page.getByRole('button', { name: /^All \d+$/ }).click()

    // The room card: out of order with its reason; Mark clean with Undo.
    await tile(page, '503').click()
    await expect(page.getByRole('dialog', { name: 'Room 503' })).toContainText('Out of order (AC)')
    await page.keyboard.press('Escape')
    await tile(page, '502').click()
    await page
      .getByRole('dialog', { name: 'Room 502' })
      .getByRole('button', { name: 'Mark clean' })
      .click()
    await expect(page.getByText('502 marked clean')).toBeVisible()
    // 502 is Blessing's room this shift (brick 2), so the tile names her, not who marked it; marked
    // clean on the board, her room is done and waits for inspection (fix brief D49).
    await expect(tile(page, '502')).toHaveAccessibleName(
      /^Room 502, Clean, Vacant · arrival, Attendant Done · Blessing U\.$/,
    )

    // Another device marks 502 dirty again: this board shows it within seconds.
    const other = await context.newPage()
    await boardOf(other)
    await tile(other, '502').click()
    await other
      .getByRole('dialog', { name: 'Room 502' })
      .getByRole('button', { name: 'Mark dirty' })
      .click()
    await expect(other.getByText('502 marked dirty')).toBeVisible()
    await other.close()
    await expect(tile(page, '502')).toHaveAccessibleName(/^Room 502, Dirty, /, { timeout: 8_000 })

    // Select every dirty room and mark them clean, then Undo.
    await page.getByRole('button', { name: /^Dirty \d+$/ }).click()
    const dirty = Number(
      (await page.getByRole('button', { name: /^Dirty \d+$/ }).textContent())?.match(/\d+/)?.[0],
    )
    expect(dirty).toBeGreaterThan(2)
    await page.getByRole('button', { name: 'Select rooms' }).click()
    await page.getByRole('button', { name: 'Select all shown' }).click()
    await expect(page.getByText(`${dirty} rooms selected`)).toBeVisible()
    await page.getByRole('button', { name: `Mark ${dirty} clean` }).click()
    await expect(page.getByText(`${dirty} rooms marked clean`)).toBeVisible()
    await expect(
      page.getByText('No rooms are dirty at Kora Victoria Island right now.'),
    ).toBeVisible()
    await page
      .getByRole('listitem')
      .filter({ hasText: `${dirty} rooms marked clean` })
      .getByRole('button', { name: 'Undo' })
      .click()
    await expect(page.getByRole('button', { name: `Dirty ${dirty}` })).toBeVisible({
      timeout: 15_000,
    })
    await page.getByRole('button', { name: 'Done selecting' }).click()

    // Offline: the mark waits on the device, then syncs.
    await page.getByRole('button', { name: /^All \d+$/ }).click()
    await context.setOffline(true)
    await expect(page.getByText(/History needs a connection/)).toBeVisible()
    await tile(page, '1102').click()
    await page
      .getByRole('dialog', { name: 'Room 1102' })
      .getByRole('button', { name: 'Mark clean' })
      .click()
    await expect(page.getByText('1102 marked clean · Will sync')).toBeVisible()
    await expect(tile(page, '1102')).toHaveAccessibleName(
      /^Room 1102, Clean, .*, Saved on this device$/,
    )
    await context.setOffline(false)
    // Synced: on the server the mark put 1102 on Inspections as Grace's, done (fix brief D49).
    await expect(tile(page, '1102')).toHaveAccessibleName(
      /^Room 1102, Clean, .*, Attendant Done · Grace A\.$/,
      { timeout: 40_000 },
    )

    // The owner with All hotels is asked for a hotel.
    const owner = await browser.newContext()
    const ownerPage = await owner.newPage()
    await signedIn(ownerPage, 'adaeze', domain)
    await ownerPage.goto('/housekeeping')
    await expect(ownerPage.getByText('Room status is per hotel. Pick a hotel.')).toBeVisible()
    await ownerPage.getByRole('button', { name: /^Kora Victoria Island/ }).click()
    await expect(tile(ownerPage, '502')).toBeVisible()
    await owner.close()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('selects two rooms and marks them clean, without sideways scrolling', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`hk-board-phone-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'grace', domain)
    await boardOf(page)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await page.getByRole('button', { name: 'Select rooms' }).click()
    await tile(page, '502').click()
    await tile(page, '1102').click()
    await expect(page.getByText('2 rooms selected')).toBeVisible()
    await page.getByRole('button', { name: 'Mark 2 clean' }).click()
    await expect(page.getByText('2 rooms marked clean')).toBeVisible()
    await expect(tile(page, '502')).toHaveAccessibleName(/^Room 502, Clean, /)
  })
})
