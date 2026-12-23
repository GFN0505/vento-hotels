// Lost and found (spec: docs/specs/stage-2-lost-and-found.md), on the demo group: Blessing Udo logs a
// silver wristwatch from 403's room page and sees it under the room; Grace Akpan sees it on the list
// with 403's guest to call, returns the seeded phone charger, disposes of the sweater past its 90
// days and destroys the passport. On phones: an item logged with no connection is saved on the
// phone and sent when it's back, and the list shows cards.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function openMyRoom(page: Page, number: string) {
  await page.goto('/my-rooms')
  await expect(page.getByRole('heading', { name: 'My rooms · 8' })).toBeVisible()
  await page
    .getByRole('list', { name: 'Rooms to clean, in order' })
    .getByRole('button', { name: new RegExp(`^Room ${number}`) })
    .click()
  await expect(page.getByRole('heading', { name: `Room ${number}` })).toBeVisible()
}

async function logWatch(page: Page) {
  await page.getByRole('button', { name: 'Lost & found' }).click()
  const sheet = page.getByRole('dialog', { name: 'Log a found item' })
  await expect(sheet.getByText('Found in room 403')).toBeVisible()
  await sheet.getByLabel('What is it').fill('Silver wristwatch, bedside drawer')
  await sheet.getByRole('button', { name: 'Housekeeping office, shelf B' }).click()
  await sheet.getByRole('button', { name: 'Log item' }).click()
}

async function act(page: Page, item: string, action: string, fill: Record<string, string>) {
  await page
    .getByRole('button', { name: new RegExp(`^${item}`) })
    .first()
    .click()
  const panel = page.getByRole('dialog', { name: item })
  await panel.getByText(action, { exact: true }).click()
  for (const [label, value] of Object.entries(fill)) await panel.getByLabel(label).fill(value)
  return panel
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('an attendant logs a found item; the supervisor returns, disposes and destroys', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`lost-found-${testInfo.project.name}`, PASSWORD)

    // Blessing in 403: Lost & found, what it is, a suggested place, Log item.
    await signedIn(page, 'blessing', domain)
    await openMyRoom(page, '403')
    await logWatch(page)
    await expect(page.getByText('Logged LF-0006 · Silver wristwatch, bedside drawer')).toBeVisible()
    const here = page.getByRole('region', { name: 'Lost & found' })
    await expect(here).toContainText('Silver wristwatch, bedside drawer')
    await expect(here).toContainText('LF-0006')

    // Grace: the list, the wristwatch with 403's guest, and the actions.
    const office = await (await browser.newContext()).newPage()
    await signedIn(office, 'grace', domain)
    await office.goto('/lost-and-found')
    await expect(office.getByRole('heading', { name: 'Lost and found', exact: true })).toBeVisible()
    const table = office.getByRole('region', { name: 'Lost and found · 5 held' })
    await expect(table.getByRole('row').nth(1)).toContainText('Passport, green')
    await expect(table.getByRole('row').nth(1)).toContainText('ID document · return or destroy')

    await office.getByRole('button', { name: 'Silver wristwatch, bedside drawer' }).click()
    const watch = office.getByRole('dialog', { name: 'Silver wristwatch, bedside drawer' })
    await expect(watch.getByText(/· in house$/)).toBeVisible()
    await watch.getByRole('button', { name: 'Close' }).first().click()

    const charger = await act(office, 'Phone charger, black', 'Returned', {
      'Returned to': 'Ada Obi',
      'How they proved it was theirs': 'Showed her booking and the cable brand',
    })
    await charger.getByRole('button', { name: 'Mark returned' }).click()
    await expect(office.getByText('LF-0001 returned to Ada Obi')).toBeVisible()
    await expect(charger.getByText('Returned to', { exact: true })).toBeVisible()
    await charger.getByRole('button', { name: 'Close' }).first().click()

    await office.getByRole('button', { name: /^Due to dispose/ }).click()
    const sweater = await act(office, 'Black sweater, size L', 'Dispose', {
      'What was done': 'Given to the staff charity box',
    })
    await sweater.getByRole('button', { name: 'Dispose', exact: true }).click()
    await expect(office.getByText('LF-0004 disposed of')).toBeVisible()
    await sweater.getByRole('button', { name: 'Close' }).first().click()

    const passport = await act(office, 'Passport, green', 'Dispose', {
      'What was done': 'Shredded with Tunde present',
    })
    await passport.getByRole('button', { name: 'Destroy', exact: true }).click()
    await expect(office.getByText('LF-0005 destroyed')).toBeVisible()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('an item logged with no connection syncs; the list shows cards', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`lost-found-phone-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'blessing', domain)
    await openMyRoom(page, '403')
    // Opened once online, so the sheet's code is on the phone.
    await page.getByRole('button', { name: 'Lost & found' }).click()
    await page
      .getByRole('dialog', { name: 'Log a found item' })
      .getByRole('button', { name: 'Cancel' })
      .click()
    await context.setOffline(true)
    await expect(page.getByText("You're offline.")).toBeVisible()
    await logWatch(page)
    await expect(
      page.getByText("Saved on this device · sends when you're back online"),
    ).toBeVisible()
    const here = page.getByRole('region', { name: 'Lost & found' })
    await expect(here).toContainText('Saved on this device')
    await context.setOffline(false)
    await expect(page.getByText('Logged LF-0006 · Silver wristwatch, bedside drawer')).toBeVisible()
    await expect(here).toContainText('LF-0006')

    await page.goto('/lost-and-found')
    await expect(page.getByText(/^Kora Victoria Island · 5 items held/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Log a found item' })).toBeVisible()
    await expect(
      page.getByRole('button', { name: /^Silver wristwatch, bedside drawer/ }),
    ).toContainText('403 · Housekeeping office, shelf B')
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
})
