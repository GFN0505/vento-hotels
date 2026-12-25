// The room attendant's shift (docs/journeys/room-attendant-shift.md, "Becomes tests"), on the demo
// seed: Blessing Udo on a housekeeping phone registered for this run, with Grace (inspections),
// Tunde (GM), Chiamaka (front desk) and Sani (maintenance) on their own browsers. One serial run on
// the desktop project, Blessing's context a phone; each step's screen is covered on both sizes by its
// feature spec. The seed's rooms follow the real date, so the order is checked by its rules (502 on
// top, then by kind), not by the walkthrough's table; the rule cases the day may not have are proven
// in apps/api/src/housekeeping/my-rooms.test.ts.

import {
  type Browser,
  type BrowserContext,
  devices,
  expect,
  type Page,
  request,
  test,
} from '@playwright/test'
import type {
  AuditEventView,
  FolioPage,
  FrontDeskList,
  NotificationView,
  OpenDiscrepancies,
} from '@vento/shared'
import { seedDemoGroup, signIn } from '../support'
import { readOutbox, savedForOffline } from '../sync-queue-support'

const PASSWORD = 'Demo-pass-42!'
const PHONE = 'HK-VI-09'
const BLESSING_PIN = '3807'

type Rpc = <T>(path: string, input: unknown) => Promise<T>

// The API as the signed-in person sees it (same cookies as the page).
const rpcAs =
  (page: Page): Rpc =>
  async <T>(path: string, input: unknown) => {
    const response = await page.request.post(`/rpc/${path}`, { data: { json: input } })
    const body = (await response.json()) as { json: T & { message?: string } }
    if (!response.ok()) throw new Error(`${path}: ${response.status()} ${body.json?.message}`)
    return body.json
  }

async function signedIn(browser: Browser, who: string, domain: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  return page
}

async function digits(page: Page, pin: string) {
  for (const digit of pin) {
    await page.getByRole('main').getByRole('button', { name: digit, exact: true }).click()
  }
}

const myList = (page: Page) => page.getByRole('list', { name: 'Rooms to clean, in order' })
const row = (page: Page, number: string) =>
  myList(page)
    .getByRole('listitem')
    .filter({ hasText: new RegExp(`^Room ${number}`) })
// "504" from a row, whose text starts "Room 504".
const numberOf = (text: string) => text.match(/^Room ([\dA-Z-]+?)(?=[A-Z][a-z]|\s|$)/)?.[1] ?? ''
const tile = (page: Page, number: string) =>
  page.getByRole('button', { name: new RegExp(`^Room ${number}, `) })

async function myRooms(page: Page) {
  await page.goto('/my-rooms')
  await expect(page.getByRole('heading', { name: /^My rooms · \d+$/ })).toBeVisible()
}

async function openRoom(page: Page, number: string) {
  await myRooms(page)
  await row(page, number)
    .getByRole('button', { name: new RegExp(`^Room ${number}`) })
    .click()
  await expect(page.getByRole('heading', { name: `Room ${number}` })).toBeVisible()
}

// Where a row sits by the order's rules: rooms to turn, guests still in, stayovers, already clean.
function rank(text: string): number {
  if (/Due out · guest still in/.test(text)) return 1
  if (/Stayover/.test(text)) return 2
  if (/clean already/.test(text)) return 3
  return 0
}

