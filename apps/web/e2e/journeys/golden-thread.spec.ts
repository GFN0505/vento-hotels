// The golden thread (docs/journeys/00-golden-thread.md, "Becomes tests"): Mr Daniel Mensah's own
// Acme stay on the demo seed (VI-…-0482, Executive King 502, D → D+3, where D is the seed's business
// date and stands for 25 Nov), followed hop by hop. A hop whose stage hasn't landed is fixme. Business
// dates move with the night audit itself, never by editing the database. Desktop only: every screen
// here is covered on a phone by its feature spec, and the thread has a 5-minute budget in CI.

import { type Browser, expect, type Page, test } from '@playwright/test'
import {
  type AccountDetail,
  addDays,
  type FolioPage,
  type InvoiceRow,
  type JournalDetail,
  type JournalRow,
  type LedgerOverview,
  type NightAuditState,
  newId,
  type PayrollRunDetail,
  type PurchaseOrderDetail,
  type PurchaseOrderList,
  type ReservationDetail,
  type TapeChart,
  type WorkOrderBoard,
  type WorkOrderDetail,
} from '@vento/shared'
import { seedDemoGroup, signIn } from '../support'

const PASSWORD = 'Demo-pass-42!'
const ID_CARD = new URL('../fixtures/id-card.png', import.meta.url).pathname

type Rpc = <T>(path: string, input: unknown) => Promise<T>

// The API as the signed-in person sees it (same cookies as the page), for the figures behind a hop.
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
  // The registration card's print dialog stays out of the browser tests (it's tested on the API).
  await page.addInitScript(() => {
    localStorage.setItem('vento.printCard', 'off')
    window.print = () => undefined
  })
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  return page
}

// Room charges ("room" postings) on one folio, as dated by the night audit.
const roomCharges = (folio: FolioPage) =>
  folio.postings.items.filter((p) => p.kind === 'charge' && p.department === 'rooms')

// The audit's Extend 1 night, quoted first as the dialog does. False when the server refuses it.
async function extended(rpc: Rpc, fields: Record<string, unknown>): Promise<boolean> {
  try {
    const quote = await rpc<{ changeHash: string; breaks: unknown[] }>(
      'reservations/quoteChange',
      fields,
    )
    await rpc('nightAudit/extend', {
      ...fields,
      idempotencyKey: newId(),
      changeHash: quote.changeHash,
      ...(quote.breaks.length ? { restrictionReason: 'Guest stayed on' } : {}),
    })
    return true
  } catch {
    return false
  }
}

// The seed's restaurant and bar orders still open tonight (Calabash's tables at the pass, the Pool
// bar's tabs; Stage 3 brick 8) hold the audit. They aren't Mr Mensah's, so the GM clears them as a
// manager would at closing: every line voided with a reason (pos.void_after_send is his own).
async function clearOpenBills(gm: Rpc, propertyId: string) {
  type Line = { id: string; status: 'new' | 'sent'; lineTotal: string }
  type Check = { id: string; lines: Line[] }
  const menu = await gm<{ outlets: { id: string }[] }>('pos/menu', { propertyId })
  for (const outlet of menu.outlets) {
    const floor = await gm<{ checks: Check[] }>('pos/floor', { propertyId, outletId: outlet.id })
    for (const check of floor.checks) {
      for (const line of check.lines.filter((l) => Number(l.lineTotal) > 0)) {
        const command = {
          propertyId,
          idempotencyKey: newId(),
          occurredAt: new Date().toISOString(),
          checkId: check.id,
          lineId: line.id,
          reason: 'other',
          note: 'Demo order closed for the audit',
        }
        await gm(line.status === 'sent' ? 'pos/check/voidSent' : 'pos/check/voidUnsent', command)
      }
    }
  }
}

