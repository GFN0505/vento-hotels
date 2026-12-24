// Corporate accounts and the city ledger (spec: docs/specs/stage-1-city-ledger.md, "E2E"), on the
// demo group: Chiamaka books for Acme with its plans first; checks Mr Ajibola out with POS on Folio A
// and Folio B settled to Acme (KHL-000119), Tunde reverses it the same day (void, number kept) and
// the next check-out issues KHL-000120; over a lowered limit Tunde approves with his PIN on the desk
// PC; Kunle receives the Acme transfer from Cash › Matching and reverses it, and downloads a
// statement; Tunde's view is Victoria Island only; offline the account page is read-only with
// reasons; All hotels shows every account. Desktop and phone.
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

const lagosToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
const plusDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

// The print dialog stays out of the browser tests: the PDF is fetched, never shown.
async function noPrintDialog(page: Page) {
  await page.addInitScript(() => {
    window.print = () => undefined
  })
}

const invoicePdf = (page: Page) =>
  page.waitForResponse(
    (response) => response.url().includes('/api/files/invoice') && response.status() === 200,
  )

// Departures → Check out Mr Ajibola, Folio A paid by POS when it still owes, then the sheet.
async function openAjibolaCheckOut(page: Page, payMinibar: boolean): Promise<Locator> {
  await page.goto('/front-desk')
  await page.getByRole('tab', { name: /^Departures/ }).click()
  await page.getByRole('button', { name: 'Check out Kayode Ajibola' }).click()
  const sheet = page.getByRole('dialog', { name: /^Check out · Kayode Ajibola/ })
  // Last night's audit already posted his nights to Folio B (brick 13).
  await expect(sheet.getByText('Every night is already posted.')).toBeVisible()
  if (payMinibar) {
    await sheet.getByRole('button', { name: 'Take payment' }).click()
    const take = page.getByRole('dialog', { name: 'Take payment · Folio A' })
    await take.getByRole('radio', { name: 'POS terminal' }).check()
    await take.getByLabel('RRN').fill('412038877311')
    await take.getByRole('button', { name: 'Take ₦4,500.00 by POS' }).click()
  }
  return sheet
}

