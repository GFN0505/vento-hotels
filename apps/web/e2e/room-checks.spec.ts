// Room checks and discrepancies (spec: docs/specs/stage-2-room-checks.md), on the demo group: Tunde
// (GM) moves a check time to midnight in Settings › Housekeeping so a check is due whatever the time
// of the run, finds the seed's open skipper holding night audit, and resolves 406 on Leakage with a
// reason; Blessing walks floor 4 from My rooms, one tap per room, and 406 found used is on Leakage
// again. On phones: a floor checked with no connection is saved on the phone and sent when it's back.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

// Every room on the floor Vacant, except the ones named Occupied.
async function markFloor(page: Page, floor: number, occupied: readonly string[]) {
  const list = page.getByRole('list', { name: `Rooms on floor ${floor}` })
  const rooms = list.getByRole('group')
  const count = await rooms.count()
  expect(count).toBeGreaterThan(3)
  for (let i = 0; i < count; i++) {
    const room = rooms.nth(i)
    // The group's legend is "Room 406".
    const name = (await room.textContent()) ?? ''
    const mark = occupied.some((n) => name.startsWith(`Room ${n}`)) ? 'Occupied' : 'Vacant'
    await room.getByText(mark, { exact: true }).click()
  }
  return count
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('the GM resolves the skipper holding night audit; the attendant walks floor 4', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`room-checks-${testInfo.project.name}`, PASSWORD)

    // Tunde: a check time at midnight, so one is due now.
    await signedIn(page, 'tunde', domain)
    await page.goto('/settings/housekeeping')
    await page.getByRole('heading', { name: 'Room check times' }).waitFor()
    await page.getByLabel('Check time 1').fill('00:00')
    await page.getByRole('button', { name: 'Save check times' }).click()
    await expect(page.getByText('Room checks at 00:00, 16:00 and 22:00')).toBeVisible()

    // The seed's skipper holds Run, with Resolve to Leakage.
    await page.goto('/night-audit')
    await expect(page.getByText('1 room discrepancy not resolved')).toBeVisible()
    await page.getByRole('link', { name: 'Resolve' }).click()
    const section = page.getByRole('region', { name: 'Open room discrepancies · 1' })
    // 10:00 (last night's 22:00 when the seed runs before 10:00).
    await expect(section).toContainText(
      /Room 406 · shown vacant, found used at (10|22):00 \(attendant: Blessing Udo\)/,
    )
    await section.getByRole('button', { name: 'Resolve' }).click()
    const sheet = page.getByRole('dialog', { name: 'Resolve room discrepancy · 406' })
    await sheet.getByRole('button', { name: 'Resolve' }).click()
    await expect(sheet.getByText('Say why, in a few words')).toBeVisible()
    await sheet.getByLabel('What happened?').fill("Guest's friend stayed; one night charged")
    await sheet.getByRole('button', { name: 'Resolve' }).click()
    await expect(page.getByText('Room 406 resolved')).toBeVisible()
    await expect(page.getByRole('region', { name: /^Open room discrepancies/ })).toHaveCount(0)

    // Blessing: the check is due on My rooms; floor 4, one tap per room, 406 used.
    const context = await browser.newContext()
    const blessing = await context.newPage()
    await signedIn(blessing, 'blessing', domain)
    await blessing.goto('/my-rooms')
    await blessing.getByRole('link', { name: /^Room check due · floor 4/ }).click()
    await expect(
      blessing.getByRole('heading', { name: /^Room check · floor 4 · \d\d:\d\d$/ }),
    ).toBeVisible()
    await expect(blessing.getByText('Knock, look, and mark what you see.')).toBeVisible()
    await expect(
      blessing.getByRole('button', { name: /^Submit room check · \d+ left$/ }),
    ).toBeDisabled()
    const rooms = await markFloor(blessing, 4, ['406'])
    await expect(blessing.getByText(`${rooms} of ${rooms}`)).toBeVisible()
    await blessing.getByRole('button', { name: 'Submit room check', exact: true }).click()
    await expect(
      blessing.getByText(new RegExp(`^Room check sent · ${rooms} rooms · \\d+ differences?$`)),
    ).toBeVisible()
    await expect(blessing.getByText(/^Sent \d\d:\d\d · Blessing Udo$/)).toBeVisible()
    // Her view never names it.
    await expect(blessing.getByText(/skipper|sleeper/i)).toHaveCount(0)
    await context.close()

    // Back on Leakage: 406 is open again, and Blessing's own check can't be hers to resolve.
    await page.reload()
    await expect(page.getByRole('region', { name: /^Open room discrepancies/ })).toContainText(
      /Room 406 · shown vacant, found used at \d\d:\d\d \(attendant: Blessing Udo\)/,
    )
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('a floor checked with no connection is saved on the phone and sent when it is back', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`room-checks-phone-${testInfo.project.name}`, PASSWORD)
    // Tunde moves a check time to midnight (his own sign-in), so one is due now.
    await signedIn(page, 'tunde', domain)
    const hotels = await page.request.post('/rpc/properties/list', { data: { json: {} } })
    const vi = ((await hotels.json()) as { json: { items: { id: string }[] } }).json.items[0]?.id
    const set = await page.request.post('/rpc/roomChecks/setTimes', {
      data: { json: { propertyId: vi, times: ['00:00'] } },
    })
    expect(set.ok()).toBe(true)
    await context.clearCookies()

    await signedIn(page, 'blessing', domain)
    await page.goto('/room-checks')
    await expect(page.getByRole('heading', { name: 'Room checks · 2' })).toBeVisible()
    await page.getByRole('button', { name: 'Check floor 5' }).click()
    await expect(page.getByRole('heading', { name: 'Room check · floor 5 · 00:00' })).toBeVisible()
    await context.setOffline(true)
    await expect(page.getByText("You're offline.")).toBeVisible()
    await markFloor(page, 5, [])
    await page.getByRole('button', { name: 'Submit room check', exact: true }).click()
    await expect(
      page.getByText("Saved on this device · sends when you're back online").first(),
    ).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Room checks · 1' })).toBeVisible()
    await context.setOffline(false)
    await expect(page.getByText(/^Room check sent · \d+ rooms/)).toBeVisible()
    await expect(page.getByText(/^Sent \d\d:\d\d · Blessing Udo$/)).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
})
