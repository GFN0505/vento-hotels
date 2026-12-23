// The owner's daily report on screen (spec: docs/specs/stage-1-owner-report.md, "User flow"), on the
// demo group, whose seed closed last night (D − 1) at every hotel. Adaeze opens Leakage, picks Kora
// Victoria Island and reads the figures, then the exceptions with names and reasons; a line opens
// its reservation. Kora Abuja has none. Tunde sees his hotel; Chiamaka (front desk) can't open it.
// Desktop and phone.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

test("reads last night's report at Kora Victoria Island, with names and reasons", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000)
  const domain = seedDemoGroup(`leak-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'adaeze', domain)
  await page.goto('/leakage?hotel=all')
  await expect(page.getByText("The owner's daily report is per hotel. Pick a hotel.")).toBeVisible()
  await page.getByRole('button', { name: /^Kora Victoria Island/ }).click()

  await expect(page.getByRole('heading', { level: 1, name: 'Leakage' })).toBeVisible()
  await expect(
    page.getByText(/^Owner's daily report · \d+ \w+ \d{4} · closed \d\d:\d\d by Ibrahim Musa$/),
  ).toBeVisible()
  // Numbers first.
  for (const label of ['Occupancy', 'Average room price', 'Room revenue per room', 'Revenue']) {
    await expect(page.locator('main').getByText(label, { exact: true }).first()).toBeVisible()
  }
  await expect(page.getByRole('heading', { name: 'Cash collected' })).toBeVisible()
  // Then the exceptions, grouped, each with who and why.
  await expect(page.getByRole('heading', { name: /^\d+ exceptions$/ })).toBeVisible()
  await expect(page.getByRole('heading', { level: 3, name: 'Discount' })).toBeVisible()
  await expect(page.getByText(/Kola Bankole · 15% off/)).toBeVisible()
  await expect(page.getByText(/^Sade Bakare · Reason: Long stay/)).toBeVisible()
  await expect(page.getByRole('heading', { level: 3, name: 'Cash variances' })).toBeVisible()
  await expect(page.getByText(/^₦2,500\.00 (short|over)$/).first()).toBeVisible()
  const body = (await page.locator('main').textContent())?.toLowerCase() ?? ''
  for (const word of ['fraud', 'suspicious', 'theft', 'caught']) expect(body).not.toContain(word)

  // A line opens its reservation.
  await page.getByRole('link', { name: /Kola Bankole · 15% off/ }).click()
  await expect(page).toHaveURL(/\/reservations\//)
  await page.goBack()

  // The day before: closed too when the demo has Analytics' history, otherwise it says there is no
  // close and offers last night. Either way, back to last night.
  await page.getByRole('button', { name: 'Previous day' }).click()
  await expect(page).toHaveURL(/date=\d{4}-\d{2}-\d{2}/)
  const noClose = page.getByText(/^No day close for \d+ \w+ \d{4} at Kora Victoria Island\.$/)
  const back = page.getByRole('button', { name: /^See \d+ \w+ \d{4}$/ })
  // Only one of these shows: Next day sits on both pages, so it can't tell them apart.
  const report = page.getByRole('heading', { name: /^\d+ exceptions?$/ })
  await expect(noClose.or(report)).toBeVisible()
  if (await noClose.isVisible()) await back.click()
  else await page.getByRole('button', { name: 'Next day' }).click()
  await expect(page.getByText(/Kola Bankole · 15% off/)).toBeVisible()

  // Kora Abuja closed a quiet night.
  await page.goto('/leakage')
  await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'Kora Abuja' })
  await expect(page.getByText(/^No exceptions for \d+ \w+ \d{4}\.$/)).toBeVisible()

  // Tunde (GM) reads it; Chiamaka (front desk) is told who can.
  const others = await browser.newContext()
  const tunde = await others.newPage()
  await signedIn(tunde, 'tunde', domain)
  await tunde.goto('/leakage')
  await expect(tunde.getByRole('heading', { name: /^\d+ exceptions$/ })).toBeVisible()
  const desk = await others.newPage()
  await others.clearCookies()
  await signedIn(desk, 'chiamaka', domain)
  await desk.goto('/leakage')
  await expect(desk.getByText(/the owner's daily report/i).first()).toBeVisible()
  await expect(desk.getByRole('heading', { name: 'Cash collected' })).toHaveCount(0)
  await others.close()
})
