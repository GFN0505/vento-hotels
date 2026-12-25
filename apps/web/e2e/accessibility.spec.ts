// Every page the app has, scanned for accessibility problems in light and dark mode, on desktop and
// phone (docs/UX-STANDARD.md, section 5). New pages get a line here when they're built.
import { expect, test } from '@playwright/test'
import { openImport, roomsFile } from './data-import-files'
import {
  buildRooms,
  choose,
  expectAccessible,
  lagosDay,
  linkFromEmail,
  okaforToCover,
  outsideFestive,
  roomsAt,
  seedDemoGroup,
  seededStatement,
  signIn,
  signUpOwner,
  signUpOwnerWithGroup,
  siteOf,
  switchToDarkMode,
  weddingDay,
} from './support'
import { addToOutbox, readOutbox, refusedCheckIn } from './sync-queue-support'

// Each test seeds or signs up its own group, so they're independent: run as separate tests, CI's
// shards spread this long file instead of giving it all to one shard.
test.describe.configure({ mode: 'parallel' })

const PUBLIC_PAGES = [
  '/sign-in',
  '/get-started',
  '/forgot-password',
  '/reset-password?token=example',
  '/reset-password',
  '/a-page-that-does-not-exist',
  '/join/an-invite-link-that-does-not-work',
  '/lock',
  '/paused',
]

