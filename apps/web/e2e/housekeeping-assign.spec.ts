// Assigning rooms (spec: docs/specs/stage-2-assign-rooms.md), on the demo group as Grace Akpan
// (housekeeping supervisor, Kora Victoria Island): Blessing's 8 rooms from the seed on the tiles and
// in "Attendants on shift", one attendant's rooms from the panel, three floor-6 rooms assigned to
// Peter Eko with Undo, the Unassigned chip, the room card, and room credits in Settings. The front
// desk sees the names but can't assign. On phones: assign a room without sideways scrolling.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function boardOf(page: Page) {
  await page.goto('/housekeeping')
  await expect(page.getByRole('heading', { name: 'Floor 5' })).toBeVisible()
}

const tile = (page: Page, number: string) =>
  page.getByRole('button', { name: new RegExp(`^Room ${number}, `) })
const unassigned = async (page: Page) =>
  Number(
    (await page.getByRole('button', { name: /^Unassigned \d+$/ }).textContent())?.match(/\d+/)?.[0],
  )

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('gives an attendant their rooms, shows the load, and sets room credits', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`hk-assign-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'grace', domain)
    await boardOf(page)

    // Grace gave Blessing her 8 rooms at 06:45 (room-attendant-shift.md).
    await expect(tile(page, '502')).toHaveAccessibleName(/, Attendant Blessing U\.$/)
    await expect(tile(page, '401')).toHaveAccessibleName(/, Attendant Blessing U\.$/)
    const panel = page.getByRole('region', { name: 'Attendants on shift' })
    await expect(panel.getByRole('button', { name: /^Blessing Udo/ })).toContainText(
      '8 rooms · 9.5 credits · Floors 4–5 · 0 of 8 done',
    )
    await expect(panel.getByRole('button', { name: /^Peter Eko/ })).toContainText('No rooms yet')

    // Her rooms only, from the panel; then everyone's again.
    await panel.getByRole('button', { name: /^Blessing Udo/ }).click()
    await expect(page).toHaveURL(/attendant=/)
    await expect(page.getByRole('button', { name: /^Room \d+, / })).toHaveCount(8)
    await page.getByRole('button', { name: "Show everyone's" }).click()
    await expect(page).not.toHaveURL(/attendant=/)

    // The room card says whose room it is.
    await tile(page, '502').click()
    await expect(page.getByRole('dialog', { name: 'Room 502' })).toContainText(
      'Blessing Udo · not started',
    )
    await page.keyboard.press('Escape')

    // Three floor-6 rooms to Peter, then Undo.
    const before = await unassigned(page)
    await page.getByRole('button', { name: 'Select rooms' }).click()
    for (const number of ['601', '602', '603']) await tile(page, number).click()
    await expect(page.getByText('3 rooms selected')).toBeVisible()
    await page.getByLabel('Assign to').selectOption({ label: 'Peter Eko · no rooms yet' })
    await page.getByRole('button', { name: 'Assign 3 rooms' }).click()
    await expect(page.getByText('3 rooms assigned to Peter Eko')).toBeVisible()
    await expect(tile(page, '601')).toHaveAccessibleName(/, Attendant Peter E\.$/)
    await expect(page.getByRole('button', { name: `Unassigned ${before - 3}` })).toBeVisible()
    await expect(panel.getByRole('button', { name: /^Peter Eko/ })).toContainText(
      // Floor 6 mixes room types, so the credits depend on which three.
      /3 rooms · \d+\.\d credits · Floor 6 · 0 of 3 done/,
    )
    await page
      .getByRole('listitem')
      .filter({ hasText: '3 rooms assigned to Peter Eko' })
      .getByRole('button', { name: 'Undo' })
      .click()
    await expect(page.getByText('3 rooms back as they were')).toBeVisible()
    await expect(page.getByRole('button', { name: `Unassigned ${before}` })).toBeVisible()
    await expect(tile(page, '601')).not.toHaveAccessibleName(/Attendant/)

    // Room credits in Settings › Housekeeping.
    await page.goto('/settings')
    await expect(page).toHaveURL(/\/settings\/housekeeping$/)
    await expect(page.getByLabel('Executive King')).toHaveValue('1.5')
    await page.getByLabel('Deluxe King').selectOption('1.5')
    await expect(page.getByText('Deluxe King: 1.5 credits')).toBeVisible()

    // The front desk sees whose room it is, and can't assign.
    const desk = await browser.newContext()
    const deskPage = await desk.newPage()
    await signedIn(deskPage, 'chiamaka', domain)
    await boardOf(deskPage)
    await expect(tile(deskPage, '502')).toHaveAccessibleName(/, Attendant Blessing U\.$/)
    await deskPage.getByRole('button', { name: 'Select rooms' }).click()
    await tile(deskPage, '601').click()
    await expect(deskPage.getByText('1 room selected')).toBeVisible()
    await expect(deskPage.getByLabel('Assign to')).toHaveCount(0)
    await desk.close()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('assigns an unassigned room without sideways scrolling', async ({ page }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`hk-assign-phone-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'grace', domain)
    await boardOf(page)
    await page.getByRole('button', { name: /^Unassigned \d+$/ }).click()
    await page.getByRole('button', { name: 'Select rooms' }).click()
    await tile(page, '601').click()
    await page.getByLabel('Assign to').selectOption({ label: 'Peter Eko · no rooms yet' })
    await page.getByRole('button', { name: 'Assign 1 room' }).click()
    await expect(page.getByText('1 room assigned to Peter Eko')).toBeVisible()
    await expect(tile(page, '601')).toHaveCount(0)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
})
