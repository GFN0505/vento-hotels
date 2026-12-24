// Bills, splits and payments (spec: docs/specs/stage-3-bills-and-payments.md), on the demo group.
// Desktop: Femi (F&B manager, on his own sign-in, with a shift on Desk 2) rings table 4, prints the
// bill and a REPRINT, splits it by seat, merges it back, takes the cash; then with no connection
// bills and takes a transfer on table 5 (Not confirmed), and it syncs. Phone: bill and pay in cash.

import { expect, type Page, test } from '@playwright/test'
import { EMPTY_COUNT, newId } from '@vento/shared'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

const tile = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name} ₦`) })
const check = (page: Page) => page.getByRole('complementary', { name: 'Check' })
const offlineBanner = (page: Page) =>
  page.getByText("Offline — changes will sync when you're back online.")

async function femiWithShift(page: Page, domain: string) {
  await signIn(page, `femi@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  const hotels = await page.request.post('/rpc/properties/list', {
    data: { json: { pageSize: 100 } },
  })
  const list = (await hotels.json()) as { json: { items: { id: string; name: string }[] } }
  const vi = list.json.items.find((item) => item.name === 'Kora Victoria Island')?.id
  const mine = await page.request.post('/rpc/cash/myShift', { data: { json: { propertyId: vi } } })
  const body = (await mine.json()) as {
    json: { drawers: { id: string; name: string; lastClose: { shiftId: string } | null }[] }
  }
  const desk2 = body.json.drawers.find((drawer) => drawer.name === 'Desk 2')
  expect(desk2).toBeTruthy()
  const opened = await page.request.post('/rpc/cash/open', {
    data: {
      json: {
        idempotencyKey: newId(),
        id: newId(),
        propertyId: vi,
        drawerId: desk2?.id,
        count: { ...EMPTY_COUNT, '1000': 20 },
        handoverFromShiftId: desk2?.lastClose?.shiftId ?? null,
      },
    },
  })
  expect(opened.status()).toBe(200)
}

async function openCalabash(page: Page) {
  await page.goto('/pos')
  await page.getByRole('button', { name: /^Calabash restaurant/ }).click()
  await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible()
}

