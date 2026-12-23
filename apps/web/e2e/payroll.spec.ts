// Payroll runs (spec: docs/specs/stage-5-payroll-run.md, "Tests"), on the demo group, desktop and
// phone. Yetunde (HR) opens Employees › Payroll, prepares this month for Kora Hospitality Ltd in one
// click, reads the review (with the service charge pools and the casuals, brick 15) and sends it for
// approval; Kunle (finance) approves it in Approvals with
// his PIN, opens the run, downloads the bank schedule and marks it paid; a payslip opens. Each
// screen is checked for accessibility problems on the way.
import { expect, type Locator, type Page, test } from '@playwright/test'
import { expectAccessible, seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await page.context().clearCookies()
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function digits(scope: Locator, pin: string) {
  for (const digit of pin) await scope.getByRole('button', { name: digit, exact: true }).click()
}

for (const phone of [false, true]) {
  test.describe(phone ? 'phone' : 'desktop', () => {
    test.skip(({ isMobile }) => isMobile !== phone, 'Each screen size has its own run.')

    test('Yetunde prepares and sends a run; Kunle approves it and marks it paid', async ({
      page,
    }, testInfo) => {
      test.setTimeout(240_000)
      const domain = seedDemoGroup(`payroll-${testInfo.project.name}`, PASSWORD)

      await signedIn(page, 'yetunde', domain)
      await page.goto('/employees')
      await page.getByRole('button', { name: 'Payroll' }).click()
      await expect(page.getByRole('heading', { name: 'Payroll', level: 1 })).toBeVisible()
      await page
        .getByLabel('Hotel', { exact: true })
        .selectOption({ label: 'Kora Victoria Island' })
      await expect(page.getByText('Kora Hospitality Ltd', { exact: true })).toBeVisible()
      const prepare = page.getByRole('button', { name: /^Prepare / })
      await prepare.waitFor()
      await expectAccessible(page)
      const words = (await prepare.textContent()) ?? ''
      await prepare.click()

      // D34: the demo's clock-ins start at go-live, so attendance usually covers far fewer days
      // than the roster; Yetunde is warned before service charge is shared, and goes on with a
      // reason (early in a month they may cover enough, and nothing is asked).
      const run = page.getByRole('heading', { name: /^Payroll · /, level: 1 })
      const warned = page.getByRole('dialog', { name: 'Attendance looks incomplete' })
      await expect(run.or(warned)).toBeVisible()
      if (await warned.isVisible()) {
        await expect(warned.getByText(/^Days worked cover \d+ of \d+ rostered days/)).toBeVisible()
        await warned
          .getByLabel('Why share service charge on these days?')
          .fill('Clock-ins only started at go-live')
        await warned.getByRole('button', { name: words.trim() }).click()
      }
      await expect(run).toBeVisible()
      await expect(page.getByText('Draft', { exact: true })).toBeVisible()
      // The 22 salaried staff and the 3 casuals, paid by the day they worked (brick 15).
      await expect(page.getByRole('heading', { name: 'Totals · 25 staff' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Service charge' })).toBeVisible()
      await expect(page.getByText(/Days come from attendance/)).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Before the first run' })).toBeVisible()
      await expect(page.getByText(/people aren't on the bank schedule/)).toBeVisible()
      await expect(page.getByText('Peter Eko', { exact: true })).toBeVisible()
      await expectAccessible(page)
      const runUrl = page.url()
      await page.getByRole('button', { name: 'Send for approval' }).click()
      await expect(page.getByText('Sent for approval')).toBeVisible()
      await expect(page.getByText('With Kunle Ade', { exact: false })).toBeVisible()

      await signedIn(page, 'kunle', domain)
      await page.goto('/approvals')
      const row = /payroll ₦[\d,.]+ net · 25 staff · Kora Hospitality Ltd/
      await page.getByRole('button', { name: row }).click()
      const card = page.getByRole('article', { name: row })
      await card.getByRole('button', { name: 'Decline' }).waitFor()
      await expectAccessible(page)
      const withPin = card.getByRole('button', { name: 'Approve with PIN' })
      if (await withPin.isVisible()) {
        await withPin.click()
        const pin = page.getByRole('dialog', { name: /^Approve / })
        await digits(pin, '2671')
        await pin.getByRole('button', { name: 'Approve payroll' }).click()
      } else {
        await digits(card, '2671')
        await card.getByRole('button', { name: 'Approve payroll' }).click()
      }
      await expect(page.getByText(/^Approved ₦[\d,.]+ for .* payroll$/)).toBeVisible()

      await page.goto(runUrl)
      await expect(page.getByText('Approved', { exact: true })).toBeVisible()
      await expect(page.getByText(/Approved by Kunle Ade/)).toBeVisible()
      const download = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Download bank schedule' }).click()
      expect((await download).suggestedFilename()).toMatch(/\.xlsx$/)

      await page.getByRole('button', { name: 'Mark as paid' }).click()
      const paid = page.getByRole('dialog', { name: 'Mark as paid' })
      await expect(paid.getByLabel('From')).toBeVisible()
      await expectAccessible(page)
      await paid.getByRole('button', { name: 'Mark as paid' }).click()
      await expect(page.getByText(/marked as paid/)).toBeVisible()
      await expect(page.getByText('Paid', { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Print payslips' })).toBeVisible()

      await page.getByRole('link', { name: /Peter Eko/ }).click()
      await expect(
        page.getByRole('heading', { name: 'Payslip · Peter Eko', level: 1 }),
      ).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Deductions' })).toBeVisible()
      await expectAccessible(page)
    })
  })
}