test('Enter picks the top corporate account match without an arrow key first (D60)', async ({
  page,
}, testInfo) => {
  // Seeding a whole demo group takes most of the default 30 s on CI.
  test.setTimeout(90_000)
  const domain = seedDemoGroup(`cl-enter-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'chiamaka', domain)
  await page.goto('/reservations?sheet=new')
  const sheet = page.getByRole('dialog', { name: 'New reservation' })
  const field = sheet.getByRole('combobox', { name: 'Corporate account' })
  await field.fill('acme energy')
  await expect(sheet.getByRole('option', { name: /^Acme Energy Ltd · CL-0001/ })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await field.press('Enter')
  await expect(sheet.getByText('pays for room nights · credit available')).toBeVisible()
})

test('books for Acme Energy Ltd with its plans first and bills the room nights to it', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000)
  const domain = seedDemoGroup(`cl-book-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'chiamaka', domain)
  const today = lagosToday()
  await page.goto('/reservations?sheet=new')
  const sheet = page.getByRole('dialog', { name: 'New reservation' })
  await sheet.getByLabel('Arrival').fill(plusDays(today, 20))
  await sheet.getByLabel('Departure').fill(plusDays(today, 22))
  await sheet.getByLabel('Adults').fill('1')
  await expect(sheet.getByText('Booking for a company? Pick its account')).toBeVisible()
  await sheet.getByRole('combobox', { name: 'Corporate account' }).fill('acme')
  await sheet.getByRole('option', { name: /^Acme Energy Ltd · CL-0001/ }).click()
  await expect(sheet.getByText('pays for room nights · credit available')).toBeVisible()
  await sheet.getByRole('button', { name: /^Continue/ }).click()

  await expect(sheet.getByText("Acme Energy Ltd's rates").first()).toBeVisible()
  const show = sheet.getByRole('button', { name: /plans? for Executive King$/ })
  if (await show.isVisible()) await show.click()
  await sheet.getByRole('radio', { name: /^Acme Energy(?! B&B)/ }).check()
  await expect(sheet.getByText(/total for the stay/).first()).toBeVisible()
  await expect(async () => {
    await sheet.getByRole('button', { name: 'Continue to guest' }).click()
    await expect(sheet.getByLabel('First name')).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await sheet.getByLabel('First name').fill('Ifeoma')
  await sheet.getByLabel('Last name').fill('Nwachukwu')
  await sheet.getByRole('textbox', { name: 'Phone', exact: true }).fill('+234 803 555 0142')
  await sheet.getByRole('button', { name: 'Continue to review' }).click()
  await expect(
    sheet.getByText('Bill to Acme Energy Ltd · room nights · guaranteed by Acme'),
  ).toBeVisible()
  await expect(sheet.getByText('No deposit · guaranteed by Acme Energy Ltd')).toBeVisible()
  await sheet.getByRole('button', { name: /^Book · / }).click()
  await expect(page.getByText(/^Booked VI-\d{4}-\d{4} for Ifeoma Nwachukwu$/)).toBeVisible()
  await expect(page.getByText('Company · Acme Energy Ltd')).toBeVisible()
})

test('checks Mr Ajibola out to Acme, reverses it the same day and the next invoice follows', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(180_000)
  const domain = seedDemoGroup(`cl-settle-${testInfo.project.name}`, PASSWORD)
  await noPrintDialog(page)
  await signedIn(page, 'chiamaka', domain)
  await page.goto('/front-desk')
  await page.getByRole('tab', { name: /^Departures/ }).click()
  await expect(page.getByText('₦4,500.00 + ₦390,000.00 to Acme').first()).toBeVisible()
  const folioHref = await page
    .getByRole('link', { name: 'Folio of Kayode Ajibola' })
    .first()
    .getAttribute('href')

  const sheet = await openAjibolaCheckOut(page, true)
  await expect(
    sheet
      .getByRole('listitem')
      .filter({ hasText: 'Folio B · Acme Energy Ltd' })
      .filter({ hasText: '₦390,000.00' })
      .first(),
  ).toBeVisible()
  await expect(sheet.getByRole('checkbox', { name: /^Settle to Acme Energy Ltd/ })).toBeChecked()
  await expect(
    sheet.getByText(
      'Owes ₦4,420,000.00 · in house ₦0.00 · this stay ₦390,000.00 · ₦10,190,000.00 left of ₦15,000,000.00',
    ),
  ).toBeVisible()
  await sheet.getByLabel('LPO number (optional)').fill('ACM-PO-77120')
  await sheet.getByRole('button', { name: /^Check out Room/ }).click()
  await expect(
    page.getByText(/^Kayode Ajibola checked out of \d+ · Invoice KHL-000119 to Acme Energy Ltd$/),
  ).toBeVisible()
  await expect(sheet.getByText('Invoice KHL-000119 to Acme Energy Ltd · ₦390,000.00')).toBeVisible()
  const pdf = invoicePdf(page)
  await sheet.getByRole('button', { name: 'Print invoice' }).click()
  expect((await pdf).headers()['content-type']).toContain('application/pdf')
  await sheet.getByRole('button', { name: 'Done' }).click()

  // Tunde reverses the check-out: the invoice is voided and keeps its number.
  const context = await browser.newContext()
  const gm = await context.newPage()
  await signedIn(gm, 'tunde', domain)
  await gm.goto(folioHref ?? '/front-desk')
  await gm.getByRole('heading', { name: 'Kayode Ajibola', level: 1 }).waitFor()
  await gm.getByRole('button', { name: 'Reverse check-out' }).click()
  const reverse = gm.getByRole('dialog', { name: 'Reverse check-out for Kayode Ajibola?' })
  await expect(
    reverse.getByText('Invoice KHL-000119 to Acme Energy Ltd will be voided. It keeps its number.'),
  ).toBeVisible()
  await reverse.getByRole('button', { name: 'Other' }).click()
  await reverse.getByLabel('Other reason').fill('Guest came back for one more night')
  await reverse.getByRole('button', { name: 'Reverse check-out' }).click()
  await expect(gm.getByText('Check-out reversed')).toBeVisible()
  await gm.getByRole('tab', { name: /Folio B · Acme Energy Ltd/ }).click()
  await expect(gm.getByText(/^Acme Energy Ltd/).first()).toBeVisible()
  await gm.getByRole('button', { name: /^Show voids/ }).click()
  await expect(gm.getByText('Invoice void').first()).toBeVisible()
  await context.close()

  // The next settlement takes the next number: KHL-000120.
  const again = await openAjibolaCheckOut(page, false)
  await again.getByRole('button', { name: /^Check out Room/ }).click()
  await expect(
    page.getByText(/^Kayode Ajibola checked out of \d+ · Invoice KHL-000120 to Acme Energy Ltd$/),
  ).toBeVisible()
})

test('over a lowered limit, Tunde approves the settlement with his PIN on the desk PC', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(180_000)
  const domain = seedDemoGroup(`cl-over-${testInfo.project.name}`, PASSWORD)

  // Kunle lowers Acme's limit to ₦4,500,000.00.
  const context = await browser.newContext()
  const finance = await context.newPage()
  await signedIn(finance, 'kunle', domain)
  await finance.goto('/corporate')
  await finance
    .getByRole('link', { name: /^Acme Energy Ltd/ })
    .first()
    .click()
  await finance.getByRole('heading', { name: 'Acme Energy Ltd', level: 1 }).waitFor()
  await finance.getByRole('button', { name: 'Credit and terms' }).click()
  const credit = finance.getByRole('dialog', { name: 'Credit and terms · Acme Energy Ltd' })
  await credit.getByLabel('Credit limit').fill('4500000')
  await credit.getByLabel('Reason').fill('Three months unpaid, director agreed')
  await credit.getByRole('button', { name: 'Save credit and terms' }).click()
  await expect(finance.getByText('Credit and terms saved')).toBeVisible()
  await context.close()

  // The owner registers this browser as a Victoria Island front desk PC; Chiamaka signs in by PIN.
  await signedIn(page, 'adaeze', domain)
  await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'Kora Victoria Island' })
  await page.goto('/settings/devices')
  await page.getByRole('button', { name: 'Register this device' }).click()
  const register = page.getByRole('dialog', { name: 'Register this device' })
  await register.getByLabel('Name', { exact: true }).fill('FD-VI-03')
  await register.getByLabel("What it's for").selectOption({ label: 'Front desk PC' })
  await register.getByRole('button', { name: 'Register' }).click()
  await page
    .getByRole('dialog', { name: 'FD-VI-03 is registered' })
    .getByRole('button', { name: 'Lock this device' })
    .click()
  await expect(page).toHaveURL(/\/lock$/)
  await page.getByRole('button', { name: /Chiamaka E\./ }).click()
  await digits(page.getByRole('main'), '2948')
  await page.getByRole('heading', { name: /^Good/ }).waitFor()

  const sheet = await openAjibolaCheckOut(page, true)
  await expect(
    sheet.getByText(
      "Over Acme Energy Ltd's ₦4,500,000.00 limit by ₦310,000.00 · owes ₦4,420,000.00 · this stay ₦390,000.00",
    ),
  ).toBeVisible()
  await sheet.getByRole('button', { name: 'Ask for approval' }).click()
  await expect(sheet.getByText('Add a reason for going over the limit.')).toBeVisible()
  await sheet.getByRole('button', { name: 'Company confirmed payment' }).click()
  await sheet.getByRole('button', { name: 'Ask for approval' }).click()
  const prompt = page.getByRole('dialog', { name: 'Needs a manager' })
  await expect(
    prompt.getByText(
      'Settle ₦390,000.00 to Acme Energy Ltd, ₦310,000.00 over its ₦4,500,000.00 limit?',
    ),
  ).toBeVisible()
  const managers = prompt.getByRole('group', { name: 'Approving manager' })
  await expect(managers.getByText(/Chiamaka/)).toHaveCount(0)
  await managers.getByText(/^Tunde Bello/).click()
  await digits(prompt, '5072')
  await prompt.getByRole('button', { name: 'Approve and check out' }).click()
  await expect(
    page.getByText(/^Kayode Ajibola checked out of \d+ · Invoice KHL-000119 to Acme Energy Ltd$/),
  ).toBeVisible()
})

