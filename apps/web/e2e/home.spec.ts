// Home by role and hotel, on the demo group (docs/journeys/README.md): the owner starts on the whole
// group, with yesterday's exceptions first, and opens one hotel's day in a click; front desk and the
// GM land on their own hotel with its real figures (spec: docs/specs/stage-1-home-figures.md), each
// opening its screen; housekeeping sees its own tiles; every other role sees its own work, and no
// Home shows money totals or room performance (spec: docs/specs/stage-5-role-homes-polish.md).
// Desktop and phone.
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
      DEMO_ANALYTICS_HISTORY: 'false', // the plain demo, without Analytics' history
    },
    stdio: 'pipe',
  })
})

const greeting = /^Good (morning|afternoon|evening)/

test('the owner sees the group, opens a hotel, and goes back to all hotels', async ({ page }) => {
  await signIn(page, `adaeze@${domain}`, PASSWORD)
  await expect(page.getByRole('heading', { name: greeting })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Across the group' })).toBeVisible()
  // The group's day, summed, and each hotel's on its own card; no ADR, RevPAR or revenue.
  await expect(
    page.getByRole('link', { name: /^Arrivals \d+ \d+ checked in · \d+ to come/ }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /^In house \d+ rooms? \d+ guests?/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Rooms out of order \d+/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Each hotel today' })).toBeVisible()
  await expect(
    page
      .getByRole('region', { name: 'Each hotel today' })
      .getByRole('button', { name: /^Kora Victoria Island/ }),
  ).toBeVisible()
  await expect(
    page.getByText(/^(ADR|RevPAR|Average room price|Room revenue per room|Revenue this month)$/),
  ).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Exceptions yesterday' })).toBeVisible()
  await expect(page.getByText(/^All 4 hotels · business date \d+ \w+$/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open Leakage' })).toBeVisible()
  // What needs her across the group, once; the hotels aren't listed a second time.
  await expect(page.getByRole('heading', { name: 'Needs you now' })).toHaveCount(1)
  await expect(page.getByText(/cashier shifts? with a difference$/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Open Kora/ })).toHaveCount(0)
  await expect(page.getByText(/^(Your workspace|Opening soon)$/)).toHaveCount(0)
  await expect(page.getByLabel('Hotel', { exact: true })).toHaveValue('all')
  await expectAccessible(page)

  await page
    .getByRole('region', { name: 'Each hotel today' })
    .getByRole('button', { name: /^Kora Ikeja GRA/ })
    .click()
  await expect(page.getByRole('heading', { name: 'Today at Kora Ikeja GRA' })).toBeVisible()
  await expect(page.getByText('Owner · Kora Ikeja GRA')).toBeVisible()
  await expect(page.getByRole('link', { name: /^In house \d+ rooms?/ })).toBeVisible()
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
  // The hero: arrivals still to come, with progress; then what needs them and four tiles.
  await expect(
    page.getByRole('link', {
      name: /^Arrivals to come \d+ \d+ of \d+ checked in · \d+ departures? due/,
    }),
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Needs you now' })).toHaveCount(1)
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
  await page.getByRole('link', { name: /^Departures with a balance \d+/ }).click()
  await expect(page).toHaveURL(/\/front-desk\?tab=departures$/)
  await expect(page.getByRole('tab', { name: /^Departures/, selected: true })).toBeVisible()
})

test("the GM sees the hotel's day, what needs them, the last audit and exceptions", async ({
  page,
}) => {
  await signIn(page, `tunde@${domain}`, PASSWORD)
  await expect(page.getByRole('heading', { name: 'Today at Kora Victoria Island' })).toBeVisible()
  // The hero: arrivals, departures and in house (design: GMHome's first row).
  await expect(
    page.getByRole('link', { name: /^Arrivals \d+ \d+ checked in · \d+ to come/ }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /^Departures \d+ \d+ checked out/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^In house \d+ rooms? · \d+ guests?/ })).toBeVisible()
  // One attention list: approvals, room 406's skipper and room 702's urgent work order (brick 13).
  await expect(page.getByRole('heading', { name: 'Needs you now' })).toHaveCount(1)
  await expect(page.getByRole('region', { name: 'Needs attention' })).toHaveCount(0)
  await expect(page.getByText(/^\d+ approvals? waiting on you$/)).toBeVisible()
  await expect(page.getByText('1 room discrepancy open')).toBeVisible()
  await expect(page.getByText('1 urgent work order')).toBeVisible()
  // At most four tiles after it.
  await expect(
    page.getByRole('link', { name: /^Night audit \d+ \w+ Closed 01:12 by Ibrahim Musa/ }),
  ).toBeVisible()
  await expect(
    page.getByRole('link', { name: /^Exceptions yesterday \d+ Business date / }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /^Open bills \d+/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Approvals waiting/ })).toHaveCount(0)
  await expectAccessible(page)

  await page.getByRole('link', { name: /^Exceptions yesterday/ }).click()
  await expect(page).toHaveURL(/\/leakage\?date=\d{4}-\d{2}-\d{2}$/)
})

test("the housekeeping supervisor sees rooms for today's arrivals, the grid and attendants", async ({
  page,
}) => {
  await signIn(page, `grace@${domain}`, PASSWORD)
  await expect(
    page.getByRole('heading', { name: 'Housekeeping at Kora Victoria Island' }),
  ).toBeVisible()
  await expect(page.getByText(/^Business date \d+ \w+ \d{4} · as of \d\d:\d\d$/)).toBeVisible()
  await expect(
    page.getByRole('link', { name: /^Rooms for today's arrivals \d+ \d+ ready · \d+ not ready/ }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /^Inspections due \d+/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Rooms by floor' })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Floor 4: / })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Blessing U\. \d+ of 8 rooms/ })).toBeVisible()
  // Discrepancies are read on Leakage, which a supervisor doesn't have by default.
  await expect(page.getByRole('link', { name: /^Discrepancies open/ })).toHaveCount(0)
  await expect(page.getByText(/arrival rooms? not ready$/)).toBeVisible()
  await page.getByRole('link', { name: /^Dirty rooms \d+/ }).click()
  await expect(page).toHaveURL(/\/housekeeping\?show=dirty$/)
})

