// Check-in needs the stay covered (spec: docs/specs/stage-1-stay-covered.md) on the demo group:
// Mrs Adebayo has paid nothing, so Chiamaka can't check her in until Tunde approves Pay later from
// his phone's inbox, and a walk-in paying part in cash goes ahead on Pay later approved the same way.
// Mrs Okafor's part payment by POS (flow B) is in front-desk.spec.ts, on desktop and phone.
import { fileURLToPath } from 'node:url'
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test'
import { okaforToCover, seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'
const ID_CARD = fileURLToPath(new URL('./fixtures/id-card.png', import.meta.url))

async function signedIn(page: Page, who: string, domain: string) {
  await page.addInitScript(() => localStorage.setItem('vento.printCard', 'off'))
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function digits(scope: Locator, pin: string) {
  for (const digit of pin) await scope.getByRole('button', { name: digit, exact: true }).click()
}

// Tunde, on his own phone: the bell, the request, his PIN.
async function tundeApproves(browser: Browser, domain: string, amount: RegExp) {
  const manager = await (await browser.newContext()).newPage()
  await signedIn(manager, 'tunde', domain)
  const bell = manager.getByRole('button', {
    name: /^Notifications, \S+ new: \d+ approvals? waiting for you/,
  })
  await expect(bell).toBeVisible({ timeout: 40_000 })
  await bell.click()
  const panel = manager.getByRole('region', { name: 'Notifications' })
  // The seed leaves him a stock count to approve too: review this request, not the first.
  const request = panel.getByRole('listitem').filter({ has: manager.getByText(amount) })
  await expect(request).toBeVisible()
  await request.getByRole('link', { name: 'Review' }).click()
  const card = manager.getByRole('article', { name: /^Pay later · ₦/ })
  await expect(card.getByText(/Pays at check-out/).first()).toBeVisible()
  const withPin = card.getByRole('button', { name: 'Approve with PIN' })
  if (await withPin.isVisible()) {
    await withPin.click()
    const pin = manager.getByRole('dialog', { name: /^Approve ₦[\d,.]+ for / })
    await digits(pin, '5072')
    await pin.getByRole('button', { name: 'Approve Pay later' }).click()
  } else {
    await digits(card, '5072')
    await card.getByRole('button', { name: 'Approve Pay later' }).click()
  }
  await expect(manager.getByText(/^Approved/).first()).toBeVisible()
  await manager.context().close()
}

// The Pay later sheet: the reason, then Tunde from the list, then his inbox.
async function askTunde(page: Page) {
  const reason = page.getByRole('dialog', { name: /^Pay later ₦[\d,.]+\?$/ })
  await reason.getByRole('button', { name: 'Pays at check-out' }).click()
  await reason.getByRole('button', { name: 'Ask a GM or finance' }).click()
  const prompt = page.getByRole('dialog', { name: 'Needs a manager' })
  await prompt
    .getByRole('group', { name: 'Approving manager' })
    .getByText(/^Tunde Bello/)
    .click()
  await prompt.getByRole('button', { name: 'Send to Tunde' }).click()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'The phone check-in is in front-desk.spec.ts.')

  test('refuses Mrs Adebayo until Tunde approves Pay later from his inbox', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`covered-in-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'chiamaka', domain)
    await page.goto('/front-desk')
    await expect(page.getByRole('heading', { name: 'Front desk', level: 1 })).toBeVisible()
    // Arrivals say how each stay is covered: Mrs Okafor's deposit leaves the rest.
    await expect(page.getByText(`${await okaforToCover(page)} to cover`)).toBeVisible()
    await page.getByRole('button', { name: 'Check in Funmilayo Adebayo' }).click()
    const sheet = page.getByRole('dialog', { name: 'Check in · Funmilayo Adebayo' })
    await sheet.getByTestId('id-upload').setInputFiles(ID_CARD)
    await sheet.getByRole('button', { name: 'Continue to registration' }).click()
    await sheet.getByLabel('ID type').selectOption('nin')
    await sheet.getByLabel('NIN number').fill('12345678408')
    await sheet.getByLabel('Home address').fill('3 Awolowo Road')
    await sheet.getByLabel('Town or city').fill('Ikoyi')
    await sheet.getByRole('button', { name: 'Continue to room' }).click()
    await sheet.getByRole('radio').first().check()
    const block = sheet.getByRole('region', { name: 'Stay covered' })
    await expect(block.getByText(/^₦[\d,.]+ not covered yet$/)).toBeVisible()
    await expect(sheet.getByRole('button', { name: /^Take ₦/ })).toBeVisible()
    await block.getByRole('button', { name: 'Ask for Pay later' }).click()
    await askTunde(page)
    await expect(block.getByText('Waiting for Tunde…')).toBeVisible()

    await tundeApproves(browser, domain, /^Pay later ₦[\d,.]+ waiting for you$/)
    await expect(block.getByText(/^Pay later approved by Tunde Bello · ₦/)).toBeVisible({
      timeout: 15_000,
    })
    await sheet.getByRole('button', { name: /^Check in to / }).click()
    await expect(page.getByText(/^Funmilayo Adebayo checked in to \d+/)).toBeVisible()
    await page.getByRole('tab', { name: /^In house/ }).click()
    await page.getByPlaceholder('Guest, room or booking').fill('Adebayo')
    await expect(page.getByText('Pay later', { exact: true }).first()).toBeVisible()
  })

  // Retest R-1: in the check-in sheet, one's own "Pay later and check in" approved the Pay later
  // and then waited for another press (and with no room, said "Pick a room first." only after).
  test('Tunde checks Mrs Adebayo in on his own Pay later in one press', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`covered-own-in-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'tunde', domain)
    await page.goto('/front-desk')
    await page.getByRole('button', { name: 'Check in Funmilayo Adebayo' }).click()
    const sheet = page.getByRole('dialog', { name: 'Check in · Funmilayo Adebayo' })
    await sheet.getByTestId('id-upload').setInputFiles(ID_CARD)
    await sheet.getByRole('button', { name: 'Continue to registration' }).click()
    await sheet.getByLabel('ID type').selectOption('nin')
    await sheet.getByLabel('NIN number').fill('12345678409')
    await sheet.getByLabel('Home address').fill('3 Awolowo Road')
    await sheet.getByLabel('Town or city').fill('Ikoyi')
    await sheet.getByRole('button', { name: 'Continue to room' }).click()
    await sheet.getByRole('radio').first().check()
    const block = sheet.getByRole('region', { name: 'Stay covered' })
    await block.getByRole('button', { name: 'Ask for Pay later' }).click()
    const reason = page.getByRole('dialog', { name: /^Pay later ₦[\d,.]+\?$/ })
    await reason.getByRole('button', { name: 'Pays at check-out' }).click()
    await reason.getByRole('button', { name: 'Pay later and check in' }).click()
    await expect(page.getByText(/^Funmilayo Adebayo checked in to \d+/)).toBeVisible({
      timeout: 15_000,
    })
  })

  test('a walk-in paying part in cash goes ahead on Pay later approved by Tunde', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`covered-walk-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'chiamaka', domain)
    await page.goto('/walk-in')
    await expect(page.getByRole('heading', { name: 'Walk-in', level: 1 })).toBeVisible()
    await page.getByRole('button', { name: /^Standard Queen/ }).click()
    await expect(page.getByRole('button', { name: /^Check in to 302/ })).toBeVisible()
    await page.getByLabel('Phone · finds returning guests').fill('0803 412 7790')
    await page.getByLabel('First name').fill('Emeka')
    await page.getByLabel('Last name').fill('Okoro')
    await page.getByLabel('ID type').selectOption('nin')
    await page.getByLabel('NIN number').fill('23456789012')
    await page.getByLabel('Home address').fill('12 Allen Avenue')
    await page.getByLabel('Town or city').fill('Ikeja')
    await page.getByTestId('id-upload').setInputFiles(ID_CARD)
    // ₦50,000.00 in cash: the rest isn't covered.
    await page.getByLabel('Amount', { exact: true }).first().fill('50000')
    await page.getByLabel('Amount', { exact: true }).first().blur()
    await expect(page.getByText(/^₦[\d,.]+ not covered yet$/)).toBeVisible()
    // One night in the Festive season goes through its 2-night minimum, with a reason.
    const minStay = page.getByLabel('Reason for booking through the min stay')
    if (await minStay.isVisible()) await minStay.fill('Walk-in for one night')
    await page.getByRole('button', { name: 'Ask for Pay later' }).click()
    await askTunde(page)
    await expect(page.getByText('Waiting for Tunde…')).toBeVisible()
    await tundeApproves(browser, domain, /^Pay later ₦[\d,.]+ waiting for you$/)
    await expect(
      page.getByRole('button', { name: 'Check in to 302 · Pay later approved' }),
    ).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'Check in to 302 · Pay later approved' }).click()
    await expect(page.getByText('Emeka Okoro checked in to 302')).toBeVisible()
  })

  // Bug report P1-5: on one's own Pay later permission, "Pay later and check in to 302" only gave
  // the Pay later; the guest needed a second press to be checked in.
  test('Tunde takes part in cash and checks a walk-in in on his own Pay later in one press', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`covered-own-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'tunde', domain)
    // His own shift on Desk 2 (₦20,000.00 float), so the cash goes on it.
    await page.goto('/cash')
    await page.getByRole('heading', { name: 'Open cashier shift' }).waitFor()
    await page.getByLabel('Notes of ₦1,000').fill('20')
    await page.getByRole('button', { name: /^Open shift · / }).click()
    await expect(page.getByRole('heading', { name: /^Cashier shift \d+ · / })).toBeVisible()
    await page.goto('/walk-in')
    await page.getByRole('button', { name: /^Standard Queen/ }).click()
    await expect(page.getByRole('button', { name: /^Check in to 302/ })).toBeVisible()
    await page.getByLabel('Phone · finds returning guests').fill('0803 412 7791')
    await page.getByLabel('First name').fill('Ada')
    await page.getByLabel('Last name').fill('Nwosu')
    await page.getByLabel('ID type').selectOption('nin')
    await page.getByLabel('NIN number').fill('23456789013')
    await page.getByLabel('Home address').fill('3 Awolowo Road')
    await page.getByLabel('Town or city').fill('Ikoyi')
    await page.getByTestId('id-upload').setInputFiles(ID_CARD)
    await page.getByLabel('Amount', { exact: true }).first().fill('50000')
    await page.getByLabel('Amount', { exact: true }).first().blur()
    await expect(page.getByText(/^₦[\d,.]+ not covered yet$/)).toBeVisible()
    const minStay = page.getByLabel('Reason for booking through the min stay')
    if (await minStay.isVisible()) await minStay.fill('Walk-in for one night')
    await page.getByRole('button', { name: 'Ask for Pay later' }).click()
    const dialog = page.getByRole('dialog', { name: /^Pay later ₦[\d,.]+\?$/ })
    await expect(dialog.getByText(/^₦50,000\.00 taken now · ₦[\d,.]+ paid later\./)).toBeVisible()
    await dialog.getByRole('button', { name: 'Pays at check-out' }).click()
    await dialog.getByRole('button', { name: 'Pay later and check in to 302' }).click()
    await expect(page.getByText('Ada Nwosu checked in to 302')).toBeVisible({ timeout: 15_000 })
  })
})