test('receives the Acme transfer from Cash › Matching and reverses the receipt', async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`cl-receive-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'kunle', domain)
  await page.goto('/cash/matching')
  const pick = page.getByRole('button', { name: /^Kora Victoria Island/ })
  await page.getByRole('heading', { name: 'Payment matching', level: 1 }).waitFor()
  if (await pick.isVisible()) await pick.click()
  const line = page
    .getByRole('listitem')
    .filter({ hasText: 'ACME ENERGY LTD PYT KHL-000118' })
    .first()
  await expect(
    line.getByText('Suggested: City ledger · Acme Energy Ltd · invoice number'),
  ).toBeVisible()
  await line.getByRole('button', { name: 'Receive to city ledger' }).click()
  const sheet = page.getByRole('dialog', { name: 'Receive ₦540,000.00 to city ledger' })
  await expect(sheet.getByText(/^Acme Energy Ltd · CL-0001/).first()).toBeVisible()
  await expect(
    sheet.getByText(
      'Acme Energy Ltd owes Kora Hospitality Ltd ₦4,420,000.00 · after this ₦3,880,000.00',
    ),
  ).toBeVisible()
  // Fix brief D44: the line names KHL-000118, so it is prefilled there, not on the oldest.
  const panel = sheet.getByRole('group', { name: 'Allocate' })
  const oldest = panel.getByRole('textbox', { name: /^Opening balance .+₦1,720,000\.00 open$/ })
  await expect(oldest).toHaveValue('')
  await expect(panel.getByRole('textbox', { name: /^KHL-000118/ })).toHaveValue('540000.00')
  await expect(panel.getByText('Named in the bank narration')).toBeVisible()
  await expect(panel.getByText('Allocated ₦540,000.00 · Unallocated ₦0.00')).toBeVisible()
  await sheet.getByRole('button', { name: 'Receive ₦540,000.00' }).click()
  await expect(page.getByText('₦540,000.00 received from Acme Energy Ltd')).toBeVisible()

  await page.getByRole('button', { name: 'Matched', exact: true }).first().click()
  const receipt = page
    .getByRole('listitem')
    .filter({ hasText: 'City ledger · Acme Energy Ltd · CL-0001 · received by Kunle Ade' })
    .first()
  await expect(receipt.getByRole('button', { name: 'Unmatch' })).toHaveCount(0)
  await receipt.getByRole('button', { name: 'Reverse receipt' }).click()
  const reverse = page.getByRole('dialog', {
    name: 'Reverse ₦540,000.00 received from Acme Energy Ltd?',
  })
  await expect(reverse.getByText(/Acme owes ₦540,000\.00 more/)).toBeVisible()
  await reverse.getByLabel('Reason for reversing').fill('Wrong company, it was Halden')
  await reverse.getByRole('button', { name: 'Reverse receipt' }).click()
  await expect(page.getByText('Receipt reversed')).toBeVisible()
  await page.getByRole('button', { name: 'Money in', exact: true }).first().click()
  await expect(
    page.getByRole('listitem').filter({ hasText: 'ACME ENERGY LTD PYT KHL-000118' }).first(),
  ).toBeVisible()
})

test('Kunle downloads a statement and sees every account; Tunde sees Victoria Island only', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`cl-statement-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'kunle', domain)
  await page.goto('/corporate')
  await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'All hotels' })
  await page.getByRole('heading', { name: 'Corporate accounts', level: 1 }).waitFor()
  for (const name of ['Acme Energy Ltd', 'Halden Oil Services', 'Brightwater Capital Ltd']) {
    await expect(page.getByRole('link', { name: new RegExp(`^${name}`) }).first()).toBeVisible()
  }
  await expect(page.getByText('₦11,950,000.00 of ₦10,000,000.00').first()).toBeVisible()
  await page
    .getByRole('link', { name: /^Acme Energy Ltd/ })
    .first()
    .click()
  await page.getByRole('heading', { name: 'Acme Energy Ltd', level: 1 }).waitFor()
  await expect(
    page.getByText('TIN 10293847-0001 · RC 845512 · 30-day terms · Pays for room nights'),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Statement', exact: true }).first().click()
  const sheet = page.getByRole('dialog', { name: 'Statement · Acme Energy Ltd' })
  const download = page.waitForEvent('download')
  await sheet.getByRole('button', { name: 'Download PDF' }).click()
  expect((await download).suggestedFilename()).toContain('CL-0001')
  await expect(page.getByText(/^Statement ready/)).toBeVisible()

  // Tunde (Victoria Island only): Acme with the meter and Victoria Island's invoices, no Halden, and
  // no statement (Kora Hospitality Ltd also owns Ikeja GRA).
  const context = await browser.newContext()
  const gm = await context.newPage()
  await signedIn(gm, 'tunde', domain)
  await gm.goto('/corporate')
  await expect(gm.getByRole('link', { name: /^Acme Energy Ltd/ }).first()).toBeVisible()
  await expect(gm.getByRole('link', { name: /^Halden Oil Services/ })).toHaveCount(0)
  await gm
    .getByRole('link', { name: /^Acme Energy Ltd/ })
    .first()
    .click()
  await gm.getByRole('heading', { name: 'Acme Energy Ltd', level: 1 }).waitFor()
  await expect(
    gm.getByRole('meter', { name: 'Credit used by Acme Energy Ltd' }).first(),
  ).toBeVisible()
  await expect(gm.getByText('KHL-000118').first()).toBeVisible()
  await gm.getByRole('button', { name: 'Statement', exact: true }).first().click()
  const blocked = gm.getByRole('dialog', { name: 'Statement · Acme Energy Ltd' })
  await expect(
    blocked.getByText(
      'Statements cover every Kora Hospitality Ltd hotel. Only someone who works at all of them can print one. Ask finance.',
    ),
  ).toBeVisible()
  await expect(blocked.getByRole('button', { name: 'Download PDF' })).toBeDisabled()
  await context.close()
})

