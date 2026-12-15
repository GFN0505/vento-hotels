// Bank reconciliation (spec: docs/specs/stage-5-bank-reconciliation.md, "Tests"), on the demo group.
// Kunle (finance) accepts the petty cash top-up in Matching › Money out, posts the POS web purchase
// as a bank charge, and opens Zenith ••••4471's month on Finance › Bank. The demo's month is the
// go-live month, still running, so Sign off waits for the month to end (a deviation the spec notes).
// Desktop and phone.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'Kora Victoria Island' })
}

for (const phone of [false, true]) {
  test.describe(phone ? 'phone' : 'desktop', () => {
    test.skip(({ isMobile }) => isMobile !== phone, 'Each screen size has its own run.')

    test('Kunle matches a debit, posts a bank charge and reads the month', async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000)
      const domain = seedDemoGroup(`bank-${testInfo.project.name}`, PASSWORD)
      await signedIn(page, 'kunle', domain)

      await page.goto('/cash/matching')
      await page.getByRole('button', { name: 'Money out', exact: true }).click()
      const topUp = page.getByRole('listitem').filter({ hasText: 'NIP TRF KORA VI PETTY CASH' })
      await expect(topUp.getByText('Reference found')).toBeVisible()
      await topUp.getByRole('button', { name: 'Accept' }).click()
      await expect(page.getByText('Matched ₦100,000.00')).toBeVisible()
      await expect(topUp).toHaveCount(0)

      const pos = page.getByRole('listitem').filter({ hasText: 'POS WEB PURCHASE' })
      await pos.getByRole('button', { name: 'Bank charge' }).click()
      const charge = page.getByRole('dialog', { name: 'Post ₦25,000.00 as a bank charge' })
      await expect(charge.getByLabel('Expense account')).toHaveValue(/.+/)
      await charge.getByRole('button', { name: 'Post bank charge' }).click()
      await expect(page.getByText(/^Bank charge posted · JE-KHL-/)).toBeVisible()

      await page.getByRole('button', { name: 'Matched or posted' }).click()
      await expect(
        page.getByRole('listitem').filter({ hasText: 'POS WEB PURCHASE' }),
      ).toContainText('Bank charge · 6130 Bank charges')

      await page.goto('/finance/bank')
      await page.getByRole('link', { name: /Zenith Bank ••••4471/ }).click()
      await expect(
        page.getByRole('heading', { name: 'Zenith Bank ••••4471', level: 1 }),
      ).toBeVisible()
      await expect(page.getByText('Statement closing balance').first()).toBeVisible()
      await expect(page.getByText('Ledger balance').first()).toBeVisible()
      await expect(page.getByText(/isn't over yet\. Sign it off from 1 /)).toBeVisible()
      await expect(page.getByRole('button', { name: 'Sign off' })).toBeDisabled()
    })
  })
}
