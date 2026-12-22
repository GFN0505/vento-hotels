// The general ledger (spec: docs/specs/stage-5-chart-of-accounts.md, "Tests"), on the demo group.
// Desktop: Kunle (finance) drafts a depreciation journal and submits it to Adaeze; Adaeze approves
// it and the seeded accrual from her approvals with her PIN; Kunle locks the opening month and opens
// the trial balance. Phone: the ledger and a journal's lines with no sideways scroll.
import { expect, type Locator, type Page, test } from '@playwright/test'
import { lagosDay, seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function digits(scope: Locator, pin: string) {
  for (const digit of pin) await scope.getByRole('button', { name: digit, exact: true }).click()
}

const monthOnly = (date: string) =>
  new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  )

async function approve(page: Page, amount: string) {
  const row = new RegExp(`Journal ${amount.replace(/[.,]/g, '\\$&')}`)
  await page.getByRole('button', { name: row }).click()
  const card = page.getByRole('article', { name: row })
  await card.getByRole('button', { name: 'Decline' }).waitFor()
  const withPin = card.getByRole('button', { name: 'Approve with PIN' })
  if (await withPin.isVisible()) {
    await withPin.click()
    const pin = page.getByRole('dialog', { name: /^Approve / })
    await digits(pin, '8391')
    await pin.getByRole('button', { name: 'Approve and post' }).click()
  } else {
    await digits(card, '8391')
    await card.getByRole('button', { name: 'Approve and post' }).click()
  }
  await expect(page.getByText(`Approved ${amount}`, { exact: false }).first()).toBeVisible()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('draft and submit a journal, approve it as the owner, lock a month, open the trial balance', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(240_000)
    const domain = seedDemoGroup(`ledger-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'kunle', domain)

    await page.goto('/finance/accounting')
    await expect(page.getByRole('heading', { name: 'General ledger', level: 1 })).toBeVisible()
    await expect(page.getByText(/security contract/).first()).toBeVisible()

    await page.getByRole('button', { name: /New journal/ }).click()
    const sheet = page.getByRole('dialog', { name: 'New journal' })
    await sheet.getByLabel('Memo').fill('Depreciation on kitchen equipment')
    await sheet.getByLabel('Line 1 account').selectOption({ label: '7010 Depreciation' })
    await sheet.getByLabel('Line 1 debit').fill('500000')
    await sheet
      .getByLabel('Line 2 account')
      .selectOption({ label: '1590 Accumulated depreciation' })
    await sheet.getByLabel('Line 2 credit').fill('450000')
    await expect(sheet.getByText(/^Debits and credits differ by ₦50,000\.00/)).toBeVisible()
    await sheet.getByLabel('Line 2 credit').fill('500000')
    await expect(sheet.getByText(/^Balanced ·/)).toBeVisible()
    await sheet.getByRole('button', { name: 'Save draft' }).click()
    await expect(page.getByText('Journal drafted')).toBeVisible()

    const detail = page.getByRole('heading', { name: /draft · lines$/ })
    await expect(detail).toBeVisible()
    await page.getByRole('button', { name: 'Submit for approval' }).click()
    const ask = page.getByRole('dialog', { name: 'Submit for approval' })
    // By name: Tolani, the demo group admin, can approve journals too.
    const approver = ask.getByLabel('Approver')
    const adaeze = await approver
      .locator('option', { hasText: 'Adaeze Okafor' })
      .getAttribute('value')
    await approver.selectOption(adaeze ?? '')
    await ask.getByRole('button', { name: 'Submit for approval' }).click()
    await expect(page.getByText('Sent to Adaeze Okafor')).toBeVisible()

    // The owner approves both journals from her approvals, with her PIN.
    const owner = await (await browser.newContext()).newPage()
    await signedIn(owner, 'adaeze', domain)
    await owner.goto('/approvals')
    await approve(owner, '₦500,000.00')
    await approve(owner, '₦3,250,000.00')

    // Kunle locks the opening month (the month before is locked by the seed).
    const opening = lagosDay(-11)
    await page.reload()
    await page.getByRole('button', { name: 'Months' }).click()
    await page.getByRole('button', { name: `Lock ${monthOnly(opening)}` }).click()
    const lock = page.getByRole('dialog', { name: /^Lock / })
    await lock.getByRole('button', { name: `Lock ${monthOnly(opening)}` }).click()
    // The toast ("December 2026 locked"), not the company line that ends in "locked" too.
    await expect(
      page.getByText(`${monthOnly(opening)} ${opening.slice(0, 4)} locked`),
    ).toBeVisible()

    await page.getByRole('link', { name: 'Trial balance' }).click()
    await expect(page.getByRole('heading', { name: /Trial balance/, level: 1 })).toBeVisible()
    await expect(page.getByText('Retained earnings').first()).toBeVisible()
  })
})

// Stage 5 brick 2 (spec: stage-5-ledger-posts.md, "Tests"): last night's day closes are posted by
// night audit; Laundry is unmapped at Kora Hospitality Ltd, so Suspense shows; Tunde reads the P&L
// of Kora Victoria Island only.
test.describe('the ledger posts itself', () => {
  test('Suspense, a night audit journal, and the P&L of last night’s month', async ({
    page,
    browser,
    isMobile,
  }, testInfo) => {
    test.setTimeout(240_000)
    const domain = seedDemoGroup(`ledger-posts-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'kunle', domain)
    await page.goto('/finance/accounting')
    await expect(page.getByRole('heading', { name: 'General ledger', level: 1 })).toBeVisible()
    await expect(page.getByText(/in suspense · map 1 charge code$/)).toBeVisible()
    await page.getByRole('button', { name: 'Map', exact: true }).click()
    await expect(page.getByLabel(/^Account for Laundry/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Show every item' })).toBeVisible()

    await page.goto('/finance/accounting?source=night_audit')
    await page
      .getByRole('button', { name: /^JE-KHL-/ })
      .first()
      .click()
    await expect(page.getByText(/^Created by night audit · Kora /).first()).toBeVisible()
    if (isMobile) {
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      )
      expect(wide).toBe(false)
    }

    const tunde = await (await browser.newContext()).newPage()
    await signedIn(tunde, 'tunde', domain)
    await tunde.goto(`/reports/profit_and_loss?date=${lagosDay(-1)}`)
    await expect(tunde.getByRole('heading', { name: /P&L/, level: 1 })).toBeVisible()
    await expect(tunde.getByText('Kora Victoria Island only').first()).toBeVisible()
    await expect(tunde.getByText('Rooms profit')).toBeVisible()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Desktop has its own test above.')

  test("the ledger and the accrual's lines fit the phone", async ({ page }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`ledger-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'kunle', domain)
    await page.goto('/finance/accounting')
    await expect(page.getByRole('heading', { name: 'General ledger', level: 1 })).toBeVisible()
    // The waiting accrual opens first, its lines below the list.
    await expect(page.getByText(/security contract/).first()).toBeVisible()
    await expect(page.getByText('6150').first()).toBeVisible()
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    )
    expect(wide).toBe(false)
  })
})
