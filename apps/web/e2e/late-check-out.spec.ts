// Past check-out on Departures (spec: docs/specs/stage-1-late-check-out.md), on the demo group. The
// server reads the real clock, so Tunde (GM) moves Kora Victoria Island's check-out time to 00:00
// first: Mr Asante, due out today and still in, is then past check-out at any hour of the run.
// He charges a late check-out from the row and opens Extend at one more night. Desktop and phone.
import { expect, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

test('flags a guest past check-out and charges or extends from the row', async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`late-check-out-${testInfo.project.name}`, PASSWORD)
  await signIn(page, `tunde@${domain}`, PASSWORD)
  await expect(page.getByRole('heading', { name: /^Good/ })).toBeVisible()

  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: 'Kora Victoria Island', level: 1 })).toBeVisible()
  await page.getByLabel('Check-out by').fill('00:00')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Kora Victoria Island saved')).toBeVisible()

  await page.goto('/front-desk')
  await expect(page.getByRole('region', { name: 'Tonight' })).toContainText(/\d+ past check-out/)
  await page.getByRole('tab', { name: /^Departures/ }).click()
  await expect(
    page.getByRole('heading', { name: /^Departures · \d+ due · \d+ past check-out$/ }),
  ).toBeVisible()
  await expect(page.getByText('Past 00:00').first()).toBeVisible()

  // Charge late check-out: the Post charge dialog with Late check-out chosen.
  await page.getByRole('button', { name: 'Charge late check-out to Kwame Asante' }).click()
  const charge = page.getByRole('dialog', { name: /^(Charge late check-out|Post charge)/ })
  await expect(charge.getByLabel('Charge', { exact: true })).toHaveValue('late_check_out')
  // Steps-to-cut 5: the hotel's rule prefills a share of the last night; the desk can change it.
  await expect(charge.getByLabel(/^Price/)).not.toHaveValue('')
  await expect(charge.getByText(/night at ₦[\d,.]+, leaving (by|after) 18:00/)).toBeVisible()
  await charge.getByLabel(/^Price/).fill('15000')
  // Below the hotel's price: a reason, and the owner's report lists it as a discount.
  await charge.getByLabel('Why less than the late check-out price').fill('Agreed at booking')
  await charge.getByRole('button', { name: /^Post/ }).click()
  await expect(page.getByText(/^₦15,000\.00 posted to Room/)).toBeVisible()

  // Extend: brick 6's Modify at one more night.
  await page.getByRole('button', { name: 'Extend Kwame Asante' }).click()
  const modify = page.getByRole('dialog', { name: /^Modify reservation/ })
  await expect(modify).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(modify).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Check out Kwame Asante' })).toBeEnabled()

  // Round 2 N2: Adewale Johnson's Room 405 is booked from tomorrow (Nwosu U.). He is never
  // unassigned: he keeps the room and the arriving booking moves, said by name.
  await page.getByRole('button', { name: 'Extend Adewale Johnson' }).click()
  await expect(modify).toBeVisible()
  await expect(
    modify.getByText(
      /^Room 405 is booked from .+ \(Nwosu U\.\)\. Nwosu U\. moves to \d+, so Adewale Johnson keeps Room 405\.$/,
    ),
  ).toBeVisible()
  await expect(modify.getByText(/will be unassigned/)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(modify).toHaveCount(0)
})