for (const theme of ['light', 'dark'] as const) {
  test.describe(`${theme} mode`, () => {
    for (const path of PUBLIC_PAGES) {
      test(`${path} has no accessibility problems`, async ({ page }) => {
        await page.goto(path)
        if (theme === 'dark') await switchToDarkMode(page)
        await expectAccessible(page)
      })
    }

    test('check your inbox, then setup, have no accessibility problems', async ({
      page,
    }, testInfo) => {
      const email = await signUpOwner(page, `a11y-setup-${theme}-${testInfo.project.name}`)
      await expectAccessible(page)
      await page.goto(await linkFromEmail(email, /Confirm your email/))
      await page.getByLabel('Group name').waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await expectAccessible(page)
    })

    test('team settings, invite dialog, permissions and a rule dialog have no accessibility problems', async ({
      page,
    }, testInfo) => {
      await signUpOwnerWithGroup(page, `a11y-team-${theme}-${testInfo.project.name}`)
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/settings/members')
      await page.getByText("It's just you so far.").waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Invite people' }).first().click()
      await expectAccessible(page)
      await page.keyboard.press('Escape')

      await page.goto('/settings/permissions')
      await page.getByRole('heading', { name: 'Permissions and limits' }).waitFor()
      // Desktop shows the grid, phones one role at a time; either way, a Front desk rule to change.
      const rule = page
        .getByRole('button', { name: /^(Front desk, Rate override|Change Rate override)/ })
        .filter({ visible: true })
        .first()
      await rule.waitFor()
      await expectAccessible(page)
      await rule.click()
      await page.getByLabel('Reason').waitFor()
      await expectAccessible(page)
    })

    test('rooms: the builder, the page, a room, its audit trail, a room type and the builder sheet have no accessibility problems', async ({
      page,
    }, testInfo) => {
      await signUpOwnerWithGroup(page, `a11y-rooms-${theme}-${testInfo.project.name}`)
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/rates/rooms')
      await page.getByRole('button', { name: 'Add type' }).waitFor()
      await expectAccessible(page)
      await buildRooms(page)
      await page.getByRole('button', { name: 'Edit room 401' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Edit room 401' }).click()
      await page.getByRole('dialog', { name: 'Room 401' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Audit trail' }).click()
      await page.getByRole('dialog', { name: 'Audit trail' }).getByText('Room added').waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      // Phones fold the room types away until asked.
      const showTypes = page.getByRole('button', { name: 'Show 2 types' })
      if (await showTypes.isVisible()) await showTypes.click()
      await page.getByRole('button', { name: 'Edit Deluxe King' }).click()
      await page.getByRole('dialog', { name: 'Deluxe King' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      // Phones keep it in the header's More menu.
      const more = page.getByRole('button', { name: 'More actions' })
      if (await more.isVisible()) {
        await more.click()
        await expectAccessible(page)
        await page.getByRole('menuitem', { name: 'Add rooms by floor' }).click()
      } else {
        await page.getByRole('button', { name: 'Add rooms by floor' }).click()
      }
      await page.getByRole('dialog', { name: 'Add rooms by floor' }).waitFor()
      await expectAccessible(page)
    })

    test('rates: the first rate, the plans, the editor, the calendar with rooms left and Change dates have no accessibility problems', async ({
      page,
    }, testInfo) => {
      await signUpOwnerWithGroup(page, `a11y-rates-${theme}-${testInfo.project.name}`)
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/rates/rooms')
      await buildRooms(page)
      await page.goto('/rates/plans')
      await page.getByRole('heading', { name: 'Your first rate' }).waitFor()
      await expectAccessible(page)
      await page.getByLabel('Standard Queen, weekday price').fill('120000')
      await page.getByLabel('Deluxe King, weekday price').fill('150000')
      await page.getByRole('button', { name: 'Create Best available' }).click()
      await page.getByRole('link', { name: 'Bed & breakfast', exact: true }).waitFor()
      await expectAccessible(page)
      await page.getByRole('link', { name: 'Bed & breakfast', exact: true }).click()
      await page.getByRole('heading', { name: 'Rate plan · Bed & breakfast' }).waitFor()
      await page.getByText('Plan created').waitFor()
      await expectAccessible(page)
      await page.goto('/rates/calendar')
      await page.getByRole('heading', { name: 'Rate calendar', level: 1 }).waitFor()
      await page
        .getByRole('button', { name: /^Standard Queen, Best available, / })
        .filter({ visible: true })
        .first()
        .waitFor()
      // With the Rooms left row (desktop) or each night's "15 left" (phone).
      await page
        .getByRole('cell', { name: '15 left', exact: true })
        .or(page.getByText('15 left', { exact: true }))
        .filter({ visible: true })
        .first()
        .waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Change dates' }).click()
      await page.getByRole('dialog', { name: 'Change dates · Best available' }).waitFor()
      await expectAccessible(page)
    })

    test('hotels and companies: settings, add a hotel, the list, archive, companies and a company have no accessibility problems', async ({
      page,
    }, testInfo) => {
      await signUpOwnerWithGroup(page, `a11y-hotels-${theme}-${testInfo.project.name}`)
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/settings/hotels')
      await page.getByRole('heading', { name: 'Kora Victoria Island', level: 1 }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Add a hotel' }).click()
      const add = page.getByRole('dialog', { name: 'Add a hotel' })
      await add.getByRole('button', { name: 'Change time zone' }).click()
      await add.getByRole('button', { name: 'Add hotel' }).click()
      await add.getByText('Enter the street').waitFor()
      // Measured at rest, not under the pointer that just pressed Add hotel.
      await page.mouse.move(0, 0)
      await expectAccessible(page)
      await add.getByLabel('Hotel name').fill('Kora Lekki')
      await add.getByLabel('Street').fill('Plot 7 Admiralty Way')
      await add.getByLabel('Area').fill('Lekki Phase 1')
      // The list open, as people see it while choosing.
      await add.getByRole('combobox', { name: 'State', exact: true }).fill('La')
      await add.getByRole('option', { name: 'Lagos', exact: true }).waitFor()
      await expectAccessible(page)
      await add.getByRole('option', { name: 'Lagos', exact: true }).click()
      await choose(add, 'LGA', 'Eti-Osa')
      await add.getByRole('button', { name: 'Add hotel' }).click()
      await page.getByRole('heading', { name: 'Next steps for Kora Lekki' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Archive hotel' }).click()
      await page
        .getByRole('dialog')
        .getByText(/history and reports are kept/)
        .waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Hotels list' }).click()
      await page.getByText('Kora Hotels Group · 2 hotels').waitFor()
      await expectAccessible(page)
      await page.goto('/settings/companies')
      await page.getByText('Kora Hotels Group · 1 company').waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Kora Hospitality Ltd' }).click()
      await page.getByRole('dialog', { name: 'Kora Hospitality Ltd' }).waitFor()
      await expectAccessible(page)
      // Round 2, N5: an address that isn't a page, signed in, says so inside the app.
      await page.keyboard.press('Escape')
      await page.goto('/housekeeping/inspect')
      await page.getByRole('heading', { name: 'Page not found', level: 1 }).waitFor()
      await expectAccessible(page)
    })

    test('taxes and charges, payments and FX rates, with their sheets, have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(90_000)
      const domain = seedDemoGroup(
        `a11y-finance-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `kunle@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page
        .getByLabel('Hotel', { exact: true })
        .selectOption({ label: 'Kora Victoria Island' })
      await page.goto('/settings/taxes')
      await page.getByRole('heading', { name: 'How a bill adds up' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Schedule a change' }).first().click()
      await page.getByLabel('Source').waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')

      await page.goto('/settings/payments')
      await page.getByRole('heading', { name: 'POS terminals' }).waitFor()
      await page.getByText('Moniepoint · Desk 1').first().waitFor()
      await expectAccessible(page)
      await page.getByText('Zenith Bank · ••••4471 · NGN').click()
      await page.getByLabel('Account number').waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')

      await page.goto('/settings/fx-rates')
      await page.getByRole('heading', { name: 'History' }).waitFor()
      await expectAccessible(page)

      await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'All hotels' })
      await page.goto('/settings/taxes')
      await page.getByText('Taxes are set per hotel. Pick a hotel.').waitFor()
      await expectAccessible(page)
    })

    test('taxes with nothing set up has no accessibility problems', async ({ page }, testInfo) => {
      await signUpOwnerWithGroup(page, `a11y-taxes-${theme}-${testInfo.project.name}`)
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/settings/taxes')
      await page.getByText('No taxes set up').waitFor()
      await expectAccessible(page)
    })

    test('members and devices, with All hotels and with one hotel, have no accessibility problems', async ({
      page,
    }, testInfo) => {
      // Seeds the whole demo group, which grows with every brick, then checks eight pages.
      test.setTimeout(120_000)
      const domain = seedDemoGroup(`a11y-switch-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      for (const hotel of ['All hotels', 'Kora Abuja']) {
        await page.getByLabel('Hotel', { exact: true }).selectOption({ label: hotel })
        await page.goto('/settings/members')
        await page
          .getByRole('heading', { name: hotel === 'All hotels' ? 'People 17' : 'People 4' })
          .waitFor()
        await expectAccessible(page)
        await page.goto('/settings/devices')
        await page
          .getByText(hotel === 'All hotels' ? 'FD-IKJ-01' : 'No shared devices at Kora Abuja yet')
          .waitFor()
        await expectAccessible(page)
      }
      await page.goto('/rates/rooms')
      await page.getByRole('heading', { name: 'Rooms', level: 1 }).waitFor()
      await expectAccessible(page)
      // Rates on a live hotel, read as the owner, and the plans with All hotels (Pick a hotel).
      await page.goto('/rates/plans')
      await page.getByRole('link', { name: 'Best available', exact: true }).waitFor()
      await expectAccessible(page)
      await page.goto('/rates/calendar')
      await page.getByRole('heading', { name: 'Rate calendar', level: 1 }).waitFor()
      await page
        .getByRole('button', { name: /^Standard Queen, Best available, / })
        .filter({ visible: true })
        .first()
        .waitFor()
      // With the Rooms left row (desktop) or each night's rooms left (phone); the demo's numbers vary.
      await page
        .getByRole('rowheader', { name: 'Rooms left' })
        .or(page.getByText(/^(\d+ left|Sold out|\d+ more bookings? than rooms)/))
        .filter({ visible: true })
        .first()
        .waitFor()
      await expectAccessible(page)
      await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'All hotels' })
      await page.getByText('Rates are set per hotel. Pick a hotel.').waitFor()
      await expectAccessible(page)
    })

    test('reservations: the list (All hotels, one hotel, empty), a reservation and New reservation at Room & rate and Review have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(120_000)
      const domain = seedDemoGroup(`a11y-res-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'All hotels' })
      await page.goto('/reservations')
      await page.getByRole('columnheader', { name: 'Hotel' }).waitFor()
      await expectAccessible(page)
      // Kora Abuja has its site's transfer bookings since decision 0055; Port Harcourt has none.
      await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'Kora Port Harcourt' })
      await page.getByText(/^No reservations at Kora Port Harcourt yet/).waitFor()
      await expectAccessible(page)
      await page
        .getByLabel('Hotel', { exact: true })
        .selectOption({ label: 'Kora Victoria Island' })
      await page
        .getByRole('link', { name: /Daniel Mensah/ })
        .first()
        .click()
      await page.getByRole('heading', { name: 'Rate per night' }).waitFor()
      await expectAccessible(page)
      await page.goto('/reservations?sheet=new')
      const sheet = page.getByRole('dialog', { name: 'New reservation' })
      // The wedding's nights (seed): Junior Suite sold out on one of them.
      const addDaysIso = (date: string, days: number) =>
        new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
      const day = (offset: number) =>
        new Date(
          Date.parse(
            `${new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())}T00:00:00Z`,
          ) +
            offset * 86_400_000,
        )
          .toISOString()
          .slice(0, 10)
      const wedding = weddingDay(day(0))
      await sheet.getByLabel('Arrival').fill(wedding)
      await sheet.getByLabel('Departure').fill(addDaysIso(wedding, 2))
      await sheet.getByLabel('Adults').fill('1')
      await sheet.getByRole('button', { name: /^Continue/ }).click()
      await sheet.getByText('Left per night').first().waitFor()
      const show = sheet.getByRole('button', { name: /^Show .* for / }).first()
      if (await show.isVisible()) await show.click()
      await sheet
        .getByText(/^Sold out/)
        .first()
        .waitFor()
      await sheet
        .getByRole('radio', { name: /total for the stay/ })
        .first()
        .check()
      await sheet.getByText('Deposit due').or(sheet.getByText('No deposit')).first().waitFor()
      await expectAccessible(page)
      await sheet.getByRole('button', { name: 'Continue to guest' }).click()
      await sheet.getByLabel('First name').fill('Sarah')
      await sheet.getByLabel('Last name').fill('Collins')
      await sheet.getByRole('textbox', { name: 'Phone', exact: true }).fill('08031234567')
      await sheet.getByRole('button', { name: 'Continue to review' }).click()
      await sheet.getByRole('heading', { name: 'Review & book' }).waitFor()
      await expectAccessible(page)
    })

    test('approvals: the bell, Waiting, Asked by you, Done and a request have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(90_000)
      const domain = seedDemoGroup(`a11y-appr-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      // The seed leaves Tunde the Bar store's count to approve (Stage 5 brick 9).
      await page.getByRole('button', { name: /^Notifications, / }).click()
      await page
        .getByRole('region', { name: 'Notifications' })
        .getByText(/^Stock count ₦[\d,.]+ waiting for you$/)
        .waitFor()
      await expectAccessible(page)
      await page.goto('/approvals')
      await page
        .getByRole('button', { name: /^Stock count · Kora Victoria Island/ })
        .first()
        .waitFor()
      await expectAccessible(page)
      // Asked by you: the seed's supplier bill Tunde sent to Kunle (Stage 5 suppliers and bills).
      await page.goto('/approvals?view=asked')
      await page
        .getByRole('list', { name: 'Asked by you' })
        .getByRole('button', { name: /^Bill · Kora Victoria Island/ })
        .first()
        .waitFor()
      await expectAccessible(page)
      // Done: the seed's declined, expired and approved requests; desktop opens the first.
      await page.goto('/approvals?view=done')
      await page.getByRole('button', { name: /Discount 18% · Ifeoma Chukwu/ }).click()
      await page.getByRole('article', { name: 'Discount 18% · Ifeoma Chukwu' }).waitFor()
      await expectAccessible(page)
    })

    test('modify, cancel and no-show: the Modify dialog with a late change, Cancel (free, with a penalty, with a waiver), Mark no-show and a cancelled reservation with its Penalty card have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(120_000)
      const domain = seedDemoGroup(`a11y-change-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `chiamaka@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      const open = async (guest: string) => {
        await page.goto('/reservations?view=all')
        await page.getByRole('searchbox').fill(guest)
        await page.getByRole('link', { name: guest }).first().click()
        await page.getByRole('heading', { name: guest }).waitFor()
      }
      // Free cancellation: Nkechi Ude arrives in five days.
      await open('Nkechi Ude')
      await page.getByRole('button', { name: 'Cancel', exact: true }).click()
      const free = page.getByRole('dialog', { name: /^Cancel reservation · / })
      await free
        .getByText(/No penalty$/)
        .first()
        .waitFor()
      await expectAccessible(page)
      await free.getByRole('button', { name: 'Keep booking' }).click()
      // Inside the penalty window, then with Waive the penalty ticked.
      await open('Kelechi Obi')
      await page.getByRole('button', { name: 'Cancel', exact: true }).click()
      const late = page.getByRole('dialog', { name: /^Cancel reservation · / })
      await late.getByText(/^First night · ₦/).waitFor()
      await expectAccessible(page)
      await late.getByText('Waive the penalty').click()
      await late.getByLabel('Reason for waiving').fill('Regular guest')
      await expectAccessible(page)
      await late.getByRole('button', { name: 'Keep booking' }).click()
      // Modify with a late change: one night shorter after the deadline.
      await page.getByRole('button', { name: /^Modify/ }).click()
      const modify = page.getByRole('dialog', { name: /^Modify reservation · / })
      const leave = modify.getByLabel('Leave')
      const departure = await leave.inputValue()
      const shorter = new Date(Date.parse(`${departure}T00:00:00Z`) - 86_400_000)
        .toISOString()
        .slice(0, 10)
      await leave.fill(shorter)
      await modify.getByText(/so a penalty of ₦.* applies\.$/).waitFor()
      await expectAccessible(page)
      await modify.getByRole('button', { name: /^Cancel/ }).click()
      // Mark no-show: Grace Eboh arrives today.
      await open('Grace Eboh')
      await page.getByRole('button', { name: 'More: no-show' }).click()
      await page.getByRole('menuitem', { name: 'Mark no-show' }).click()
      await page
        .getByRole('dialog', { name: /^Mark no-show · / })
        .getByText("Mark a no-show only when the guest won't arrive tonight.")
        .waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      // A cancelled reservation with its penalty to charge.
      await open('Folake Ogun')
      await page.getByRole('heading', { name: 'Penalty' }).waitFor()
      await expectAccessible(page)
    })

    test('tape chart: the chart, an open Unassigned lane, a bar card, Room move (same type and keeping the price), the extend popover, Out of order with a refusal, the room menu and the phone day list have no accessibility problems', async ({
      page,
      isMobile,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-chart-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/tape-chart')
      await page.getByRole('heading', { name: 'Tape chart' }).waitFor()
      if (isMobile) {
        await page.getByText('Business date', { exact: true }).waitFor()
        await expectAccessible(page)
        await page.getByRole('button', { name: /^502 / }).click()
        await page.getByRole('dialog', { name: 'Room 502' }).waitFor()
        await expectAccessible(page)
        return
      }
      await page.getByLabel('Room type').selectOption({ label: 'Deluxe King' })
      await expectAccessible(page)
      await page
        .getByRole('button', { name: /^Unassigned/, expanded: false })
        .first()
        .click()
      await page
        .getByRole('button', { name: /Funmilayo Adebayo, Deluxe King/ })
        .first()
        .waitFor()
      await expectAccessible(page)
      // The bar card, then Room move for the same type and with the Keep rate line.
      await page.getByRole('button', { name: /Ngozi Okafor, Deluxe King/ }).click()
      const card = page.getByRole('dialog', { name: /^Ngozi Okafor · VI-/ })
      await expectAccessible(page)
      await card.getByRole('button', { name: /^Room move/ }).click()
      const move = page.getByRole('dialog', { name: 'Room move · Ngozi Okafor' })
      await move.getByRole('radio', { name: /^401 Deluxe King/ }).waitFor()
      await expectAccessible(page)
      await move.getByRole('button', { name: /^Cancel/ }).click()
      // Deluxe King full on Mr Eze's second night: the upgrade with the Keep rate line.
      await page.getByRole('button', { name: /Chidi Eze, Deluxe King/ }).click()
      await page
        .getByRole('dialog', { name: /^Chidi Eze · VI-/ })
        .getByRole('button', { name: /^Room move/ })
        .click()
      const upgrade = page.getByRole('dialog', { name: 'Room move · Chidi Eze' })
      await upgrade
        .getByRole('radio', { name: /Executive King/ })
        .first()
        .check()
      await upgrade.getByRole('radio', { name: /^Keep ₦[\d,]+\.00 a night/ }).check()
      await upgrade.getByText(/discount on Executive King/).waitFor()
      await expectAccessible(page)
      await upgrade.getByRole('button', { name: /^Cancel/ }).click()
      // The extend popover, by keyboard-free drag of Mr Mensah's bar end.
      await page.getByLabel('Room type').selectOption({ label: 'Executive King' })
      const mensah = page.getByRole('button', { name: /Daniel Mensah, Executive King/ })
      await mensah.scrollIntoViewIfNeeded()
      const bar = await mensah.boundingBox()
      if (!bar) throw new Error('no bar')
      await page.mouse.move(bar.x + bar.width - 3, bar.y + bar.height / 2)
      await page.mouse.down()
      await page.mouse.move(bar.x + bar.width + 10, bar.y + bar.height / 2, { steps: 4 })
      await page.mouse.move(bar.x + bar.width + (bar.width * 2) / 3, bar.y + bar.height / 2, {
        steps: 8,
      })
      await page.mouse.up()
      await page
        .getByRole('dialog', { name: /^Extend Daniel Mensah to/ })
        .getByText('Added to stay')
        .waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      // The room menu, then Out of order refused for a room with a booking.
      await page.getByRole('button', { name: /^Room 501 / }).click()
      await page.getByRole('button', { name: 'Put out of order' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Put out of order' }).click()
      const ooo = page.getByRole('dialog', { name: 'Put 501 out of order' })
      await ooo.getByText(/Move the booking first\.$/).waitFor()
      await expectAccessible(page)
    })

    test("housekeeping: the room status board, a chip, the room card, Select with Assign to, one attendant's rooms, room credits, and Pick a hotel have no accessibility problems", async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-hk-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `grace@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/housekeeping')
      await page.getByRole('heading', { name: 'Floor 5' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^Rush \d+$/ }).click()
      await page.getByRole('button', { name: /^Room 502, / }).click()
      await page.getByRole('dialog', { name: 'Room 502' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: /^All \d+$/ }).click()
      await page.getByRole('button', { name: 'Select rooms' }).click()
      await page.getByRole('button', { name: /^Room 503, / }).click()
      await page.getByText('1 room selected').waitFor()
      await page.getByLabel('Assign to').selectOption({ label: 'Peter Eko · no rooms yet' })
      await expectAccessible(page)
      // Brick 2: one attendant's rooms from the panel, and Settings › Housekeeping.
      await page.getByRole('button', { name: 'Done selecting' }).click()
      await page.getByRole('button', { name: /^Blessing Udo/ }).click()
      await page.getByText("Showing Blessing Udo's rooms.").waitFor()
      await expectAccessible(page)
      await page.goto('/settings/housekeeping')
      await page.getByRole('heading', { name: 'Room credits' }).waitFor()
      await expectAccessible(page)
      // The owner with All hotels.
      await page.context().clearCookies()
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      await page.goto('/housekeeping')
      await page.getByText('Room status is per hotel. Pick a hotel.').waitFor()
      await expectAccessible(page)
    })

    test('housekeeping: My rooms, a room being cleaned with its checklist, Guest may still be in, Minibar used, End shift, the checklists editor and a minibar item have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-hk3-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `blessing@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/my-rooms')
      await page.getByRole('heading', { name: 'My rooms · 8' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Start 502' }).click()
      await page.getByRole('button', { name: 'Open checklist' }).click()
      await page.getByRole('heading', { name: 'Room 502' }).waitFor()
      await page.getByRole('checkbox').first().check()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Back to my rooms' }).click()
      const dueOut = page.getByRole('listitem').filter({ hasText: 'Due out · guest still in' })
      await dueOut
        .first()
        .getByRole('button', { name: /^Start / })
        .click()
      await page.getByRole('dialog', { name: /^Guest may still be in/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Not now' }).click()
      // Brick 10: 405's Minibar used card with a count.
      await page
        .getByRole('list', { name: 'Rooms to clean, in order' })
        .getByRole('button', { name: /^Room 405/ })
        .click()
      await page.getByRole('button', { name: 'One more Coca-Cola' }).click()
      await page.getByRole('button', { name: 'Post ₦2,500.00 to room 405' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Back to my rooms' }).click()
      await page.getByRole('button', { name: 'End shift' }).click()
      await page.getByRole('dialog', { name: 'End shift' }).waitFor()
      await expectAccessible(page)
      await page.context().clearCookies()
      await signIn(page, `grace@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      await page.goto('/settings/housekeeping')
      await page.getByRole('button', { name: 'Edit Executive King checklists' }).click()
      await page.getByRole('dialog', { name: 'Executive King checklists' }).waitFor()
      await expectAccessible(page)
      // Brick 10: the minibar price list's item dialog.
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Edit Coca-Cola' }).click()
      await page.getByRole('dialog', { name: 'Edit Coca-Cola' }).waitFor()
      await expectAccessible(page)
    })

    test('lost and found: the list, an item with its actions, Due to dispose and Log a found item have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-lf-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `grace@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/lost-and-found')
      await page.getByRole('heading', { name: 'Lost and found', exact: true }).waitFor()
      await page
        .getByRole('button', { name: /^Phone charger, black/ })
        .first()
        .waitFor()
      await expectAccessible(page)
      await page
        .getByRole('button', { name: /^Phone charger, black/ })
        .first()
        .click()
      const panel = page.getByRole('dialog', { name: 'Phone charger, black' })
      await panel.getByText('Returned', { exact: true }).click()
      await panel.getByLabel('Returned to').waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: /^Due to dispose/ }).click()
      await page
        .getByRole('button', { name: /^Black sweater, size L/ })
        .first()
        .waitFor()
      await expectAccessible(page)
      await page
        .getByRole('button', { name: /^Log (a found )?item$/ })
        .first()
        .click()
      await page.getByRole('dialog', { name: 'Log a found item' }).waitFor()
      await expectAccessible(page)
    })

    test('the sync queue: empty, a change that needs you and the discard confirm have no accessibility problems', async ({
      page,
      context,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-sync-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `grace@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/sync')
      await page.getByText('Everything is synced').waitFor()
      await expectAccessible(page)
      // A mark made offline gives the member and hotel for a refused check-in on this device.
      await page.goto('/housekeeping')
      await page.getByRole('heading', { name: 'Floor 5' }).waitFor()
      await context.setOffline(true)
      await page.getByRole('button', { name: /^Room 1102, / }).click()
      await page
        .getByRole('dialog', { name: 'Room 1102' })
        .getByRole('button', { name: 'Mark clean' })
        .click()
      await expect.poll(async () => (await readOutbox(page)).length).toBe(1)
      const [mark] = (await readOutbox(page)) as {
        memberId: string
        input: { propertyId: string }
      }[]
      if (!mark) throw new Error('The mark should be waiting on the device.')
      // Back online the mark syncs and the outbox is saved again: add the refused check-in only
      // after that, so the save doesn't overwrite it.
      await context.setOffline(false)
      await expect.poll(async () => (await readOutbox(page)).length, { timeout: 40_000 }).toBe(0)
      await addToOutbox(page, [refusedCheckIn(mark.memberId, mark.input.propertyId)])
      await page.goto('/sync')
      await page.getByRole('listitem', { name: 'Daniel Mensah checked in to 502' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Discard…' }).click()
      await page.getByRole('dialog', { name: /^Discard Daniel Mensah/ }).waitFor()
      await expectAccessible(page)
    })

    test('housekeeping: Inspections empty and with rooms, a room with a failed item and its note, and a room sent back on My rooms have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-hk4-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `grace@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/inspections')
      // Not empty: 303 and 408 are there, marked clean by Grace herself ("You cleaned it").
      await page.getByRole('heading', { name: 'Inspections · 2' }).waitFor()
      await expectAccessible(page)
      // Blessing finishes 502.
      await page.context().clearCookies()
      await signIn(page, `blessing@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      await page.goto('/my-rooms')
      await page.getByRole('button', { name: 'Start 502' }).click()
      await page.getByRole('button', { name: 'Done 502' }).click()
      await page.getByText(/^1 of 8 done/).waitFor()
      // Done goes through the outbox: let it reach Vento before she signs out.
      await expect.poll(async () => (await readOutbox(page)).length, { timeout: 40_000 }).toBe(0)
      await page.context().clearCookies()
      await signIn(page, `grace@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      await page.goto('/inspections')
      await page.getByRole('heading', { name: 'Inspections · 3' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^Room 502/ }).click()
      await page.getByRole('heading', { name: 'Inspect 502' }).waitFor()
      await page
        .getByRole('group', { name: 'Bathroom: clean and restock' })
        .getByText('Fail')
        .click()
      await page.getByLabel(/Note for Blessing/).fill('Hair in shower drain.')
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Send back to Blessing · 1 item' }).click()
      await page.getByRole('region', { name: 'Sent back' }).waitFor()
      await page.context().clearCookies()
      await signIn(page, `blessing@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      await page.goto('/my-rooms')
      await page.getByRole('button', { name: /^Room 502/ }).click()
      await page.getByRole('region', { name: 'Sent back' }).waitFor()
      await expectAccessible(page)
    })

    test('maintenance: the work orders board, a work order panel, Report a fault, New work order and a fault waiting to send have no accessibility problems', async ({
      page,
      context,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-wo-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `sani@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/maintenance')
      await page.getByRole('heading', { name: 'Work orders' }).waitFor()
      await page.getByRole('button', { name: /^702 · AC not cooling/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^702 · AC not cooling/ }).click()
      await page
        .getByRole('dialog', { name: /^702 · AC not cooling/ })
        .getByRole('heading', { name: 'History' })
        .waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'New work order' }).click()
      const sheet = page.getByRole('dialog', { name: 'Report a fault' })
      await sheet.getByText('Plumbing', { exact: true }).click()
      await sheet.getByRole('button', { name: 'Send' }).click()
      await sheet.getByText('Pick the room.').waitFor()
      await expectAccessible(page)
      // Fix brief D28: a fault sent with no connection waits on the board as a dashed card.
      await sheet.getByRole('combobox', { name: 'Room' }).selectOption({ label: '402' })
      await context.setOffline(true)
      await sheet.getByRole('button', { name: 'No hot water' }).click()
      await sheet.getByRole('button', { name: 'Send' }).click()
      await expect(sheet).toHaveCount(0)
      await page.getByText("Saved on this device · sends when you're back online").first().waitFor()
      await expectAccessible(page)
      await context.setOffline(false)
    })

    test('maintenance: Assets & power, Log readings and the diesel target have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-power-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/maintenance/power')
      await page.getByRole('heading', { name: 'Assets & power', level: 1 }).waitFor()
      await page.getByText('Generator 1 · 500 kVA diesel').waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: "Log today's readings" }).click()
      const sheet = page.getByRole('dialog', { name: 'Log readings' })
      await sheet.getByLabel('Grid hours').fill('')
      await sheet.getByRole('button', { name: 'Save' }).click()
      await sheet.getByText('Enter hours from 0 to 24.').waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Change target' }).click()
      await page.getByRole('dialog', { name: 'Diesel target' }).waitFor()
      await expectAccessible(page)
    })

    test('restaurant & bar: the Menu, an item sheet, Categories, Outlets and tables and a table have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-menu-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `femi@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/restaurant/menu')
      await page.getByRole('heading', { name: 'Menu', level: 1 }).waitFor()
      await page.getByRole('button', { name: 'Grilled tilapia' }).first().waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Grilled tilapia' }).first().click()
      const sheet = page.getByRole('dialog', { name: 'Grilled tilapia' })
      await sheet.getByLabel('Name', { exact: true }).fill('')
      await sheet.getByRole('button', { name: 'Save item' }).click()
      await sheet.getByText('Give the item a name.').waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Discard' }).click()
      await page.getByRole('button', { name: 'Categories' }).click()
      await page.getByRole('dialog', { name: 'Categories' }).waitFor()
      await expectAccessible(page)
      await page.goto('/restaurant/outlets')
      await page.getByRole('heading', { name: 'Calabash restaurant · Main hall' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^1 2 seats/ }).click()
      await page.getByRole('dialog', { name: 'Table 1' }).waitFor()
      await expectAccessible(page)
    })

    test("menu on guests' phones: New link, the Print QR sheet, the guest's menu and its missing page have no accessibility problems", async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-guest-menu-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `femi@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/restaurant/outlets')
      await page.getByRole('heading', { name: "Menu on guests' phones" }).waitFor()
      const url = await page
        .getByRole('link', { name: "Open Calabash restaurant's guest menu" })
        .getAttribute('href')
      await page.getByRole('button', { name: 'New link for Calabash restaurant' }).click()
      await page.getByRole('dialog', { name: 'New link for Calabash restaurant?' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('link', { name: 'Print QR for Calabash restaurant' }).click()
      await page.getByRole('img', { name: "QR code for Calabash restaurant's menu" }).waitFor()
      await expectAccessible(page)
      await page.getByRole('radio', { name: 'One per table' }).click()
      await page.getByText('Table 12', { exact: true }).waitFor()
      await expectAccessible(page)
      // The guest's page follows the phone's own light or dark setting.
      await page.emulateMedia({ colorScheme: theme })
      await page.goto(url ?? '')
      await page.getByRole('heading', { name: 'Calabash restaurant', level: 1 }).waitFor()
      await expectAccessible(page)
      await page.goto('/m/AAAAAAAAAAAAAAAA')
      await page.getByRole('heading', { name: "This menu isn't available" }).waitFor()
      await expectAccessible(page)
    })

    test("booking site: its settings with Payment, the link change confirm, and the guest's calendar and rooms, details with the deposit, the payment hold, booked, cancel, transfer and off pages have no accessibility problems", async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-booking-site-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/rates/booking-site')
      await page.getByRole('heading', { name: 'Booking site', level: 1 }).waitFor()
      await page.getByText('Taking bookings').waitFor()
      await expectAccessible(page)
      await page.getByLabel('Link', { exact: true }).fill('kora-vi-new')
      await page.getByRole('button', { name: 'Save changes' }).click()
      await page.getByRole('dialog', { name: 'Change the link?' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')

      // The guest's pages follow the phone's own light or dark setting.
      await page.emulateMedia({ colorScheme: theme })
      const site = siteOf(domain, 'vi')
      await page.goto(site)
      await page.getByRole('heading', { name: 'Kora Victoria Island', level: 1 }).waitFor()
      await page.getByRole('button', { name: /^2 adults/ }).click()
      await expectAccessible(page)
      // Two nights, so a first-night deposit leaves the rest due at the hotel.
      await page.goto(roomsAt(site, ...outsideFestive(lagosDay(9), 2)))
      await page.getByRole('heading', { name: /^Rooms for / }).waitFor()
      await expectAccessible(page)
      await page
        .getByRole('button', { name: /^Choose, / })
        .first()
        .click()
      await page.getByRole('heading', { name: "Who's coming?" }).waitFor()
      // Reserve free or guarantee (decision 0056), then the deposit and its button.
      await page.getByRole('radio', { name: /^Guarantee my room/ }).check()
      const pay = page.getByRole('button', { name: /^Pay ₦/ })
      await pay.click()
      await page.getByText('Enter your full name.').waitFor()
      await expectAccessible(page)
      await page.getByLabel('Full name').fill('Tola Ojo')
      await page.getByLabel('Phone number').fill('+234 805 555 0177')
      await pay.click()
      // Back from (Demo) Paystack unpaid: the hold, Try again and the demo's checkout.
      const demo = page.getByRole('group', { name: 'Demo Paystack' })
      await demo.waitFor()
      await expectAccessible(page)
      await demo.getByRole('button', { name: /^Pay ₦/ }).click()
      await page.getByRole('heading', { name: "You're booked, Tola" }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Cancel booking' }).click()
      await page.getByRole('button', { name: 'Keep my booking' }).waitFor()
      await expectAccessible(page)
      // The transfer page (decision 0055), before and after "I've paid".
      await page.goto(roomsAt(siteOf(domain, 'abuja'), ...outsideFestive(lagosDay(30), 2)))
      await page
        .getByRole('button', { name: /^Choose, / })
        .first()
        .click()
      await page.getByRole('radio', { name: /^Guarantee my room/ }).check()
      await page.getByLabel('Full name').fill('Tola Ojo')
      await page.getByLabel('Phone number').fill('+234 805 555 0177')
      await page.getByRole('button', { name: 'Continue to transfer' }).click()
      await page.getByRole('heading', { name: /^Transfer ₦/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: "I've paid" }).click()
      await page.getByRole('heading', { name: 'The hotel is checking for your transfer' }).waitFor()
      await expectAccessible(page)
      await page.goto('/book/no-such-hotel')
      await page
        .getByRole('heading', { name: "This hotel isn't taking online bookings right now." })
        .waitFor()
      await expectAccessible(page)
    })

    test("restaurant & bar orders: choose an outlet, the table map, covers, the order screen, an item's options and Remove have no accessibility problems", async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-orders-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `emeka@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/pos')
      await page.getByRole('heading', { name: 'Choose an outlet' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^Calabash restaurant/ }).click()
      await page.getByRole('heading', { name: 'Tables' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Table 4 Free · 4' }).click()
      await page.getByRole('dialog', { name: 'Covers for table 4' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Open table' }).click()
      await page.getByRole('heading', { name: 'Table 4' }).waitFor()
      await page.getByRole('button', { name: 'Grills', exact: true }).click()
      await page.getByRole('button', { name: /^Asun ₦/ }).click()
      if (testInfo.project.name === 'mobile') {
        await page.getByRole('button', { name: 'Check · 1' }).click()
      }
      await page.getByRole('button', { name: /^1 Asun/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^1 Asun/ }).click()
      await page.getByRole('button', { name: 'Void' }).click()
      await page.getByRole('dialog', { name: 'Remove Asun? Why?' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      if (testInfo.project.name === 'mobile') {
        await page.getByRole('button', { name: 'Menu', exact: true }).click()
      }
      await page.getByRole('button', { name: 'Mains', exact: true }).click()
      await page.getByRole('button', { name: /^Grilled tilapia ₦/ }).click()
      await page.getByRole('dialog', { name: 'Grilled tilapia' }).waitFor()
      await expectAccessible(page)
    })

    test('bills and payments: the bill, split, merge and the Pay sheet for each method have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000)
      const domain = seedDemoGroup(`a11y-bills-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `femi@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/pos')
      await page.getByRole('button', { name: /^Calabash restaurant/ }).click()
      await page.getByRole('heading', { name: 'Tables' }).waitFor()
      await page.getByRole('button', { name: /^Table 3 Free/ }).click()
      await page.getByRole('button', { name: 'Open table' }).click()
      await page.getByRole('button', { name: 'Drinks', exact: true }).click()
      await page.getByRole('button', { name: /^Chapman ₦/ }).click()
      await page.getByRole('button', { name: /^Star lager ₦/ }).click()
      if (testInfo.project.name === 'mobile') {
        await page.getByRole('button', { name: 'Check · 2' }).click()
      }
      await page.getByRole('button', { name: 'Bill', exact: true }).click()
      const bill = page.getByRole('dialog', { name: 'Bill · Table 3' })
      await bill.waitFor()
      await expectAccessible(page)
      await bill.getByRole('button', { name: 'Print bill' }).click()
      await bill.getByRole('button', { name: 'Split', exact: true }).click()
      await page.getByRole('dialog', { name: 'Split this check' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Back', exact: true }).click()
      await bill.getByRole('button', { name: 'Merge' }).click()
      await page.getByRole('dialog', { name: 'Merge with another check' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Back', exact: true }).click()
      await bill.getByRole('button', { name: 'Take payment' }).click()
      const paying = page.getByRole('dialog', { name: 'Take payment' })
      await paying.waitFor()
      await expectAccessible(page)
      await paying.getByText('POS terminal', { exact: true }).click()
      await expectAccessible(page)
      await paying.getByText('Transfer', { exact: true }).click()
      await expectAccessible(page)
      // Post to room (brick 6): the room typed, the guest named.
      await paying.getByRole('button', { name: 'Cancel' }).click()
      await bill.getByRole('button', { name: 'Post to room' }).click()
      const room = page.getByRole('dialog', { name: 'Post to room' })
      await room.getByLabel('Room number').fill('308')
      await room.getByText(/^Room 308 · /).waitFor()
      await expectAccessible(page)
    })

    test('room service: the order list (empty and with an order), New order with a refused room and the order screen have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-rs-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `femi@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/pos')
      await page.getByRole('button', { name: /^Room service/ }).click()
      await page.getByText('No open room-service orders').waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'New order' }).click()
      const dialog = page.getByRole('dialog', { name: 'New room-service order' })
      await dialog.getByLabel('Room number').fill('305')
      await dialog.getByText('Room 305 has no guest in house.').waitFor()
      await expectAccessible(page)
      await dialog.getByLabel('Room number').fill('308')
      await dialog.getByText('Room 308 · Ms Ebere Nnamdi · in house').waitFor()
      await expectAccessible(page)
      await dialog.getByRole('button', { name: 'Open order' }).click()
      await page.getByRole('heading', { name: 'Room 308 · Ms Ebere Nnamdi' }).waitFor()
      await page.getByRole('button', { name: 'Drinks', exact: true }).click()
      await page.getByRole('button', { name: /^Chapman ₦/ }).click()
      if (testInfo.project.name === 'mobile') {
        await page.getByRole('button', { name: 'Check · 1' }).click()
      }
      await page.getByRole('button', { name: /^1 Chapman/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Back to orders' }).click()
      await page.getByRole('button', { name: /^Room 308 · Ms Ebere Nnamdi/ }).waitFor()
      await expectAccessible(page)
    })

    test("voids after send and comps: the void sheet with the manager's PIN and the comp sheet have no accessibility problems", async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000)
      const domain = seedDemoGroup(`a11y-voids-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      const hotels = await page.request.post('/rpc/properties/list', {
        data: { json: { pageSize: 100 } },
      })
      const list = (await hotels.json()) as { json: { items: { id: string; name: string }[] } }
      const vi = list.json.items.find((item) => item.name === 'Kora Victoria Island')?.id
      await page.request.post('/rpc/devices/register', {
        data: { json: { name: 'POS-VI-07', kind: 'pos', propertyId: vi } },
      })
      const out = async () => {
        await page.goto('/')
        await page.getByRole('button', { name: /^Account:/ }).click()
        await page.getByRole('button', { name: 'Sign out' }).click()
        await page.waitForURL(/\/sign-in/)
      }
      await out()
      await signIn(page, `femi@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      await page.goto('/restaurant')
      await page.getByRole('link', { name: 'Orders' }).click()
      await page.getByRole('button', { name: /^Calabash restaurant/ }).click()
      await page.getByRole('heading', { name: 'Tables' }).waitFor()
      await out()
      // The theme is this browser's, set before the PIN session (a reload locks a POS tablet).
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/lock')
      await page.getByRole('button', { name: /Emeka N\./ }).click()
      for (const digit of '1586') {
        await page.getByRole('button', { name: digit, exact: true }).click()
      }
      await page.getByRole('heading', { name: 'Tables' }).waitFor()
      await page.getByRole('button', { name: /^Table 2 Free/ }).click()
      await page.getByRole('button', { name: 'Open table' }).click()
      await page.getByRole('button', { name: 'Drinks', exact: true }).click()
      await page.getByRole('button', { name: /^Chapman ₦/ }).click()
      if (testInfo.project.name === 'mobile') {
        await page.getByRole('button', { name: 'Check · 1' }).click()
      }
      await page.getByRole('button', { name: 'Send 1 to kitchen' }).click()
      await page.getByText(/^Sent \d\d:\d\d$/).waitFor()
      await page.getByRole('button', { name: /^1 Chapman/ }).click()
      await page.getByRole('button', { name: 'Void' }).click()
      const voiding = page.getByRole('dialog', { name: 'Void Chapman? Why?' })
      await voiding.getByText('Femi Adeyemi · F&B manager').click()
      await voiding.getByText('Femi, enter your PIN').waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Comp' }).click()
      await page.getByRole('dialog', { name: 'Comp Chapman? Why?' }).waitFor()
      await expectAccessible(page)
    })

    test('kitchen display: registering one with its stations, and the display with its tickets have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-kds-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/settings/devices')
      await page.getByRole('button', { name: 'Register this device' }).click()
      const register = page.getByRole('dialog', { name: 'Register this device' })
      const hotel = register.getByLabel('Hotel')
      if (await hotel.isVisible()) await hotel.selectOption({ label: 'Kora Victoria Island' })
      await register.getByLabel('Name', { exact: true }).fill('KDS-VI-09')
      await register.getByLabel("What it's for").selectOption({ label: 'Kitchen display' })
      await register.getByLabel('KITCHEN-1').waitFor()
      await expectAccessible(page)
      await register.getByLabel('KITCHEN-1').check()
      await register.getByRole('button', { name: 'Register' }).click()
      // The display opens dark unless a theme is chosen; the light run follows a light device.
      if (theme === 'light') {
        await page.emulateMedia({ colorScheme: 'light' })
        await page.evaluate(() => localStorage.setItem('vento.theme', 'system'))
      }
      await page.getByRole('button', { name: 'Open kitchen display' }).click()
      await page.getByRole('listitem', { name: /^Table 8 · 3 covers KITCHEN-1 · / }).waitFor()
      expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(
        theme === 'dark',
      )
      await expectAccessible(page)
    })

    test('room checks: the floors due, a floor being checked, open discrepancies on Leakage and the Resolve sheet have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-rc-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/leakage')
      const section = page.getByRole('region', { name: 'Open room discrepancies · 1' })
      await section.waitFor()
      await expectAccessible(page)
      await section.getByRole('button', { name: 'Resolve' }).click()
      await page.getByRole('dialog', { name: 'Resolve room discrepancy · 406' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      // A check time at midnight, so one is due whatever the time of the run.
      const hotels = await page.request.post('/rpc/properties/list', { data: { json: {} } })
      const vi = ((await hotels.json()) as { json: { items: { id: string }[] } }).json.items[0]?.id
      await page.request.post('/rpc/roomChecks/setTimes', {
        data: { json: { propertyId: vi, times: ['00:00'] } },
      })
      await page.context().clearCookies()
      await signIn(page, `blessing@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      await page.goto('/room-checks')
      await page.getByRole('heading', { name: 'Room checks · 2' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Check floor 4' }).click()
      await page.getByRole('heading', { name: 'Room check · floor 4 · 00:00' }).waitFor()
      await page
        .getByRole('group', { name: 'Room 406' })
        .getByText('Occupied', { exact: true })
        .click()
      await expectAccessible(page)
    })

    test('cash: the open form with a hand-over difference, My shift, the blind count, the submit confirm, the submitted step, Shifts, a shift sheet and the Cash drawers card have no accessibility problems', async ({
      page,
      browser,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-cash-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      // Tunde has no shift: the open form, Desk 1 busy with Chiamaka's shift, Desk 2 free.
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/cash')
      await page.getByRole('heading', { name: 'Open cashier shift' }).waitFor()
      await expectAccessible(page)
      await page.getByLabel('Notes of ₦1,000').fill('12')
      await page.getByLabel('Reason for the difference').waitFor()
      await expectAccessible(page)
      await page.goto('/cash/shifts')
      await page.getByRole('heading', { name: 'Shifts', exact: true }).waitFor()
      await expectAccessible(page)
      await page
        .getByRole('button', { name: /^Shift 3 · / })
        .first()
        .click()
      await page.getByText('To the safe · bag S-2210').waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      // Chiamaka's open shift, counted blind and submitted.
      const context = await browser.newContext()
      const desk = await context.newPage()
      await signIn(desk, `chiamaka@${domain}`, 'Demo-pass-42!')
      await desk.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(desk)
      await desk.goto('/cash')
      await desk.getByRole('button', { name: 'Count and close' }).waitFor()
      await expectAccessible(desk)
      await desk.getByRole('button', { name: 'Count and close' }).click()
      await desk.getByLabel('Notes of ₦1,000').fill('47')
      await desk.getByLabel(/^POS terminal · Moniepoint · Desk 1/).fill('0')
      await desk.getByLabel('Bank transfers').fill('300000')
      await expectAccessible(desk)
      await desk.getByRole('button', { name: 'Submit count' }).click()
      await desk.getByRole('dialog', { name: 'Submit your count?' }).waitFor()
      await expectAccessible(desk)
      await desk
        .getByRole('dialog', { name: 'Submit your count?' })
        .getByRole('button', { name: 'Submit count' })
        .click()
      await desk.getByText('Cash ₦3,000.00 short').waitFor()
      await expectAccessible(desk)
      await context.close()
      // Kunle: Settings › Payments with the Cash drawers card.
      const finance = await browser.newContext()
      const kunle = await finance.newPage()
      await signIn(kunle, `kunle@${domain}`, 'Demo-pass-42!')
      await kunle.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(kunle)
      await kunle.goto('/settings/payments')
      await kunle
        .getByRole('heading', {
          name: /^(Cash drawers|Payments are set per hotel\. Pick a hotel\.)$/,
        })
        .first()
        .waitFor()
      const pick = kunle.getByRole('button', { name: /^Kora Victoria Island/ })
      if (await pick.isVisible()) await pick.click()
      await kunle.getByRole('heading', { name: 'Cash drawers' }).waitFor()
      await kunle.getByText(/^Shift 1 open · Chiamaka Eze$/).waitFor()
      await expectAccessible(kunle)
      await finance.close()
    })

    test('night audit: the checks, the no-shows step and its confirm, the run confirm, closing a shift for someone else, Pick a hotel, the done state and Earlier closes have no accessibility problems', async ({
      page,
      browser,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-audit-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      // Tunde (GM) at Kora Victoria Island: departures, Chiamaka's shift and the arrivals block.
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/night-audit')
      await page.getByRole('heading', { name: /^Night audit · business date / }).waitFor()
      await page.getByText('Checks before posting').waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^Review \d/ }).click()
      await page.getByRole('heading', { name: /arrivals? for .* not checked in$/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^Mark \d+ as no-show$/ }).click()
      await page.getByRole('dialog', { name: /as no-show\?$/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Keep deciding' }).click()
      await page.goto('/night-audit')
      await page.getByRole('link', { name: 'Close for Chiamaka' }).click()
      await page.getByText(/^Closing Chiamaka Eze's shift 1 · Desk 1 · counted by you$/).waitFor()
      await expectAccessible(page)
      // Adaeze with All hotels: Pick a hotel, then Kora Abuja's clean night, run and done.
      const context = await browser.newContext()
      const owner = await context.newPage()
      await signIn(owner, `adaeze@${domain}`, 'Demo-pass-42!')
      await owner.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(owner)
      await owner.goto('/night-audit?hotel=all')
      await owner.getByText('Night audit is per hotel. Pick a hotel.').waitFor()
      await owner
        .getByText(/^Business date \d+ \w+ · Not started$/)
        .first()
        .waitFor()
      await expectAccessible(owner)
      await owner.getByRole('button', { name: /^Kora Abuja/ }).click()
      await owner
        .getByRole('button', { name: /^Run night audit for / })
        .filter({ visible: true })
        .click()
      await owner.getByRole('dialog', { name: /^Close .* at Kora Abuja\?$/ }).waitFor()
      await expectAccessible(owner)
      await owner.getByRole('button', { name: /^Run audit and close / }).click()
      await owner.getByRole('heading', { name: /^Night audit complete for / }).waitFor()
      await owner.getByText('Occupancy', { exact: true }).first().waitFor()
      await owner.getByRole('heading', { name: 'Earlier closes' }).waitFor()
      await expectAccessible(owner)
      await context.close()
    })

    test("reports: the catalogue, the manager's flash, the guest register and its export dialog have no accessibility problems", async ({
      page,
    }, testInfo) => {
      test.setTimeout(120_000)
      const domain = seedDemoGroup(
        `a11y-reports-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/reports')
      await page.getByRole('link', { name: /^Manager's flash/ }).waitFor()
      await expectAccessible(page)
      await page.goto('/reports/flash')
      await page.getByText(/^From night audit's close of /).waitFor()
      await expectAccessible(page)
      await page.goto('/reports/register')
      await page.getByText('Foreign nationals', { exact: true }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^Print or PDF/ }).click()
      await page.getByRole('dialog', { name: 'Export the guest register' }).waitFor()
      await expectAccessible(page)
    })

    test('groups: a group with its rooming list, Add names with a pasted list, the master folio and New group booking have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-group-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `chiamaka@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/reservations?view=all&q=ibekwe')
      await page
        .getByRole('link', { name: /Ibekwe–Okoli wedding/ })
        .first()
        .click()
      await page.getByRole('heading', { name: 'Ibekwe–Okoli wedding', level: 1 }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Add names' }).click()
      await page
        .getByRole('dialog', { name: 'Add names · rooming list' })
        .getByLabel('The list')
        .fill('Halima Garba, 0803 555 0201, Deluxe King\nOscar Mbeki')
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('link', { name: 'Open master folio' }).click()
      await page.getByRole('heading', { name: 'Ibekwe–Okoli wedding', level: 1 }).waitFor()
      await expectAccessible(page)
      await page.goto('/reservations?sheet=group')
      await page
        .getByRole('dialog', { name: 'New group booking' })
        .getByText(/ left/)
        .first()
        .waitFor()
      await expectAccessible(page)
    })

    test('transfers to confirm (decision 0055) has no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(120_000)
      const domain = seedDemoGroup(
        `a11y-transfers-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `chiamaka@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/transfers')
      await page.getByRole('heading', { name: 'Transfers to confirm', level: 1 }).waitFor()
      await page.getByText(/^No transfers waiting|^Transfers are confirmed per hotel/).waitFor()
      await expectAccessible(page)
    })

    test('folios: a folio with Folio B and voids shown, Post charge, Take payment with foreign cash, the check-out sheet with the transfer blocker, and Deposits held have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-folio-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `chiamaka@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/front-desk')
      await page.getByRole('tab', { name: /^Departures/ }).click()
      await page.getByRole('link', { name: 'Folio of Kwame Asante' }).first().click()
      await page.getByRole('heading', { name: 'Kwame Asante', level: 1 }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Post charge' }).first().click()
      await page
        .getByRole('dialog', { name: 'Post charge · Folio A' })
        .getByLabel('Price incl. taxes')
        .fill('8000')
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Take payment' }).first().click()
      const take = page.getByRole('dialog', { name: 'Take payment · Folio A' })
      await take.getByRole('radio', { name: 'Cash US$' }).check()
      await take.getByLabel('Amount in US$').fill('10')
      await take.getByText(/at ₦1,620\/\$/).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Check out' }).first().click()
      await page
        .getByRole('dialog', { name: /^Check out · Kwame Asante/ })
        .getByText(/Not confirmed in the bank yet/)
        .waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.goto('/cash/deposits')
      await page.getByRole('heading', { name: 'Deposits held', level: 1 }).waitFor()
      await page.getByText('Kola Shittu').waitFor()
      await expectAccessible(page)
      // Mrs Dubois: Folio B and the voided minibar shown.
      await page.goto('/front-desk')
      await page.getByRole('tab', { name: /^In house/ }).click()
      await page.getByPlaceholder('Guest, room or booking').fill('Dubois')
      await page.getByRole('link', { name: 'Claire Dubois', exact: true }).click()
      await page.getByRole('link', { name: 'Folio', exact: true }).click()
      await page.getByRole('button', { name: /^Show voids/ }).click()
      await page.getByText('Posted to wrong room').first().waitFor()
      await expectAccessible(page)
    })

    test('Paystack: the fee lines, the transfer sheet (waiting, paid), the card QR, the waiting card, the expired card, the Paystack card (connected, not connected, the connect sheet) have no accessibility problems', async ({
      page,
      browser,
    }, testInfo) => {
      test.setTimeout(180_000)
      const domain = seedDemoGroup(
        `a11y-paystack-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `chiamaka@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/front-desk')
      await page.getByRole('tab', { name: /^Departures/ }).click()
      await page.getByRole('link', { name: 'Folio of Kwame Asante' }).first().click()
      await page.getByRole('heading', { name: 'Kwame Asante', level: 1 }).waitFor()
      await page.getByRole('button', { name: 'Take payment' }).first().click()
      const take = page.getByRole('dialog', { name: 'Take payment · Folio A' })
      await take.getByRole('radio', { name: 'Bank transfer' }).check()
      await take.getByLabel('Amount').fill('5000')
      await take.getByText(/^Paystack fee /).waitFor()
      await expectAccessible(page)
      await take.getByRole('button', { name: 'Show account' }).click()
      await take.getByText('Waiting for the transfer…').waitFor()
      await expectAccessible(page)
      await take.getByRole('button', { name: /^Guest pays ₦/ }).click()
      await take.getByText(/received · Confirmed by Paystack$/).waitFor()
      await expectAccessible(page)
      await take.getByRole('button', { name: 'Done' }).click()
      // T, as the desk does: the paid toast sits over the phone's sticky actions for a while.
      await page.keyboard.press('t')
      await take.getByRole('radio', { name: 'Card' }).check()
      await take.getByLabel('Amount').fill('9500')
      await take.getByRole('button', { name: 'Show QR' }).click()
      await take.getByRole('img', { name: /^QR code to pay/ }).waitFor()
      await expectAccessible(page)
      await take.getByRole('button', { name: 'Done' }).click()
      await page.getByRole('region', { name: 'Paystack payment' }).waitFor()
      await expectAccessible(page)
      // Mrs Dubois' Folio B: the seed's expired request.
      await page.goto('/front-desk')
      await page.getByRole('tab', { name: /^In house/ }).click()
      await page.getByPlaceholder('Guest, room or booking').fill('Dubois')
      await page.getByRole('link', { name: 'Claire Dubois', exact: true }).click()
      await page.getByRole('link', { name: 'Folio', exact: true }).click()
      await page
        .getByRole('tab', { name: /Folio B/ })
        .first()
        .click()
      await page.getByText(/^No transfer received by/).waitFor()
      await expectAccessible(page)

      const financeContext = await browser.newContext()
      const finance = await financeContext.newPage()
      await signIn(finance, `kunle@${domain}`, 'Demo-pass-42!')
      await finance.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(finance)
      await finance.goto('/settings/payments?hotel=all')
      await finance
        .getByRole('button', { name: /Kora Victoria Island/ })
        .first()
        .click()
      await finance.getByText(/^Connected · Test · /).waitFor()
      await expectAccessible(finance)
      await finance.goto('/settings/payments?hotel=all')
      await finance
        .getByRole('button', { name: /Kora Abuja/ })
        .first()
        .click()
      await finance.getByText(/· Not connected$/).waitFor()
      await expectAccessible(finance)
      await finance.getByRole('button', { name: 'Connect Paystack', exact: true }).click()
      await finance.getByLabel('Secret key').waitFor()
      await expectAccessible(finance)
      await financeContext.close()
    })

    test('front desk: the lists (each tab), the shortcuts, the check-in sheet (Verify ID, the foreign national section, Room, the Stay covered block and Pay later), the walk-in page, an in-house Room move, the Reveal dialog, Print blank cards, Registration not finished, the Finish registration sheet and Finish details later have no accessibility problems', async ({
      page,
      isMobile,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-desk-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await page.addInitScript(() => localStorage.setItem('vento.printCard', 'off'))
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/front-desk')
      await page.getByRole('region', { name: 'Tonight' }).waitFor()
      await expectAccessible(page)
      for (const tab of [/^Departures/, /^In house/]) {
        await page.getByRole('tab', { name: tab }).click()
        await page.getByRole('heading', { name: tab }).waitFor()
        await expectAccessible(page)
      }
      if (!isMobile) {
        await page.keyboard.press('?')
        await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor()
        await expectAccessible(page)
        await page.keyboard.press('Escape')
        // An in-house Room move: the reason is required.
        await page.getByRole('button', { name: 'Room move Claire Dubois' }).click()
        const move = page.getByRole('dialog', { name: 'Room move · Claire Dubois' })
        await move.getByRole('radio', { name: /^401 Deluxe King/ }).check()
        await move.getByText('Reason (required)').waitFor()
        await expectAccessible(page)
        await page.keyboard.press('Escape')
      }
      await page.getByRole('tab', { name: /^Arrivals/ }).click()
      await page.getByRole('button', { name: 'Check in Daniel Mensah' }).click()
      const sheet = page.getByRole('dialog', { name: 'Check in · Daniel Mensah' })
      await sheet.getByRole('button', { name: 'Take photo' }).waitFor()
      await expectAccessible(page)
      await sheet.getByRole('button', { name: 'Registration', exact: true }).click()
      await sheet.getByRole('heading', { name: 'Foreign national registration' }).waitFor()
      await expectAccessible(page)
      await sheet.getByRole('button', { name: 'Room', exact: true }).click()
      await sheet
        .getByText(/is dirty/)
        .first()
        .waitFor()
      await expectAccessible(page)
      await sheet.getByRole('button', { name: 'Close' }).click()
      // Brick 13b: the Stay covered block not covered (Mrs Okafor, the rest after her deposit).
      const due = await okaforToCover(page)
      await page.getByRole('button', { name: 'Check in Ngozi Okafor' }).click()
      const okafor = page.getByRole('dialog', { name: 'Check in · Ngozi Okafor' })
      await okafor.getByText(`${due} not covered yet`).waitFor()
      await expectAccessible(page)
      await okafor.getByRole('button', { name: 'Pay later and check in' }).click()
      await page.getByRole('dialog', { name: `Pay later ${due}?` }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await okafor.getByRole('button', { name: 'Close' }).click()
      await page.goto('/walk-in')
      await page.getByRole('heading', { name: 'Walk-in', level: 1 }).waitFor()
      await page.getByRole('button', { name: /^Standard Queen/ }).click()
      await page.getByText('Room', { exact: true }).first().waitFor()
      await expectAccessible(page)
      // Reveal on Mrs Dubois' registration.
      await page.goto('/front-desk')
      await page.getByRole('tab', { name: /^In house/ }).click()
      await page.getByPlaceholder('Guest, room or booking').fill('Dubois')
      await page.getByRole('link', { name: 'Claire Dubois', exact: true }).click()
      await page.getByRole('heading', { name: /^Registration/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Reveal' }).first().click()
      await page.getByRole('dialog', { name: 'Reveal passport number?' }).waitFor()
      await expectAccessible(page)
      // Paper-first check-in: Print blank cards, the seeded "Registration not finished" stay (its
      // pill, badge and the Finish registration sheet), and Finish details later on the walk-in.
      await page.keyboard.press('Escape')
      await page.goto('/front-desk')
      await page.getByRole('region', { name: 'Tonight' }).waitFor()
      await page.getByRole('button', { name: 'Print blank cards' }).click()
      await page.getByRole('dialog', { name: 'Print blank cards' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Show registrations not finished' }).click()
      await page.getByRole('button', { name: 'Registration not finished', pressed: true }).waitFor()
      await expectAccessible(page)
      await page
        .getByRole('button', { name: /^Finish registration of / })
        .first()
        .click()
      await page
        .getByRole('dialog', { name: /^Finish registration · / })
        .getByLabel('First name')
        .waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.goto('/walk-in')
      await page.getByRole('heading', { name: 'Walk-in', level: 1 }).waitFor()
      await page.getByRole('button', { name: /^Standard Queen/ }).click()
      await page.getByLabel('Finish details later').check()
      await expectAccessible(page)
    })

    test('matching: each segment, the import sheet (account, Columns, preview), Find a payment, Set aside, Unmatch, the Matching card and a matched deposit on its folio have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-match-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `kunle@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/cash/matching')
      await page.getByText('Payment matching is per hotel. Pick a hotel.').waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^Kora Victoria Island/ }).click()
      await page.getByText('Shared with Kora Ikeja GRA').first().waitFor()
      await expectAccessible(page)
      for (const [segment, text] of [
        ['Desk payments', /Kwame Asante/],
        ['Matched', /Mrs Ngozi Okafor's deposit/],
        ['Set aside', /No lines set aside/],
        ['Imports', /Imported by Kunle Ade/],
      ] as const) {
        await page.getByRole('button', { name: segment, exact: true }).first().click()
        await page.getByText(text).first().waitFor()
        await expectAccessible(page)
      }
      await page.getByRole('button', { name: 'Matched', exact: true }).click()
      await page
        .getByRole('listitem')
        .filter({ hasText: "Mrs Ngozi Okafor's deposit" })
        .getByRole('button', { name: 'Unmatch' })
        .click()
      await page.getByRole('dialog', { name: /^Unmatch ₦150,000.00/ }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Money in', exact: true }).click()
      const balogun = page.getByRole('listitem').filter({ hasText: 'BALOGUN T' }).first()
      await balogun.getByRole('button', { name: 'Find a payment' }).click()
      await page.getByRole('dialog', { name: /^Match bank line · ₦85,000.00/ }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await balogun.getByRole('button', { name: 'Set aside' }).click()
      await page.getByRole('dialog', { name: 'Set aside ₦85,000.00?' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Import statement' }).click()
      const sheet = page.getByRole('dialog', { name: 'Import a statement' })
      await sheet.getByRole('radio', { name: /^Zenith Bank ••••4471 · NGN/ }).check()
      await expectAccessible(page)
      await sheet.locator('input[type="file"]').setInputFiles(seededStatement())
      await sheet.getByText('Match the columns in your file').waitFor()
      await expectAccessible(page)
      await sheet.getByLabel('Date format').selectOption('DD/MM/YYYY')
      await sheet.getByRole('button', { name: 'Continue' }).click()
      await sheet.getByText(/^Row 9: date/).waitFor()
      await expectAccessible(page)
      await page.goto('/settings/payments')
      await page.getByRole('heading', { name: 'Matching' }).waitFor()
      await page.getByLabel('Date window (± days)').waitFor()
      await expectAccessible(page)
      await page.goto('/cash/deposits')
      await page.getByRole('link', { name: "Open Ngozi Okafor's folio" }).click()
      await page.getByText('Matched · Zenith ••••4471').first().waitFor()
      await expectAccessible(page)
    })

    test('data import: the start, a preview with a problem, the result and the undo dialog have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-import-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await openImport(page)
      await expectAccessible(page)
      await page.locator('input[type="file"]').setInputFiles(roomsFile(['B901', 'B902']))
      await page.getByRole('list', { name: 'Rows to fix' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Import 2 rooms' }).click()
      await page.getByRole('heading', { name: '2 rooms created' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Undo this import' }).click()
      await page.getByRole('button', { name: 'Undo 2 rooms' }).waitFor()
      await expectAccessible(page)
    })

    test('corporate accounts: the list with figures, an account with one company, its sheets, Statements and reminders with Send now, Add a rate, the statement and receive sheets, Allocate and New credit note, a company folio and invoice numbers have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-corp-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/corporate')
      await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'All hotels' })
      await page.getByText('₦11,950,000.00 of ₦10,000,000.00').first().waitFor()
      await expectAccessible(page)
      await page
        .getByRole('link', { name: /^Acme Energy Ltd/ })
        .first()
        .click()
      await page.getByRole('heading', { name: 'Negotiated rates' }).waitFor()
      await page.getByRole('heading', { name: 'Invoices' }).waitFor()
      await page.getByText('KHL-000118').first().waitFor()
      // Stage 5 brick 4: Statements and reminders with the seed's log (Delivered and Failed).
      await page.getByRole('heading', { name: 'Statements and reminders' }).waitFor()
      await page.getByText('Failed', { exact: true }).first().waitFor()
      await expectAccessible(page)
      for (const [button, dialog] of [
        ['Send now', 'Send statement'],
        ['Edit', 'Edit Acme Energy Ltd'],
        ['Credit and terms', 'Credit and terms · Acme Energy Ltd'],
        ['Add a rate', 'Add a rate'],
        ['Statement', 'Statement · Acme Energy Ltd'],
        ['Receive payment', /^Receive (₦[\d,.]+ )?to city ledger$/],
      ] as const) {
        await page.getByRole('button', { name: button, exact: true }).first().click()
        await page.getByRole('dialog', { name: dialog }).waitFor()
        if (button === 'Receive payment')
          await page.getByText(/owes Kora Hospitality Ltd/).waitFor()
        await expectAccessible(page)
        await page.keyboard.press('Escape')
      }
      // Stage 5 brick 3: the Allocate panel on the seed's receipt, and the credit note sheet.
      await page.getByRole('button', { name: 'Change allocation' }).first().click()
      await page
        .getByRole('dialog', { name: /^Change allocation ₦/ })
        .getByRole('group', { name: 'Allocate' })
        .waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'New credit note on KHL-000118' }).click()
      await page
        .getByRole('dialog', { name: 'New credit note · KHL-000118' })
        .getByText('Total', { exact: true })
        .waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      // Mr Okonkwo's company folio: the credit line and the city ledger payment with Print invoice.
      await page.getByRole('link', { name: 'Open folio' }).first().click()
      await page.getByRole('heading', { name: 'Chinedu Okonkwo', level: 1 }).waitFor()
      await page.getByText(/Payment · City ledger · Acme Energy Ltd · Invoice KHL-000118/).waitFor()
      await expectAccessible(page)
      await page.goto('/corporate')
      await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'All hotels' })
      await page
        .getByRole('link', { name: /^Halden Oil Services/ })
        .first()
        .click()
      await page.getByRole('heading', { name: 'Ageing' }).waitFor()
      await expectAccessible(page)
      await page.goto('/settings/companies')
      await page.getByRole('button', { name: 'Kora Hospitality Ltd' }).click()
      await page.getByRole('heading', { name: 'Invoice numbers' }).waitFor()
      await expectAccessible(page)
    })

    test('corporate accounts at the desk: the list without figures, the New reservation corporate row, and the Settle step within and over the limit have no accessibility problems', async ({
      page,
      browser,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-corpdesk-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `chiamaka@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/corporate')
      await page
        .getByRole('link', { name: /^Acme Energy Ltd/ })
        .first()
        .waitFor()
      await expectAccessible(page)
      await page.goto('/reservations?sheet=new')
      const sheet = page.getByRole('dialog', { name: 'New reservation' })
      await sheet.getByRole('combobox', { name: 'Corporate account' }).fill('acme')
      await sheet.getByRole('option', { name: /^Acme Energy Ltd/ }).waitFor()
      await expectAccessible(page)
      await sheet.getByRole('option', { name: /^Acme Energy Ltd/ }).click()
      await sheet.getByText('pays for room nights · credit available').waitFor()
      await expectAccessible(page)
      await page.goto('/front-desk')
      await page.getByRole('tab', { name: /^Departures/ }).click()
      await page.getByRole('button', { name: 'Check out Kayode Ajibola' }).click()
      const out = page.getByRole('dialog', { name: /^Check out · Kayode Ajibola/ })
      await out.getByText(/^Owes ₦4,420,000\.00/).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')

      const context = await browser.newContext()
      const owner = await context.newPage()
      await signIn(owner, `adaeze@${domain}`, 'Demo-pass-42!')
      await owner.getByRole('heading', { name: /^Good/ }).waitFor()
      await owner.goto('/corporate')
      await owner
        .getByRole('link', { name: /^Acme Energy Ltd/ })
        .first()
        .click()
      await owner.getByRole('button', { name: 'Credit and terms' }).click()
      const credit = owner.getByRole('dialog', { name: 'Credit and terms · Acme Energy Ltd' })
      await credit.getByLabel('Credit limit').fill('4500000')
      await credit.getByLabel('Reason').fill('Lowered while three months are unpaid')
      await credit.getByRole('button', { name: 'Save credit and terms' }).click()
      await owner.getByText('Credit and terms saved').waitFor()
      await context.close()

      await page.getByRole('button', { name: 'Check out Kayode Ajibola' }).click()
      await out.getByText(/^Over Acme Energy Ltd's ₦4,500,000\.00 limit/).waitFor()
      await expectAccessible(page)
    })

    test('the plan editor preview with Before taxes has no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(90_000)
      const domain = seedDemoGroup(`a11y-pays-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/rates/plans')
      await page.getByRole('link', { name: 'Bed & breakfast', exact: true }).click()
      await page
        .getByText(/^Before taxes/)
        .first()
        .waitFor()
      await expectAccessible(page)
    })

    test('the join page for a new person has no accessibility problems', async ({
      page,
      browser,
    }, testInfo) => {
      await signUpOwnerWithGroup(page, `a11y-join-${theme}-${testInfo.project.name}`)
      const email = `join.${theme}.${testInfo.project.name}.${Date.now()}@example.test`
      await page.goto('/settings/members')
      await page.getByRole('button', { name: 'Invite people' }).first().click()
      await page.getByLabel('Emails').fill(email)
      await page.getByRole('button', { name: 'Send invite' }).click()
      await page.getByText(`Invite sent to ${email}`).waitFor()
      const context = await browser.newContext()
      const joiner = await context.newPage()
      await joiner.goto(await linkFromEmail(email, /invited you/))
      await joiner.getByLabel('Full name').waitFor()
      if (theme === 'dark') await switchToDarkMode(joiner)
      await expectAccessible(joiner)
      await context.close()
    })

    test("leakage: Pick a hotel, the owner's daily report, an exception's notes panel and a hotel with no exceptions have no accessibility problems", async ({
      page,
    }, testInfo) => {
      test.setTimeout(120_000)
      const domain = seedDemoGroup(`a11y-leak-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/leakage?hotel=all')
      await page.getByText("The owner's daily report is per hotel. Pick a hotel.").waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^Kora Victoria Island/ }).click()
      await page.getByRole('heading', { name: /^\d+ exceptions?$/ }).waitFor()
      await expectAccessible(page)
      // Stage 2 brick 9: the quick turn's notes and review panel.
      await page.getByRole('button', { name: /^Notes and review: Room 304 / }).click()
      await page.getByRole('dialog', { name: 'Quick turn' }).getByText('No notes yet.').waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Close' }).click()
      await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'Kora Abuja' })
      await page.getByText(/^No exceptions for /).waitFor()
      await expectAccessible(page)
    })

    test('notifications: the bell with an alert, the page with the table, and Needs action have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(90_000)
      const domain = seedDemoGroup(`a11y-notif-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/notifications?hotel=all')
      await page.getByRole('link', { name: 'Open night audit' }).first().waitFor()
      await page.getByRole('button', { name: /^Notifications, / }).click()
      await page
        .getByRole('region', { name: 'Notifications' })
        .getByText('Night audit finished')
        .first()
        .waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('tab', { name: /^Needs action/ }).click()
      await page
        .getByText(/Room 406 · shown vacant, found used at/)
        .first()
        .waitFor()
      await expectAccessible(page)
    })

    test("Home for the housekeeping supervisor, a room attendant, maintenance and the GM's day and Needs you now have no accessibility problems", async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-hk-home-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      const homes: [string, RegExp][] = [
        ['grace', /^Rooms for today's arrivals/],
        ['blessing', /^Open room /],
        ['sani', /^Urgent work orders/],
        ['tunde', /^Exceptions yesterday/],
      ]
      for (const [who, figure] of homes) {
        await page.context().clearCookies()
        await signIn(page, `${who}@${domain}`, 'Demo-pass-42!')
        await page.getByRole('heading', { name: /^Good/ }).waitFor()
        if (theme === 'dark') await switchToDarkMode(page)
        await page.getByRole('link', { name: figure }).first().waitFor()
        await expectAccessible(page)
      }
    })

    test("every role's Home (owner's group, F&B, waiter, cashier, stores, finance, HR, revenue, front desk, group admin) has no accessibility problems", async ({
      page,
    }, testInfo) => {
      test.setTimeout(240_000)
      const domain = seedDemoGroup(
        `a11y-role-homes-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      // Each Home's lead figure (spec: stage-5-role-homes-polish.md).
      const homes: [string, RegExp][] = [
        ['adaeze', /^Rooms out of order/],
        ['femi', /^Open bills/],
        ['emeka', /^Your open tables/],
        ['halima', /^Bills to settle/],
        ['musa', /^Requisitions to issue/],
        ['kunle', /^Night audit (\d+ of \d+|Closed|Not closed)/],
        ['yetunde', /^Staff on duty/],
        ['sade', /^Bookings made today/],
        ['chiamaka', /^Arrivals to come/],
        // The last hotel chosen on this browser stays chosen: Setup health, or the GM's Home there.
        ['tolani', /^(Invites pending|Night audit)/],
      ]
      for (const [who, figure] of homes) {
        await page.context().clearCookies()
        await signIn(page, `${who}@${domain}`, 'Demo-pass-42!')
        await page.getByRole('heading', { name: /^Good/ }).waitFor()
        if (theme === 'dark') await switchToDarkMode(page)
        await page.getByRole('link', { name: figure }).first().waitFor()
        await expectAccessible(page)
      }
    })

    test('home, signed in, with the account menu open, has no accessibility problems', async ({
      page,
    }, testInfo) => {
      await signUpOwnerWithGroup(page, `a11y-${theme}-${testInfo.project.name}`)
      if (theme === 'dark') await switchToDarkMode(page)
      await expectAccessible(page)
      await page.getByRole('button', { name: /^Account:/ }).click()
      await expectAccessible(page)
    })

    test('guest messages: the templates with a send-test dialog, and the message log with a failed message and no matches have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-messages-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/guests/messages/templates')
      await page.getByRole('heading', { name: 'Message templates', level: 1 }).waitFor()
      await page.getByRole('heading', { name: 'Channels' }).waitFor()
      await expectAccessible(page)
      await page
        .getByRole('region', { name: 'Confirmation' })
        .getByRole('button', { name: 'Send me a test' })
        .click()
      await page.getByRole('dialog', { name: 'Send me a test: Confirmation' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.goto('/guests/messages?q=Ngozi')
      await page.getByText('Number not reachable').waitFor()
      await expectAccessible(page)
      await page.goto('/guests/messages?q=nobody-by-this-name')
      await page.getByText('No messages match these filters.').waitFor()
      await expectAccessible(page)
    })

    test('guest profiles: the list, possible duplicates, a profile, the blacklist dialog and the merge view have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-profiles-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/guests?q=Mensah')
      await page.getByRole('heading', { name: 'Guests', level: 1 }).waitFor()
      await page.getByRole('link', { name: /Mr Kwame Mensah/ }).waitFor()
      await expectAccessible(page)
      await page.goto('/guests?view=duplicates')
      await page.getByRole('link', { name: 'Compare Ms Ama Owusu and Ms Ama Owusu' }).click()
      await page.getByRole('heading', { name: 'Merge guests', level: 1 }).waitFor()
      await expectAccessible(page)
      // Opened without two profiles: the page still has its heading (D33).
      await page.goto('/guests/merge')
      await page.getByRole('heading', { name: 'Merge guests', level: 1 }).waitFor()
      await expectAccessible(page)
      await page.goto('/guests?q=Bankole&view=blacklisted')
      await page.getByRole('link', { name: /Mr Segun Bankole/ }).click()
      await page.getByRole('heading', { name: 'Mr Segun Bankole', level: 1 }).waitFor()
      await page.getByRole('heading', { name: 'Blacklist history' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Lift blacklist' }).click()
      await page.getByRole('dialog', { name: 'Lift the blacklist on Mr Segun Bankole?' }).waitFor()
      await expectAccessible(page)
    })

    test('travel agents: the list, an agent with its linked plans and bookings, and its edit sheet have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-agents-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/guests/agents')
      await page.getByRole('heading', { name: 'Travel agents', level: 1 }).waitFor()
      await page.getByRole('link', { name: /Skyline Travel & Tours/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('link', { name: /Skyline Travel & Tours/ }).click()
      await page.getByRole('heading', { name: 'Skyline Travel & Tours', level: 1 }).waitFor()
      await page.getByText('SKY-55790').waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Edit' }).click()
      await page.getByRole('dialog', { name: 'Edit Skyline Travel & Tours' }).waitFor()
      await expectAccessible(page)
    })

    test('guest inbox: the list, a chat with its quick replies, the assign dialog and the follow-up template state have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-inbox-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `chiamaka@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/inbox')
      await page.getByRole('heading', { name: 'Guest inbox', level: 1 }).waitFor()
      const chats = page.getByRole('region', { name: 'Chats' })
      await chats.getByRole('button', { name: /Ada Okafor/ }).waitFor()
      await expectAccessible(page)
      await chats.getByRole('button', { name: /Ada Okafor/ }).click()
      const chat = page.getByRole('region', { name: 'Chat with Ada Okafor' })
      await chat.getByRole('button', { name: 'Quick replies' }).click()
      await chat.getByRole('button', { name: /^Rooms and prices/ }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await chat.getByRole('button', { name: 'Assign' }).click()
      await page.getByRole('dialog', { name: 'Assign chat' }).getByRole('radio').first().waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      if (await chats.isHidden()) await chat.getByRole('button', { name: 'All chats' }).click()
      await chats.getByRole('button', { name: /Daniel Mensah/ }).click()
      await page.getByRole('button', { name: 'Send follow-up template' }).waitFor()
      await expectAccessible(page)
    })

    test('guest inbox: the quick replies sheet with the details list and its editor have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-details-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/inbox')
      const chats = page.getByRole('region', { name: 'Chats' })
      await chats.getByRole('button', { name: /Ada Okafor/ }).click()
      const chat = page.getByRole('region', { name: 'Chat with Ada Okafor' })
      await chat.getByRole('button', { name: 'Send details list' }).waitFor()
      await chat.getByRole('button', { name: 'Quick replies' }).click()
      await chat.getByRole('button', { name: 'Edit quick replies' }).click()
      const sheet = page.getByRole('dialog', { name: 'Quick replies' })
      await sheet.getByRole('heading', { name: 'Details list' }).waitFor()
      await expectAccessible(page)
      await sheet
        .getByRole('region', { name: 'Details list' })
        .getByRole('button', { name: 'Edit' })
        .click()
      await sheet.getByRole('textbox', { name: 'Details list' }).waitFor()
      await expectAccessible(page)
    })

    test('booking assistant: its settings with the sample chats and Recent answers, and the inbox with an assistant chat and a handed-over one have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-assistant-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/rates/assistant')
      await page.getByRole('heading', { name: 'Booking assistant', level: 1 }).waitFor()
      await page.getByRole('heading', { name: 'Recent answers' }).waitFor()
      await page.getByText('Chinedu Okeke').first().waitFor()
      await expectAccessible(page)
      await page.getByText('Details').first().click()
      await expectAccessible(page)
      await page.goto('/inbox')
      const chats = page.getByRole('region', { name: 'Chats' })
      await chats.getByRole('button', { name: /Chinedu Okeke/ }).click()
      await page.getByText('Assistant is answering').waitFor()
      await expectAccessible(page)
      const back = page.getByRole('button', { name: 'All chats' })
      if (await back.isVisible()) await back.click()
      await chats.getByRole('button', { name: /Kemi Bankole/ }).click()
      await page.getByRole('button', { name: 'Let the assistant answer' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Send a demo message' }).click()
      await page.getByLabel('What the guest writes').waitFor()
      await expectAccessible(page)
    })

    test('channels: the mapping, the full resync confirm, the disconnect dialog, the sync log and the calendar status line have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-channels-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/rates/channels')
      await page.getByRole('heading', { name: 'Channels', level: 1 }).waitFor()
      await page.getByRole('region', { name: 'Booking.com' }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Full resync' }).click()
      await page.getByRole('dialog', { name: 'Full resync?' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Disconnect' }).click()
      await page.getByRole('dialog', { name: 'Disconnect channels?' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.goto('/rates/channels?tab=log')
      await page.getByText(/^Sent on attempt 2\./).waitFor()
      await expectAccessible(page)
      await page.goto('/rates/calendar')
      await page.getByText(/^Channels up to date · /).waitFor()
      await expectAccessible(page)
    })

    test('OTA bookings: Incoming, the overbooked alert on Home and the reservation have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-ota-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.getByText('A channel sold a room you no longer have').waitFor()
      await expectAccessible(page)
      await page.goto('/rates/channels?tab=incoming')
      await page.locator('tbody').getByText('Overbooked', { exact: true }).first().waitFor()
      await expectAccessible(page)
      await page.goto('/rates/channels?tab=incoming&result=needs_look')
      await page.getByText('Nothing with this result.').waitFor()
      await expectAccessible(page)
      await page.goto('/rates/channels?tab=incoming&result=overbooked')
      await page
        .getByRole('link', { name: /^Open reservation / })
        .first()
        .click()
      await page.getByText(/sold a room you no longer have$/).waitFor()
      await expectAccessible(page)
    })
    test('ledger: journals with the open accrual, a new journal, the chart of accounts, the mapping and the months have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-ledger-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `kunle@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/finance/accounting')
      await page.getByRole('heading', { name: 'General ledger', level: 1 }).waitFor()
      await page
        .getByText(/security contract/)
        .first()
        .waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /New journal/ }).click()
      await page.getByRole('dialog', { name: 'New journal' }).getByLabel('Memo').waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.goto('/finance/accounting?tab=accounts')
      await page.getByText('Accumulated depreciation').waitFor()
      await expectAccessible(page)
      await page.goto('/finance/accounting?tab=mapping')
      await page
        .getByText(/^Every item posts to an account\.|not mapped/)
        .first()
        .waitFor()
      await expectAccessible(page)
      await page.goto('/finance/accounting?tab=months')
      await page.getByText('Locked', { exact: true }).first().waitFor()
      await expectAccessible(page)
    })
    test('analytics, for All hotels, one hotel and Year to date, has no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-analytics-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
        { analyticsHistory: true },
      )
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/analytics')
      await page.getByRole('heading', { name: 'Hotels', level: 2 }).waitFor()
      await page.getByText(/^From tonight, /).waitFor()
      await expectAccessible(page)
      await page.goto('/analytics?period=year_to_date&chart=revpar')
      await page.getByText(/^All hotels · \d{4} so far/).waitFor()
      await expectAccessible(page)
      await page
        .getByRole('button', { name: /^Show Kora Victoria Island/ })
        .filter({ visible: true })
        .click()
      await page.getByText(/^Kora Victoria Island · /).waitFor()
      await expectAccessible(page)
    })
    test('ask vento, with an answer and recent questions, has no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-ask-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.getByRole('region', { name: 'Ask Vento' }).waitFor()
      await expectAccessible(page)
      await page.goto('/ask?q=Who%20owes%20us%20money%3F')
      await page.getByRole('button', { name: 'Open Corporate accounts, owing' }).waitFor()
      await expectAccessible(page)
    })
    test('finance overview and its Accounting menu have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-finance-home-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/finance')
      await page.getByRole('link', { name: /^We owe ₦/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Accounting' }).click()
      await page.getByRole('menuitem', { name: 'Journals' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page
        .getByLabel('Hotel', { exact: true })
        .selectOption({ label: 'Kora Victoria Island' })
      await page.getByRole('link', { name: /^We owe ₦/ }).waitFor()
      await expectAccessible(page)
      // The P&L opened from Finance: the Finance tabs and "← Finance" above it, columns aligned.
      await page.getByRole('button', { name: 'Accounting' }).click()
      await page.getByRole('menuitem', { name: 'Profit and loss' }).click()
      await page.getByText('Kora Victoria Island only').first().waitFor()
      await expectAccessible(page)
      await page.goto('/finance/accounting')
      await page.getByRole('heading', { name: 'General ledger', level: 1 }).waitFor()
      await expectAccessible(page)
    })
    test('ledger posts: the Suspense banner, a night audit journal, the P&L and account detail have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-ledger-posts-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `kunle@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/finance/accounting?source=night_audit')
      await page.getByText(/in suspense · map/).waitFor()
      await page
        .getByRole('button', { name: /^JE-KHL-/ })
        .first()
        .click()
      await page
        .getByText(/^Created by night audit/)
        .first()
        .waitFor()
      await expectAccessible(page)
      await page.goto('/finance/accounting?tab=mapping&unmapped=true')
      await page.getByRole('button', { name: 'Show every item' }).waitFor()
      await expectAccessible(page)
      // Tunde on this browser: Kunle's session ends first (sign-in sends a signed-in person home).
      await page.context().clearCookies()
      await signIn(page, `tunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      await page.goto('/reports/profit_and_loss')
      await page.getByText('Kora Victoria Island only').first().waitFor()
      await expectAccessible(page)
    })
    test('suppliers, bills, a bill with its payment sheet, petty cash and What we owe have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-bills-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `kunle@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page
        .getByLabel('Hotel', { exact: true })
        .selectOption({ label: 'Kora Victoria Island' })
      await page.goto('/finance/bills')
      await page.getByRole('link', { name: /INV-2041/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /New bill/ }).click()
      await page.getByRole('dialog', { name: 'New bill' }).getByLabel('Bill date').waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('link', { name: /INV-2033/ }).click()
      await page.getByRole('button', { name: 'Record payment' }).click()
      await page
        .getByRole('dialog', { name: /^Record payment/ })
        .getByText(/^WHT ₦/)
        .waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.goto('/finance/bills')
      await page.getByRole('link', { name: /INV-2041/ }).click()
      await page.getByRole('heading', { name: 'Payments' }).waitFor()
      await expectAccessible(page)
      await page.goto('/finance/suppliers')
      await page.getByRole('button', { name: 'Mainland Diesel Supply Ltd', exact: true }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Bariga Fresh Fish Ltd', exact: true }).click()
      await page.getByRole('dialog', { name: 'Edit Bariga Fresh Fish Ltd' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.goto('/finance/petty-cash')
      await page.getByText('Printer paper for the front office').waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Count cash' }).click()
      await page.getByRole('dialog', { name: 'Count cash' }).getByLabel('Counted').waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.goto('/reports/payables')
      await page.getByText('Bariga Fresh Fish Ltd').first().waitFor()
      await expectAccessible(page)
    })
    test('the Bank tab, a reconciliation, Money out and the bank charge dialog have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-bank-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `kunle@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page
        .getByLabel('Hotel', { exact: true })
        .selectOption({ label: 'Kora Victoria Island' })
      await page.goto('/finance/bank')
      await page.getByRole('link', { name: /Zenith Bank ••••4471/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('link', { name: /Zenith Bank ••••4471/ }).click()
      await page.getByText('Statement closing balance').first().waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Type closing balance' }).click()
      await page.getByRole('dialog', { name: 'Type closing balance' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.goto('/cash/matching?segment=money_out')
      const pos = page.getByRole('listitem').filter({ hasText: 'POS WEB PURCHASE' })
      await pos.getByRole('button', { name: 'Bank charge' }).click()
      await page
        .getByRole('dialog', { name: /as a bank charge$/ })
        .getByLabel('Hotel')
        .waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.goto('/reports/bank_reconciliation')
      await page.getByText('Statement closing balance').first().waitFor()
      await expectAccessible(page)
    })
    test('the Tax tab, a return’s lines and the Tax return report have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-tax-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `kunle@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page
        .getByLabel('Hotel', { exact: true })
        .selectOption({ label: 'Kora Victoria Island' })
      await page.goto('/finance/tax')
      await page.getByRole('heading', { name: 'VAT', exact: true }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^Output VAT .*: open the lines$/ }).click()
      await page.getByRole('dialog').getByText(/·/).first().waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.goto('/reports/tax_return')
      await page.getByText('Output VAT').first().waitFor()
      await expectAccessible(page)
    })
    test('Stores, a store, the count sheet and a count waiting for approval have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-stores-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `musa@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/stores')
      await page.getByRole('link', { name: /Kitchen store/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('link', { name: /Kitchen store/ }).click()
      await page.getByText('Tilapia (whole)').first().waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Count', exact: true }).click()
      await page.getByLabel(/^Beef/).waitFor()
      await expectAccessible(page)
      await page.goto('/stores')
      await page.getByRole('link', { name: /Bar store/ }).click()
      await page
        .getByRole('link', { name: /counted by Musa Danladi/ })
        .first()
        .click()
      await page.getByText('Not counted').waitFor()
      await expectAccessible(page)
    })
    test('Purchase orders, an order, the receive screen and a bill against a receipt have no accessibility problems', async ({
      page,
      browser,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-orders-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      await signIn(page, `musa@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/stores/orders')
      await page.getByRole('link', { name: /PO-VI-0001/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('link', { name: /PO-VI-0001/ }).click()
      await page.getByText('GRN-VI-0001').waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Receive' }).click()
      await page.getByRole('heading', { name: 'Receive PO-VI-0001' }).waitFor()
      await expectAccessible(page)
      await page.goto('/stores/orders/new')
      await page.getByRole('heading', { name: 'New order' }).waitFor()
      await expectAccessible(page)
      const kunle = await (await browser.newContext()).newPage()
      await signIn(kunle, `kunle@${domain}`, 'Demo-pass-42!')
      await kunle.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(kunle)
      await kunle.goto('/finance/bills?sheet=receipt')
      const sheet = kunle.getByRole('dialog', { name: 'New bill against a receipt' })
      await sheet.waitFor()
      const hotel = sheet.getByLabel('Hotel', { exact: true })
      if (await hotel.isVisible()) await hotel.selectOption({ label: 'Kora Victoria Island' })
      await sheet.getByLabel('Goods received note').selectOption({ index: 1 })
      await sheet.getByText('What the invoice says').waitFor()
      await expectAccessible(kunle)
      await kunle.context().close()
    })
    test('Requisitions, a requisition, Transfers, a transfer and New transfer have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-requisitions-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `musa@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/stores/requisitions')
      await page.getByRole('link', { name: /RQ-VI-0001/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('link', { name: /RQ-VI-0001/ }).click()
      await page.getByText('Approved by Femi Adeyemi').waitFor()
      await expectAccessible(page)
      await page.goto('/stores/transfers')
      await page.getByRole('link', { name: /TR-VI-0001/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('link', { name: /TR-VI-0001/ }).click()
      await page.getByText('Two cans crushed in the bus', { exact: false }).waitFor()
      await expectAccessible(page)
      await page.goto('/stores/transfers/new')
      await page.getByRole('heading', { name: 'New transfer' }).waitFor()
      await expectAccessible(page)
    })
    test('Employees, an employee, Add employee and Settings › Payroll have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-employees-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/employees')
      await page.getByRole('link', { name: /Peter Eko/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('link', { name: /Peter Eko/ }).click()
      await page.getByRole('heading', { name: 'Peter Eko', level: 1 }).waitFor()
      await expectAccessible(page)
      await page.goto('/employees/new')
      await page.getByRole('heading', { name: 'Add employee', level: 1 }).waitFor()
      await expectAccessible(page)
      await page.goto('/settings/payroll')
      await page.getByRole('heading', { name: 'PAYE bands' }).waitFor()
      await expectAccessible(page)
    })
    test('Roster, Shift times, Attendance, Correct and the clock-in screen have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-rosters-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      // Yetunde (HR): rosters, attendance and corrections at every hotel.
      await signIn(page, `yetunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/roster')
      await page
        .getByLabel('Hotel', { exact: true })
        .selectOption({ label: 'Kora Victoria Island' })
      await page.getByRole('heading', { name: 'Roster · Rooms', level: 1 }).waitFor()
      await page
        .getByRole('combobox', { name: /^Grace Akpan, / })
        .first()
        .waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Shift times' }).click()
      await page.getByRole('dialog', { name: 'Shift times' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.goto(`/attendance?date=${lagosDay(-1)}`)
      await page.getByRole('heading', { name: 'Attendance', level: 1 }).waitFor()
      const correct = page.getByRole('button', { name: /^Correct / }).first()
      await correct.waitFor()
      await expectAccessible(page)
      await correct.click()
      await page.getByRole('dialog', { name: /^Correct / }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      // The clock-in screen on this browser, registered as a Victoria Island device by the owner
      // (registering devices is setup, not HR).
      await page.context().clearCookies()
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      await page.goto('/settings/devices')
      await page.getByRole('button', { name: 'Register this device' }).click()
      const register = page.getByRole('dialog', { name: 'Register this device' })
      const hotel = register.getByLabel('Hotel')
      if (await hotel.isVisible()) await hotel.selectOption({ label: 'Kora Victoria Island' })
      await register.getByLabel('Name', { exact: true }).fill('HR-VI-09')
      await Promise.all([
        page.waitForResponse((r) => r.url().includes('/rpc/devices/register') && r.ok()),
        register.getByRole('button', { name: 'Register' }).click(),
      ])
      await page.goto('/clock')
      await page.getByRole('button', { name: /^Grace Akpan/ }).waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: /^Grace Akpan/ }).click()
      await page.getByText('Your clock-in PIN').waitFor()
      await expectAccessible(page)
    })

    test('Leave, Enter leave and Leave entitlements have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(`a11y-leave-${theme}-${testInfo.project.name}`, 'Demo-pass-42!')
      // Yetunde (HR): enters and approves leave at every hotel.
      await signIn(page, `yetunde@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/leave')
      await page
        .getByLabel('Hotel', { exact: true })
        .selectOption({ label: 'Kora Victoria Island' })
      await page.getByRole('heading', { name: 'Leave', level: 1 }).waitFor()
      await page.getByText('Chiamaka Eze').first().waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Enter leave' }).click()
      await page.getByRole('dialog', { name: 'Enter leave' }).waitFor()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Entitlements' }).click()
      await page.getByRole('dialog', { name: 'Leave entitlements' }).waitFor()
      await expectAccessible(page)
    })

    test('Payroll, a run and a payslip have no accessibility problems', async ({
      page,
    }, testInfo) => {
      test.setTimeout(150_000)
      const domain = seedDemoGroup(
        `a11y-payroll-${theme}-${testInfo.project.name}`,
        'Demo-pass-42!',
      )
      // The owner: her own run is approved when she sends it, so its payslips open.
      await signIn(page, `adaeze@${domain}`, 'Demo-pass-42!')
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      if (theme === 'dark') await switchToDarkMode(page)
      await page.goto('/employees/payroll')
      await page
        .getByLabel('Hotel', { exact: true })
        .selectOption({ label: 'Kora Victoria Island' })
      await page.getByText('Kora Hospitality Ltd', { exact: true }).waitFor()
      const prepare = page.getByRole('button', { name: /^Prepare / })
      await prepare.waitFor()
      await expectAccessible(page)
      const words = ((await prepare.textContent()) ?? '').trim()
      await prepare.click()
      // D34: the demo's attendance covers fewer days than the roster, so the run asks for a reason
      // (early in a month it may cover enough, and nothing is asked).
      const warned = page.getByRole('dialog', { name: 'Attendance looks incomplete' })
      const totals = page.getByRole('heading', { name: /^Totals · \d+ staff$/ })
      await totals.or(warned).waitFor()
      if (await warned.isVisible()) {
        await expectAccessible(page)
        await warned
          .getByLabel('Why share service charge on these days?')
          .fill('Clock-ins only started at go-live')
        await warned.getByRole('button', { name: words }).click()
      }
      await totals.waitFor()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Send for approval' }).click()
      await page.getByText('Approved by you (owner)', { exact: false }).waitFor()
      await page.getByRole('link', { name: /Peter Eko/ }).click()
      await page.getByRole('heading', { name: 'Payslip · Peter Eko', level: 1 }).waitFor()
      await expectAccessible(page)
    })
  })
}
