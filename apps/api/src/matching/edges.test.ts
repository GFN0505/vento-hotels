// Payment matching's edges (review of brick 11): another group, a member limited to the other hotel
// of a shared account, the out-of-window reason, a foreign-currency account, a moved payment, and
// races: the automatic matcher against a person, and undoing an import against a match.
import {
  addDays,
  type BankAccountView,
  type Candidate,
  type FolioPage,
  type ImportJobView,
  type MatchView,
  newId,
  type Page,
  type StatementLineView,
} from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { paymentMethodSettings } from '../db/schema/finance.ts'
import { paymentMatchLines } from '../db/schema/matching.ts'
import {
  folioOf,
  inHouse,
  type KoraFolios,
  koraFolios,
  openShift,
  take,
} from '../folios/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { importFile, nextReference, statementCsv } from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('payment matching edges', { timeout: 90_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios
  let ikejaFinance: Person
  let arrival = addDays(DAY, 40)

  beforeAll(async () => {
    k = await koraFolios(t)
    await openShift(t, k, k.frontDesk)
    // Kora Ikeja GRA's guests transfer into the same Zenith account.
    await t.db.insert(paymentMethodSettings).values({
      organizationId: k.orgId,
      propertyId: k.ikeja.id,
      method: 'bank_transfer',
      enabled: true,
      guestTransferAccountId: k.zenith.id,
    })
    ikejaFinance = await person(t, k.orgId, 'Ada Ikeja', 'finance')
    await limitTo(t, k.owner, ikejaFinance, [k.ikeja.id])
  })

  const booking = async () => {
    arrival = addDays(arrival, 1)
    return bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.stq.id,
      ratePlanId: k.bar.id,
      arrival,
      departure: addDays(arrival, 1),
    })
  }
  const transfer = async (stayId: string, amount: string, extra: Record<string, unknown> = {}) => {
    const reference = nextReference()
    const taken = await take(t, k.frontDesk, stayId, [
      { method: 'bank_transfer', amount, reference, ...extra },
    ])
    expect(taken.data.message ?? 'ok').toBe('ok')
    return { id: taken.data.payments[0]?.id ?? '', reference }
  }
  const statement = (rows: Parameters<typeof statementCsv>[0], accountId = k.zenith.id) =>
    importFile(t, k.finance, {
      propertyId: k.vi.id,
      kind: 'bank_statement',
      bankAccountId: accountId,
      csv: statementCsv(rows),
    })
  const lines = (who: Person, propertyId = k.vi.id) =>
    rpc<Page<StatementLineView>>(t, who.cookie, 'matching/lines/list', {
      propertyId,
      pageSize: 100,
    })
  const lineNamed = async (narration: string, who: Person = k.finance, propertyId = k.vi.id) => {
    const found = (await lines(who, propertyId)).data.items.find((l) => l.narration === narration)
    if (!found) throw new Error(`no line ${narration}`)
    return found
  }
  const match = (
    who: Person,
    paymentId: string,
    lineIds: string[],
    extra: Record<string, unknown> = {},
  ) =>
    rpc<MatchView>(t, who.cookie, 'matching/match', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      paymentId,
      lineIds,
      how: 'manual',
      ...extra,
    })
  const activeOn = async (lineId: string) =>
    (
      await t.db
        .select()
        .from(paymentMatchLines)
        .where(
          and(eq(paymentMatchLines.statementLineId, lineId), isNull(paymentMatchLines.releasedAt)),
        )
    ).length

  it('shows a shared account’s unmatched line at both hotels, its match only at the payment’s', async () => {
    const b = await booking()
    const paid = await transfer(b.stay.id, '41000')
    const narration = `TRF FROM SHARED ${newId().slice(-6)}`
    await statement([{ date: DAY, narration, credit: '41000' }])
    const atIkeja = await lineNamed(narration, ikejaFinance, k.ikeja.id)
    expect(atIkeja.sharedWith).toEqual(['Kora Victoria Island'])
    // Ada sees the line but none of Victoria Island's payments, and can't match or unmatch them.
    const found = await rpc<{ items: Candidate[] }>(t, ikejaFinance.cookie, 'matching/candidates', {
      propertyId: k.ikeja.id,
      lineId: atIkeja.id,
    })
    expect(found.data.items).toEqual([])
    const theirs = await rpc(t, ikejaFinance.cookie, 'matching/match', {
      idempotencyKey: newId(),
      propertyId: k.ikeja.id,
      paymentId: paid.id,
      lineIds: [atIkeja.id],
      how: 'manual',
    })
    expect(theirs.status).toBe(404)
    expect(
      (await rpc(t, ikejaFinance.cookie, 'matching/summary', { propertyId: k.vi.id })).status,
    ).toBe(404)
    const made = await match(k.gm, paid.id, [atIkeja.id])
    expect(made.status).toBe(200)
    const unmatch = await rpc(t, ikejaFinance.cookie, 'matching/unmatch', {
      idempotencyKey: newId(),
      matchId: made.data.id,
      reason: 'Not ours to unmatch',
    })
    expect(unmatch.status).toBe(404)
    // Matched, it's gone from Ikeja's queue and its Matched list.
    expect(
      (await lines(ikejaFinance, k.ikeja.id)).data.items.some((l) => l.id === atIkeja.id),
    ).toBe(false)
    const matched = await rpc<Page<MatchView>>(t, ikejaFinance.cookie, 'matching/matched/list', {
      propertyId: k.ikeja.id,
    })
    expect(matched.data.items).toEqual([])
  })

  it('keeps another group out of every read and write', async () => {
    const b = await booking()
    await transfer(b.stay.id, '42500')
    const narration = `TRF FROM ISOLATED ${newId().slice(-6)}`
    const job = await statement([{ date: DAY, narration, credit: '42500' }])
    const line = await lineNamed(narration)
    const as = (path: string, input: unknown) => rpc(t, k.other.cookie, path, input)
    expect((await as('matching/lines/list', { propertyId: k.vi.id })).status).toBe(404)
    expect(
      (await as('matching/candidates', { propertyId: k.otherHotel.id, lineId: line.id })).data,
    ).toMatchObject({ items: [] })
    expect((await as('imports/get', { jobId: job.created.data.id })).status).toBe(404)
    expect(
      (
        await as('matching/setAsideLine', {
          idempotencyKey: newId(),
          propertyId: k.otherHotel.id,
          lineId: line.id,
          category: 'other_income',
          reason: 'Not ours at all',
        })
      ).status,
    ).toBe(404)
  })

  it('asks for a reason when a line is outside the date window', async () => {
    const b = await booking()
    const paid = await transfer(b.stay.id, '43000')
    const narration = `LATE CREDIT ${newId().slice(-6)}`
    await statement([{ date: addDays(DAY, -5), narration, credit: '43000' }])
    const line = await lineNamed(narration)
    const bare = await match(k.gm, paid.id, [line.id])
    expect(bare.data.data?.code).toBe('OUT_OF_WINDOW_REASON_REQUIRED')
    expect(bare.data.message).toBe('Line is 5 days from the payment. Add a reason.')
    const done = await match(k.gm, paid.id, [line.id], { reason: 'Bank posted it late' })
    expect(done.status).toBe(200)
    const [event] = await auditFor(t, k.orgId, 'payment.matched', done.data.id)
    expect(event?.after).toMatchObject({ outOfWindowReason: 'Bank posted it late' })
  })

  it('matches a dollar transfer on its foreign amount, leaving the naira applied as it was', async () => {
    const usd = (
      await t.rpc<BankAccountView>(k.finance.cookie, 'bankAccounts/create', {
        propertyId: k.vi.id,
        bankName: 'Zenith Bank',
        accountNumber: '0123459012',
        accountName: 'Kora Hospitality Ltd',
        currency: 'USD',
        reason: 'Dollar transfers from abroad',
      })
    ).data
    const b = await booking()
    const paid = await transfer(b.stay.id, '300', { currency: 'USD' })
    const job = await statement(
      [{ date: DAY, narration: `NIP ${paid.reference}`, credit: '300.00' }],
      usd.id,
    )
    expect(job.applied.data.result).toMatchObject({ matched: 1 })
    const [event] = await auditFor(t, k.orgId, 'payment.matched')
    expect(event?.after).toMatchObject({ paymentId: paid.id, amount: '300.00', currency: 'USD' })
    const folio = await folioOf(t, k.frontDesk, b.stay.id)
    const row = folio.data.postings.items.find((p) => p.payment?.id === paid.id)
    expect(row?.payment).toMatchObject({
      amountNgn: '486000.00',
      match: { words: 'Matched · Zenith ••••9012 · 25 Nov' },
    })
  })

  it('keeps a match when its payment moves to Folio B', async () => {
    const guest = await inHouse(t, k, DAY, 4, 1)
    const paid = await transfer(guest.stay.id, '44000')
    await statement([{ date: DAY, narration: `NIP ${paid.reference}`, credit: '44000' }])
    await rpc(t, k.frontDesk.cookie, 'folios/addB', {
      stayId: guest.stay.id,
      payerName: 'Acme Ltd',
    })
    const folio = await folioOf(t, k.frontDesk, guest.stay.id)
    const posting = folio.data.postings.items.find((p) => p.payment?.id === paid.id)
    const moved = await rpc(t, k.frontDesk.cookie, 'postings/move', {
      idempotencyKey: newId(),
      postingIds: [posting?.id],
      toLetter: 'B',
      reason: 'Company pays',
    })
    expect(moved.status).toBe(200)
    const b = await rpc<FolioPage>(t, k.frontDesk.cookie, 'folios/get', {
      stayId: guest.stay.id,
      letter: 'B',
    })
    const there = b.data.postings.items.find((p) => p.payment?.id === paid.id && !p.reversedBy)
    expect(there?.payment?.match?.words).toBe('Matched · Zenith ••••4471 · 25 Nov')
  })

  it('lets a person or the automatic matcher have a line, never both', async () => {
    for (let run = 0; run < 4; run++) {
      const one = await booking()
      const two = await booking()
      const byHand = await transfer(one.stay.id, '8800')
      const reference = nextReference()
      const narration = `NIP RACE ${run} ${reference}`
      await statement([{ date: DAY, narration, credit: '8800' }])
      const line = await lineNamed(narration)
      // Taking the payment with the line's reference runs the matcher after it commits.
      const [person] = await Promise.all([
        match(k.gm, byHand.id, [line.id]),
        take(t, k.frontDesk, two.stay.id, [{ method: 'bank_transfer', amount: '8800', reference }]),
      ])
      expect([200, 409]).toContain(person.status)
      expect(await activeOn(line.id)).toBe(1)
    }
  })

  it('never leaves a live match on a line its undone import took away', async () => {
    for (let run = 0; run < 4; run++) {
      const b = await booking()
      const paid = await transfer(b.stay.id, '7700')
      const narration = `UNDO RACE ${run} ${newId().slice(-6)}`
      const job = await statement([{ date: DAY, narration, credit: '7700' }])
      const line = await lineNamed(narration)
      const [undone, made] = await Promise.all([
        rpc<ImportJobView>(t, k.finance.cookie, 'imports/undo', {
          idempotencyKey: newId(),
          jobId: job.created.data.id,
          reason: 'Wrong file imported',
        }),
        match(k.gm, paid.id, [line.id]),
      ])
      const status = await t.db.execute<{ status: string }>(
        sql`select status from statement_lines where id = ${line.id}::uuid`,
      )
      if (undone.status === 200) {
        expect(status.rows[0]?.status).toBe('undone')
        expect(await activeOn(line.id)).toBe(0)
        expect(made.status).not.toBe(200)
      } else {
        expect(undone.data.data?.code).toBe('IMPORT_UNDO_BLOCKED')
        expect(made.status).toBe(200)
        expect(await activeOn(line.id)).toBe(1)
      }
    }
  })
})