test.describe
  .serial("room attendant's shift: Blessing on floors 4 and 5", () => {
    test.describe.configure({ timeout: 150_000 })
    let domain = ''
    let phone: BrowserContext
    let blessing: Page
    let tunde: Page
    let grace: Page
    let desk: Page
    let owner: Rpc
    let propertyId = ''
    // A second vacant room she turns, which Grace sends back.
    let other = ''
    // One of her rooms with a guest in it (in house or due out), for the minibar.
    let guestRoom = ''
    // The room she turns offline in step 11.
    let later = ''

    // Rooms with a guest checked in, as the front office has them (in house, due out or arrived today).
    async function occupiedRooms(): Promise<string[]> {
      const rooms: string[] = []
      for (const tab of ['arrivals', 'departures', 'in_house'] as const) {
        const list = await rpcAs(desk)<FrontDeskList>('frontDesk/list', { propertyId, tab })
        for (const r of list.items)
          if (r.status === 'checked_in' && r.room) rooms.push(r.room.number)
      }
      return rooms
    }

    test.beforeAll(async ({ browser }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'One run of the shift; Blessing is on a phone.',
      )
      test.setTimeout(150_000)
      domain = seedDemoGroup('attendant', PASSWORD)
      tunde = await signedIn(browser, 'tunde', domain)
      grace = await signedIn(browser, 'grace', domain)
      desk = await signedIn(browser, 'chiamaka', domain)
      owner = rpcAs(await signedIn(browser, 'adaeze', domain))
      const hotels = await rpcAs(tunde)<{ items: { id: string; name: string }[] }>(
        'properties/list',
        {},
      )
      propertyId = hotels.items.find((h) => h.name === 'Kora Victoria Island')?.id ?? ''
      // The housekeeping phone. Its clock is Playwright's, so the 5-minute idle can be skipped.
      phone = await browser.newContext({ ...devices['Pixel 7'] })
      await phone.clock.install()
      blessing = await phone.newPage()
    })

    test('1 · PIN sign-in on a registered housekeeping phone, audited with the device', async () => {
      // Adaeze (owner) registers the phone for Kora Victoria Island and locks it.
      await signIn(blessing, `adaeze@${domain}`, PASSWORD)
      await blessing.getByRole('heading', { name: /^Good/ }).waitFor()
      await blessing
        .getByLabel('Hotel', { exact: true })
        .selectOption({ label: 'Kora Victoria Island' })
      await blessing.goto('/settings/devices')
      await blessing.getByRole('button', { name: 'Register this device' }).click()
      const register = blessing.getByRole('dialog', { name: 'Register this device' })
      await register.getByLabel('Name', { exact: true }).fill(PHONE)
      await register.getByLabel("What it's for").selectOption({ label: 'Housekeeping phone' })
      await register.getByRole('button', { name: 'Register' }).click()
      await blessing
        .getByRole('dialog', { name: `${PHONE} is registered` })
        .getByRole('button', { name: 'Lock this device' })
        .click()
      await expect(blessing).toHaveURL(/\/lock$/)
      await expect(blessing.getByText(`Kora Victoria Island · ${PHONE}`)).toBeVisible()

      // Blessing: a wrong PIN first, then hers.
      await blessing.getByRole('button', { name: /Blessing U\./ }).click()
      await digits(blessing, '1111')
      await expect(blessing.getByRole('alert')).toHaveText('Wrong PIN. 4 tries left.')
      await digits(blessing, BLESSING_PIN)
      await expect(blessing.getByRole('heading', { name: /^Good/ })).toBeVisible()

      const events = await owner<{ items: AuditEventView[] }>('audit/list', {
        entityType: 'member',
        pageSize: 100,
      })
      const signedInWithPin = events.items.filter(
        (e) => e.action === 'member.signed_in_with_pin' && e.actorName === 'Blessing Udo',
      )
      expect(signedInWithPin.map((e) => [e.propertyId, e.after])).toEqual([
        [propertyId, { device: PHONE }],
      ])
    })

    test('2 · her rooms in order: 502 first, rooms to turn, guests still in, then stayovers', async () => {
      await myRooms(blessing)
      const texts = await myList(blessing).getByRole('listitem').allTextContents()
      expect(texts).toHaveLength(8)
      const occupied = await occupiedRooms()
      guestRoom = texts.map(numberOf).find((n) => occupied.includes(n)) ?? ''
      expect(guestRoom, 'one of her rooms has a guest in').not.toBe('')
      // 502: vacant and dirty, Mr Mensah arriving today.
      expect(texts[0]).toMatch(/^Room 502\s*Rush.*Vacant · arrival today · Executive King/)
      // Vacated rooms before guests still in, before stayovers, before rooms already clean.
      const ranks = texts.map(rank)
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
      // A VIP stayover heads the stayovers when the day has one.
      const stayovers = texts.filter((t) => rank(t) === 2)
      if (stayovers.length) expect(stayovers[0]).toContain('Stayover · VIP')
      other =
        texts
          .slice(1)
          .map(numberOf)
          .find((n, i) => {
            const text = texts[i + 1] ?? ''
            return n && rank(text) === 0 && !/out of order/.test(text)
          }) ?? numberOf(texts.find((t) => rank(t) === 3) ?? '')
      expect(other).not.toBe('')
    })

    test('3 · Start → Done turns 502 clean, waiting for inspection; the board says so', async () => {
      await row(blessing, '502').getByRole('button', { name: 'Start 502' }).click()
      await expect(row(blessing, '502')).toContainText(/Cleaning · \d+ min/)
      await row(blessing, '502').getByRole('button', { name: 'Done 502' }).click()
      await expect(blessing.getByText('502 clean · waiting for inspection')).toBeVisible()
      await expect(blessing.getByText(/^1 of 8 done/)).toBeVisible()

      await grace.goto('/housekeeping')
      await expect(tile(grace, '502')).toHaveAccessibleName(
        /^Room 502, Clean,.*Done · Blessing U\.$/,
      )
    })

    test('5 · minibar in her guest’s room posts to its Folio A with tax lines on the business date', async () => {
      await openRoom(blessing, guestRoom)
      const card = blessing.getByRole('region', { name: 'Minibar used' })
      await card.getByRole('button', { name: 'One more Coca-Cola' }).click()
      await card.getByRole('button', { name: 'One more Coca-Cola' }).click()
      await card.getByRole('button', { name: 'One more Cashew nuts' }).click()
      await card.getByRole('button', { name: `Post ₦10,000.00 to room ${guestRoom}` }).click()
      await expect(blessing.getByText(`Posted ₦10,000.00 to room ${guestRoom}`)).toBeVisible()

      const deskRpc = rpcAs(desk)
      let stayId: string | undefined
      for (const tab of ['departures', 'in_house', 'arrivals'] as const) {
        const list = await deskRpc<FrontDeskList>('frontDesk/list', { propertyId, tab })
        stayId ??= list.items.find(
          (r) => r.status === 'checked_in' && r.room?.number === guestRoom,
        )?.stayId
      }
      const folio = await deskRpc<FolioPage>('folios/get', { stayId, letter: 'A' })
      const businessDate = folio.hotel.businessDate
      const lines = folio.postings.items.filter(
        (p) => p.kind === 'charge' && p.chargeCode === 'minibar' && p.byName === 'Blessing Udo',
      )
      expect(lines.map((p) => [p.description, p.gross, p.department, p.businessDate])).toEqual(
        expect.arrayContaining([
          ['Minibar · Coca-Cola × 2', '5000.00', 'beverage', businessDate],
          ['Minibar · Cashew nuts × 1', '5000.00', 'beverage', businessDate],
        ]),
      )
      for (const line of lines) expect(line.taxLines.length).toBeGreaterThan(0)
    })

    // Stage 5: minibar stock comes out of the housekeeping store.
    test.fixme('5 · the minibar posting deducts stock from the housekeeping store', () => {})

    test('6 · a fault in 503 is an open work order on the maintenance board and the desk sees it', async ({
      browser,
    }) => {
      await openRoom(blessing, '503')
      await blessing.getByRole('button', { name: 'Report a fault' }).click()
      const sheet = blessing.getByRole('dialog', { name: 'Report a fault' })
      await sheet.getByText('AC', { exact: true }).click()
      await sheet.getByRole('button', { name: 'Not cooling' }).click()
      await sheet.getByRole('button', { name: 'Send' }).click()
      await expect(
        blessing.getByText(/^Work order WO-\d{4} · Room 503 · Not cooling$/),
      ).toBeVisible()
      const number =
        (await blessing.getByText(/^Work order WO-\d{4} · Room 503/).textContent())?.match(
          /WO-\d{4}/,
        )?.[0] ?? ''

      // Sani: open on the work orders board.
      const sani = await signedIn(browser, 'sani', domain)
      await sani.goto('/maintenance')
      await expect(sani.getByRole('region', { name: 'Open' })).toContainText('503 · Not cooling')
      await sani.context().close()

      // Chiamaka: the wrench on 503, and the room's card names the work order.
      await desk.goto('/housekeeping')
      await expect(tile(desk, '503')).toHaveAccessibleName(
        new RegExp(`Fault: ${number} Not cooling$`),
      )
      await tile(desk, '503').click()
      await expect(desk.getByRole('dialog', { name: 'Room 503' })).toContainText(
        `${number} · Not cooling`,
      )
      await desk.keyboard.press('Escape')
    })

    test('7 · 406 found used on the room check: a skipper on Leakage and in the GM’s bell', async () => {
      const gm = rpcAs(tunde)
      // The seed's own 406 is resolved first, and a check time at midnight makes one due now.
      const seeded = await gm<OpenDiscrepancies>('roomChecks/discrepancies', { propertyId })
      for (const item of seeded.items) {
        await gm('roomChecks/resolve', { id: item.id, reason: 'Seen in the morning briefing' })
      }
      await gm('roomChecks/setTimes', { propertyId, times: ['00:00'] })
      // Floor 4 as the front office has it: guests in, the rest vacant.
      const occupied = (await occupiedRooms()).filter((n) => n.startsWith('4'))
      expect(occupied).not.toContain('406')

      await myRooms(blessing)
      await blessing.getByRole('link', { name: /^Room check due · floor 4/ }).click()
      await expect(
        blessing.getByRole('heading', { name: /^Room check · floor 4 · \d\d:\d\d$/ }),
      ).toBeVisible()
      const rooms = blessing.getByRole('list', { name: 'Rooms on floor 4' }).getByRole('group')
      await expect(rooms.first()).toBeVisible()
      const count = await rooms.count()
      for (let i = 0; i < count; i++) {
        const room = rooms.nth(i)
        const number = ((await room.locator('legend').textContent()) ?? '').replace('Room ', '')
        const used = number === '406' || occupied.includes(number)
        await room.getByText(used ? 'Occupied' : 'Vacant', { exact: true }).click()
      }
      await blessing.getByRole('button', { name: 'Submit room check', exact: true }).click()
      await expect(
        blessing.getByText(new RegExp(`^Room check sent · ${count} rooms · \\d+ differences?$`)),
      ).toBeVisible()
      // Only 406 differs from the front office.
      const differences = await gm<OpenDiscrepancies>('roomChecks/discrepancies', { propertyId })
      expect(differences.items.map((d) => [d.roomNumber, d.kind])).toEqual([['406', 'skipper']])
      await expect(
        blessing.getByText(`Room check sent · ${count} rooms · 1 difference`),
      ).toBeVisible()
      await expect(blessing.getByText(/skipper|sleeper/i)).toHaveCount(0)

      // Tunde: on Leakage and in his bell.
      await tunde.goto('/leakage')
      const open = tunde.getByRole('region', { name: 'Open room discrepancies · 1' })
      await expect(open).toContainText(
        /Room 406 · shown vacant, found used at \d\d:\d\d \(attendant: Blessing Udo\)/,
      )
      const bell = await gm<{ items: NotificationView[] }>('notifications/list', { propertyId })
      expect(bell.items.map((n) => n.subject)).toContainEqual(
        expect.objectContaining({
          kind: 'room_discrepancy_found',
          roomNumber: '406',
          discrepancy: 'skipper',
          checkedByName: 'Blessing Udo',
        }),
      )

      // Not Blessing's to resolve, and never without a reason.
      const [found] = (await gm<OpenDiscrepancies>('roomChecks/discrepancies', { propertyId }))
        .items
      const own = await blessing.request.post('/rpc/roomChecks/resolve', {
        data: { json: { id: found?.id, reason: 'I checked it again' } },
      })
      expect(own.ok()).toBe(false)
      await open.getByRole('button', { name: 'Resolve' }).click()
      const sheet = tunde.getByRole('dialog', { name: 'Resolve room discrepancy · 406' })
      await sheet.getByRole('button', { name: 'Resolve' }).click()
      await expect(sheet.getByText('Say why, in a few words')).toBeVisible()
      await sheet.getByLabel('What happened?').fill("Guest's friend stayed; one night charged")
      await sheet.getByRole('button', { name: 'Resolve' }).click()
      await expect(tunde.getByText('Room 406 resolved')).toBeVisible()
    })

    test('9 · Grace sends a room back with notes and passes 502; the desk sees 502 ready', async () => {
      await myRooms(blessing)
      const start = row(blessing, other).getByRole('button', { name: `Start ${other}` })
      await start.click()
      await row(blessing, other)
        .getByRole('button', { name: `Done ${other}` })
        .click()
      await expect(blessing.getByText(`${other} clean · waiting for inspection`)).toBeVisible()

      await grace.goto('/inspections')
      const waiting = grace.getByRole('region', { name: 'To inspect' }).getByRole('listitem')
      await expect(waiting.filter({ hasText: new RegExp(`Room ${other}(?!\\d)`) })).toContainText(
        'Cleaned by Blessing U.',
      )
      // By name: 303 (Rush too) is on the list, marked clean by Grace herself in the demo.
      const room502 = waiting.filter({ hasText: /^Room 502/ })
      await expect(room502).toContainText(/502\s*Rush.*Cleaned by Blessing U\./)
      await room502.getByRole('button').click()
      await grace.getByRole('button', { name: 'Pass · 502 inspected' }).click()
      await expect(grace.getByText('502 inspected', { exact: true })).toBeVisible()
      await expect(grace.getByRole('heading', { name: `Inspect ${other}` })).toBeVisible()
      await grace
        .getByRole('group', { name: 'Bathroom: clean and restock' })
        .getByText('Fail')
        .click()
      await grace.getByLabel(/Note for Blessing/).fill('Hair in shower drain. Bath mat missing.')
      await grace.getByRole('button', { name: 'Send back to Blessing · 1 item' }).click()
      await expect(grace.getByText(`${other} sent back to Blessing`)).toBeVisible()

      // The board: 502 inspected, the other dirty and sent back.
      await grace.goto('/housekeeping')
      await expect(tile(grace, '502')).toHaveAccessibleName(
        /^Room 502, Inspected,.*Inspected · Blessing U\.$/,
      )
      await expect(tile(grace, other)).toHaveAccessibleName(
        new RegExp(`^Room ${other}, Dirty,.*Sent back · Blessing U\\.$`),
      )

      // Blessing: back on her list, on top, with what was wrong.
      await myRooms(blessing)
      await expect(myList(blessing).getByRole('listitem').first()).toContainText(
        new RegExp(`${other}.*Sent back.*Bathroom: clean and restock · Hair in shower drain`),
      )

      // Chiamaka: Mr Mensah's arrival shows 502 inspected.
      const arrivals = await rpcAs(desk)<FrontDeskList>('frontDesk/list', {
        propertyId,
        tab: 'arrivals',
        search: 'Mensah',
      })
      expect(arrivals.items.find((r) => r.guestName === 'Daniel Mensah')).toMatchObject({
        room: { number: '502', status: 'inspected' },
        readiness: 'inspected',
      })
      await desk.goto('/front-desk')
      await expect(
        desk.getByRole('row').filter({ hasText: 'Daniel Mensah' }).filter({ hasText: 'Inspected' }),
      ).toBeVisible()
    })

    test('11 · offline: Done and a minibar posting wait on the phone and sync when it is back', async () => {
      await myRooms(blessing)
      await savedForOffline(blessing)
      later = numberOf(
        (await myList(blessing)
          .getByRole('listitem')
          .filter({ hasText: 'clean already' })
          .first()
          .textContent()) ?? '',
      )
      await phone.setOffline(true)
      await expect(blessing.getByText("You're offline.")).toBeVisible()
      await row(blessing, later)
        .getByRole('button', { name: `Start ${later}` })
        .click()
      await row(blessing, later)
        .getByRole('button', { name: `Done ${later}` })
        .click()
      await expect(blessing.getByText(/\d+ saved on this device/)).toBeVisible()

      await row(blessing, guestRoom)
        .getByRole('button', { name: new RegExp(`^Room ${guestRoom}`) })
        .click()
      const card = blessing.getByRole('region', { name: 'Minibar used' })
      await card.getByRole('button', { name: 'One more Coca-Cola' }).click()
      await card.getByRole('button', { name: `Post ₦2,500.00 to room ${guestRoom}` }).click()
      await expect(
        blessing.getByText("Saved on this device · sends when you're back online"),
      ).toBeVisible()
      expect((await readOutbox(blessing)).map((c) => c.kind)).toEqual(
        expect.arrayContaining(['housekeeping.progress', 'minibar.post']),
      )

      await phone.setOffline(false)
      await expect(blessing.getByText(`Posted ₦2,500.00 to room ${guestRoom}`)).toBeVisible()
      await expect
        .poll(async () => (await readOutbox(blessing)).length, { timeout: 30_000 })
        .toBe(0)
      await grace.goto('/housekeeping')
      await expect(tile(grace, later)).toHaveAccessibleName(
        new RegExp(`^Room ${later}, Clean,.*Done · Blessing U\\.$`),
      )
    })

    test('12 · idle for 5 minutes: the lock screen, and her waiting change kept to the next PIN', async () => {
      // A Start saved with no connection, then the phone is left alone.
      await myRooms(blessing)
      await savedForOffline(blessing)
      const next = numberOf(
        (await myList(blessing)
          .getByRole('listitem')
          .filter({ hasText: 'clean already', hasNotText: new RegExp(`^Room ${later}(?!\\d)`) })
          .first()
          .textContent()) ?? '',
      )
      await phone.setOffline(true)
      await expect(blessing.getByText("You're offline.")).toBeVisible()
      await row(blessing, next)
        .getByRole('button', { name: `Start ${next}` })
        .click()
      await expect(row(blessing, next)).toContainText('Saved on this device')
      // Her session as the phone holds it, checked from outside the browser.
      const cookie = (await phone.cookies()).map((c) => `${c.name}=${c.value}`).join('; ')
      // Its own headers replace the config's, so it sends the app's Origin itself (http/same-origin.ts).
      const origin = new URL(blessing.url()).origin
      const api = await request.newContext({
        baseURL: origin,
        extraHTTPHeaders: { cookie, origin },
      })
      const current = () =>
        api.post('/rpc/organization/current', { data: { json: {} } }).then((r) => r.status())
      expect(await current()).toBe(200)
      await blessing.clock.fastForward('05:01')
      await expect(blessing).toHaveURL(/\/lock\?signedOut=Blessing/)
      // Signed out, and the Start still on the phone.
      expect((await readOutbox(blessing)).map((c) => c.kind)).toContain('housekeeping.progress')
      await phone.setOffline(false)
      const again = blessing.getByRole('button', { name: 'Try again' })
      if (await again.isVisible()) await again.click()
      await expect(
        blessing.getByText('Blessing was signed out. Tap your name to sign in.'),
      ).toBeVisible()
      // The sign-out that couldn't be sent offline is sent now: her old session is gone.
      await expect.poll(current).toBe(401)
      await api.dispose()

      await blessing.getByRole('button', { name: /Blessing U\./ }).click()
      await digits(blessing, BLESSING_PIN)
      await expect(blessing.getByRole('heading', { name: /^Good/ })).toBeVisible()
      await myRooms(blessing)
      await expect(row(blessing, next)).toContainText(/Cleaning · \d+ min/)
      await expect(row(blessing, next)).not.toContainText('Saved on this device')
    })
  })
