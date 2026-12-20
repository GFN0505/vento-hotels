// Stock counts (spec: docs/specs/stage-5-stores.md, "Tests"), on the demo group. Musa (storekeeper)
// opens the Victoria Island kitchen store, sees tilapia below its reorder level on top (but no
// quantity: the count is blind to him too), counts the store and submits with his PIN. He sees what
// he typed and who it waits for, never the expected quantity: beef is ₦60,000.00 short, above the
// ₦50,000.00 limit, so it waits for Tunde, who sees the difference and approves with his PIN. Musa
// then sees it posted. Desktop and phone.
import { expect, type Locator, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function digits(scope: Locator, pin: string) {
  for (const digit of pin) await scope.getByRole('button', { name: digit, exact: true }).click()
}

for (const phone of [false, true]) {
  test.describe(phone ? 'phone' : 'desktop', () => {
    test.skip(({ isMobile }) => isMobile !== phone, 'Each screen size has its own run.')

    test('Musa counts the kitchen store blind and Tunde approves the difference', async ({
      page,
      browser,
    }, testInfo) => {
      test.setTimeout(180_000)
      const domain = seedDemoGroup(`stock-${testInfo.project.name}`, PASSWORD)
      await signedIn(page, 'musa', domain)

      await page.goto('/stores')
      await expect(page.getByRole('heading', { name: 'Stores', level: 1 })).toBeVisible()
      await page.getByRole('link', { name: /Kitchen store/ }).click()
      await expect(page.getByRole('heading', { name: 'Kitchen store', level: 1 })).toBeVisible()
      const items = page.getByRole('list').filter({ hasText: 'Tilapia (whole)' })
      await expect(items.getByRole('listitem').first()).toContainText('Tilapia (whole)')
      await expect(items.getByRole('listitem').first()).toContainText('Below reorder level')
      await expect(page.getByText(/on hand/)).toHaveCount(0)

      await page.getByRole('button', { name: 'Count', exact: true }).click()
      await expect(
        page.getByRole('heading', { name: 'Count Kitchen store', level: 1 }),
      ).toBeVisible()
      // Blind: names and units only, no quantity on hand anywhere on the sheet.
      await expect(page.getByText('on hand')).toHaveCount(0)
      await expect(page.getByText('Expected')).toHaveCount(0)
      await page.getByLabel(/^Beef/).fill('30')
      // Tilapia as on hand: 12 kg less the 4 kg RQ-VI-0001 issued to the kitchen (seed/requisitions.ts).
      await page.getByLabel(/^Tilapia \(whole\)/).fill('8')
      await page.getByRole('button', { name: 'Submit count' }).click()
      const submit = page.getByRole('dialog', { name: 'Submit count' })
      await digits(submit, '3164')
      await submit.getByRole('button', { name: 'Submit count' }).click()
      await expect(page.getByText('Waiting for Tunde Bello')).toBeVisible()
      await expect(page.getByText('Counted 30 kg')).toBeVisible()
      await expect(page.getByText(/Expected/)).toHaveCount(0)
      await expect(page.getByText(/₦60,000\.00/)).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Not counted' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Cancel count' })).toHaveCount(0)

      const tunde = await (await browser.newContext()).newPage()
      await signedIn(tunde, 'tunde', domain)
      await tunde.goto('/approvals')
      const row = /Stock count ₦60,000\.00 short · Kitchen store/
      await tunde.getByRole('button', { name: row }).click()
      const card = tunde.getByRole('article', { name: row })
      await card.getByRole('button', { name: 'Decline' }).waitFor()
      const withPin = card.getByRole('button', { name: 'Approve with PIN' })
      if (await withPin.isVisible()) {
        await withPin.click()
        const pin = tunde.getByRole('dialog', { name: /^Approve / })
        await digits(pin, '5072')
        await pin.getByRole('button', { name: 'Approve count' }).click()
      } else {
        await digits(card, '5072')
        await card.getByRole('button', { name: 'Approve count' }).click()
      }
      await expect(tunde.getByText('Approved ₦60,000.00', { exact: false }).first()).toBeVisible()
      await tunde.context().close()

      await page.reload()
      await expect(page.getByText('Count posted')).toBeVisible()
      await expect(page.getByText(/Approved by Tunde Bello · Journal JE-/)).toBeVisible()
    })
  })
}
