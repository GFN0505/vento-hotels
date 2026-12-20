// Folios and payments (spec: docs/specs/stage-1-folios-and-payments.md), on the demo group: Chiamaka
// posts a charge in 3 clicks and undoes it, takes Mr Asante's balance (asanteDue) by POS in 2
// clicks, and the same RRN is refused on Mrs Dubois' folio, naming the booking; Mrs Dubois' folio shows Folio B, the
// moved laundry and the voided minibar; with All hotels Deposits held asks for a hotel; Tunde forfeits
// Mr Shittu's ₦33,750.00. Desktop and phone.
import { expect, type Page, test } from '@playwright/test'
import { asanteDue, lagosDay, naira, seedDemoGroup, signIn, viNights } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

// The folio's totals: Balance and its amount.
const balance = (page: Page) =>
  page
    .getByRole('term')
    .filter({ hasText: /^Balance$/ })
    .locator('xpath=following-sibling::dd[1]')

async function asanteFolio(page: Page, due: string) {
  await page.goto('/front-desk')
  await page.getByRole('tab', { name: /^Departures/ }).click()
  await expect(page.getByText(`Balance ${due}`).first()).toBeVisible()
  await page.getByRole('link', { name: 'Folio of Kwame Asante' }).first().click()
  await expect(page.getByRole('heading', { name: 'Kwame Asante', level: 1 })).toBeVisible()
}

test('posts a charge and undoes it, takes a POS payment, refuses an RRN used twice', async ({
  page,
  isMobile,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`folio-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'chiamaka', domain)
  const due = await asanteDue(page)
  await asanteFolio(page, due)
  // Last night's audit posted his nights (brick 13): what's left after his transfer.
  await expect(balance(page)).toHaveText(due)
  await expect(page.getByText('Not confirmed').first()).toBeVisible()

  // Post charge: P, the price, Post.
  if (isMobile) await page.getByRole('button', { name: 'Post charge' }).first().click()
  else await page.keyboard.press('p')
  const post = page.getByRole('dialog', { name: 'Post charge · Folio A' })
  await post.getByLabel('Price incl. taxes').fill('8000')
  await expect(post.getByText(/Posts to Folio A ₦8,000\.00/)).toBeVisible()
  await post.getByRole('button', { name: 'Post ₦8,000.00' }).click()
  await expect(page.getByText(/^₦8,000\.00 posted to Room/)).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).first().click()
  await expect(page.getByText('Charge undone')).toBeVisible()
  // Its toast sits over the folio's buttons on a phone until it goes (and waits while hovered).
  await page.mouse.move(0, 0)
  await expect(page.getByText('Charge undone')).toBeHidden({ timeout: 15_000 })
  // The folio reloads after the undo; take the payment once it shows the balance again.
  await expect(balance(page)).toHaveText(due)

  // Take payment: T, the RRN, Take.
  if (isMobile) await page.getByRole('button', { name: 'Take payment' }).first().click()
  else await page.keyboard.press('t')
  const take = page.getByRole('dialog', { name: 'Take payment · Folio A' })
  await take.getByRole('radio', { name: 'POS terminal' }).check()
  await take.getByLabel('RRN').fill('412038877195')
  await take.getByRole('button', { name: `Take ${due} by POS` }).click()
  await expect(
    page.getByText(`${due} taken · POS · Moniepoint · Desk 1`, { exact: true }),
  ).toBeVisible()
  await expect(balance(page)).toHaveText('₦0.00')

  // The same RRN on Mrs Dubois' folio is refused with the booking it was used on.
  await page.goto('/front-desk')
  await page.getByRole('tab', { name: /^In house/ }).click()
  await page.getByPlaceholder('Find guest, room, booking').fill('Dubois')
  await page.getByRole('link', { name: 'Claire Dubois', exact: true }).click()
  await page.getByRole('link', { name: 'Folio', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Claire Dubois', level: 1 })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Folio B · Lumière SARL' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Show voids/ })).toBeVisible()
  await page.getByRole('button', { name: 'Take payment' }).first().click()
  const again = page.getByRole('dialog', { name: 'Take payment · Folio A' })
  await again.getByRole('radio', { name: 'POS terminal' }).check()
  await again.getByLabel('Amount').fill('5000')
  await again.getByLabel('RRN').fill('412038877195')
  await again.getByRole('button', { name: /^Take ₦5,000\.00 by POS/ }).click()
  await expect(again.getByText(/was already recorded on VI-/)).toBeVisible()
  await again.getByRole('button', { name: 'Cancel' }).click()

  // Folio B: the laundry moved from Folio A.
  await page.getByRole('tab', { name: 'Folio B · Lumière SARL' }).click()
  await expect(page.getByText('Moved from Folio A').first()).toBeVisible()
})

test('Deposits held asks for a hotel with All hotels; a GM forfeits a cancelled booking’s credit', async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`deposits-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'adaeze', domain)
  await page.goto('/cash/deposits?hotel=all')
  await expect(page.getByText('Deposits are held per hotel. Pick a hotel.')).toBeVisible()
  await page.getByRole('button', { name: /^Kora Victoria Island/ }).click()
  await expect(page.getByRole('heading', { name: 'Deposits held', level: 1 })).toBeVisible()
  await expect(page.getByText('Ngozi Okafor')).toBeVisible()
  await page.getByRole('button', { name: /^Needs a decision/ }).click()
  await expect(page.getByText('Kola Shittu')).toBeVisible()
  // His ₦183,750.00 deposit less the first-night penalty: tomorrow's Best available Deluxe King
  // (₦33,750.00 left outside the Festive season).
  const held = naira(
    18_375_000 - (await viNights(page, 'Best available', 'Deluxe King', lagosDay(1), 1)),
  )
  await expect(page.getByText(held).first()).toBeVisible()
  await page.getByRole('button', { name: 'Refund or forfeit' }).click()
  await page.getByRole('button', { name: `Forfeit ${held}` }).click()
  const forfeit = page.getByRole('dialog', { name: `Forfeit ${held} from Kola Shittu` })
  await forfeit.getByRole('button', { name: 'Guest agreed' }).click()
  await forfeit.getByRole('button', { name: `Forfeit ${held}` }).click()
  await expect(page.getByText(`${held} forfeited`)).toBeVisible()
  await expect(page.getByText('No deposits match these filters.')).toBeVisible()
})