async function openTable(page: Page, table: string) {
  await page.getByRole('button', { name: new RegExp(`^Table ${table} Free`) }).click()
  await page
    .getByRole('dialog', { name: `Covers for table ${table}` })
    .getByRole('button', { name: 'Open table' })
    .click()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('bill, reprint, split by seat, merge and pay in cash, then offline on a transfer', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(240_000)
    const domain = seedDemoGroup(`bills-${testInfo.project.name}`, PASSWORD)
    await femiWithShift(page, domain)
    await openCalabash(page)

    await openTable(page, '4')
    await page.getByRole('button', { name: 'Grills', exact: true }).click()
    await tile(page, 'Asun').click()
    await page.getByRole('button', { name: 'Seat 2', exact: true }).click()
    await page.getByRole('button', { name: 'Drinks', exact: true }).click()
    await tile(page, 'Chapman').click()
    await expect(check(page).getByText('₦16,000.00').first()).toBeVisible()

    // The bill, printed twice: the second is a reprint.
    await check(page).getByRole('button', { name: 'Bill', exact: true }).click()
    const bill = page.getByRole('dialog', { name: 'Bill · Table 4' })
    // What the total includes, as lines with their rates, before the bill prints (D10).
    for (const line of ['Service charge 10%', 'VAT 7.5%', 'Lagos consumption tax 5%']) {
      await expect(bill.getByText(line, { exact: true })).toBeVisible()
    }
    await bill.getByRole('button', { name: 'Print bill' }).click()
    await bill.getByRole('button', { name: 'Print again' }).click()
    await expect(bill.getByText(/REPRINT · copy 2/)).toBeVisible({ timeout: 20_000 })

    // Split by seat: seat 2's Chapman goes to its own check.
    await bill.getByRole('button', { name: 'Split', exact: true }).click()
    await page
      .getByRole('dialog', { name: 'Split this check' })
      .getByRole('button', { name: 'Split by seat' })
      .click()
    await page.getByRole('button', { name: 'Back to tables' }).click()
    await expect(page.getByRole('button', { name: /^Table 4 2 checks/ })).toBeVisible({
      timeout: 20_000,
    })

    // Back together: a tap on the table lists its two checks; open one, Merge picks the other.
    await page.getByRole('button', { name: /^Table 4 2 checks/ }).click()
    await page
      .getByRole('dialog', { name: 'Table 4 · 2 checks' })
      .getByRole('button', { name: /^Open order/ })
      .first()
      .click()
    await check(page).getByRole('button', { name: 'Bill', exact: true }).click()
    await page
      .getByRole('dialog', { name: 'Bill · Table 4' })
      .getByRole('button', { name: 'Merge' })
      .click()
    const merging = page.getByRole('dialog', { name: 'Merge with another check' })
    await merging.getByRole('radio', { name: /^Table 4 / }).check()
    await merging.getByRole('button', { name: 'Merge' }).click()
    await expect(check(page).getByText('₦16,000.00').first()).toBeVisible({ timeout: 20_000 })

    // Bill again and take the cash: ₦16,000.00 on Femi's shift, the check leaves the map.
    await check(page).getByRole('button', { name: 'Bill', exact: true }).click()
    const again = page.getByRole('dialog', { name: 'Bill · Table 4' })
    await again.getByRole('button', { name: 'Print bill' }).click()
    await again.getByRole('button', { name: 'Take payment' }).click()
    const paying = page.getByRole('dialog', { name: 'Take payment' })
    await expect(paying.getByText('Table 4 · ₦16,000.00 left to pay')).toBeVisible()
    await paying.getByRole('button', { name: 'Take ₦16,000.00' }).click()
    await expect(page.getByText('Paid. Receipt printed.')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Table 4 Free/ })).toBeVisible({
      timeout: 20_000,
    })

    // Offline: table 5, the bill and a transfer; it syncs and the transfer is Not confirmed.
    await openTable(page, '5')
    await page.getByRole('button', { name: 'Drinks', exact: true }).click()
    await tile(page, 'Chapman').click()
    await context.setOffline(true)
    await expect(offlineBanner(page)).toBeVisible()
    await check(page).getByRole('button', { name: 'Bill', exact: true }).click()
    const offBill = page.getByRole('dialog', { name: 'Bill · Table 5' })
    await offBill.getByRole('button', { name: 'Print bill' }).click()
    await offBill.getByRole('button', { name: 'Take payment' }).click()
    const offPay = page.getByRole('dialog', { name: 'Take payment' })
    await offPay.getByText('Transfer', { exact: true }).click()
    await offPay.getByLabel('Session reference').fill('100004261208154432')
    await offPay.getByRole('button', { name: 'Take ₦6,000.00' }).click()
    // The first payment's toast may still be showing; this is the newest one.
    await expect(page.getByText('Paid. Receipt printed.').last()).toBeVisible()
    await context.setOffline(false)
    await expect(offlineBanner(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Table 5 Free/ })).toBeVisible({
      timeout: 30_000,
    })
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('bill and pay in cash on a phone, with no sideways scroll', async ({ page }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`bills-phone-${testInfo.project.name}`, PASSWORD)
    await femiWithShift(page, domain)
    await openCalabash(page)
    await openTable(page, '6')
    await page.getByRole('button', { name: 'Drinks', exact: true }).click()
    await tile(page, 'Chapman').click()
    await page.getByRole('button', { name: 'Check · 1' }).click()
    await check(page).getByRole('button', { name: 'Bill', exact: true }).click()
    const bill = page.getByRole('dialog', { name: 'Bill · Table 6' })
    await bill.getByRole('button', { name: 'Print bill' }).click()
    await bill.getByRole('button', { name: 'Take payment' }).click()
    const paying = page.getByRole('dialog', { name: 'Take payment' })
    await paying.getByLabel('Cash received').fill('10000')
    await expect(paying.getByText('Give ₦4,000.00 change')).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await paying.getByRole('button', { name: 'Take ₦6,000.00' }).click()
    await expect(page.getByText('Paid. Give ₦4,000.00 change.')).toBeVisible()
  })
})
