// Home by role and hotel, on the demo group (docs/journeys/README.md): the owner starts on the whole
// group, with yesterday's exceptions first, and opens one hotel's day in a click; front desk and the
// GM land on their own hotel with its real figures (spec: docs/specs/stage-1-home-figures.md), each
// opening its screen; housekeeping sees its own tiles; group finance leads with money. Desktop and
// phone.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { expectAccessible, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'
let domain = ''

// biome-ignore lint/correctness/noEmptyPattern: Playwright needs the fixtures argument destructured.
test.beforeAll(({}, testInfo) => {
  // Each project loads its own copy of the group, so parallel runs never collide.
  const run = `${testInfo.project.name}-${Date.now().toString(36)}`
  domain = `kora-${run}.example`
  execFileSync('node', [fileURLToPath(new URL('../../api/src/seed/cli.ts', import.meta.url))], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      DEMO_PASSWORD: PASSWORD,
      DEMO_SLUG: `kora-${run}`,
      DEMO_EMAIL_DOMAIN: domain,
    },
    stdio: 'pipe',
  })
})

const greeting = /^Good (morning|afternoon|evening)/

test('the owner sees the group, opens a hotel, and goes back to all hotels', async ({ page }) => {
  await signIn(page, `adaeze@${domain}`, PASSWORD)
  await expect(page.getByRole('heading', { name: greeting })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Across the group' })).toBeVisible()
  // Every hotel closed last night in the seed: the group's figures and the strip read those days.
  await expect(
    page.getByRole('link', { name: /^Occupancy tonight \d+(\.\d)?% \d+ of \d+ rooms · month / }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /^ADR ₦[\d,]+ Month ₦[\d,]+/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^RevPAR ₦[\d,]+ Month ₦[\d,]+/ })).toBeVisible()
  await expect(
    page.getByRole('link', { name: /^Revenue this month ₦[\d.,]+[kM]? Last closed day / }),
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Exceptions yesterday' })).toBeVisible()
  await expect(page.getByText(/^All 4 hotels · business date \d+ \w+$/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open Leakage' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Open Kora/ })).toHaveCount(4)
  await expect(page.getByLabel('Hotel', { exact: true })).toHaveValue('all')
  await expectAccessible(page)

  await page.getByRole('button', { name: /^Open Kora Ikeja GRA/ }).click()
  await expect(page.getByRole('heading', { name: 'Today at Kora Ikeja GRA' })).toBeVisible()
  await expect(page.getByText('Owner · Kora Ikeja GRA')).toBeVisible()
  await expect(page.getByRole('link', { name: /^Occupancy tonight \d+(\.\d)?%/ })).toBeVisible()
  await expect(
    page.getByRole('link', { name: /^Night audit \d+ \w+ Closed \d\d:\d\d by / }),
  ).toBeVisible()
  await expectAccessible(page)

  // The choice is remembered on this device.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Today at Kora Ikeja GRA' })).toBeVisible()

  await page.getByRole('button', { name: 'All hotels' }).click()
  await expect(page.getByRole('heading', { name: 'Across the group' })).toBeVisible()
})

test('front desk lands on their hotel, with no group view', async ({ page }) => {
  await signIn(page, `chiamaka@${domain}`, PASSWORD)
  await expect(page.getByRole('heading', { name: greeting })).toBeVisible()
  await expect(page.getByText('Front desk · Kora Victoria Island')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Today at Kora Victoria Island' })).toBeVisible()
  await expect(page.getByText(/^Business date \d+ \w+ \d{4} · as of \d\d:\d\d$/)).toBeVisible()
  await expect(
    page.getByRole('link', { name: /^Arrivals \d+ \d+ checked in · \d+ to come/ }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /^In house \d+ rooms? \d+ guests?/ })).toBeVisible()
  await expect(
    page.getByRole('link', { name: /^Rooms left tonight \d+ of \d+ rooms to sell/ }),
  ).toBeVisible()
  // Chiamaka's Desk 1 shift is open in the seed.
  await expect(
    page.getByRole('link', { name: /^Your shift Open Shift \d+ · Desk 1/ }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'New reservation' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'All hotels' })).toHaveCount(0)
  await expect(page.getByLabel('Hotel', { exact: true })).toHaveCount(0)
  // Setup prompts are for the people who run the setup.
  await expect(page.getByText(/invite not accepted/)).toHaveCount(0)
  await expectAccessible(page)

  // A figure opens the list behind it, on its tab.
  await page.getByRole('link', { name: /^Departures \d+/ }).click()
  await expect(page).toHaveURL(/\/front-desk\?tab=departures$/)
  await expect(page.getByRole('tab', { name: /^Departures/, selected: true })).toBeVisible()
})

test("the GM sees the hotel's day, the last audit, approvals and exceptions", async ({ page }) => {
  await signIn(page, `tunde@${domain}`, PASSWORD)
  await expect(page.getByRole('heading', { name: 'Today at Kora Victoria Island' })).toBeVisible()
  await expect(
    page.getByRole('link', { name: /^Occupancy tonight \d+(\.\d)?% \d+ of \d+ rooms/ }),
  ).toBeVisible()
  await expect(
    page.getByRole('link', { name: /^Night audit \d+ \w+ Closed 01:12 by Ibrahim Musa/ }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /^Approvals waiting \d+/ })).toBeVisible()
  await expect(
    page.getByRole('link', { name: /^Exceptions yesterday \d+ Business date / }),
  ).toBeVisible()
  await expectAccessible(page)

  await page.getByRole('link', { name: /^Exceptions yesterday/ }).click()
  await expect(page).toHaveURL(/\/leakage\?date=\d{4}-\d{2}-\d{2}$/)
})

test('a room attendant sees their rooms', async ({ page }) => {
  await signIn(page, `blessing@${domain}`, PASSWORD)
  await expect(page.getByRole('heading', { name: 'Your rooms today' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Rooms assigned/ })).toBeVisible()
})

test('group finance leads with money across the group', async ({ page }) => {
  await signIn(page, `kunle@${domain}`, PASSWORD)
  await expect(page.getByRole('heading', { name: 'Across the group' })).toBeVisible()
  await expect(page.getByRole('link', { name: /City ledger outstanding/ })).toBeVisible()
})
