// The power and diesel log (spec: docs/specs/stage-2-power-log.md), on the demo group: Sani Bello
// (maintenance) opens Assets & power beside the work orders board, reads the week's tiles, grid and
// delivery, and changes today's diesel used; Tunde Bello (GM) changes the target. On phones: the
// day cards, and readings saved with no connection sync when it's back.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function openPower(page: Page) {
  await page.goto('/maintenance')
  await page
    .getByRole('navigation', { name: 'Maintenance' })
    .getByRole('link', { name: 'Assets & power' })
    .click()
  await expect(page.getByRole('heading', { name: 'Assets & power', level: 1 })).toBeVisible()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test("the week's tiles, grid and delivery; today's readings changed; the GM's target", async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`power-log-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'sani', domain)
    await openPower(page)
    await expect(
      page.getByText(/ · diesel at ₦1,150\.00 per litre \(last delivery\)$/),
    ).toBeVisible()
    await expect(page.getByText('5,600 L', { exact: true })).toBeVisible()
    await expect(page.getByText('₦6,440,000.00', { exact: true })).toBeVisible()
    await expect(page.getByText('62%', { exact: true })).toBeVisible()
    await expect(page.getByText('18,600 of 30,000 L · about 23 days')).toBeVisible()
    await expect(page.getByText('Target ₦11,000.00')).toBeVisible()
    await expect(
      page.getByText(
        /^Delivery \d+ \w+: 4,000 L from Total Energies depot, Apapa · ₦4,600,000\.00 · logged by Sani B\.$/,
      ),
    ).toBeVisible()
    const log = page.getByRole('region', { name: 'Power and diesel log' })
    await expect(log.getByRole('row')).toHaveCount(8)
    await expect(log.getByRole('row').last()).toContainText('₦678,500.00')
    await expect(page.getByRole('heading', { name: 'Generators' })).toBeVisible()
    await expect(page.getByText('Generator 1 · 500 kVA diesel')).toBeVisible()
    // Sani isn't the GM: no target to change.
    await expect(page.getByRole('button', { name: 'Change target' })).toHaveCount(0)

    await page.getByRole('button', { name: "Log today's readings" }).click()
    const sheet = page.getByRole('dialog', { name: 'Log readings' })
    await expect(sheet.getByLabel('Diesel used')).toHaveValue('590')
    await sheet.getByLabel('Diesel used').fill('600')
    await sheet.getByLabel('Grid hours').fill('25')
    await sheet.getByRole('button', { name: 'Save' }).click()
    await expect(sheet.getByText('Enter hours from 0 to 24.')).toBeVisible()
    await sheet.getByLabel('Grid hours').fill('7.5')
    await sheet.getByRole('button', { name: 'Save' }).click()
    await expect(sheet).toHaveCount(0)
    await expect(page.getByText(/^Saved the power log for \d+ \w+$/)).toBeVisible()
    await expect(log.getByRole('row').last()).toContainText('₦690,000.00')
    await expect(log.getByRole('row').last()).toContainText('7.5')

    // Tunde, the GM, sets the target lower: the month runs above it.
    const context = await browser.newContext()
    const tunde = await context.newPage()
    await signedIn(tunde, 'tunde', domain)
    await openPower(tunde)
    await tunde.getByRole('button', { name: 'Change target' }).click()
    const target = tunde.getByRole('dialog', { name: 'Diesel target' })
    await target.getByLabel('Target per occupied room').fill('5000')
    await target.getByRole('button', { name: 'Save' }).click()
    await expect(tunde.getByText('Target ₦5,000.00 per occupied room')).toBeVisible()
    await expect(tunde.getByText('Target ₦5,000.00', { exact: true })).toBeVisible()

    // A role with the power log but not the board: the menu and /maintenance open Assets & power.
    await page.context().clearCookies()
    await signedIn(page, 'adaeze', domain)
    const off = await page.request.post('/rpc/permissions/set', {
      data: {
        json: {
          role: 'general_manager',
          permission: 'work_order.manage',
          allowed: false,
          reason: 'Maintenance runs the board here',
        },
      },
    })
    expect(off.ok()).toBe(true)
    await tunde.goto('/maintenance')
    await expect(tunde).toHaveURL(/\/maintenance\/power$/)
    await expect(tunde.getByRole('heading', { name: 'Assets & power', level: 1 })).toBeVisible()
    await expect(
      tunde.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Maintenance' }),
    ).toHaveAttribute('href', '/maintenance/power')
    await context.close()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('day cards, and readings saved with no connection sync when it is back', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`power-log-phone-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'sani', domain)
    await openPower(page)
    await expect(page.getByText('62%', { exact: true })).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    // Opened once online, so the sheet's code is on the phone.
    await page.getByRole('button', { name: "Log today's readings" }).click()
    await page
      .getByRole('dialog', { name: 'Log readings' })
      .getByRole('button', { name: 'Cancel' })
      .click()

    await context.setOffline(true)
    await expect(page.getByText("You're offline.")).toBeVisible()
    await page.getByRole('button', { name: "Log today's readings" }).click()
    const sheet = page.getByRole('dialog', { name: 'Log readings' })
    await sheet.getByLabel('Solar').fill('160')
    await sheet.getByRole('button', { name: 'Save' }).click()
    await expect(sheet).toHaveCount(0)
    await expect(
      page.getByText('Saved on this device. It will be sent when the connection is back.'),
    ).toBeVisible()
    const days = page.getByRole('region', { name: 'Power and diesel log' })
    await expect(days.getByText('Saved on this device').first()).toBeVisible()

    await context.setOffline(false)
    await expect(page.getByText(/^Saved the power log for \d+ \w+$/)).toBeVisible()
    await expect(days.getByText('Saved on this device')).toHaveCount(0)
    await expect(days.getByRole('listitem').first()).toContainText('160 kWh')
  })
})
