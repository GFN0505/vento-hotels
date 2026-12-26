// Data import through the real HTTP flow (spec: docs/specs/stage-1-data-import.md): each kind's
// preview with row problems and rows already in Vento, apply once (twice is the same), the
// reservations import under the inventory lock (full nights are problems, a night sold meanwhile is
// a conflict), deposits brought forward, opening balances by their old dates, undo that keeps what
// someone used, permissions and isolation. Kora Victoria Island from the booking fixtures: Deluxe
// King (6 rooms), Executive King (3), BAR and BB, business date 25 Nov 2026.
import {
  addDays,
  DATA_IMPORT_COLUMNS,
  type DataImportJob,
  type DataImportKind,
  type DataImportUndoPlan,
  newId,
  type Page,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../../approvals/testing.ts'
import { addAccount } from '../../city-ledger/testing.ts'
import { cityLedgerInvoices } from '../../db/schema/city-ledger.ts'
import { payments } from '../../db/schema/folios.ts'
import { reservations } from '../../db/schema/reservations.ts'
import { rooms } from '../../db/schema/rooms.ts'
import { setHotel } from '../../finance/testing.ts'
import { bookStay, rpc } from '../../reservations/change/testing.ts'
import { DAY, koraBooking } from '../../reservations/testing.ts'
import { limitTo, type Person, person } from '../../tenancy/testing.ts'
import { createTestApp } from '../../test/harness.ts'
import { toCsv } from '../csv.ts'
import { readXlsx } from '../xlsx.ts'

const url = process.env.TEST_DATABASE_URL

type K = Awaited<ReturnType<typeof koraBooking>>

describe.skipIf(!url)('data import', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: K

  beforeAll(async () => {
    k = await koraBooking(t)
    await setHotel(t, k.vi.id, { businessDate: DAY, liveSince: null })
  })

  // A file in the kind's template columns: each row's cells by column key.
  function file(kind: DataImportKind, rows: Record<string, string>[]) {
    const columns = DATA_IMPORT_COLUMNS[kind]
    return toCsv([
      columns.map((c) => c.header),
      ...rows.map((row) => columns.map((c) => row[c.key] ?? '')),
    ])
  }
  const upload = (who: Person, kind: DataImportKind, csv: string, propertyId = k.vi.id) =>
    rpc<DataImportJob>(t, who.cookie, 'dataImport/create', {
      propertyId,
      kind,
      fileName: `${kind}.csv`,
      content: Buffer.from(csv, 'utf8').toString('base64'),
    })
  const apply = (who: Person, jobId: string, skipProblems = false, key = newId()) =>
    rpc<DataImportJob>(t, who.cookie, 'dataImport/apply', {
      idempotencyKey: key,
      jobId,
      skipProblems,
    })
  const undo = (who: Person, jobId: string, reason = 'Wrong file from the old system') =>
    rpc<DataImportJob>(t, who.cookie, 'dataImport/undo', { idempotencyKey: newId(), jobId, reason })
  async function imported(who: Person, kind: DataImportKind, rows: Record<string, string>[]) {
    const job = await upload(who, kind, file(kind, rows))
    expect(job.status, job.data.problems?.[0]?.message).toBe(200)
    const done = await apply(who, job.data.id, true)
    expect(done.status).toBe(200)
    return done.data
  }

  it('previews rooms with each problem on its row, then imports them once', async () => {
    const job = await upload(
      k.gm,
      'rooms',
      file('rooms', [
        { number: '901', roomType: 'DLK', floor: '9', features: 'Sea view; Balcony' },
        { number: '902', roomType: 'dlk', floor: '9', accessible: 'yes' },
        { number: '903', roomType: 'EXEC', floor: '9' },
        { number: '901', roomType: 'DLK', floor: '9' },
        { number: '904', roomType: 'DLK', floor: 'nine' },
      ]),
    )
    expect(job.status).toBe(200)
    expect(job.data.counts).toMatchObject({ rows: 5, ready: 2, problems: 3, duplicates: 0 })
    expect(job.data.problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          row: 4,
          column: 'Room type code',
          value: 'EXEC',
          message: "Room type EXEC doesn't exist at Kora Victoria Island. Did you mean EXK?",
        }),
        expect.objectContaining({ row: 5, message: 'Room 901 appears twice (row 2)' }),
        expect.objectContaining({ row: 6, column: 'Floor', value: 'nine' }),
      ]),
    )
    expect(job.data.preview[0]?.cells).toEqual(['901', 'Deluxe King', '9', 'Sea view, Balcony'])
    // Problems block the import until skipped.
    expect((await apply(k.gm, job.data.id)).data).toMatchObject({
      data: { code: 'IMPORT_HAS_PROBLEMS' },
    })
    const key = newId()
    const done = await apply(k.gm, job.data.id, true, key)
    expect(done.status).toBe(200)
    expect(done.data).toMatchObject({ status: 'applied', counts: { applied: 2, problems: 3 } })
    const again = await apply(k.gm, job.data.id, true, key)
    expect(again.data.counts.applied).toBe(2)
    const made = await t.db.select().from(rooms).where(eq(rooms.propertyId, k.vi.id))
    expect(made.filter((r) => r.number === '901' || r.number === '902')).toHaveLength(2)
    expect(made.find((r) => r.number === '902')?.accessible).toBe(true)
    // The same file again: every room is already in Vento.
    const second = await upload(
      k.gm,
      'rooms',
      file('rooms', [{ number: '901', roomType: 'DLK', floor: '9' }]),
    )
    expect(second.data.duplicates[0]?.message).toBe('Room 901 is already at Kora Victoria Island')
    const [uploaded] = await auditFor(t, k.orgId, 'data_import.applied')
    expect(uploaded?.after).toMatchObject({ kind: 'rooms', applied: 2 })
  })

  it('undoes rooms with no history', async () => {
    const done = await imported(k.gm, 'rooms', [{ number: '951', roomType: 'DLK', floor: '9' }])
    const undone = await undo(k.gm, done.id)
    expect(undone.data).toMatchObject({ status: 'undone', undo: { removed: 1, kept: [] } })
    const left = await t.db
      .select()
      .from(rooms)
      .where(and(eq(rooms.propertyId, k.vi.id), eq(rooms.number, '951')))
    expect(left).toHaveLength(0)
  })

  it('refuses a row that fails in its own way and imports the rest', async () => {
    const job = await upload(
      k.gm,
      'rooms',
      file('rooms', [
        { number: '961', roomType: 'DLK', floor: '9' },
        { number: '962', roomType: 'DLK', floor: '9' },
      ]),
    )
    // A value the database refuses where the service expects none (a floor past smallint).
    await t.db.execute(
      sql`update import_rows set normalized = jsonb_set(normalized, '{floor}', '99999'::jsonb)
          where job_id = ${job.data.id}::uuid and row_number = 2`,
    )
    const done = await apply(k.gm, job.data.id)
    expect(done.status).toBe(200)
    expect(done.data.counts).toMatchObject({ applied: 1, conflicts: 1 })
    expect(done.data.conflicts[0]).toEqual({
      row: 2,
      message: "This row couldn't be imported. Check it, then import it on its own.",
    })
  })

  it('keeps a guest edited since the import when undoing', async () => {
    const done = await imported(k.gm, 'guests', [
      { firstName: 'Edited', lastName: 'Later', email: 'edited.later@example.com' },
    ])
    await t.db.execute(
      sql`update guests set title = 'Dr', updated_at = now() + interval '1 second' where email = 'edited.later@example.com'`,
    )
    const undone = await undo(k.gm, done.id)
    expect(undone.data.undo).toMatchObject({ removed: 0 })
    expect(undone.data.undo?.kept[0]?.message).toBe('Edited Later was changed since')
  })

  it('flags guests already in Vento by phone or email, never changing them', async () => {
    const first = await imported(k.gm, 'guests', [
      { firstName: 'Daniel', lastName: 'Mensah', phone: '+233 24 555 0123', nationality: 'gh' },
    ])
    expect(first.counts.applied).toBe(1)
    const job = await upload(
      k.gm,
      'guests',
      file('guests', [
        { firstName: 'D.', lastName: 'Mensah', phone: '+233245550123' },
        { firstName: 'Daniel', lastName: 'Mensah', email: 'daniel.other@example.com' },
        { firstName: 'Amaka', lastName: 'Eze', phone: '0803 12' },
        { firstName: 'Amaka', lastName: 'Eze', email: 'AMAKA@example.com' },
        { firstName: 'Amaka', lastName: 'Eze', email: 'amaka@example.com' },
      ]),
    )
    expect(job.data.counts).toMatchObject({ ready: 2, duplicates: 2, problems: 1 })
    expect(job.data.duplicates).toEqual([
      { row: 2, message: 'Already in Vento: Daniel Mensah (same phone)' },
      { row: 3, message: 'Check: same name as Daniel Mensah, already in Vento' },
      { row: 6, message: 'Same person as row 5 (same email)' },
    ])
    expect(job.data.problems[0]).toMatchObject({ row: 4, column: 'Phone', value: '0803 12' })
    const done = await apply(k.gm, job.data.id, true)
    expect(done.data.counts.applied).toBe(2)
    expect(done.data.summary).toContainEqual({
      label: 'Same name as a guest in Vento',
      value: '1 guest',
    })
    // An empty nationality is never guessed (B6).
    const saved = await t.db.execute<{ nationality: string | null }>(
      sql`select nationality from guests where organization_id = ${k.orgId}::uuid
          and lower(email) in ('daniel.other@example.com', 'amaka@example.com')`,
    )
    expect(saved.rows).toEqual([{ nationality: null }, { nationality: null }])
    const undone = await undo(k.gm, done.data.id)
    expect(undone.data.undo?.removed).toBe(2)
  })

  it('imports companies through the account services, credit only with the right to set it', async () => {
    const csv = file('companies', [
      {
        name: 'Lagoon Logistics Ltd',
        tin: '20394857-0001',
        paysFor: 'Room nights',
        creditLimit: '₦2,000,000.00',
        terms: '45',
      },
      { name: 'Harbour Foods Ltd', paysFor: 'Everything' },
      { name: 'No Tin Ltd', paysFor: 'Room nights', creditLimit: '500000' },
      { name: 'Odd Ltd', paysFor: 'Sometimes' },
    ])
    // A GM manages accounts but doesn't set credit.
    const byGm = await upload(k.gm, 'companies', csv)
    expect(byGm.data.problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 2, column: 'Credit limit' }),
        expect.objectContaining({ row: 4, message: 'A credit limit needs the TIN' }),
        expect.objectContaining({ row: 5, column: 'Pays for' }),
      ]),
    )
    const job = await upload(k.finance, 'companies', csv)
    expect(job.data.counts).toMatchObject({ ready: 2, problems: 2 })
    const done = await apply(k.finance, job.data.id, true)
    expect(done.data.counts.applied).toBe(2)
    const accounts = await t.db.execute<{
      name: string
      credit_limit: string
      payment_terms_days: number
    }>(
      sql`select name, credit_limit, payment_terms_days from corporate_accounts
          where organization_id = ${k.orgId}::uuid and name in ('Lagoon Logistics Ltd', 'Harbour Foods Ltd') order by name`,
    )
    expect(accounts.rows).toEqual([
      { name: 'Harbour Foods Ltd', credit_limit: '0.00', payment_terms_days: 30 },
      { name: 'Lagoon Logistics Ltd', credit_limit: '2000000.00', payment_terms_days: 45 },
    ])
    const [credit] = await auditFor(t, k.orgId, 'corporate_account.credit_changed')
    expect(credit?.reason).toBe('Imported from the old system')
    const again = await upload(k.finance, 'companies', csv)
    expect(again.data.duplicates[0]?.message).toMatch(
      /^Already in Vento: Lagoon Logistics Ltd \(CL-\d{4}\)$/,
    )
  })

  it('brings opening balances in by their old dates, once, and voids them on undo', async () => {
    const acme = await addAccount(t, k.orgId, { name: 'Acme Opening Ltd', number: 900 })
    const vi = 'Kora Victoria Island'
    const rows = [
      {
        company: acme.name,
        hotel: vi,
        invoice: 'VI/2610/0214',
        date: '12/10/2026',
        amount: '3,720,000.00',
      },
      {
        company: `CL-${String(acme.number).padStart(4, '0')}`,
        hotel: 'kora ikeja gra',
        invoice: 'VI/2611/0362',
        date: '2026-11-02',
        amount: '2160000',
      },
      { company: acme.name, hotel: vi, invoice: 'VI/2611/0400', date: '31/11/2026', amount: '100' },
    ]
    // Opening balances need the right to set credit: not the GM.
    expect((await upload(k.gm, 'opening_balances', file('opening_balances', rows))).status).toBe(
      403,
    )
    const job = await upload(k.finance, 'opening_balances', file('opening_balances', rows))
    expect(job.data.problems).toEqual([
      expect.objectContaining({ row: 4, column: 'Invoice date', message: 'Not a real date' }),
    ])
    const done = await apply(k.finance, job.data.id, true)
    expect(done.data.summary).toContainEqual({ label: 'Total outstanding', value: '₦5,880,000.00' })
    const invoices = await t.db
      .select({
        date: cityLedgerInvoices.issueDate,
        legacy: cityLedgerInvoices.legacyNumber,
        job: cityLedgerInvoices.importJobId,
        hotel: cityLedgerInvoices.propertyId,
        businessDate: cityLedgerInvoices.businessDate,
      })
      .from(cityLedgerInvoices)
      .where(eq(cityLedgerInvoices.accountId, acme.id))
    // Each at its hotel, from the business date it was brought in on.
    expect(invoices.map((i) => [i.legacy, i.date, i.job, i.hotel, i.businessDate])).toEqual(
      expect.arrayContaining([
        ['VI/2610/0214', '2026-10-12', done.data.id, k.vi.id, DAY],
        ['VI/2611/0362', '2026-11-02', done.data.id, k.ikeja.id, DAY],
      ]),
    )
    const again = await upload(
      k.finance,
      'opening_balances',
      file('opening_balances', rows.slice(0, 1)),
    )
    expect(again.data.duplicates[0]?.message).toBe(
      'Acme Opening Ltd already has VI/2610/0214 in Vento',
    )
    const plan = await rpc<DataImportUndoPlan>(t, k.finance.cookie, 'dataImport/undoPlan', {
      jobId: done.data.id,
    })
    expect(plan.data).toEqual({ removed: 2, kept: [], money: '5880000.00' })
    await undo(k.finance, done.data.id)
    const after = await t.db
      .select({ status: cityLedgerInvoices.status })
      .from(cityLedgerInvoices)
      .where(eq(cityLedgerInvoices.accountId, acme.id))
    expect(after.every((i) => i.status === 'void')).toBe(true)
  })

  it('needs a hotel of the importing hotel’s company on every opening balance, in plain words', async () => {
    const acme = await addAccount(t, k.orgId, { name: 'Acme Hotel Check Ltd', number: 901 })
    const row = (hotel: string, invoice: string) => ({
      company: acme.name,
      hotel,
      invoice,
      date: '2026-11-02',
      amount: '50000',
    })
    const job = await upload(
      k.finance,
      'opening_balances',
      file('opening_balances', [
        row('', 'OLD/1'),
        row('Kora Lekki', 'OLD/2'),
        row('Kora Port Harcourt', 'OLD/3'),
        row('Kora Victoria Island', 'OLD/4'),
      ]),
    )
    expect(job.data.counts).toMatchObject({ rows: 4, ready: 1, problems: 3 })
    expect(job.data.problems).toEqual([
      expect.objectContaining({ row: 2, column: 'Hotel', message: "Enter the hotel it's owed at" }),
      expect.objectContaining({
        row: 3,
        column: 'Hotel',
        message: 'No hotel called Kora Lekki among the hotels you work at',
      }),
      expect.objectContaining({
        row: 4,
        column: 'Hotel',
        message:
          'Kora Port Harcourt belongs to Kora PH Ltd, not Kora Hospitality Ltd. Import it from Kora Port Harcourt.',
      }),
    ])
    expect(job.data.preview[0]?.cells.slice(0, 2)).toEqual([
      'Acme Hotel Check Ltd · CL-0901',
      'Kora Victoria Island',
    ])
  })

  it('refuses a hotel outside the importer’s access as unknown', async () => {
    const acme = await addAccount(t, k.orgId, { name: 'Acme Access Ltd', number: 902 })
    const viOnly = await person(t, k.orgId, 'Ngozi Viola', 'finance')
    await limitTo(t, k.owner, viOnly, [k.vi.id])
    const job = await upload(
      viOnly,
      'opening_balances',
      file('opening_balances', [
        {
          company: acme.name,
          hotel: 'Kora Ikeja GRA',
          invoice: 'OLD/9',
          date: '2026-11-02',
          amount: '50000',
        },
      ]),
    )
    expect(job.data.problems[0]).toMatchObject({
      column: 'Hotel',
      message: 'No hotel called Kora Ikeja GRA among the hotels you work at',
    })
  })

  describe('future reservations', () => {
    const arrival = addDays(DAY, 30)
    const row = (n: number, extra: Record<string, string> = {}) => ({
      reference: `OLD-${n}`,
      firstName: 'Guest',
      lastName: `Number${n}`,
      phone: `+23480355${String(n).padStart(5, '0')}`,
      arrival,
      departure: addDays(arrival, 2),
      roomType: 'EXK',
      ratePlan: 'BAR',
      ...extra,
    })

    it('books each row under the lock, refuses full nights and brings deposits forward', async () => {
      const job = await upload(
        k.gm,
        'reservations',
        file('reservations', [
          row(1, {
            deposit: '150,000.00',
            depositDate: '20/11/2026',
            depositMethod: 'Transfer',
            depositReference: 'FT26112045',
          }),
          row(2, { rate: '190000' }),
          row(3),
          row(4),
          row(5, { roomType: 'DLK', rate: '250000' }),
          row(6, { ratePlan: 'BBB' }),
        ]),
      )
      expect(job.status).toBe(200)
      // Executive King has 3 rooms: the fourth row doesn't fit.
      expect(job.data.problems).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            row: 5,
            message: expect.stringMatching(/^Executive King is full on .* \(3 of 3\)$/),
          }),
          expect.objectContaining({ row: 6, message: expect.stringContaining('is above BAR') }),
          expect.objectContaining({ row: 7, message: expect.stringContaining('Rate plan BBB') }),
        ]),
      )
      const done = await apply(k.gm, job.data.id, true)
      expect(done.data.counts).toMatchObject({ applied: 3, conflicts: 0 })
      expect(done.data.summary).toContainEqual({
        label: 'Deposits brought forward',
        value: '₦150,000.00 · 1 reservation',
      })
      const booked = await t.db
        .select()
        .from(reservations)
        .where(and(eq(reservations.propertyId, k.vi.id), eq(reservations.source, 'imported')))
      expect(booked.map((r) => r.sourceReference).sort()).toEqual(['OLD-1', 'OLD-2', 'OLD-3'])
      const [deposit] = await t.db
        .select()
        .from(payments)
        .where(eq(payments.importJobId, done.data.id))
      expect(deposit).toMatchObject({
        method: 'brought_forward',
        shiftId: null,
        amount: '150000.00',
        receivedOn: '2026-11-20',
        businessDate: DAY,
      })
      const held = await rpc<{ items: { number: string; paidBy: string }[] }>(
        t,
        k.gm.cookie,
        'deposits/list',
        {
          propertyId: k.vi.id,
        },
      )
      expect(held.data.items.find((d) => d.paidBy.startsWith('Brought forward'))).toBeTruthy()
      // The lower rate is an override with its reason.
      const [discount] = await auditFor(t, k.orgId, 'stay.discount_applied')
      expect(discount?.reason).toBe('Rate from the old system')
      // The same file again: already imported.
      const again = await upload(k.gm, 'reservations', file('reservations', [row(1)]))
      expect(again.data.duplicates[0]?.message).toMatch(/^Already imported as /)
    })

    it('refuses a deposit above what the stay costs', async () => {
      const day = addDays(DAY, 60)
      const done = await imported(k.gm, 'reservations', [
        row(25, {
          arrival: day,
          departure: addDays(day, 1),
          deposit: '5,000,000',
          depositDate: DAY,
        }),
      ])
      expect(done.counts).toMatchObject({ applied: 0, conflicts: 1 })
      expect(done.conflicts[0]?.message).toMatch(/^Deposit ₦5,000,000\.00 is more than the stay's /)
    })

    it('makes a row the desk sold meanwhile a conflict, never an overbooking', async () => {
      const day = addDays(DAY, 50)
      const job = await upload(
        k.gm,
        'reservations',
        file('reservations', [row(20, { arrival: day, departure: addDays(day, 1) })]),
      )
      expect(job.data.problems).toEqual([])
      expect(job.data.counts.ready).toBe(1)
      for (let i = 0; i < 3; i++) {
        await bookStay(t, k.frontDesk.cookie, k.vi.id, {
          roomTypeId: k.types.exk.id,
          ratePlanId: k.bar.id,
          arrival: day,
          departure: addDays(day, 1),
        })
      }
      const done = await apply(k.gm, job.data.id)
      expect(done.data.counts).toMatchObject({ applied: 0, conflicts: 1 })
      expect(done.data.conflicts[0]?.message).toMatch(/Executive King/)
    })

    it('refuses deposits once the hotel is live', async () => {
      await setHotel(t, k.vi.id, { liveSince: '2026-11-16' })
      const job = await upload(
        k.gm,
        'reservations',
        file('reservations', [row(30, { deposit: '1000', depositDate: DAY })]),
      )
      expect(job.data.problems[0]?.message).toBe(
        'Kora Victoria Island is live. Take deposits at the desk.',
      )
      await setHotel(t, k.vi.id, { liveSince: null })
    })

    it('undoes untouched bookings, reverses their deposits, keeps the changed ones', async () => {
      const day = addDays(DAY, 70)
      const done = await imported(k.gm, 'reservations', [
        row(40, { arrival: day, departure: addDays(day, 2), deposit: '50000', depositDate: DAY }),
        row(41, { arrival: day, departure: addDays(day, 2) }),
      ])
      expect(done.counts.applied).toBe(2)
      const [kept] = await t.db
        .select()
        .from(reservations)
        .where(
          and(eq(reservations.propertyId, k.vi.id), eq(reservations.sourceReference, 'OLD-41')),
        )
      await rpc(t, k.gm.cookie, 'reservations/cancel', {
        idempotencyKey: newId(),
        reservationId: kept?.id,
        version: 1,
        reason: 'guest_request',
      })
      const plan = await rpc<DataImportUndoPlan>(t, k.gm.cookie, 'dataImport/undoPlan', {
        jobId: done.id,
      })
      expect(plan.data).toMatchObject({ removed: 1, money: '50000.00' })
      expect(plan.data.kept[0]?.message).toMatch(/was cancelled$/)
      const undone = await undo(k.gm, done.id)
      expect(undone.data.undo).toMatchObject({ removed: 1 })
      const [gone] = await t.db
        .select()
        .from(reservations)
        .where(
          and(eq(reservations.propertyId, k.vi.id), eq(reservations.sourceReference, 'OLD-40')),
        )
      expect(gone?.status).toBe('cancelled')
      const moves = await t.db.select().from(payments).where(eq(payments.importJobId, done.id))
      expect(moves.map((p) => p.direction).sort()).toEqual(['in', 'out'])
      // Its nights are free again: three Executive Kings sell on that day.
      for (let i = 0; i < 3; i++) {
        await bookStay(t, k.frontDesk.cookie, k.vi.id, {
          roomTypeId: k.types.exk.id,
          ratePlanId: k.bar.id,
          arrival: day,
          departure: addDays(day, 1),
        })
      }
      // Undoing again is the same answer; too late after 24 hours.
      expect((await undo(k.gm, done.id)).data.status).toBe('undone')
    })
  })

  it('needs Import data, a personal sign-in and the hotel; another group sees nothing', async () => {
    const csv = file('guests', [{ firstName: 'Ada', lastName: 'Obi', phone: '08035550111' }])
    const signed = await t.signUp('Other Owner')
    await t.createOrganization(signed.cookie, 'Another Group')
    const outsider = { ...signed, memberId: '' } as Person
    expect((await upload(k.frontDesk, 'guests', csv)).status).toBe(403)
    expect((await upload(outsider, 'guests', csv)).status).not.toBe(200)
    const job = await upload(k.gm, 'guests', csv)
    expect(
      (await rpc(t, outsider.cookie, 'dataImport/get', { jobId: job.data.id })).status,
    ).not.toBe(200)
    const list = await rpc<Page<DataImportJob>>(t, k.gm.cookie, 'dataImport/list', {
      propertyId: k.vi.id,
    })
    expect(list.data.items.length).toBeGreaterThan(0)
    expect(list.data.items.every((item) => item.propertyId === k.vi.id)).toBe(true)
    // Statement imports never list data imports.
    const statements = await rpc<Page<{ kind: string }>>(
      t,
      k.finance.cookie,
      'matching/imports/list',
      {
        propertyId: k.vi.id,
      },
    )
    expect(
      statements.data.items.every((item) =>
        ['bank_statement', 'terminal_report'].includes(item.kind),
      ),
    ).toBe(true)
  })

  it('refuses an undo after 24 hours', async () => {
    const done = await imported(k.gm, 'guests', [
      { firstName: 'Late', lastName: 'Undo', email: 'late@example.com' },
    ])
    await t.db.execute(
      sql`update import_jobs set applied_at = now() - interval '25 hours' where id = ${done.id}::uuid`,
    )
    const late = await undo(k.gm, done.id)
    expect(late.data).toMatchObject({ data: { code: 'IMPORT_UNDO_EXPIRED' } })
  })

  it('gives a template per kind with the hotel’s own codes, readable by the importer', async () => {
    const template = await rpc<{ fileName: string; base64: string }>(
      t,
      k.gm.cookie,
      'dataImport/template',
      {
        propertyId: k.vi.id,
        kind: 'reservations',
        format: 'xlsx',
      },
    )
    expect(template.data.fileName).toBe('future-reservations-template.xlsx')
    const [header, example] = readXlsx(Buffer.from(template.data.base64, 'base64'))
    expect(header).toEqual(DATA_IMPORT_COLUMNS.reservations.map((c) => c.header))
    expect(example?.[7]).toBe('STQ')
    expect(example?.[8]).toBe('BAR')
  })
})
