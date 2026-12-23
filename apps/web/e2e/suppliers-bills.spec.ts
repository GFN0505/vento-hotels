// Suppliers, bills and petty cash (spec: docs/specs/stage-5-suppliers-bills.md, "Tests"), on the
// demo group. Kunle (finance, ₦5,000,000.00 limit) starts a bill and is told someone else approves
// what he enters (D42); Adaeze (owner) enters a Bariga Fresh Fish bill at Victoria Island and
// approves it herself (self-approved); Kunle records its payment from Zenith with 2% WHT and sees it
// Paid; Tunde (GM) records a petty cash expense. Desktop and phone.
import { expect, type Page, test } from '@playwright/test'
import { choose, seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  // Tunde works at Victoria Island only, so he has no hotel picker.
  if (who === 'tunde') return
  await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'Kora Victoria Island' })
}

for (const phone of [false, true]) {
  test.describe(phone ? 'phone' : 'desktop', () => {
    test.skip(({ isMobile }) => isMobile !== phone, 'Each screen size has its own run.')

    test('Adaeze enters and approves a bill, Kunle pays it with WHT; Tunde records a petty cash expense', async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000)
      const domain = seedDemoGroup(`bills-${testInfo.project.name}`, PASSWORD)
      const newBill = async (invoice: string) => {
        await page.goto('/finance/bills')
        await expect(page.getByRole('heading', { name: 'Bills', level: 1 })).toBeVisible()
        await page.getByRole('button', { name: /New bill/ }).click()
        const sheet = page.getByRole('dialog', { name: 'New bill' })
        await choose(sheet, 'Supplier', 'Bariga Fresh Fish Ltd')
        await sheet.getByLabel("Supplier's invoice number").fill(invoice)
        await choose(sheet, 'Account', '5110 Cost of food')
        await sheet.getByLabel('Description').fill('Catfish for the pepper soup')
        await sheet.getByLabel('Amount').fill('200000')
        await expect(sheet.getByText('₦200,000.00').last()).toBeVisible()
        return sheet
      }

      // Kunle may approve ₦200,000.00, but not a bill he entered himself.
      await signedIn(page, 'kunle', domain)
      const his = await newBill('INV-3002')
      await expect(
        his.getByText('You raised this bill, so someone else approves it.'),
      ).toBeVisible()
      await expect(his.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
      // INV-2041 is taken (spaces and capitals aside): said as it is typed.
      await his.getByLabel("Supplier's invoice number").fill('inv-2041')
      await expect(his.getByText(/already has bill INV-2041/)).toBeVisible()

      await page.context().clearCookies()
      await signedIn(page, 'adaeze', domain)
      const sheet = await newBill('INV-3001')
      await expect(sheet.getByText(/As the owner, you approve it yourself/)).toBeVisible()
      await sheet.getByRole('button', { name: 'Approve', exact: true }).click()
      await expect(page.getByText('Bill approved and posted')).toBeVisible()
      await expect(
        page.getByRole('heading', { name: 'Bariga Fresh Fish Ltd · INV-3001', level: 1 }),
      ).toBeVisible()
      await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible()

      const url = page.url()
      await page.context().clearCookies()
      await signedIn(page, 'kunle', domain)
      await page.goto(url)
      await page.getByRole('button', { name: 'Record payment' }).click()
      const pay = page.getByRole('dialog', { name: 'Record payment · INV-3001' })
      await pay.getByLabel('Paid from').selectOption({ index: 1 })
      await pay.getByLabel('Bank reference').fill('ZEN/TRF/90001')
      // Bariga has a TIN and supplies goods: 2% (To verify) on ₦200,000.00.
      await expect(
        pay.getByText('WHT ₦4,000.00 (2%, supply of goods) · Net paid ₦196,000.00'),
      ).toBeVisible()
      await pay.getByRole('button', { name: 'Record payment' }).click()
      await expect(page.getByText('Payment recorded. The bill is paid.')).toBeVisible()
      await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible()
      await expect(page.getByText(/WHT ₦4,000\.00 \(2%, supply of goods\)/)).toBeVisible()

      // Tunde on this browser: Kunle's session ends first (sign-in sends a signed-in person home).
      await page.context().clearCookies()
      await signedIn(page, 'tunde', domain)
      await page.goto('/finance/petty-cash')
      await expect(page.getByRole('heading', { name: 'Petty cash', level: 1 })).toBeVisible()
      await expect(page.getByText('₦79,500.00')).toBeVisible()
      await page.getByRole('button', { name: 'New expense' }).click()
      const expense = page.getByRole('dialog', { name: 'New expense' })
      await expense.getByLabel('Amount').fill('4500')
      await expense.getByLabel('What it was for').fill('Bulbs for the corridor')
      await choose(expense, 'Account', '6310 Repairs and maintenance')
      await expense.getByRole('button', { name: 'Record expense' }).click()
      await expect(page.getByText('Expense recorded. ₦75,000.00 left in the tin.')).toBeVisible()
      await expect(page.getByText('Bulbs for the corridor')).toBeVisible()
    })
  })
}