test('offline, the account page stays readable and every change waits with its reason', async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(120_000)
  const domain = seedDemoGroup(`cl-offline-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'kunle', domain)
  await page.goto('/corporate')
  await page
    .getByRole('link', { name: /^Acme Energy Ltd/ })
    .first()
    .click()
  await page.getByRole('heading', { name: 'Acme Energy Ltd', level: 1 }).waitFor()
  await page.getByRole('heading', { name: 'Negotiated rates' }).waitFor()
  await context.setOffline(true)
  // One banner (D28): the app's, with the page's rule in it.
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Changes, receipts and statements need a connection.' }),
  ).toBeVisible()
  for (const name of ['Statement', 'Edit', 'Credit and terms', 'Receive payment']) {
    const button = page.getByRole('button', { name, exact: true }).first()
    await expect(button).toBeDisabled()
    await expect(button).toHaveAttribute(
      'title',
      'Changes, receipts and statements need a connection.',
    )
  }
  await expect(page.getByText('Acme Energy Ltd').first()).toBeVisible()
  await context.setOffline(false)
  await expect(page.getByRole('button', { name: 'Edit', exact: true }).first()).toBeEnabled()
})

// Stage 5 brick 3: Tunde drafts a credit note on an Acme invoice and sends it to Kunle; Kunle
// approves Tunde's seeded ₦73,500.00 note with his PIN, and it is numbered with its PDF on the row.
test('Tunde drafts a credit note for Kunle; Kunle approves one and it is numbered', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`cl-credit-note-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'tunde', domain)
  await page.goto('/corporate')
  await page
    .getByRole('link', { name: /^Acme Energy Ltd/ })
    .first()
    .click()
  await page.getByRole('heading', { name: 'Acme Energy Ltd', level: 1 }).waitFor()
  // The seed's note waits on KHL-000118.
  await expect(
    page.getByText(/^Credit note ₦73,500\.00 · against KHL-000118 · Rate correction/).first(),
  ).toBeVisible()
  await page.getByRole('button', { name: 'New credit note on KHL-000118' }).click()
  const sheet = page.getByRole('dialog', { name: 'New credit note · KHL-000118' })
  await sheet.getByLabel('Amount, all-in').fill('10,000.00')
  await sheet.getByLabel('Reason').fill('Late check-out charged in error')
  await expect(sheet.getByText('−₦10,000.00').last()).toBeVisible()
  await sheet.getByLabel('Approver').selectOption({ label: 'Kunle Ade · Finance' })
  await sheet.getByRole('button', { name: 'Submit for approval' }).click()
  await expect(page.getByText('Credit note ₦10,000.00 sent to Kunle Ade')).toBeVisible()

  const kunle = await (await browser.newContext()).newPage()
  await signedIn(kunle, 'kunle', domain)
  await kunle.goto('/approvals')
  const row = /Credit note ₦73,500\.00 · KHL-000118/
  await kunle.getByRole('button', { name: row }).click()
  const card = kunle.getByRole('article', { name: row })
  await card.getByRole('button', { name: 'Decline' }).waitFor()
  const withPin = card.getByRole('button', { name: 'Approve with PIN' })
  if (await withPin.isVisible()) {
    await withPin.click()
    const pin = kunle.getByRole('dialog', { name: /^Approve / })
    await digits(pin, '2671')
    await pin.getByRole('button', { name: 'Approve credit note' }).click()
  } else {
    await digits(card, '2671')
    await card.getByRole('button', { name: 'Approve credit note' }).click()
  }
  await expect(kunle.getByText('Approved ₦73,500.00', { exact: false }).first()).toBeVisible()

  await page.reload()
  const approved = page
    .getByText(/^Credit note KHL-CN-000001 · against KHL-000118 · Rate correction/)
    .first()
  await expect(approved).toBeVisible()
  await kunle.context().close()
})