// Everything that would stop tonight's audit at the hotel, cleared the way the auditor does from the
// checks: arrivals that didn't come marked no-show, departures still in a room extended one night.
// The checks' own screens are proven in night-audit.spec.ts; here they only make room for the run.
async function clearTonight(rpc: Rpc, propertyId: string, gm: Rpc) {
  // The seed's open room discrepancy (Stage 2 brick 8) holds the audit: the GM resolves it.
  const open = await gm<{ items: { id: string }[] }>('roomChecks/discrepancies', { propertyId })
  for (const item of open.items) {
    await gm('roomChecks/resolve', {
      id: item.id,
      reason: "Guest's friend stayed; one night charged",
    })
  }
  await clearOpenBills(gm, propertyId)
  const state = await rpc<NightAuditState>('nightAudit/state', { propertyId })
  const D = state.hotel.businessDate
  if (state.arrivals.length) {
    await rpc('nightAudit/markNoShows', {
      idempotencyKey: newId(),
      propertyId,
      reservations: state.arrivals.map((a) => ({
        reservationId: a.reservationId,
        version: a.version,
        ...(a.group ? { stayId: a.stayId } : {}),
      })),
    })
  }
  for (const departure of state.departures) {
    const detail = await rpc<ReservationDetail>('reservations/get', {
      id: departure.reservationId,
    })
    const stay = detail.stays.find((s) => s.id === departure.stayId)
    if (!stay) continue
    const fields = {
      reservationId: detail.id,
      stayId: stay.id,
      version: stay.version,
      arrival: stay.arrival,
      departure: addDays(D, 1),
      roomTypeId: stay.roomTypeId,
      adults: stay.adults,
      children: stay.children,
      discount: { mode: 'keep' },
    }
    if (await extended(rpc, fields)) continue
    // Their room is booked from tomorrow: they move to a free room of the same type, as the audit
    // asks ("Move the stay to a free room first").
    // The room list is the GM's (rooms setup); the move itself is Chiamaka's.
    const rooms = await gm<{ items: { id: string }[] }>('rooms/list', {
      propertyId,
      roomTypeId: stay.roomTypeId,
    })
    let moved = false
    for (const room of rooms.items) {
      if (room.id === stay.room?.id) continue
      moved = await extended(rpc, { ...fields, roomId: room.id })
      if (moved) break
    }
    expect(moved, `${departure.reservationNumber} could stay on one more night`).toBe(true)
  }
  const after = await rpc<NightAuditState>('nightAudit/state', { propertyId })
  expect(after.checks.filter((c) => c.tone === 'block').map((c) => c.title)).toEqual([])
}

// One night audit at Kora Victoria Island from its screen: Run, confirm, wait for the close.
async function runTonight(page: Page, rpc: Rpc, propertyId: string, gm: Rpc): Promise<string> {
  await clearTonight(rpc, propertyId, gm)
  await page.goto('/night-audit')
  const heading = page.getByRole('heading', { name: /^Night audit · business date / })
  await expect(heading).toBeVisible()
  const D = ((await heading.textContent()) ?? '').replace(/^Night audit · business date /, '')
  await page
    .getByRole('button', { name: /^Run night audit for / })
    .filter({ visible: true })
    .click()
  await page
    .getByRole('dialog', { name: `Close ${D} at Kora Victoria Island?` })
    .getByRole('button', { name: /^Run audit and close / })
    .click()
  await expect(page.getByRole('heading', { name: `Night audit complete for ${D}!` })).toBeVisible({
    timeout: 60_000,
  })
  return D
}

