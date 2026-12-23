// Receiving at the gate (spec: docs/specs/stage-5-purchase-orders.md, "Tests"), on the demo group,
// on a phone. Musa (storekeeper) opens PO-VI-0001 (Bariga Fresh Fish, croaker already in on
// GRN-VI-0001), taps Receive, fills the 3 cartons of tilapia still to come, photographs the delivery
// note and receives with his PIN. The order reads Received, the new GRN shows with its value at the
// ordered price, and Kunle can bill it against the receipt.
import { expect, type Locator, type Page, test } from '@playwright/test'
import type { PurchaseOrderDetail } from '@vento/shared'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'
const PHOTO = new URL('./fixtures/id-card.png', import.meta.url).pathname

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function digits(scope: Locator, pin: string) {
  for (const digit of pin) await scope.getByRole('button', { name: digit, exact: true }).click()
}

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Receiving at the gate is a phone screen.')

  test('Musa receives the rest of PO-VI-0001 at the gate with a photo and his PIN', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`receiving-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'musa', domain)

    await page.goto('/stores')
    await page.getByRole('button', { name: 'Purchase orders' }).click()
    await expect(page.getByRole('heading', { name: 'Purchase orders', level: 1 })).toBeVisible()
    await page.getByRole('link', { name: /PO-VI-0001 · Bariga Fresh Fish Ltd/ }).click()
    await expect(page.getByText('Part received').first()).toBeVisible()
    await expect(page.getByText('GRN-VI-0001')).toBeVisible()
    await page.getByRole('button', { name: 'Receive' }).click()

    await expect(page.getByRole('heading', { name: 'Receive PO-VI-0001', level: 1 })).toBeVisible()
    // Nothing typed and no photo: both said at once, each beside its place (D38).
    await page.getByRole('button', { name: 'Receive', exact: true }).click()
    await expect(page.getByText('Check the 2 things marked in red.')).toBeVisible()
    await expect(page.getByText('Enter what arrived on at least one line.')).toBeVisible()
    await expect(page.getByText('Take a photo of the delivery note.')).toBeVisible()
    await page.getByRole('button', { name: 'All 3' }).click()
    await expect(page.getByLabel(/^Received now/).first()).toHaveValue('3')
    await page.getByRole('button', { name: 'Receive', exact: true }).click()
    await expect(page.getByText('Take a photo of the delivery note.').first()).toBeVisible()
    await page.locator('input[type=file]').setInputFiles(PHOTO)
    await expect(page.getByRole('img', { name: 'The delivery note' })).toBeVisible()
    await page.getByLabel(/delivery note number/).fill('BFF-DN-4502')
    // What was typed stays on the phone through a reload.
    await page.reload()
    await expect(page.getByLabel(/^Received now/).first()).toHaveValue('3')
    await expect(page.getByRole('img', { name: 'The delivery note' })).toBeVisible()
    await expect(page.getByText('₦150,000.00')).toBeVisible()

    await page.getByRole('button', { name: 'Receive', exact: true }).click()
    const pin = page.getByRole('dialog', { name: 'Receive' })
    await digits(pin, '3164')
    await pin.getByRole('button', { name: 'Receive' }).click()
    await expect(page.getByText('GRN-VI-0002 received. PO-VI-0001 is complete')).toBeVisible()
    await expect(page.getByRole('heading', { name: /^PO-VI-0001/, level: 1 })).toBeVisible()
    await expect(page.getByText('Received', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('GRN-VI-0002', { exact: true })).toBeVisible()

    const orderId = page.url().split('/').pop() ?? ''
    const response = await page.request.post('/rpc/purchaseOrders/get', {
      data: { json: { orderId } },
    })
    const order = ((await response.json()) as { json: PurchaseOrderDetail }).json
    expect(order.status).toBe('received')
    expect(order.receipts.map((r) => [r.number, r.value, r.deliveryNote])).toEqual([
      ['GRN-VI-0001', '110000.00', 'BFF-DN-4471'],
      ['GRN-VI-0002', '150000.00', 'BFF-DN-4502'],
    ])
    // Nothing typed is left on the phone once it is received.
    expect(
      await page.evaluate(() =>
        Object.keys(sessionStorage).filter((k) => k.startsWith('vento:receive:')),
      ),
    ).toEqual([])
  })
})