test('a room attendant opens on her next room, and the ring matches My rooms, offline too', async ({
  page,
  context,
}) => {
  await signIn(page, `blessing@${domain}`, PASSWORD)
  await expect(page.getByRole('heading', { name: 'Your rooms today' })).toBeVisible()
  await expect(page.getByRole('img', { name: '0 of 8 rooms done' })).toBeVisible()
  await expect(page.getByText('Next room')).toBeVisible()
  await expectAccessible(page)
  // A power cut: Home keeps its copy, and Next room still opens the room in My rooms.
  await context.setOffline(true)
  await expect(page.getByRole('link', { name: /^Sync queue: Offline/ })).toBeVisible()
  await page.getByRole('link', { name: /^Open room \d+/ }).click()
  await expect(page).toHaveURL(/\/my-rooms\?room=/)
  await expect(page.getByRole('heading', { name: /^Room \d+/ })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('img', { name: '0 of 8 rooms done' })).toBeVisible()
  await context.setOffline(false)
})

test('maintenance sees urgent work orders with how long open, and the diesel', async ({ page }) => {
  await signIn(page, `sani@${domain}`, PASSWORD)
  await expect(
    page.getByRole('heading', { name: 'Maintenance at Kora Victoria Island' }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /^Urgent work orders 1 Oldest open / })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Done today \d+/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Diesel \d+%/ })).toBeVisible()
  await expect(
    page.getByRole('link', { name: /AC not cooling.*Room 702 · guest in/ }),
  ).toBeVisible()
  await expect(page.getByText('1 urgent work order on rooms in use')).toBeVisible()
  await page.getByRole('link', { name: /^Diesel/ }).click()
  await expect(page).toHaveURL(/\/maintenance\/power$/)
})

test("group finance leads with each hotel's night audit, not money", async ({ page }) => {
  await signIn(page, `kunle@${domain}`, PASSWORD)
  await expect(page.getByRole('heading', { name: 'Across your hotels' })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Night audit \d+ of 4/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Payments not matched \d+/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Night audit by hotel' })).toBeVisible()
  await expect(page.getByText(/₦/)).toHaveCount(0)
  await expectAccessible(page)
})

test('each role sees its own work on Home', async ({ page }) => {
  const checks: [string, RegExp, RegExp][] = [
    ['femi', /^Restaurant & bar at Kora Victoria Island$/, /^Open bills \d+/],
    ['musa', /^Stores at Kora Victoria Island$/, /^Requisitions to issue 1 /],
    ['halima', /^Your shift$/, /^Bills to settle \d+/],
    ['sade', /^Bookings at Kora /, /^Bookings made today \d+/],
    ['yetunde', /^(Across your hotels|People at Kora )/, /^Staff on duty \d+ of \d+/],
  ]
  for (const [who, heading, hero] of checks) {
    await page.context().clearCookies()
    await signIn(page, `${who}@${domain}`, PASSWORD)
    await expect(page.getByRole('heading', { name: heading })).toBeVisible()
    await expect(page.getByRole('link', { name: hero })).toBeVisible()
    await expect(
      page.getByText(/^(ADR|RevPAR|Average room price|Room revenue per room|Expected in drawer)/),
    ).toHaveCount(0)
  }
})
