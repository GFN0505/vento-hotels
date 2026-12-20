// Payment matching (spec: docs/specs/stage-1-payment-matching.md, "E2E"), on the demo group: Kunle
// imports the morning's Zenith statement through the Columns step and the preview (one row skipped),
// Mr Asante's transfer is matched by its reference and Chiamaka checks him out with no manager;
// the Lumière split is accepted in one click and undone. Tunde sets the Calabash line aside and
// brings it back, unmatches Mrs Okafor's deposit with a reason, and can't match it again himself;
// offline, every action waits for a connection. Desktop and phone.
import { expect, type Page, test } from '@playwright/test'
import { asanteDue, seedDemoGroup, seededStatement, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function atVictoriaIsland(page: Page) {
  await page.goto('/cash/matching')
  const pick = page.getByRole('button', { name: /^Kora Victoria Island/ })
  await page.getByRole('heading', { name: 'Payment matching', level: 1 }).waitFor()
  if (await pick.isVisible()) {
    await expect(page.getByText('Payment matching is per hotel. Pick a hotel.')).toBeVisible()
    await pick.click()
  }
  await expect(page.getByText(/^Kora Victoria Island · bank and terminal lines/)).toBeVisible()
}

test('imports the statement, matches Mr Asante and accepts the Lumière split', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(180_000)
  const domain = seedDemoGroup(`matching-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'kunle', domain)
  await atVictoriaIsland(page)
  await expect(page.getByText(/over 2 days/).first()).toBeVisible()
  await expect(page.getByText('Shared with Kora Ikeja GRA').first()).toBeVisible()

  await page.getByRole('button', { name: 'Import statement' }).click()
  const sheet = page.getByRole('dialog', { name: 'Import a statement' })
  await sheet.getByRole('radio', { name: /^Zenith Bank ••••4471 · NGN/ }).check()
  await sheet.locator('input[type="file"]').setInputFiles(seededStatement())
  await expect(sheet.getByText('Match the columns in your file')).toBeVisible()
  await expect(sheet.getByText(/These columns don't match what we remembered/)).toBeVisible()
  await sheet.getByLabel('Date format').selectOption('DD/MM/YYYY')
  await sheet.getByRole('button', { name: 'Continue' }).click()
  await expect(
    sheet.getByText(
      // With Finance on, an NGN statement's debits come in as money out (bank reconciliation).
      '9 rows · 6 credits to import · 1 money out · 1 line already imported · 1 row to fix',
    ),
  ).toBeVisible()
  await expect(sheet.getByText(/^Row 9: date 31\/11\/2026 isn't a real date/)).toBeVisible()
  await sheet.getByRole('button', { name: 'Import 7 lines' }).click()
  await expect(
    sheet.getByText(
      '1 matched automatically · 2 terminal settlements set aside · 2 lines suggested for 1 payment · 1 left to match',
    ),
  ).toBeVisible()
  await sheet.getByRole('button', { name: 'Review suggestions' }).click()

  // The Lumière split: one click, then Undo.
  const lumiere = page
    .getByRole('listitem')
    .filter({ hasText: 'LUMIERE SARL INV 2611' })
    .filter({ hasText: '₦200,000.00' })
    .first()
  await expect(lumiere.getByText('Medium · 2 transfers from the same sender')).toBeVisible()
  await lumiere.getByRole('button', { name: 'Match' }).click()
  const toast = page.getByText('2 lines matched to Mrs Claire Dubois')
  await expect(toast).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText('Match undone')).toBeVisible()

  // Chiamaka checks Mr Asante out: his transfer is matched, no manager needed.
  const context = await browser.newContext()
  const desk = await context.newPage()
  await signedIn(desk, 'chiamaka', domain)
  const due = await asanteDue(desk)
  await desk.goto('/front-desk')
  await desk.getByRole('tab', { name: /^Departures/ }).click()
  await desk.getByRole('button', { name: 'Check out Kwame Asante' }).click()
  const out = desk.getByRole('dialog', { name: /^Check out · Kwame Asante/ })
  // Last night's audit already posted his nights (brick 13), so none are left to post here.
  await expect(out.getByText(/nights? to post/)).toHaveCount(0)
  await expect(out.getByText(/Not confirmed in the bank yet/)).toHaveCount(0)
  await out.getByRole('button', { name: 'Take payment' }).click()
  const take = desk.getByRole('dialog', { name: 'Take payment · Folio A' })
  await take.getByRole('radio', { name: 'POS terminal' }).check()
  await take.getByLabel('RRN').fill('412038877201')
  await take.getByRole('button', { name: `Take ${due} by POS` }).click()
  await out.getByRole('button', { name: /^Check out Room/ }).click()
  await expect(desk.getByText(/^Kwame Asante checked out of /)).toBeVisible()
  await context.close()
})

test('sets a line aside and back, unmatches with a reason, keeps the self rule, waits offline', async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(180_000)
  const domain = seedDemoGroup(`matching-gm-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'tunde', domain)
  await atVictoriaIsland(page)

  const calabash = page
    .getByRole('listitem')
    .filter({ hasText: 'POS · Moniepoint · Calabash' })
    .first()
  await calabash.getByRole('button', { name: 'Set aside' }).click()
  const aside = page.getByRole('dialog', { name: 'Set aside ₦71,050.00?' })
  await aside.getByLabel('Reason').fill('Bar sale on the Calabash terminal before the POS module')
  await aside.getByRole('button', { name: 'Set aside ₦71,050.00' }).click()
  await expect(page.getByText('₦71,050.00 set aside as other income')).toBeVisible()
  await page.getByRole('button', { name: 'Set aside', exact: true }).first().click()
  const set = page.getByRole('listitem').filter({ hasText: 'Bar sale on the Calabash terminal' })
  await set.getByRole('button', { name: 'Bring back' }).click()
  const back = page.getByRole('dialog', { name: 'Bring back ₦71,050.00?' })
  await back.getByLabel('Reason for bringing it back').fill('Recorded at the bar after all')
  await back.getByRole('button', { name: 'Bring back', exact: true }).click()
  await expect(page.getByText('Line brought back')).toBeVisible()

  await page.getByRole('button', { name: 'Matched', exact: true }).click()
  const okafor = page.getByRole('listitem').filter({ hasText: "Mrs Ngozi Okafor's deposit" })
  await okafor.getByRole('button', { name: 'Unmatch' }).click()
  const dialog = page.getByRole('dialog', {
    name: /^Unmatch ₦150,000.00 from Mrs Ngozi Okafor's deposit\?/,
  })
  await dialog.getByLabel('Reason for unmatching').fill('Wrong account on the statement')
  await dialog.getByRole('button', { name: 'Unmatch' }).click()
  await expect(page.getByText('Unmatched · both back in the queue')).toBeVisible()

  // Tunde took her transfer: he can't be the one to match it.
  await page.getByRole('button', { name: 'Money in', exact: true }).click()
  const line = page.getByRole('listitem').filter({ hasText: 'OKAFOR NGOZI C' }).first()
  await line.getByRole('button', { name: 'Find a payment' }).click()
  const find = page.getByRole('dialog', { name: /^Match bank line · ₦150,000.00/ })
  await find.getByRole('radio', { name: /Ngozi Okafor/ }).check()
  await expect(
    find.getByText('You took this transfer. Ask another manager to match it.'),
  ).toBeVisible()
  await expect(find.getByRole('button', { name: 'Match', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')

  await context.setOffline(true)
  await expect(page.getByText('Importing and matching need a connection.').first()).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.getByRole('button', { name: 'Set aside', exact: true }).last()).toBeDisabled()
  await context.setOffline(false)
})
