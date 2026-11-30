// Night audit (spec: docs/specs/stage-1-night-audit.md, "Owner's review"), on the demo group:
// at Kora Victoria Island Ibrahim (front desk) is told to ask a GM or finance about Chiamaka's open
// shift; Tunde (GM) can't run while checks block, closes Chiamaka's Desk 1 shift for her and marks
// the arrivals as no-shows, while the departures (all with balances) still block.
// Adaeze with All hotels picks Kora Abuja (no stays: a clean night), closes it in 3 clicks and sees
// the business date move; a second Run from a page that hadn't caught up is told the day is
// closed. Desktop and phone.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

const visible = (page: Page, name: RegExp | string) =>
  page.getByRole('button', { name }).filter({ visible: true })

// Opens Night audit at Kora Victoria Island, picking it if the person sees every hotel.
async function openAudit(page: Page) {
  await page.goto('/night-audit')
  const pick = page.getByRole('button', { name: /^Kora Victoria Island/ })
  const heading = page.getByRole('heading', { name: /^Night audit · business date / })
  await expect(pick.or(heading).first()).toBeVisible()
  if (await pick.isVisible()) await pick.click()
  await expect(heading).toBeVisible()
  const text = (await heading.textContent()) ?? ''
  return text.replace(/^Night audit · business date /, '')
}

