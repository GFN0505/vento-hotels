// Minibar (spec: docs/specs/stage-2-minibar.md), on the demo group: Blessing Udo posts what 405's
// guest used from her room page in three taps and Chiamaka sees it on the folio with its tax lines;
// Grace changes a price in Settings › Housekeeping; Chiamaka resolves the seeded late charge for 808
// on Departures. On phones: a posting made with no connection is saved on the phone and sent when
// it's back, and the late charge resolves on a phone too.
import { expect, type Page, test } from '@playwright/test'
import type { FolioPage, FrontDeskList } from '@vento/shared'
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

const minibar = (page: Page) => page.getByRole('region', { name: 'Minibar used' })

async function rpc<T>(page: Page, path: string, input: unknown): Promise<T> {
  const response = await page.request.post(`/rpc/${path}`, { data: { json: input } })
  const body = (await response.json()) as { json: T }
  expect(response.ok()).toBe(true)
  return body.json
}

async function resolveLateCharge(page: Page, collected: boolean) {
  await page.goto('/front-desk')
  await page.getByRole('tab', { name: /^Departures/ }).click()
  const card = page.getByRole('region', { name: 'Late charges · 1' })
  await expect(card).toContainText('Room 808 · Minibar ₦4,500.00 · Blessing Udo')
  await card.getByRole('button', { name: 'Resolve room 808' }).click()
  const dialog = page.getByRole('dialog', { name: 'Resolve Room 808 · ₦4,500.00' })
  if (collected) {
    await dialog.getByLabel('Receipt, RRN or folio number').fill('412038877555')
    await dialog.getByLabel('Note').fill('Guest came back and paid by POS')
  } else {
    await dialog.getByText('Written off', { exact: true }).click()
    await dialog.getByLabel('Note').fill('Guest unreachable, GM agreed')
  }
  await dialog.getByRole('button', { name: 'Resolve late charge' }).click()
  await expect(page.getByText('Room 808 late charge resolved')).toBeVisible()
  await expect(card).toHaveCount(0)
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('minibar posted in three taps lands on the folio; prices and late charges at the desk', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`minibar-${testInfo.project.name}`, PASSWORD)

    // Blessing in 405: + Coca-Cola, + Coca-Cola, + Cashew nuts, Post.
    await signedIn(page, 'blessing', domain)
    await openMyRoom(page, '405')
    const card = minibar(page)
    await expect(card.getByRole('button', { name: 'Post ₦0.00 to room 405' })).toBeDisabled()
    await card.getByRole('button', { name: 'One more Coca-Cola' }).click()
    await card.getByRole('button', { name: 'One more Coca-Cola' }).click()
    await card.getByRole('button', { name: 'One more Cashew nuts' }).click()
    await card.getByRole('button', { name: 'Post ₦10,000.00 to room 405' }).click()
    await expect(page.getByText('Posted ₦10,000.00 to room 405')).toBeVisible()
    await expect(card.getByRole('button', { name: 'Post ₦0.00 to room 405' })).toBeDisabled()

    // Chiamaka: two lines on 405's Folio A, each with its taxes inside.
    const desk = await (await browser.newContext()).newPage()
    await signedIn(desk, 'chiamaka', domain)
    const hotels = await rpc<{ items: { id: string; name: string }[] }>(desk, 'properties/list', {})
    const vi = hotels.items.find((h) => h.name === 'Kora Victoria Island')?.id
    const inHouse = await rpc<FrontDeskList>(desk, 'frontDesk/list', {
      propertyId: vi,
      tab: 'in_house',
      search: '405',
    })
    const stayId = inHouse.items[0]?.stayId
    await desk.goto(`/folio/${stayId}`)
    await expect(desk.getByText('Minibar · Coca-Cola × 2').first()).toBeVisible()
    await expect(desk.getByText('Minibar · Cashew nuts × 1').first()).toBeVisible()
    const folio = await rpc<FolioPage>(desk, 'folios/get', { stayId, letter: 'A' })
    const lines = folio.postings.items.filter(
      (p) => p.chargeCode === 'minibar' && p.kind === 'charge',
    )
    expect(lines.map((p) => [p.gross, p.department, p.byName])).toEqual(
      expect.arrayContaining([
        ['5000.00', 'beverage', 'Blessing Udo'],
        ['5000.00', 'beverage', 'Blessing Udo'],
      ]),
    )
    for (const line of lines) expect(line.taxLines).toHaveLength(3)

    // Chiamaka resolves 808's late charge on Departures.
    await resolveLateCharge(desk, false)

    // Grace: Coca-Cola goes to ₦3,000 in Settings › Housekeeping.
    const settings = await (await browser.newContext()).newPage()
    await signedIn(settings, 'grace', domain)
    await settings.goto('/settings/housekeeping')
    const prices = settings.getByRole('heading', { name: 'Minibar', exact: true })
    await expect(prices).toBeVisible()
    await settings.getByRole('button', { name: 'Edit Coca-Cola' }).click()
    const edit = settings.getByRole('dialog', { name: 'Edit Coca-Cola' })
    await edit.getByLabel('Price incl. taxes').fill('3000')
    await edit.getByRole('button', { name: 'Save item' }).click()
    await expect(settings.getByText('Coca-Cola: ₦3,000')).toBeVisible()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('a minibar posting made with no connection syncs; the late charge resolves', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`minibar-phone-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'blessing', domain)
    await openMyRoom(page, '403')
    await context.setOffline(true)
    await expect(page.getByText("You're offline.")).toBeVisible()
    const card = minibar(page)
    await card.getByRole('button', { name: 'One more Chivita juice' }).click()
    await card.getByRole('button', { name: 'Post ₦3,000.00 to room 403' }).click()
    await expect(
      page.getByText("Saved on this device · sends when you're back online"),
    ).toBeVisible()
    await expect(card.getByText('Saved on this device', { exact: true })).toBeVisible()
    await context.setOffline(false)
    await expect(page.getByText('Posted ₦3,000.00 to room 403')).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)

    await context.clearCookies()
    await signedIn(page, 'chiamaka', domain)
    await resolveLateCharge(page, true)
  })
})
