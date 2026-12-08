// Channel manager: OTA reservations come in (spec: docs/specs/stage-4-ota-bookings.md), on the demo
// group with Demo channels. Desktop: Tunde (GM) sends a demo booking from Channels, sees it Taken on
// Incoming and on the tape chart with its channel and reference. Phone: the seeded overbooked
// arrival under Needs attention opens the reservation with its alert and how it is paid, with no
// sideways scroll.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('a demo booking arrives: Taken on Incoming, on the tape chart with its reference', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`ota-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'tunde', domain)

    await page.goto('/rates/channels?tab=incoming')
    await expect(page.getByRole('tab', { name: 'Incoming' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    // The seed's four: one cancelled by its channel, one changed, one overbooked.
    const table = page.locator('tbody')
    await expect(table.getByText('Overbooked', { exact: true }).first()).toBeVisible()
    await expect(table.getByText(/· Cancelled$/).first()).toBeVisible()

    await page.getByRole('tab', { name: 'Setup' }).click()
    await page.getByRole('button', { name: 'New booking' }).click()
    const toast = page.getByText(/^Demo booking \d+ sent\./)
    await expect(toast).toBeVisible()
    const reference = /Demo booking (\d+) sent/.exec((await toast.textContent()) ?? '')?.[1] ?? ''
    expect(reference).not.toBe('')

    await page.getByRole('tab', { name: 'Incoming' }).click()
    const row = page.locator('tr').filter({ hasText: reference })
    await expect(row.getByText('Taken', { exact: true })).toBeVisible()
    await row.getByRole('link', { name: /^Open reservation / }).click()
    await expect(page.getByText(`Reference ${reference} · Pay at hotel`)).toBeVisible()

    // On the tape chart, in its room type's Unassigned lane, with the channel and reference.
    await page.goto('/tape-chart')
    await expect(page.getByRole('heading', { name: 'Tape chart' })).toBeVisible()
    const bar = page.getByRole('button', {
      name: new RegExp(`(Booking\\.com|Expedia|Airbnb) ${reference},`),
    })
    // Open every room type's Unassigned lane (the booking has no room yet).
    const collapsed = page.getByRole('button', { name: /^Unassigned/, expanded: false })
    await expect(collapsed.first()).toBeVisible()
    while ((await collapsed.count()) > 0) {
      const before = await collapsed.count()
      await collapsed.first().click()
      await expect(collapsed).toHaveCount(before - 1)
    }
    await expect(bar).toBeAttached()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Desktops have their own test above.')

  test('the overbooked arrival under Needs attention opens with its alert', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000)
    const domain = seedDemoGroup(`ota-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'tunde', domain)
    await page
      .getByRole('link', { name: /^Discrepancies open/ })
      .first()
      .waitFor()
    await expect(page.getByText('A channel sold a room you no longer have')).toBeVisible()
    await page.getByRole('link', { name: 'Open reservation' }).click()
    await page.getByRole('heading', { name: 'Reservations', level: 1 }).waitFor()
    await page
      .getByRole('link', {
        name: /Yusuf Garba|Temitope Alabi|Obiageli Nwankwo|Chukwuma Nwosu|Hauwa Lawal/,
      })
      .first()
      .click()
    await expect(page.getByText(/sold a room you no longer have$/)).toBeVisible()
    await expect(page.getByText('Paid by OTA', { exact: false })).toBeVisible()

    const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    expect(wide).toBe(false)
  })
})