// Brick 9's blind count and close, for Chiamaka: the count the seed's takings need, then any
// difference reason and the safe bag.
async function closeChiamakasShift(page: Page) {
  await page.getByRole('link', { name: 'Close for Chiamaka' }).click()
  await expect(
    page.getByText(/^Closing Chiamaka Eze's shift 1 · Desk 1 · counted by you$/),
  ).toBeVisible()
  await page.getByLabel('Notes of ₦1,000').fill('50')
  const pos = page.getByLabel(/^POS terminal · /)
  if (await pos.first().isVisible()) await pos.first().fill('0')
  const transfers = page.getByLabel('Bank transfers')
  if (await transfers.isVisible()) await transfers.fill('300000')
  // The reason comes first: without it the count isn't sent.
  await page.getByRole('button', { name: 'Submit count' }).click()
  await expect(page.getByText("Add why Chiamaka Eze isn't closing it.")).toBeVisible()
  await page.getByRole('button', { name: 'Went home without closing' }).click()
  await page.getByRole('button', { name: 'Submit count' }).click()
  await page
    .getByRole('dialog', { name: 'Submit your count?' })
    .getByRole('button', { name: 'Submit count' })
    .click()
  await expect(page.getByText(/^Count submitted \d\d:\d\d · locked$/)).toBeVisible()
  const reason = page.getByLabel('Reason for the difference')
  if (await reason.isVisible()) await reason.fill('Counted at night audit, Chiamaka had left')
  const bag = page.getByLabel('Safe bag number')
  if (await bag.isVisible()) await bag.fill('S-3001')
  await page.getByRole('button', { name: /^Close shift/ }).click()
  await expect(page.getByText(/^Chiamaka Eze's shift 1 closed by you/)).toBeVisible()
}

test('fixes checks at Kora Victoria Island: a shift closed for Chiamaka, the arrivals marked no-show', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(180_000)
  const domain = seedDemoGroup(`audit-${testInfo.project.name}`, PASSWORD)
  // Front desk can't close a colleague's shift (owner, 30 Nov 2026): the row says who can.
  const desk = await browser.newContext()
  const ibrahim = await desk.newPage()
  await signedIn(ibrahim, 'ibrahim', domain)
  await openAudit(ibrahim)
  await expect(ibrahim.getByText(/^Ask a GM or finance to close it, or Chiamaka/)).toBeVisible()
  await expect(ibrahim.getByRole('link', { name: 'Close for Chiamaka' })).toHaveCount(0)
  await desk.close()

  await signedIn(page, 'tunde', domain)
  const D = await openAudit(page)
  const short = D.replace(/ \d{4}$/, '')

  // Departures, Chiamaka's open shift and the arrivals block: no Run, Continue disabled.
  await expect(page.getByText('Checks before posting')).toBeVisible()
  await expect(page.getByText(/departures? not checked out$/)).toBeVisible()
  await expect(visible(page, 'Continue to no-shows')).toBeDisabled()
  await expect(visible(page, /^Run night audit/)).toHaveCount(0)

  await closeChiamakasShift(page)
  await expect(
    page.getByRole('heading', { name: `Night audit · business date ${D}` }),
  ).toBeVisible()
  await expect(page.getByText(/cashier shifts? not closed$/)).toHaveCount(0)

  // No-shows, opened from the arrivals row: every one at once.
  await page.getByRole('button', { name: /^Review \d+$/ }).click()
  await page.getByRole('button', { name: /^Mark \d+ as no-show$/ }).click()
  const confirm = page.getByRole('dialog', { name: /arrivals? as no-show\?$/ })
  await confirm.getByRole('button', { name: /^Mark \d+ no-shows?$/ }).click()
  await expect(page.getByText(/^\d+ arrivals? marked no-show$/)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(`Every arrival for ${short} is decided.`)).toBeVisible()

  // The departures still block: posting can't be reached.
  await expect(visible(page, 'Continue to posting')).toBeDisabled()
  await expect(visible(page, /^Run night audit/)).toHaveCount(0)
})

test('asks for a hotel with All hotels, closes a clean night in 3 clicks, and refuses a second run', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`audit-all-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'adaeze', domain)
  await page.goto('/night-audit?hotel=all')
  await expect(page.getByText('Night audit is per hotel. Pick a hotel.')).toBeVisible()
  await expect(page.getByText(/^Business date \d+ \w+ · Not started$/).first()).toBeVisible()
  await expect(page.getByText(/^Closed \d+ \w+ \d\d:\d\d · /).first()).toBeVisible()

  // Another page at Kora Abuja, ready to run, that won't catch up (its reads are frozen).
  const other = await browser.newContext()
  const stale = await other.newPage()
  await signedIn(stale, 'adaeze', domain)
  let frozen: { body: string; status: number } | undefined
  await stale.route('**/rpc/nightAudit/state', async (route) => {
    if (frozen) return route.fulfill({ ...frozen, contentType: 'application/json' })
    const response = await route.fetch()
    frozen = { body: await response.text(), status: response.status() }
    return route.fulfill({ response })
  })
  await stale.goto('/night-audit?hotel=all')
  await stale.getByRole('button', { name: /^Kora Abuja/ }).click()
  await expect(visible(stale, /^Run night audit for /)).toBeEnabled()

  // Pick (1), Run (2), confirm (3).
  await page.getByRole('button', { name: /^Kora Abuja/ }).click()
  const heading = page.getByRole('heading', { name: /^Night audit · business date / })
  await expect(heading).toBeVisible()
  const D = ((await heading.textContent()) ?? '').replace(/^Night audit · business date /, '')
  await visible(page, /^Run night audit for /).click()
  await page
    .getByRole('dialog', { name: `Close ${D} at Kora Abuja?` })
    .getByRole('button', { name: /^Run audit and close / })
    .click()
  await expect(page.getByRole('heading', { name: `Night audit complete for ${D}!` })).toBeVisible({
    timeout: 60_000,
  })
  await expect(page.getByText(/^Business date is now \d+ \w+ \d{4}$/).first()).toBeVisible()
  const closes = page.getByRole('region', { name: 'Earlier closes' })
  // The header row, tonight's close and last night's.
  await expect(closes.getByRole('row')).toHaveCount(3)

  // The business date moved: the page now shows the next night, with last night's card.
  await page.reload()
  await expect(page.getByRole('heading', { name: /^Night audit · business date / })).not.toHaveText(
    `Night audit · business date ${D}`,
  )
  await expect(page.getByText(`Last night · ${D}`)).toBeVisible()

  // Run again from the page that hadn't caught up: the day is already closed.
  await visible(stale, /^Run night audit for /).click()
  await stale.getByRole('button', { name: /^Run audit and close / }).click()
  await expect(stale.getByRole('alert').filter({ hasText: /was closed at/ })).toBeVisible()
  await other.close()
})
