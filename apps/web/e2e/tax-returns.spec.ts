// Tax returns (spec: docs/specs/stage-5-tax-returns.md, "Tests"), on the demo group. Kunle (finance)
// opens Finance › Tax, reads December's VAT card and its lines, then records a payment on November's
// filed return. The demo's November payment is already matched to Zenith's statement, so he first
// unmatches it in Matching › Money out and reverses it (the spec's own rules), then records it again
// with his PIN. Desktop and phone.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'
const KUNLE_PIN = '2671'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'Kora Victoria Island' })
}

const previousMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

for (const phone of [false, true]) {
  test.describe(phone ? 'phone' : 'desktop', () => {
    test.skip(({ isMobile }) => isMobile !== phone, 'Each screen size has its own run.')

    test('Kunle reads the VAT card and records a payment on the filed November return', async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000)
      const domain = seedDemoGroup(`tax-${testInfo.project.name}`, PASSWORD)
      await signedIn(page, 'kunle', domain)

      await page.goto('/finance')
      await page
        .getByRole('navigation', { name: 'Finance' })
        .getByRole('link', { name: 'Tax' })
        .click()
      const vat = page.getByRole('region', { name: 'VAT', exact: true })
      await expect(vat).toBeVisible()
      await expect(vat.getByText('Output VAT')).toBeVisible()
      await expect(vat.getByText('VAT to pay')).toBeVisible()
      await expect(vat.getByText('Open', { exact: true })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Consumption tax · Lagos' })).toBeVisible()
      await vat.getByRole('button', { name: /^Output VAT .*: open the lines$/ }).click()
      const lines = page.getByRole('dialog', { name: 'Output VAT' })
      await expect(lines.getByText('Night audit').first()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(lines).toBeHidden()
      const december = await page.getByLabel('Month').inputValue()

      await page.goto('/cash/matching?segment=money_out')
      await page.getByRole('button', { name: 'Matched or posted' }).click()
      const debit = page.getByRole('listitem').filter({ hasText: 'NIP TRF FIRS VAT' })
      await debit.getByRole('button', { name: 'Unmatch' }).click()
      const unmatch = page.getByRole('dialog', { name: /^Unmatch / })
      await unmatch.getByLabel('Reason').fill('Recording the receipt again')
      await unmatch.getByRole('button', { name: 'Unmatch' }).click()
      await expect(page.getByText('Unmatched', { exact: true })).toBeVisible()

      await page.goto(`/finance/tax?month=${previousMonth(december)}`)
      const november = page.getByRole('region', { name: 'VAT', exact: true })
      await expect(november.getByText('From before go-live')).toBeVisible()
      await november.getByRole('button', { name: 'Reverse' }).click()
      const reverse = page.getByRole('dialog', { name: 'Reverse payment' })
      await reverse.getByLabel('Reason').fill('Wrong receipt number')
      await reverse.getByRole('button', { name: 'Reverse payment' }).click()
      await expect(page.getByText('Payment reversed')).toBeVisible()

      await november.getByRole('button', { name: 'Record payment' }).click()
      const pay = page.getByRole('dialog', { name: 'Record payment · VAT' })
      await expect(pay.getByLabel('Amount')).toHaveValue('3280000.00')
      await pay.getByLabel('Paid from').selectOption({ label: 'Zenith ••••4471' })
      await pay.getByLabel('Receipt number').fill('NRS-VAT-2026-118843')
      await pay.getByRole('button', { name: 'Next' }).click()
      for (const digit of KUNLE_PIN) {
        await pay.getByRole('button', { name: digit, exact: true }).click()
      }
      await pay.getByRole('button', { name: 'Record payment' }).click()
      await expect(page.getByText(/^Payment recorded · JE-KHL-/)).toBeVisible()
      await expect(november.getByText(/^Paid .* · receipt NRS-VAT-2026-118843$/)).toBeVisible()
    })
  })
}