// Stage 5 brick 4 (spec: docs/specs/stage-5-statements-reminders.md, "Tests"): Kunle switches the
// company's Send reminders (the seed has it on: off, then on again), sends Acme a statement now and
// sees it in the log; a second Send now within 5 minutes is refused in the server's words.
test('Kunle turns reminders on and sends Acme a statement now', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const domain = seedDemoGroup(`cl-remind-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'kunle', domain)
  await page.goto('/settings/companies')
  await page.getByRole('button', { name: 'Kora Hospitality Ltd' }).click()
  const company = page.getByRole('dialog', { name: 'Kora Hospitality Ltd' })
  const remind = company.getByRole('switch', { name: 'Send reminders' })
  await expect(remind).toHaveAttribute('aria-checked', 'true')
  await remind.click()
  await expect(page.getByText('Reminders off for Kora Hospitality Ltd')).toBeVisible()
  await expect(remind).toHaveAttribute('aria-checked', 'false')
  await remind.click()
  await expect(page.getByText('Reminders on for Kora Hospitality Ltd')).toBeVisible()
  await expect(remind).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')

  await page.goto('/corporate')
  await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'All hotels' })
  await page
    .getByRole('link', { name: /^Acme Energy Ltd/ })
    .first()
    .click()
  await page.getByRole('heading', { name: 'Statements and reminders' }).waitFor()
  // The seed's statement on the 1st, delivered.
  const log = page.getByRole('region', { name: 'Statements and reminders sent' })
  await expect(log.getByText('Delivered').first()).toBeVisible()
  await page.getByRole('button', { name: 'Send now' }).click()
  const dialog = page.getByRole('dialog', { name: 'Send statement' })
  await dialog.getByRole('button', { name: 'Send statement' }).click()
  await expect(page.getByText('Statement sent to accounts@acme-energy.example')).toBeVisible()
  await expect(log.getByText('Kunle Ade').filter({ visible: true }).first()).toBeVisible()
  await expect(log.getByText(/^(Queued|Sent)$/).first()).toBeVisible()

  await page.getByRole('button', { name: 'Send now' }).click()
  await page
    .getByRole('dialog', { name: 'Send statement' })
    .getByRole('button', { name: 'Send statement' })
    .click()
  await expect(page.getByText(/^Sent at \d\d:\d\d\. Try again in a few minutes\.$/)).toBeVisible()
})