test.describe
  .serial("golden thread: Mr Mensah's Acme stay", () => {
    test.describe.configure({ timeout: 150_000 })
    let domain = ''
    // Chiamaka at the desk. She also runs the three audits, so her shift carries to check-out (the
    // runner's own shift doesn't block); handing over a colleague's shift is in night-audit.spec.ts.
    let desk: Page
    let deskRpc: Rpc
    // Kunle (finance, group): Acme's figures. Tunde (GM): the room list.
    let finance: Page
    let financeRpc: Rpc
    let gmRpc: Rpc
    let D = ''
    let stayId = ''
    let propertyId = ''
    let acmeId = ''
    let acmeOwedBefore = ''
    // The business dates the night audits closed, in order.
    const closed: string[] = []

    test.beforeAll(async ({ browser }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'One run of the thread, on desktop.')
      // Loading the demo group takes about half a minute.
      test.setTimeout(120_000)
      domain = seedDemoGroup('golden', PASSWORD)
      desk = await signedIn(browser, 'chiamaka', domain)
      deskRpc = rpcAs(desk)
      finance = await signedIn(browser, 'kunle', domain)
      financeRpc = rpcAs(finance)
      gmRpc = rpcAs(await signedIn(browser, 'tunde', domain))
    })

    test('1 · Acme booking holds Executive King D → D+3 at ₦180,000 room only', async () => {
      const found = await deskRpc<{ items: { id: string; number: string; guestName: string }[] }>(
        'reservations/list',
        { q: 'Mensah', view: 'upcoming' },
      )
      const row = found.items.find((r) => r.guestName === 'Daniel Mensah')
      expect(row?.number).toMatch(/^VI-\d{4}-0482$/)
      const detail = await deskRpc<ReservationDetail>('reservations/get', { id: row?.id })
      const [stay] = detail.stays
      D = detail.property.businessDate
      propertyId = detail.property.id
      stayId = stay?.id ?? ''
      expect(detail).toMatchObject({
        status: 'confirmed',
        guarantee: 'company',
        corporate: { number: 'CL-0001', name: 'Acme Energy Ltd' },
      })
      expect(stay).toMatchObject({
        roomTypeName: 'Executive King',
        arrival: D,
        departure: addDays(D, 3),
        room: { number: '502' },
      })
      expect(stay?.nights.map((n) => n.gross)).toEqual(['180000.00', '180000.00', '180000.00'])
      // Routing from Acme's Pays for: room nights to Folio B, billed to the account.
      const folio = await deskRpc<FolioPage>('folios/get', { stayId })
      expect(folio.stay).toMatchObject({ routing: 'room_nights', roomNightsFolio: 'B' })
      expect(folio.stay.billTo).toMatchObject({ number: 'CL-0001', name: 'Acme Energy Ltd' })
      acmeId = folio.stay.billTo?.accountId ?? ''

      await desk.goto(`/reservations/${row?.id}`)
      await expect(desk.getByText('Company · Acme Energy Ltd')).toBeVisible()
      await expect(desk.getByText('Acme Energy Ltd · CL-0001')).toBeVisible()
    })

    test.fixme('2 · ARI push for Executive King D → D+2', () => {}) // stage 4
    test.fixme('3 · pre-arrival WhatsApp logged; guest app sets ETA 11:30', () => {}) // stage 4

    test('4 · check-in to 502: two folios, room routed to Acme, ₦30,000 deposit', async () => {
      await desk.goto('/front-desk')
      await desk.getByRole('button', { name: 'Check in Daniel Mensah' }).click()
      const sheet = desk.getByRole('dialog', { name: 'Check in · Daniel Mensah' })
      await sheet.getByTestId('id-upload').setInputFiles(ID_CARD)
      await sheet.getByRole('button', { name: 'Continue to registration' }).click()
      await expect(
        sheet.getByRole('heading', { name: 'Foreign national registration' }),
      ).toBeVisible()
      await sheet.getByLabel('Passport number').fill('G1234512')
      await sheet.getByLabel('Passport expiry').fill('2030-05-01')
      await sheet.getByLabel('Occupation').fill('Engineer')
      await sheet.getByLabel('Home address').fill('7 Oxford Street, Osu')
      await sheet.getByLabel('Town or city').fill('Accra')
      await sheet.getByLabel('Arriving from').fill('Accra')
      await sheet.getByLabel('Next destination').fill('Accra')
      await sheet.getByRole('button', { name: 'Continue to room' }).click()
      await sheet.getByRole('button', { name: /^Check in to 502/ }).click()
      await expect(desk.getByText('Daniel Mensah checked in to 502')).toBeVisible()

      // The ₦30,000.00 cash deposit for extras, on Folio A.
      await desk.goto(`/folio/${stayId}`)
      await expect(desk.getByRole('heading', { name: 'Daniel Mensah', level: 1 })).toBeVisible()
      await desk.getByRole('button', { name: 'Take payment' }).first().click()
      const take = desk.getByRole('dialog', { name: 'Take payment · Folio A' })
      await take.getByRole('radio', { name: 'Cash ₦' }).check()
      await take.getByLabel('Amount').fill('30000')
      await take.getByRole('button', { name: /^Take ₦30,000\.00/ }).click()
      await expect(desk.getByText('₦30,000.00 taken · cash', { exact: true })).toBeVisible()

      const a = await deskRpc<FolioPage>('folios/get', { stayId, letter: 'A' })
      expect(a.stay.status).toBe('checked_in')
      expect(a.stay.roomNightsFolio).toBe('B')
      expect(a.folios.find((f) => f.letter === 'A')?.payments).toBe('30000.00')
      // No room charge before night audit, on either folio.
      expect(roomCharges(a)).toEqual([])
      expect(a.unposted.total).toBe('540000.00')
      // The passport number is masked on screen and never sent in plain text.
      await desk.goto(`/reservations/${a.stay.reservationId}`)
      await expect(desk.getByText('G1•••••12')).toBeVisible()
      expect(await desk.content()).not.toContain('G1234512')
    })

    test.fixme('5 · Calabash table 12 posts ₦27,000.00 to Folio A, not Folio B', () => {}) // stage 3
    // Hop 6 as restated for the MVP (no recipes; requisitions and issues are brick 11): the demo's
    // purchase order to Bariga Fresh Fish, approved by Tunde, sent and part received at the gate.
    test('6 · PO-VI-0001 to Bariga Fresh Fish: approved by Tunde, sent, croaker received on GRN-VI-0001', async () => {
      const list = await financeRpc<PurchaseOrderList>('purchaseOrders/list', { propertyId })
      const row = list.items.find((o) => o.number === 'PO-VI-0001')
      expect(row).toMatchObject({ supplierName: 'Bariga Fresh Fish Ltd', total: '260000.00' })
      const order = await financeRpc<PurchaseOrderDetail>('purchaseOrders/get', {
        orderId: row?.id,
      })
      expect(order).toMatchObject({
        status: 'partially_received',
        storeName: 'Kitchen store',
        raisedByName: 'Musa Danladi',
        approvedByName: 'Tunde Bello',
      })
      expect(order.sent).not.toBeNull()
      expect(order.lines.map((l) => [l.name, l.received, l.toCome])).toEqual([
        ['Tilapia (whole)', '0.000', '3.000'],
        ['Croaker (whole)', '2.000', '0.000'],
      ])
      // Received at the ordered price: Dr food stock, Cr goods received not invoiced.
      expect(order.receipts.map((r) => [r.number, r.value, r.bill])).toEqual([
        ['GRN-VI-0001', '110000.00', null],
      ])
      expect(order.receipts[0]?.journalNumber).toBeTruthy()
    })
    test('7 · minibar ₦7,500.00 all-in on Folio A, posted by Blessing from 502', async ({
      browser,
    }) => {
      // Blessing's phone: + Coca-Cola, + Cashew nuts, Post (decision 0032: prices include taxes).
      const blessing = await signedIn(browser, 'blessing', domain)
      await blessing.goto('/my-rooms')
      await blessing
        .getByRole('list', { name: 'Rooms to clean, in order' })
        .getByRole('button', { name: /^Room 502/ })
        .click()
      const card = blessing.getByRole('region', { name: 'Minibar used' })
      await card.getByRole('button', { name: 'One more Coca-Cola' }).click()
      await card.getByRole('button', { name: 'One more Cashew nuts' }).click()
      await card.getByRole('button', { name: 'Post ₦7,500.00 to room 502' }).click()
      await expect(blessing.getByText('Posted ₦7,500.00 to room 502')).toBeVisible()
      await blessing.context().close()

      // Folio A (routing sends only room nights to Acme), on the business date.
      const a = await deskRpc<FolioPage>('folios/get', { stayId, letter: 'A' })
      const minibar = a.postings.items.filter(
        (p) => p.kind === 'charge' && p.chargeCode === 'minibar',
      )
      // One posting per item, each with its own taxes inside (newest first on the folio).
      expect(minibar.map((p) => [p.description, p.gross, p.businessDate]).reverse()).toEqual([
        ['Minibar · Coca-Cola × 1', '2500.00', D],
        ['Minibar · Cashew nuts × 1', '5000.00', D],
      ])
      for (const p of minibar) expect(p.taxLines.length).toBeGreaterThan(0)
      // ₦7,500.00 of extras against the ₦30,000.00 deposit.
      expect(a.folios.find((f) => f.letter === 'A')?.balance).toBe('-22500.00')
    })
    // Stage 5: the minibar's Coca-Cola and cashew nuts come out of the housekeeping store.
    test.fixme('7 · minibar stock deducted from the housekeeping store', () => {}) // stage 5

    test('7 · 503 out of order D → D+2 from its work order (WO-0412 in the walkthrough)', async ({
      browser,
    }) => {
      // The seed's 503 was put out of order from the tape chart (Stage 1, before work orders): Tunde
      // takes that stand-in off, and Sani puts the room out of order from the AC work order instead.
      const chart = () =>
        gmRpc<TapeChart>('tapeChart/get', { propertyId, from: D, days: 7 }).then((c) => ({
          exk: c.roomTypes
            .find((t) => t.name === 'Executive King')
            ?.nights.filter((n) => n.date < addDays(D, 3))
            .map((n) => [n.date, n.outOfOrder, n.left]),
          ooo: c.outOfOrder.filter((p) => p.roomNumber === '503' && p.status === 'active'),
        }))
      const before = await chart()
      const [standIn] = before.ooo
      expect(standIn).toMatchObject({ from: D, backInService: addDays(D, 2), reason: 'ac' })
      await gmRpc('rooms/outOfOrder/end', {
        idempotencyKey: newId(),
        periodId: standIn?.id,
        version: standIn?.version,
        status: 'dirty',
        changeReason: 'Put out of order from its work order instead',
      })

      const sani = rpcAs(await signedIn(browser, 'sani', domain))
      const reported = await sani<{ id: string; number: string }>('workOrders/report', {
        idempotencyKey: newId(),
        propertyId,
        area: 'room',
        roomId: standIn?.roomId,
        category: 'ac',
        title: 'AC compressor fault',
        occurredAt: new Date().toISOString(),
      })
      const order = await sani<WorkOrderDetail>('workOrders/outOfOrder', {
        idempotencyKey: newId(),
        id: reported.id,
        from: D,
        backInService: addDays(D, 2),
      })
      expect(order.outOfOrder).toMatchObject({
        roomNumber: '503',
        from: D,
        backInService: addDays(D, 2),
        reason: 'ac',
        status: 'active',
      })
      const board = await sani<WorkOrderBoard>('workOrders/board', { propertyId })
      expect(board.counts.outOfOrder).toBe(1)
      // One Executive King off on D and D+1, exactly as before, with Mr Mensah's stay counted.
      const after = await chart()
      expect(after.exk).toEqual(before.exk)
      expect(after.ooo.map((p) => [p.from, p.backInService])).toEqual([[D, addDays(D, 2)]])
    })

    test.fixme('7 · the out of order pushes ARI for Executive King D → D+2', () => {}) // stage 4

    test('7 · stayover clean of 502 on D+1: Blessing turns it, Grace inspects it', async ({
      browser,
    }) => {
      // Tonight's audit closes D and turns every occupied room dirty (stage-2 plan ⚑ 4).
      closed.push(await runTonight(desk, deskRpc, propertyId, gmRpc))
      const grace = await signedIn(browser, 'grace', domain)
      await grace.goto('/housekeeping')
      const tile502 = grace.getByRole('button', { name: /^Room 502, / })
      await expect(tile502).toHaveAccessibleName(/^Room 502, Dirty,/)
      // Grace gives Blessing 502 for the D+1 shift.
      await grace.getByRole('button', { name: 'Select rooms' }).click()
      await tile502.click()
      const assignTo = grace.getByLabel('Assign to')
      const blessingOption = await assignTo
        .locator('option', { hasText: 'Blessing Udo' })
        .getAttribute('value')
      await assignTo.selectOption(blessingOption ?? '')
      await grace.getByRole('button', { name: 'Assign 1 room' }).click()
      await expect(tile502).toHaveAccessibleName(/, Attendant Blessing U\.$/)

      const blessing = await signedIn(browser, 'blessing', domain)
      await blessing.goto('/my-rooms')
      await expect(blessing.getByRole('heading', { name: 'My rooms · 1' })).toBeVisible()
      const room = blessing
        .getByRole('list', { name: 'Rooms to clean, in order' })
        .getByRole('listitem')
        .filter({ hasText: /^Room 502/ })
      await expect(room).toContainText('Stayover')
      await room.getByRole('button', { name: 'Start 502' }).click()
      const ask = blessing.getByRole('dialog', { name: /^Guest may still be in the room/ })
      if (await ask.isVisible()) await ask.getByRole('button', { name: 'Start anyway' }).click()
      await room.getByRole('button', { name: 'Done 502' }).click()
      await expect(blessing.getByText('502 clean · waiting for inspection')).toBeVisible()
      await blessing.context().close()

      await grace.goto('/inspections')
      // By name: rooms the demo has Grace marking clean herself wait on her list for someone else.
      await grace
        .getByRole('region', { name: 'To inspect' })
        .getByRole('button', { name: /^Room 502/ })
        .click()
      await grace.getByRole('button', { name: 'Pass · 502 inspected' }).click()
      await expect(grace.getByText('502 inspected', { exact: true })).toBeVisible()
      await grace.goto('/housekeeping')
      await expect(tile502).toHaveAccessibleName(/^Room 502, Inspected,.*Inspected · Blessing U\.$/)
      await grace.context().close()
    })

    test('8 · night audit posts one room charge per night to Folio B', async () => {
      test.setTimeout(240_000)
      // D closed in hop 7 (before the stayover clean); D+1 and D+2 now.
      while (closed.length < 3) closed.push(await runTonight(desk, deskRpc, propertyId, gmRpc))
      expect(closed).toHaveLength(3)

      const b = await deskRpc<FolioPage>('folios/get', { stayId, letter: 'B' })
      const nights = roomCharges(b)
      expect(nights.map((p) => p.businessDate).sort()).toEqual([D, addDays(D, 1), addDays(D, 2)])
      expect(nights.map((p) => p.gross)).toEqual(['180000.00', '180000.00', '180000.00'])
      // The tax lines are inside each night (all-in price), from configuration.
      for (const p of nights) expect(p.taxLines.length).toBeGreaterThan(0)
      expect(b.folios.find((f) => f.letter === 'B')?.label).toBe('Folio B · Acme Energy Ltd')
      const a = await deskRpc<FolioPage>('folios/get', { stayId, letter: 'A' })
      expect(roomCharges(a)).toEqual([])

      // The day close for D is frozen and balances.
      const closes = await deskRpc<{ items: { id: string; businessDate: string }[] }>(
        'nightAudit/closes/list',
        { propertyId },
      )
      const first = closes.items.find((c) => c.businessDate === D)
      const close = await deskRpc<{ figures: { balanced: boolean } }>('nightAudit/closes/get', {
        id: first?.id,
      })
      expect(close.figures.balanced).toBe(true)
    })

    // Stage 5 brick 2: the job posts D's journal for Kora Victoria Island to Kora Hospitality Ltd
    // after the roll. Its lines are by charge code and method for the whole hotel, so Mr Mensah's
    // room night and deposit sit inside them.
    test('8 · the D journal for Kora Hospitality Ltd balances with Mr Mensah’s lines', async () => {
      test.setTimeout(120_000)
      const overview = await financeRpc<LedgerOverview>('ledger/overview', {})
      const company = overview.companies.find((c) => c.name === 'Kora Hospitality Ltd')
      expect(company).toBeTruthy()
      const find = async () => {
        const page = await financeRpc<{ items: JournalRow[] }>('ledger/journals', {
          entityId: company?.id,
          source: 'night_audit',
          pageSize: 100,
        })
        return page.items.find(
          (j) => j.date === D && j.memo.startsWith('Kora Victoria Island · day close'),
        )
      }
      await expect.poll(async () => (await find())?.status, { timeout: 60_000 }).toBe('posted')
      const row = await find()
      const journal = await financeRpc<JournalDetail>('ledger/journal', { id: row?.id })
      expect(journal).toMatchObject({
        source: 'night_audit',
        businessDate: D,
        hotelName: 'Kora Victoria Island',
        companyName: 'Kora Hospitality Ltd',
      })
      expect(journal.totals.balanced).toBe(true)
      expect(journal.lines.every((l) => l.hotelName === 'Kora Victoria Island')).toBe(true)
      const amount = (memo: string, side: 'debit' | 'credit') =>
        Number(journal.lines.find((l) => l.memo === memo)?.[side] ?? 0)
      // At least his ₦180,000.00 night and its tax lines, and his ₦30,000.00 cash deposit.
      expect(amount('Guest ledger · Room night', 'debit')).toBeGreaterThanOrEqual(180_000)
      expect(amount('Room night', 'credit')).toBeGreaterThanOrEqual(146_938.77)
      expect(amount('Service charge · Room night', 'credit')).toBeGreaterThanOrEqual(14_693.88)
      expect(amount('VAT · Room night', 'credit')).toBeGreaterThan(0)
      expect(amount('Cash', 'debit')).toBeGreaterThanOrEqual(30_000)
      expect(journal.can.reverse).toBe(false)
    })

    test('9 · check-out settles ₦540,000.00 to Acme within the credit limit; invoice issued', async () => {
      const before = await financeRpc<AccountDetail>('corporate/get', { accountId: acmeId })
      acmeOwedBefore = before.figures?.balance ?? ''
      expect(acmeOwedBefore).not.toBe('')

      // Until POS (stage 3), the dinner is posted by hand; the minibar came from hop 7.
      await desk.goto(`/folio/${stayId}`)
      await expect(desk.getByRole('heading', { name: 'Daniel Mensah', level: 1 })).toBeVisible()
      for (const price of ['33075']) {
        await desk.getByRole('button', { name: 'Post charge' }).first().click()
        const post = desk.getByRole('dialog', { name: 'Post charge · Folio A' })
        await post.getByLabel('Price incl. taxes').fill(price)
        await post.getByRole('button', { name: /^Post ₦/ }).click()
        await expect(post).toHaveCount(0)
      }

      await desk.goto('/front-desk')
      await desk.getByRole('tab', { name: /^Departures/ }).click()
      await desk.getByRole('button', { name: 'Check out Daniel Mensah' }).click()
      const sheet = desk.getByRole('dialog', { name: /^Check out · Daniel Mensah/ })
      await expect(sheet.getByText('Every night is already posted.')).toBeVisible()
      // Folio A: ₦40,575.00 of extras less the ₦30,000.00 deposit, paid on the POS terminal.
      await sheet.getByRole('button', { name: 'Take payment' }).click()
      const take = desk.getByRole('dialog', { name: 'Take payment · Folio A' })
      await take.getByRole('radio', { name: 'POS terminal' }).check()
      await take.getByLabel('RRN').fill('412038877482')
      await take.getByRole('button', { name: 'Take ₦10,575.00 by POS' }).click()
      await expect(
        sheet
          .getByRole('listitem')
          .filter({ hasText: 'Folio B · Acme Energy Ltd' })
          .filter({ hasText: '₦540,000.00' })
          .first(),
      ).toBeVisible()
      await expect(
        sheet.getByRole('checkbox', { name: /^Settle to Acme Energy Ltd/ }),
      ).toBeChecked()
      await expect(
        sheet.getByText(/· this stay ₦540,000\.00 · ₦[\d,.]+ left of ₦15,000,000\.00$/),
      ).toBeVisible()
      await sheet.getByRole('button', { name: /^Check out Room/ }).click()
      await expect(
        desk.getByText(/^Daniel Mensah checked out of 502 · Invoice KHL-\d{6} to Acme Energy Ltd$/),
      ).toBeVisible()

      // Both folios at ₦0.00; Folio B's settlement is a city ledger payment with no shift.
      const b = await deskRpc<FolioPage>('folios/get', { stayId, letter: 'B' })
      expect(b.stay.status).toBe('checked_out')
      expect(b.folios.map((f) => f.balance)).toEqual(b.folios.map(() => '0.00'))
      const settlement = b.postings.items.find((p) => p.payment?.method === 'city_ledger')
      expect(settlement?.payment).toMatchObject({ amountNgn: '540000.00', shiftNumber: null })

      // Acme owes ₦540,000.00 more, on a new invoice at 30 days.
      const after = await financeRpc<AccountDetail>('corporate/get', { accountId: acmeId })
      expect(Number(after.figures?.balance) - Number(acmeOwedBefore)).toBe(540_000)
      const invoices = await financeRpc<{ items: InvoiceRow[] }>('corporate/invoices', {
        accountId: acmeId,
      })
      const invoice = invoices.items.find((i) => i.stayId === stayId)
      expect(invoice).toMatchObject({ kind: 'stay', amount: '540000.00', issueDate: addDays(D, 3) })
      expect(invoice?.number).toMatch(/^KHL-\d{6}$/)
      expect(invoice?.dueDate).toBe(addDays(D, 33))
    })

    // Stage 5: city ledger (Acme) Dr ₦540,000.00, guest ledger Cr ₦540,000.00 on D+3.
    test.fixme('9 · the check-out posts Acme’s ₦540,000.00 to the city ledger in the journal', () => {})

    test('10 · ₦2,260,000.00 transfer allocated to the 12 Oct balance and Mr Mensah’s invoice', async () => {
      const invoicesNow = async () =>
        (await financeRpc<{ items: InvoiceRow[] }>('corporate/invoices', { accountId: acmeId }))
          .items
      const before = await invoicesNow()
      const mensah = before.find((i) => i.stayId === stayId)
      const october = before.find((i) => i.number === 'VI/2610/0214')
      expect(mensah?.open).toBe('540000.00')
      // What's left of the 12 Oct balance after the seed's ₦2,000,000.00 of D−2.
      expect(october?.open).toBe('1720000.00')
      const owed = (await financeRpc<AccountDetail>('corporate/get', { accountId: acmeId })).figures
        ?.balance

      // The next Zenith statement, imported as Kunle does in Cash › Matching.
      const narration = `ACME ENERGY LTD PYT VI/2610/0214 ${mensah?.number}`
      const sources = await financeRpc<{ accounts: { id: string; short: string }[] }>(
        'imports/statement/sources',
        { propertyId },
      )
      const zenith = sources.accounts.find((a) => a.short === 'Zenith Bank ••••4471')
      const day = `${D.slice(8, 10)}/${D.slice(5, 7)}/${D.slice(0, 4)}`
      const csv = [
        'Date,Narration,Reference,Withdrawals,Lodgements,Balance',
        `${day},${narration},,,"2,260,000.00",`,
      ].join('\n')
      const content = Buffer.from(csv, 'utf8').toString('base64')
      const created = await financeRpc<{ id: string; status: string }>('imports/statement/create', {
        propertyId,
        kind: 'bank_statement',
        bankAccountId: zenith?.id,
        fileName: 'zenith-4471-15-dec.csv',
        content,
      })
      if (created.status === 'uploaded') {
        await financeRpc('imports/statement/mapping', {
          jobId: created.id,
          content,
          mapping: {
            kind: 'bank_statement',
            date: 'Date',
            dateFormat: 'DD/MM/YYYY',
            narration: 'Narration',
            amountMode: 'split',
            amountIn: 'Lodgements',
            amountOut: 'Withdrawals',
            amount: null,
            moneyInIs: 'positive',
            reference: 'Reference',
            balance: 'Balance',
            valueDate: null,
          },
        })
      }
      await financeRpc('imports/apply', {
        idempotencyKey: newId(),
        jobId: created.id,
        skipProblems: false,
      })

      // Receive to city ledger, allocated as the remittance advice names it.
      await finance.goto('/cash/matching')
      await finance.getByRole('heading', { name: 'Payment matching', level: 1 }).waitFor()
      const pick = finance.getByRole('button', { name: /^Kora Victoria Island/ })
      if (await pick.isVisible()) await pick.click()
      const line = finance.getByRole('listitem').filter({ hasText: narration }).first()
      await line.getByRole('button', { name: 'Receive to city ledger' }).click()
      const sheet = finance.getByRole('dialog', { name: 'Receive ₦2,260,000.00 to city ledger' })
      const panel = sheet.getByRole('group', { name: 'Allocate' })
      const fields = panel.getByRole('textbox')
      await expect(fields.first()).toHaveValue('1720000.00')
      for (const field of await fields.all()) await field.fill('')
      await fields.first().fill('1,720,000.00')
      await panel
        .getByRole('textbox', { name: new RegExp(`^${mensah?.number}`) })
        .fill('540,000.00')
      await expect(panel.getByText('Allocated ₦2,260,000.00 · Unallocated ₦0.00')).toBeVisible()
      await sheet.getByRole('button', { name: 'Receive ₦2,260,000.00' }).click()
      await expect(finance.getByText('₦2,260,000.00 received from Acme Energy Ltd')).toBeVisible()

      // Both named invoices are paid; the balance dropped by exactly the transfer.
      const after = await invoicesNow()
      expect(after.find((i) => i.id === mensah?.id)).toMatchObject({ open: '0.00', status: 'paid' })
      expect(after.find((i) => i.id === october?.id)).toMatchObject({ open: '0.00' })
      const now = (await financeRpc<AccountDetail>('corporate/get', { accountId: acmeId })).figures
        ?.balance
      expect(Number(owed) - Number(now)).toBe(2_260_000)
    })
    // Stage 5 brick 15: the stay's service charge is in the month's Victoria Island pool, which the
    // payroll run shares among the eligible staff. ₦47,393.88 in the walkthrough; ₦44,693.88 here
    // until hop 5's dinner (₦2,700.00) lands with its stage.
    test('11 · Mr Mensah’s service charge is in the month’s pool and reaches the payroll run', async () => {
      test.setTimeout(150_000)
      const month = D.slice(0, 7)
      let stay = 0
      for (const letter of ['A', 'B']) {
        const folio = await deskRpc<FolioPage>('folios/get', { stayId, letter })
        for (const p of folio.postings.items) {
          if (!p.businessDate.startsWith(month)) continue
          for (const line of p.taxLines) {
            if (line.kind === 'service_charge') stay += Math.round(Number(line.amount) * 100)
          }
        }
      }
      const nights = closed.filter((date) => date.startsWith(month)).length
      // 3 × ₦14,693.88 inside the all-in nights (those in this month) and ₦612.24 in the minibar.
      expect(stay).toBeGreaterThanOrEqual(nights * 1_469_388 + 61_224)

      // Every closed date of the month is in the ledger before the pool is read.
      const overview = await financeRpc<LedgerOverview>('ledger/overview', {})
      const company = overview.companies.find((c) => c.name === 'Kora Hospitality Ltd')
      const posted = async () =>
        (
          await financeRpc<{ items: JournalRow[] }>('ledger/journals', {
            entityId: company?.id,
            source: 'night_audit',
            pageSize: 100,
          })
        ).items.filter(
          (j) =>
            closed.includes(j.date) &&
            j.date.startsWith(month) &&
            j.status === 'posted' &&
            j.memo.startsWith('Kora Victoria Island · day close'),
        ).length
      await expect.poll(posted, { timeout: 90_000 }).toBe(nights)

      const run = await financeRpc<PayrollRunDetail>('payrollRuns/prepare', {
        entityId: company?.id,
        month,
        idempotencyKey: newId(),
        // D34: the demo's clock-ins cover fewer days than the roster, so the run goes on with a
        // reason, as a payroll officer would (the guard itself is tested in the API).
        attendanceReason: 'Clock-ins only started at go-live',
      })
      const pool = run.serviceCharge.pools.find((p) => p.hotelName === 'Kora Victoria Island')
      expect(Math.round(Number(pool?.collected) * 100)).toBeGreaterThanOrEqual(stay)
      expect(pool?.sharers).toBeGreaterThan(0)
      expect(Number(pool?.retained) + Number(pool?.shared)).toBeCloseTo(Number(pool?.collected), 2)
      const shares = run.lines.reduce(
        (t, l) => t + Math.round(Number(l.serviceChargeShare) * 100),
        0,
      )
      const shared = run.serviceCharge.pools.reduce(
        (t, p) => t + Math.round(Number(p.shared) * 100),
        0,
      )
      expect(shares).toBe(shared)
      expect(Math.round(Number(run.totals.serviceChargeShare) * 100)).toBe(shared)
      // Shares go to eligible staff who worked: days worked from attendance.
      expect(run.serviceCharge.daysFrom).toBe('attendance')
      for (const line of run.lines.filter((l) => Number(l.serviceChargeShare) > 0)) {
        expect(line.daysWorked).toBeGreaterThan(0)
      }
    })
    test.fixme('12 · group home shows D: 71%, ADR ₦159,000, Acme in ageing', () => {}) // stage 6
  })
