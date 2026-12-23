// Faults and work orders (spec: docs/specs/stage-2-work-orders.md), on the demo group: Blessing Udo
// reports a fault with a photo from her room page; the wrench on the housekeeping board; Sani Bello
// (maintenance) assigns it, starts it, puts the room out of order through the Stage 1 dialog and
// resolves it with the room back in service. On phones: a fault reported with no connection is
// saved on the phone and sent when it's back, and the board's status chips.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn, solidPng } from './support'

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

async function reportFault(page: Page, what: string, pick: string, photo: boolean) {
  await page.getByRole('button', { name: 'Report a fault' }).click()
  const sheet = page.getByRole('dialog', { name: 'Report a fault' })
  await sheet.getByText(what, { exact: true }).click()
  await sheet.getByRole('button', { name: pick }).click()
  await expect(sheet.getByLabel("What's wrong")).toHaveValue(pick)
  await sheet.getByText('Yes', { exact: true }).click()
  if (photo) {
    await sheet
      .locator('input[type=file]')
      .setInputFiles({ name: 'fault.png', mimeType: 'image/png', buffer: solidPng(64) })
    await expect(sheet.getByRole('img', { name: 'The fault, as taken' })).toBeVisible()
  }
  await sheet.getByRole('button', { name: 'Send' }).click()
  await expect(sheet).toHaveCount(0)
}

const tile = (page: Page, number: string) =>
  page.getByRole('button', { name: new RegExp(`^Room ${number}, `) })

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('a fault from the room to resolved, with the room out of order meanwhile', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`work-orders-${testInfo.project.name}`, PASSWORD)

    // Blessing, in 401: AC, Not cooling, urgent, with a photo.
    await signedIn(page, 'blessing', domain)
    await openMyRoom(page, '401')
    await reportFault(page, 'AC', 'Not cooling', true)
    await expect(page.getByText('Work order WO-0005 · Room 401 · Not cooling')).toBeVisible()

    // Sani sees the wrench on the housekeeping board (and the seed's on 702).
    const context = await browser.newContext()
    const sani = await context.newPage()
    await signedIn(sani, 'sani', domain)
    await sani.goto('/housekeeping')
    await expect(sani.getByRole('heading', { name: 'Floor 4' })).toBeVisible()
    await expect(tile(sani, '401')).toHaveAccessibleName(/Fault: WO-0005 Not cooling$/)
    await expect(tile(sani, '702')).toHaveAccessibleName(/Fault: WO-0001 AC not cooling/)
    await tile(sani, '401').click()
    await expect(sani.getByRole('dialog', { name: 'Room 401' })).toContainText(
      'WO-0005 · Not cooling',
    )
    await sani.keyboard.press('Escape')

    // The board: urgent first, with the photo.
    await sani.goto('/maintenance')
    await expect(sani.getByRole('heading', { name: 'Work orders' })).toBeVisible()
    // Every room out of order tonight, as the front desk counts them: the seed's 503 (D8).
    await expect(sani.getByText('4 open · 2 urgent · 1 room out of order')).toBeVisible()
    const open = sani.getByRole('region', { name: 'Open' })
    await expect(open.getByRole('button').first()).toHaveAccessibleName(/^702 · AC not cooling/)
    await open.getByRole('button', { name: /^401 · Not cooling/ }).click()
    const panel = sani.getByRole('dialog', { name: '401 · Not cooling' })
    await expect(panel).toContainText('Reported')
    await panel.getByRole('button', { name: 'Show photo' }).click()
    await expect(panel.getByRole('img', { name: 'The fault, as reported' })).toBeVisible()

    // Assign to Sani, Start, then out of order for tonight.
    await panel.getByLabel('Assign to').selectOption({ label: 'Sani Bello' })
    await panel.getByRole('button', { name: 'Assign', exact: true }).click()
    await expect(sani.getByText('WO-0005 assigned to Sani Bello')).toBeVisible()
    await panel.getByRole('button', { name: 'Start' }).click()
    await expect(sani.getByText('WO-0005 started')).toBeVisible()
    await panel.getByRole('button', { name: 'Put out of order' }).click()
    const ooo = sani.getByRole('dialog', { name: 'Put 401 out of order' })
    await expect(ooo).toContainText('Reason: AC · from WO-0005')
    await expect(ooo.getByText(/still has/)).toBeVisible()
    await ooo.getByRole('button', { name: 'Put out of order · 1 night' }).click()
    await expect(sani.getByText(/^401 out of order until /)).toBeVisible()
    await expect(panel.getByText(/^Out of order to /)).toBeVisible()
    await expect(sani.getByRole('region', { name: 'In progress' })).toContainText(/OOO to /)
    await expect(sani.getByText('4 open · 2 urgent · 2 rooms out of order')).toBeVisible()

    // Resolve with a note and a cost; the room comes back in service.
    await panel.getByLabel('What was done').fill('Replaced the capacitor')
    await panel.getByLabel('Cost (optional)').fill('15000')
    await expect(panel.getByLabel('Back in service today')).toBeChecked()
    await panel.getByRole('button', { name: 'Resolve' }).click()
    await expect(sani.getByText('WO-0005 resolved')).toBeVisible()
    await expect(panel).toContainText('Replaced the capacitor · ₦15,000.00')
    await expect(panel).toContainText('Out of order removed')
    await sani.keyboard.press('Escape')
    await expect(sani.getByRole('region', { name: 'Resolved today' })).toContainText('401')
    await expect(sani.getByText('3 open · 1 urgent · 1 room out of order')).toBeVisible()

    // No wrench once resolved.
    await sani.goto('/housekeeping')
    await expect(tile(sani, '401')).not.toHaveAccessibleName(/Fault/)
    await context.close()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('a fault reported with no connection syncs, and the board works by status', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`work-orders-phone-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'blessing', domain)
    await openMyRoom(page, '404')
    // The Report a fault sheet loads on demand: wait until the app is kept on the phone before
    // the connection drops, or the sheet's code can't be fetched.
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await context.setOffline(true)
    await expect(page.getByText("You're offline.")).toBeVisible()
    await reportFault(page, 'Plumbing', 'No hot water', true)
    await expect(
      page.getByText("Saved on this device · sends when you're back online"),
    ).toBeVisible()
    await context.setOffline(false)
    await expect(page.getByText('Work order WO-0005 · Room 404 · No hot water')).toBeVisible()
    // D13: the saved toast goes once the fault has synced, and nothing waits any more.
    await expect(
      page.getByText("Saved on this device · sends when you're back online"),
    ).toBeHidden()

    // Sani on his phone: one column at a time from the status chips.
    await context.clearCookies()
    await signedIn(page, 'sani', domain)
    await page.goto('/maintenance')
    await expect(page.getByRole('heading', { name: 'Work orders' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Open' })).toContainText('404 · No hot water')
    await page.getByRole('button', { name: /^Assigned 1$/ }).click()
    await expect(page.getByRole('region', { name: 'Open' })).toBeHidden()
    await page.getByRole('button', { name: /^905 · No hot water/ }).click()
    const panel = page.getByRole('dialog', { name: '905 · No hot water' })
    await panel.getByRole('button', { name: 'Start' }).click()
    await expect(page.getByText('WO-0002 started')).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
})
