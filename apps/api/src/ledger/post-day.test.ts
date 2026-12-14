// The ledger posts itself, against the test database (spec: docs/specs/stage-5-ledger-posts.md,
// "Tests"). Kora Victoria Island on D: a guest in house with a laundry charge and a cash deposit
// on the folio, a POS bill posted to the room, a POS bill paid in cash at the outlet, a deposit for a
// stay not yet arrived, and Acme's guest checked out to the city ledger. Then D + 1: finance's
// correction of the laundry charge, a city ledger receipt on Zenith, and laundry and cash unmapped
// so they land in Suspense. Days are closed through night audit's own posting pass and roll (the
// checks are night audit's tests); the journals are posted by the service the job runs.
import {
  addDays,
  type JournalDetail,
  type LedgerOverview,
  newId,
  type PosCheck,
  type PosMenu,
  type ReportView,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import {
  type Account,
  addAccount,
  checkOutWith,
  companyRow,
  corporateGuest,
  type KoraCityLedger,
  koraCityLedger,
  prepare,
} from '../city-ledger/testing.ts'
import { invoiceCounters } from '../db/schema/city-ledger.ts'
import { folioPostings } from '../db/schema/folios.ts'
import {
  ledgerJournalLines,
  ledgerJournals,
  ledgerMappings,
  ledgerPeriods,
} from '../db/schema/ledger.ts'
import { nightAuditRuns } from '../db/schema/night-audit.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { charge, inHouse, openShift, take } from '../folios/testing.ts'
import type { JobQueue } from '../jobs/queue.ts'
import { importFile, statementCsv } from '../matching/testing.ts'
import { postPass } from '../night-audit/post.ts'
import { rollInTx } from '../night-audit/roll.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { seedPos } from '../seed/pos.ts'
import { type Access, loadAccess } from '../tenancy/access.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { backfillLedger } from './backfill.ts'
import { queuePostDay } from './jobs.ts'
import { postDay } from './post-day.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('the ledger posts itself', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraCityLedger
  let closer: Access
  let emeka: Person
  let halima: Person
  let menu: PosMenu
  let acme: Account
  let guestStay: string
  let laundryId: string
  const D = DAY
  const D1 = addDays(D, 1)
  const D2 = addDays(D, 2)

  const call = <T>(who: Person, path: string, body: object) => rpc<T>(t, who.cookie, path, body)
  const stamp = () => ({
    propertyId: k.vi.id,
    idempotencyKey: newId(),
    occurredAt: new Date().toISOString(),
  })
  const itemId = (name: string) => {
    const found = menu.items.find((row) => row.name === name)
    if (!found) throw new Error(`no item ${name}`)
    return found.id
  }
  // A billed check at Calabash: a Chapman (drink) and a Jollof (food).
  async function billed(table: number) {
    const outlet = menu.outlets.find((o) => o.name === 'Calabash restaurant')
    if (!outlet) throw new Error('no Calabash')
    const id = newId()
    await call(emeka, 'pos/check/open', {
      ...stamp(),
      id,
      outletId: outlet.id,
      tableId: outlet.tables[table]?.id,
      covers: 1,
    })
    await call(emeka, 'pos/check/addLines', {
      ...stamp(),
      checkId: id,
      lines: [
        { id: newId(), itemId: itemId('Chapman'), seat: 1, quantity: 1 },
        { id: newId(), itemId: itemId('Jollof rice with chicken'), seat: 1, quantity: 1 },
      ],
    })
    const bill = await call<PosCheck>(emeka, 'pos/check/bill', { ...stamp(), checkId: id })
    if (bill.status !== 200) throw new Error(`bill failed: ${JSON.stringify(bill.data)}`)
    return { id, total: bill.data.total }
  }
  // Night audit's posting pass, day close and roll (the checks are night audit's own tests).
  async function closeDay(propertyId: string, businessDate: string) {
    await t.db.transaction(async (tx) => {
      const [run] = await tx
        .insert(nightAuditRuns)
        .values({
          organizationId: k.orgId,
          propertyId,
          businessDate,
          startedByMemberId: closer.memberId,
          startedByUserId: closer.userId,
          startedByName: closer.userName,
          startedAt: new Date(),
          idempotencyKey: newId(),
        })
        .returning()
      if (!run) throw new Error('run not written')
      await postPass(tx, closer, run)
      await rollInTx(tx, closer, run.id, propertyId)
    })
  }
  const day = (businessDate: string, propertyId = k.vi.id) => ({
    organizationId: k.orgId,
    propertyId,
    businessDate,
  })
  const journalOf = async (businessDate: string, propertyId = k.vi.id) => {
    const found = await t.db
      .select()
      .from(ledgerJournals)
      .where(
        and(
          eq(ledgerJournals.propertyId, propertyId),
          eq(ledgerJournals.businessDate, businessDate),
        ),
      )
    return found
  }
  const linesOf = (journalId: string) =>
    t.db
      .select()
      .from(ledgerJournalLines)
      .where(eq(ledgerJournalLines.journalId, journalId))
      .orderBy(ledgerJournalLines.lineNo)
  const accountIdOf = async (entityId: string, number: string) => {
    const found = await t.db.execute<{ id: string }>(
      sql`select id from ledger_accounts where entity_id = ${entityId}::uuid and number = ${number}`,
    )
    const id = found.rows[0]?.id
    if (!id) throw new Error(`no account ${number}`)
    return id
  }
  const roleId = async (entityId: string, role: string) => {
    const found = await t.db.execute<{ id: string }>(
      sql`select id from ledger_accounts where entity_id = ${entityId}::uuid and role = ${role}`,
    )
    return found.rows[0]?.id as string
  }
  const sideOf = (
    lines: (typeof ledgerJournalLines.$inferSelect)[],
    accountId: string,
    side: 'debit' | 'credit',
  ) => lines.filter((l) => l.accountId === accountId).reduce((s, l) => s + Number(l[side]), 0)
  const report = (who: Person, input: Record<string, unknown>) =>
    rpc<ReportView>(t, who.cookie, 'reports/get', { propertyId: k.vi.id, ...input })

  beforeAll(async () => {
    k = await koraCityLedger(t)
    await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'on', reason: 'Ledger tests' })
    await switchFeature(t.db, k.orgId, { feature: 'restaurant_pos', to: 'on', reason: 'POS' })
    const access = await loadAccess(
      t.db,
      k.orgId,
      { id: k.owner.userId, name: 'Adaeze Okafor' },
      { allFeatures: true },
    )
    if (!access) throw new Error('no access')
    closer = access
    emeka = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
    halima = await person(t, k.orgId, 'Halima Bello', 'cashier')
    for (const who of [emeka, halima]) await limitTo(t, k.owner, who, [k.vi.id])
    await t.db.transaction((tx) =>
      seedPos(tx, { organizationId: k.orgId, vi: k.vi.id, femi: closer }),
    )
    menu = (await call<PosMenu>(emeka, 'pos/menu', { propertyId: k.vi.id })).data
    // The charts and their default mapping.
    const overview = await call<LedgerOverview>(k.finance, 'ledger/overview', {})
    if (overview.status !== 200) throw new Error('overview failed')

    // Acme's guest, in since D − 1, leaves on D to the city ledger.
    acme = await addAccount(t, k.orgId)
    const corporate = await corporateGuest(t, k, acme, {
      arrival: addDays(D, -1),
      nights: 1,
      room: 2,
    })
    await setHotel(t, k.vi.id, { businessDate: D })
    await setHotel(t, k.ph.id, { businessDate: D })
    const prep = await prepare(t, k.frontDesk, corporate.stay.id)
    const out = await checkOutWith(t, k.frontDesk, corporate.stay.id, {
      folioId: companyRow(prep.data)?.id,
    })
    if (out.out.status !== 200) throw new Error(`check-out failed: ${JSON.stringify(out.out.data)}`)

    // A guest in house D to D + 3 with laundry and ₦30,000 cash on the folio.
    const guest = await inHouse(t, k, D, 0, 3)
    guestStay = guest.stay.id
    await openShift(t, k, k.frontDesk)
    const laundry = await charge(t, k.frontDesk, guestStay, { unitGross: '8000' })
    if (laundry.status !== 200) throw new Error('laundry failed')
    laundryId = laundry.data.id
    const paid = await take(t, k.frontDesk, guestStay, [{ method: 'cash', amount: '30000' }])
    if (paid.status !== 200) throw new Error(`cash failed: ${JSON.stringify(paid.data)}`)
    // A deposit for a stay arriving D + 3.
    const later = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: addDays(D, 3),
      departure: addDays(D, 4),
    })
    const deposit = await take(t, k.frontDesk, later.stay.id, [{ method: 'cash', amount: '20000' }])
    if (deposit.status !== 200) throw new Error(`deposit failed: ${JSON.stringify(deposit.data)}`)
    // POS: one bill to the room, one paid in cash at the outlet.
    const toRoom = await billed(0)
    const posted = await call<PosCheck>(emeka, 'pos/check/postToRoom', {
      ...stamp(),
      checkId: toRoom.id,
      roomId: guest.room.id,
      stayId: guestStay,
    })
    if (posted.status !== 200)
      throw new Error(`post to room failed: ${JSON.stringify(posted.data)}`)
    await openShift(t, k, halima, k.desk2.id)
    const outlet = await billed(1)
    const settled = await call<PosCheck>(halima, 'pos/check/pay', {
      ...stamp(),
      checkId: outlet.id,
      lines: [{ id: newId(), method: 'cash', amount: outlet.total }],
    })
    if (settled.status !== 200)
      throw new Error(`outlet pay failed: ${JSON.stringify(settled.data)}`)
    await closeDay(k.vi.id, D)
  }, 300_000)

  it('posts one balanced journal for the closed day, the hotel on every line, audited, once', async () => {
    const first = await postDay(t.db, day(D))
    expect(first.status).toBe('posted')
    const again = await postDay(t.db, day(D))
    expect(again.status).toBe('already')
    const [journal, ...more] = await journalOf(D)
    expect(more).toHaveLength(0)
    expect(journal).toMatchObject({
      source: 'night_audit',
      status: 'posted',
      date: D,
      businessDate: D,
      entityId: k.hospitality.id,
      draftedByName: 'Night audit',
      memo: 'Kora Victoria Island · day close 25 Nov 2026',
    })
    expect(journal?.number).toMatch(/^JE-KHL-26-11-\d{4}$/)
    const lines = await linesOf(journal?.id as string)
    const debit = lines.reduce((s, l) => s + Number(l.debit), 0)
    const credit = lines.reduce((s, l) => s + Number(l.credit), 0)
    expect(debit.toFixed(2)).toBe(credit.toFixed(2))
    expect(debit.toFixed(2)).toBe(journal?.totalDebit)
    expect(lines.every((l) => l.propertyId === k.vi.id)).toBe(true)
    // Everything is mapped on D: nothing in Suspense.
    expect(lines.filter((l) => l.unmappedKind)).toHaveLength(0)
    const suspense = await roleId(k.hospitality.id, 'suspense')
    expect(lines.some((l) => l.accountId === suspense)).toBe(false)
    const [event] = await auditFor(t, k.orgId, 'journal.posted', journal?.id)
    expect(event).toMatchObject({
      actorUserId: null,
      actorName: 'Night audit',
      propertyId: k.vi.id,
      businessDate: D,
    })
    expect(event?.after).toMatchObject({ source: 'night_audit', hotelName: 'Kora Victoria Island' })
  })

  it('reproduces the folio: guest ledger at gross, revenue at net, each tax at its stored lines', async () => {
    const [journal] = await journalOf(D)
    const lines = await linesOf(journal?.id as string)
    const rooms = await t.db.execute<{ gross: string; net: string }>(sql`
      select sum(gross)::text as gross, sum(net + rounding)::text as net from folio_postings
      where property_id = ${k.vi.id}::uuid and business_date = ${D}::date and charge_code = 'room_night'
        and kind = 'charge'`)
    const room = rooms.rows[0]
    const gl = await roleId(k.hospitality.id, 'guest_ledger')
    const roomGl = lines.find((l) => l.accountId === gl && l.memo === 'Guest ledger · Room night')
    expect(roomGl?.debit).toBe(Number(room?.gross).toFixed(2))
    const revenue = lines.find((l) => l.memo === 'Room night' && Number(l.credit) > 0)
    expect(revenue).toMatchObject({ credit: Number(room?.net).toFixed(2), department: 'rooms' })
    const taxes = await t.db.execute<{ name: string; amount: string }>(sql`
      select t.name, sum(t.amount)::text as amount from posting_tax_lines t
      join folio_postings p on p.id = t.posting_id
      where p.property_id = ${k.vi.id}::uuid and p.business_date = ${D}::date
        and p.charge_code = 'room_night' and p.kind = 'charge' group by t.name`)
    expect(taxes.rows.length).toBeGreaterThan(0)
    for (const tax of taxes.rows) {
      const line = lines.find((l) => l.memo === `${tax.name} · Room night`)
      expect(line?.credit).toBe(Number(tax.amount).toFixed(2))
    }
    // Room night: debit = revenue + taxes.
    const roomCredits = lines
      .filter((l) => l.memo === 'Room night' || l.memo?.endsWith('· Room night'))
      .reduce((s, l) => s + Number(l.credit), 0)
    expect(roomCredits.toFixed(2)).toBe(roomGl?.debit)
  })

  it('debits cash, the city ledger and the deposits, and posts the POS bills by category', async () => {
    const [journal] = await journalOf(D)
    const lines = await linesOf(journal?.id as string)
    const cityLedger = await roleId(k.hospitality.id, 'city_ledger_control')
    const deposits = await roleId(k.hospitality.id, 'deposits_control')
    const settlement = await t.db.execute<{ v: string }>(sql`
      select sum(amount_ngn)::text as v from payments where property_id = ${k.vi.id}::uuid
        and business_date = ${D}::date and method = 'city_ledger'`)
    expect(sideOf(lines, cityLedger, 'debit').toFixed(2)).toBe(
      Number(settlement.rows[0]?.v).toFixed(2),
    )
    expect(sideOf(lines, deposits, 'credit').toFixed(2)).toBe('20000.00')
    const cash = await t.db.execute<{ v: string }>(sql`
      select sum(amount_ngn)::text as v from payments where property_id = ${k.vi.id}::uuid
        and business_date = ${D}::date and method = 'cash' and direction = 'in'`)
    const cashLines = lines.filter((l) => l.memo?.startsWith('Cash'))
    expect(cashLines.reduce((s, l) => s + Number(l.debit), 0).toFixed(2)).toBe(
      Number(cash.rows[0]?.v).toFixed(2),
    )
    expect(lines.some((l) => l.memo === 'Cash · outlet bills')).toBe(true)
    // Post to room is a folio charge; the outlet bill splits food and drinks.
    expect(lines.some((l) => l.memo === 'Guest ledger · Restaurant · food')).toBe(true)
    expect(lines.filter((l) => l.memo?.startsWith('Outlet bills ·')).length).toBe(2)
    expect(lines.find((l) => l.memo === 'Outlet bills · Restaurant · drinks')?.department).toBe(
      'beverage',
    )
  })

  it('refuses to reverse a night audit journal and shows it as created by night audit', async () => {
    const [journal] = await journalOf(D)
    const view = await call<JournalDetail>(k.finance, 'ledger/journal', { id: journal?.id })
    expect(view.status).toBe(200)
    expect(view.data).toMatchObject({
      source: 'night_audit',
      hotelName: 'Kora Victoria Island',
      businessDate: D,
    })
    expect(view.data.can.reverse).toBe(false)
    const refused = await call(k.finance, 'ledger/reverseJournal', {
      id: journal?.id,
      idempotencyKey: newId(),
      date: D1,
      reason: 'Posted to the wrong hotel',
      approverMemberId: k.owner.memberId,
    })
    expect(refused.status).not.toBe(200)
  })

  describe('the next day', () => {
    beforeAll(async () => {
      // Finance corrects D's laundry on D + 1; Halden pays Acme's bill into Zenith.
      const corrected = await call(k.finance, 'postings/void', {
        idempotencyKey: newId(),
        postingId: laundryId,
        reason: 'Duplicate laundry posting',
      })
      if (corrected.status !== 200)
        throw new Error(`correction failed: ${JSON.stringify(corrected.data)}`)
      const imported = await importFile(t, k.finance, {
        propertyId: k.vi.id,
        kind: 'bank_statement',
        bankAccountId: k.zenith.id,
        csv: statementCsv([
          { date: D1, narration: 'TRF FROM ACME LEDGER TEST', credit: '50,000.00' },
        ]),
      })
      if (imported.applied.status !== 200) throw new Error('import failed')
      const listed = await call<{ items: { id: string; narration: string }[] }>(
        k.finance,
        'matching/lines/list',
        { propertyId: k.vi.id, pageSize: 100 },
      )
      const line = listed.data.items.find((l) => l.narration.startsWith('TRF FROM ACME LEDGER'))
      const received = await call(k.finance, 'cityLedger/receive', {
        idempotencyKey: newId(),
        lineId: line?.id,
        accountId: acme.id,
        propertyId: k.vi.id,
      })
      if (received.status !== 200)
        throw new Error(`receipt failed: ${JSON.stringify(received.data)}`)
      // Laundry and cash at the hotel lose their accounts: today's land in Suspense.
      await t.db.delete(ledgerMappings).where(
        and(
          eq(ledgerMappings.entityId, k.hospitality.id),
          sql`(${ledgerMappings.kind} = 'charge_code' and ${ledgerMappings.key} = 'laundry')
              or (${ledgerMappings.kind} = 'payment_method' and ${ledgerMappings.key} = ${`${k.vi.id}:cash`})`,
        ),
      )
      const more = await charge(t, k.frontDesk, guestStay, { unitGross: '5000' })
      if (more.status !== 200) throw new Error('laundry failed')
      await take(t, k.frontDesk, guestStay, [{ method: 'cash', amount: '5000' }], {
        businessDate: D1,
      })
      await closeDay(k.vi.id, D1)
    }, 120_000)

    it('posts once when two jobs run at the same time', async () => {
      const results = await Promise.all([postDay(t.db, day(D1)), postDay(t.db, day(D1))])
      expect(results.map((r) => r.status).sort()).toEqual(['already', 'posted'])
      expect(await journalOf(D1)).toHaveLength(1)
    })

    it('posts the correction, the receipt, and the unmapped items to Suspense by name', async () => {
      const [journal] = await journalOf(D1)
      const lines = await linesOf(journal?.id as string)
      expect(lines.some((l) => l.memo?.startsWith('Guest ledger · Corrections · Laundry'))).toBe(
        true,
      )
      const zenith = await t.db.execute<{ account_id: string }>(sql`
        select account_id from ledger_mappings where entity_id = ${k.hospitality.id}::uuid
          and kind = 'bank_account' and key = ${k.zenith.id}`)
      const receipt = lines.filter((l) => l.memo?.startsWith('City ledger receipts'))
      expect(receipt).toHaveLength(2)
      expect(receipt.find((l) => Number(l.debit) > 0)?.debit).toBe('50000.00')
      if (zenith.rows[0]) {
        expect(receipt.find((l) => Number(l.debit) > 0)?.accountId).toBe(zenith.rows[0].account_id)
      }
      const suspense = await roleId(k.hospitality.id, 'suspense')
      const unmapped = lines.filter((l) => l.unmappedKind)
      expect(unmapped.every((l) => l.accountId === suspense)).toBe(true)
      expect(unmapped.map((l) => `${l.unmappedKind}:${l.unmappedKey}`)).toEqual(
        expect.arrayContaining(['charge_code:laundry', `payment_method:${k.vi.id}:cash`]),
      )
      expect(unmapped.find((l) => l.unmappedKind === 'charge_code')?.memo).toMatch(
        /^Not mapped: Laundry/,
      )
      const totals = lines.reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0)
      expect(totals.toFixed(2)).toBe('0.00')
    })

    it('shows Suspense on the Ledger page until it is mapped, and counts items', async () => {
      const overview = await call<LedgerOverview>(k.finance, 'ledger/overview', {})
      const company = overview.data.companies.find((c) => c.id === k.hospitality.id)
      expect(Number(company?.suspense.balance)).not.toBe(0)
      expect(company?.suspense.items).toBeGreaterThanOrEqual(2)
      expect(company?.suspense.chargeCodesOnly).toBe(false)
    })
  })

  describe('a locked month', () => {
    it('blocks the post with one exception, and posts once the month reopens', async () => {
      await t.db.insert(ledgerPeriods).values({
        organizationId: k.orgId,
        entityId: k.phLtd.id,
        month: D.slice(0, 7),
        status: 'locked',
        lockedAt: new Date(),
        lockedByName: 'Kunle Ade',
      })
      await closeDay(k.ph.id, D)
      expect(await postDay(t.db, day(D, k.ph.id))).toMatchObject({ status: 'blocked' })
      expect(await postDay(t.db, day(D, k.ph.id))).toMatchObject({ status: 'blocked' })
      const events = await auditFor(t, k.orgId, 'journal.post_blocked', k.phLtd.id)
      expect(events).toHaveLength(1)
      expect(events[0]?.after).toMatchObject({
        exception: 'ledger_post_blocked',
        hotelName: 'Kora Port Harcourt',
        businessDate: D,
      })
      await t.db
        .update(ledgerPeriods)
        .set({ status: 'open' })
        .where(eq(ledgerPeriods.entityId, k.phLtd.id))
      // A quiet hotel: nothing on its books that day, so no journal.
      expect((await postDay(t.db, day(D, k.ph.id))).status).toBe('nothing')
    })

    it('names a company with no invoice prefix once, for the owner’s report', async () => {
      const [counter] = await t.db
        .delete(invoiceCounters)
        .where(eq(invoiceCounters.entityId, k.phLtd.id))
        .returning()
      try {
        await closeDay(k.ph.id, D1)
        expect((await postDay(t.db, day(D1, k.ph.id))).status).toBe('no_numbering')
        expect((await postDay(t.db, day(D1, k.ph.id))).status).toBe('no_numbering')
        const events = (await auditFor(t, k.orgId, 'journal.post_blocked', k.phLtd.id)).filter(
          (e) => (e.after as { reason?: string }).reason === 'no_numbering',
        )
        expect(events).toHaveLength(1)
        expect(events[0]?.after).toMatchObject({
          exception: 'ledger_post_blocked',
          hotelName: 'Kora Port Harcourt',
          businessDate: D1,
        })
      } finally {
        if (counter) await t.db.insert(invoiceCounters).values(counter)
      }
    })

    it('never posts a day the opening balances already hold', async () => {
      // Kora PH Ltd's opening balances as of D + 1: its closed D + 1 is in them.
      const [opening] = await t.db
        .insert(ledgerJournals)
        .values({
          organizationId: k.orgId,
          entityId: k.phLtd.id,
          date: D1,
          source: 'opening',
          memo: 'Opening balances',
          totalDebit: '1000.00',
          totalCredit: '1000.00',
          draftedByName: 'Kunle Ade',
          idempotencyKey: newId(),
        })
        .returning({ id: ledgerJournals.id })
      const line = (number: string, debit: string, credit: string, lineNo: number) =>
        accountIdOf(k.phLtd.id, number).then((accountId) => ({
          organizationId: k.orgId,
          entityId: k.phLtd.id,
          journalId: opening?.id as string,
          lineNo,
          accountId,
          debit,
          credit,
        }))
      await t.db
        .insert(ledgerJournalLines)
        .values([
          await line('1010', '1000.00', '0.00', 1),
          await line('1110', '0.00', '1000.00', 2),
        ])
      await t.db
        .update(ledgerJournals)
        .set({ status: 'posted', number: 'JE-KPH-OPEN-TEST', postedAt: new Date(), version: 2 })
        .where(eq(ledgerJournals.id, opening?.id as string))
      expect((await postDay(t.db, day(D1, k.ph.id))).status).toBe('before_opening')
      const scan = await backfillLedger(t.db, { organizationId: k.orgId, entityId: k.phLtd.id })
      expect(scan.results).toHaveLength(0)
      expect(await journalOf(D1, k.ph.id)).toHaveLength(0)
    })
  })

  describe('backfill and queueing', () => {
    it('posts every closed date not yet posted, and skips the posted ones', async () => {
      await closeDay(k.vi.id, D2)
      const first = await backfillLedger(t.db, { organizationId: k.orgId })
      expect(first.posted).toBe(1)
      expect(await journalOf(D2)).toHaveLength(1)
      const second = await backfillLedger(t.db, { organizationId: k.orgId })
      expect(second.posted).toBe(0)
      const [event] = await auditFor(t, k.orgId, 'ledger.backfilled', k.hospitality.id)
      expect(event?.after).toMatchObject({ from: D2, to: D2, journals: 1 })
    })

    it('queues the day after the roll only while finance is on', async () => {
      const sent: unknown[] = []
      const queue = {
        send: async (_name: string, data: unknown) => sent.push(data),
      } as unknown as JobQueue
      expect(await queuePostDay(t.db, queue, day(D2))).toBe(true)
      expect(sent).toEqual([day(D2)])
      await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'off', reason: 'Test' })
      try {
        expect(await queuePostDay(t.db, queue, day(D2))).toBe(false)
        expect(sent).toHaveLength(1)
        expect((await postDay(t.db, day(D2))).status).toBe('finance_off')
      } finally {
        await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'on', reason: 'Test' })
      }
    })
  })

  describe('reports', () => {
    it("shows the hotel's P&L by department for the month and the year to date", async () => {
      const pnl = await report(k.finance, { report: 'profit_and_loss', date: D })
      expect(pnl.status).toBe(200)
      expect(pnl.data.canCompanyWide).toBe(true)
      expect(pnl.data.companyWide).toBe(false)
      expect(pnl.data.tables.map((x) => x.title)).toEqual(
        expect.arrayContaining(['Rooms', 'Totals']),
      )
      const revenue = pnl.data.figures.find((f) => f.label === 'Revenue')
      expect(Number(revenue?.value)).toBeGreaterThan(0)
      const company = await report(k.finance, {
        report: 'profit_and_loss',
        date: D,
        companyWide: true,
      })
      expect(company.data.companyWide).toBe(true)
      const empty = await report(k.finance, { report: 'profit_and_loss', date: '2026-10-01' })
      expect(empty.data.empty).toBe('Nothing posted for October 2026 yet.')
    })

    it('gives the GM their own hotel only, never the company total', async () => {
      const own = await report(k.gm, { report: 'profit_and_loss', date: D })
      expect(own.status).toBe(200)
      expect(own.data.canCompanyWide).toBe(false)
      const company = await report(k.gm, { report: 'profit_and_loss', date: D, companyWide: true })
      expect(company.status).toBe(403)
      expect((await report(k.gm, { report: 'trial_balance', date: D })).status).toBe(403)
      expect((await report(k.gm, { report: 'account_detail', date: D })).status).toBe(403)
      expect((await report(k.frontDesk, { report: 'profit_and_loss', date: D })).status).toBe(403)
    })

    it("runs an account's balance from its opening to its closing", async () => {
      const accountId = await accountIdOf(k.hospitality.id, '1210')
      const detail = await report(k.finance, { report: 'account_detail', date: D, accountId })
      expect(detail.status).toBe(200)
      expect(detail.data.account?.id).toBe(accountId)
      const figure = (label: string) =>
        Number(detail.data.figures.find((f) => f.label === label)?.value)
      const rows = detail.data.tables[0]?.rows ?? []
      expect(rows.length).toBeGreaterThan(0)
      const closing = figure('Opening balance') + figure('Debits') - figure('Credits')
      expect(closing.toFixed(2)).toBe(figure('Closing balance').toFixed(2))
      expect(Number(rows.at(-1)?.cells.balance).toFixed(2)).toBe(
        figure('Closing balance').toFixed(2),
      )
      // Another company's account isn't found here.
      const ph = await accountIdOf(k.phLtd.id, '1210')
      const wrong = await report(k.finance, { report: 'account_detail', date: D, accountId: ph })
      expect(wrong.status).toBe(404)
    })
  })

  it("keeps another group's hotels and ledger apart", async () => {
    const theirs = await report(k.other, { report: 'profit_and_loss', date: D })
    expect(theirs.status).not.toBe(200)
    expect(
      (await postDay(t.db, { organizationId: k.otherOrgId, propertyId: k.vi.id, businessDate: D }))
        .status,
    ).toBe('no_close')
    const postings = await t.db
      .select({ id: folioPostings.id })
      .from(folioPostings)
      .where(eq(folioPostings.organizationId, k.otherOrgId))
    expect(postings).toHaveLength(0)
  })
})
