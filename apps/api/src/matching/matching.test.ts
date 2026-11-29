// Payment matching through the real HTTP flow (spec: stage-1-payment-matching.md, "Tests"): Kora
// Victoria Island on 25 Nov 2026 with Zenith ••••4471 taking guest transfers and Moniepoint · Desk 1
// settling into it. Chiamaka (front desk) takes payments on Desk 1, Kunle (finance) imports.
import {
  addDays,
  type DeskPaymentView,
  type FolioPage,
  type ImportJobView,
  type MatchingSettings,
  type MatchingSummary,
  type MatchView,
  newId,
  type Page,
  type SetAsideView,
  type StatementLineView,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, PINS } from '../approvals/testing.ts'
import { importJobs, importRows } from '../db/schema/matching.ts'
import { switchFeature } from '../features/switches.ts'
import {
  folioOf,
  inHouse,
  type KoraFolios,
  koraFolios,
  nextRrn,
  openShift,
  take,
} from '../folios/testing.ts'
import { purgeImportFiles } from '../imports/read.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import type { Person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { importFile, nextReference, reportCsv, statementCsv } from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('payment matching', { timeout: 60_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios
  let arrival = addDays(DAY, 5)

  beforeAll(async () => {
    k = await koraFolios(t)
    await openShift(t, k, k.frontDesk)
    await openShift(t, k, k.finance, k.desk2.id)
  })

  // A booking a few days out (confirmed: its payments are deposits).
  const booking = async () => {
    arrival = addDays(arrival, 1)
    return bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.stq.id,
      ratePlanId: k.bar.id,
      arrival,
      departure: addDays(arrival, 1),
    })
  }
  const transfer = async (
    who: Person,
    stayId: string,
    amount: string,
    extra: Record<string, unknown> = {},
  ) => {
    const reference = nextReference()
    const taken = await take(t, who, stayId, [
      { method: 'bank_transfer', amount, reference, ...extra },
    ])
    expect(taken.status).toBe(200)
    return { id: taken.data.payments[0]?.id ?? '', reference }
  }
  const statement = (who: Person, rows: Parameters<typeof statementCsv>[0], skipProblems = false) =>
    importFile(t, who, {
      propertyId: k.vi.id,
      kind: 'bank_statement',
      bankAccountId: k.zenith.id,
      csv: statementCsv(rows),
      skipProblems,
    })
  const lines = (who: Person = k.finance) =>
    rpc<Page<StatementLineView>>(t, who.cookie, 'matching/lines/list', {
      propertyId: k.vi.id,
      pageSize: 100,
    })
  const desk = (who: Person = k.finance) =>
    rpc<Page<DeskPaymentView>>(t, who.cookie, 'matching/payments/list', {
      propertyId: k.vi.id,
      pageSize: 100,
    })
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
  const lineNamed = async (narration: string) => {
    const found = (await lines()).data.items.find((line) => line.narration === narration)
    if (!found) throw new Error(`no line ${narration}`)
    return found
  }

  it('matches a transfer by its reference on import, confirms it, and refuses its void', async () => {
    const guest = await inHouse(t, k, DAY, 0, 1)
    const paid = await transfer(k.frontDesk, guest.stay.id, '120000', {
      senderName: 'Kwame Asante',
    })
    const imported = await statement(k.finance, [
      { date: DAY, narration: `NIP FRM KWAME ASANTE ${paid.reference}`, credit: '120,000.00' },
      { date: DAY, narration: 'SMS ALERT CHARGES', debit: '40.00' },
    ])
    expect(imported.previewed.data.counts).toMatchObject({ credits: 1, debits: 1, problems: 0 })
    expect(imported.applied.data.result).toMatchObject({ imported: 1, matched: 1, left: 0 })
    const folio = await folioOf(t, k.frontDesk, guest.stay.id)
    const row = folio.data.postings.items.find((p) => p.payment?.id === paid.id)
    expect(row?.payment?.match?.words).toBe('Matched · Zenith ••••4471 · 25 Nov')
    expect(row?.payment?.transfer?.confirmed).toBe(true)
    expect(row?.actions.void).toBeNull()
    expect(folio.data.folios[0]?.unconfirmed).toEqual([])
    const voided = await rpc(t, k.frontDesk.cookie, 'payments/void', {
      idempotencyKey: newId(),
      paymentId: paid.id,
      reason: 'Wrong amount typed',
    })
    expect(voided.data.data?.code).toBe('PAYMENT_MATCHED')
    const [event] = await auditFor(t, k.orgId, 'payment.matched')
    expect(event?.after).toMatchObject({ how: 'auto', rule: 'reference', amount: '120000.00' })
    expect(event?.actorMemberId).toBe(k.finance.memberId)
  })

  it('matches a payment recorded after its line arrived, and lets the guest check out', async () => {
    const guest = await inHouse(t, k, DAY, 2, 1)
    const reference = nextReference()
    await statement(k.finance, [
      { date: DAY, narration: `NIP FRM GUEST ${reference}`, credit: '88000' },
    ])
    const taken = await take(t, k.frontDesk, guest.stay.id, [
      { method: 'bank_transfer', amount: '88000', reference },
    ])
    expect(
      (taken.data.payments[0] as { match?: { words: string } } | undefined)?.match?.words,
    ).toBe('Matched · Zenith ••••4471 · 25 Nov')
    const prep = await rpc<{ blockers: string[]; unconfirmed: unknown[] }>(
      t,
      k.frontDesk.cookie,
      'checkOut/prepare',
      { stayId: guest.stay.id },
    )
    expect(prep.data.unconfirmed).toEqual([])
    expect(prep.data.blockers.some((b) => b.includes("isn't confirmed"))).toBe(false)
  })

  it('never matches automatically the importer’s own payment; another manager accepts it', async () => {
    const b = await booking()
    const paid = await transfer(k.finance, b.stay.id, '64000', { senderName: 'Bola Ade' })
    await statement(k.finance, [
      { date: DAY, narration: `TRF ${paid.reference} BOLA ADE`, credit: '64000' },
    ])
    const line = await lineNamed(`TRF ${paid.reference} BOLA ADE`)
    expect(line.suggestion).toMatchObject({
      confidence: 'high_self',
      paymentId: paid.id,
      canAccept: false,
    })
    expect(line.suggestion?.note).toContain(
      'Kunle Ade took this transfer and imported the statement',
    )
    const mine = await match(k.finance, paid.id, [line.id])
    expect(mine.data.data?.code).toBe('SELF_MATCH')
    expect(mine.data.message).toBe('You took this transfer. Ask another manager to match it.')
    const accepted = await match(k.gm, paid.id, [line.id], { how: 'accepted' })
    expect(accepted.status).toBe(200)
    expect(accepted.data).toMatchObject({ how: 'accepted', howWords: 'Accepted', undoSeconds: 8 })
  })

  it('matches by name, amount and date only when it is the only pairing both ways', async () => {
    const one = await booking()
    const two = await booking()
    const a = await transfer(k.frontDesk, one.stay.id, '51000', { senderName: 'Ada Obi' })
    await transfer(k.frontDesk, two.stay.id, '51000', { senderName: 'Ada Obi' })
    const b = await booking()
    const solo = await transfer(k.frontDesk, b.stay.id, '52500', { senderName: 'Chuka Eze' })
    const result = await statement(k.finance, [
      { date: DAY, narration: 'TRF FROM ADA OBI', credit: '51000' },
      { date: DAY, narration: 'TRF FROM EZE CHUKA', credit: '52500' },
    ])
    expect(result.applied.data.result?.matched).toBe(1)
    const left = await lineNamed('TRF FROM ADA OBI')
    expect(left.suggestion?.confidence).toBe('high_name')
    const views = (await desk()).data.items
    expect(views.find((p) => p.id === solo.id)).toBeUndefined()
    expect(views.find((p) => p.id === a.id)?.suggestion?.lineIds).toEqual([left.id])
  })

  it('suggests a split from one sender, checks amounts, and undoes within 8 seconds', async () => {
    const b = await booking()
    const paid = await transfer(k.frontDesk, b.stay.id, '300000', { senderName: 'Lumiere SARL' })
    await statement(k.finance, [
      { date: DAY, narration: 'LUMIERE SARL INV 2611', credit: '200,000.00' },
      { date: DAY, narration: 'LUMIERE SARL INV 2611 BAL', credit: '100,000.00' },
    ])
    const big = await lineNamed('LUMIERE SARL INV 2611')
    const small = await lineNamed('LUMIERE SARL INV 2611 BAL')
    expect(big.suggestion).toMatchObject({ confidence: 'medium_split', paymentId: paid.id })
    expect(big.suggestion?.words).toContain('with 1 other line (₦100,000.00)')
    const short = await match(k.gm, paid.id, [big.id])
    expect(short.data.data?.code).toBe('AMOUNTS_DIFFER')
    expect(short.data.message).toBe(
      'Amounts differ by ₦100,000.00. Lines and payments are matched only when they agree.',
    )
    const both = await match(k.gm, paid.id, [big.id, small.id], { how: 'accepted' })
    expect(both.status).toBe(200)
    expect(both.data.lines).toHaveLength(2)
    const undo = await rpc(t, k.gm.cookie, 'matching/undo', {
      idempotencyKey: newId(),
      matchId: both.data.id,
    })
    expect(undo.status).toBe(200)
    const again = await rpc(t, k.gm.cookie, 'matching/undo', {
      idempotencyKey: newId(),
      matchId: both.data.id,
    })
    expect(again.data.data?.code).toBe('NOT_MATCHED')
    const [undone] = await auditFor(t, k.orgId, 'payment.match_undone', both.data.id)
    expect(undone?.after).toMatchObject({ undo: true })
    expect((undone?.after ?? {}) as { exception?: string }).not.toHaveProperty('exception')
  })

  it('unmatches with a reason: the transfer is Not confirmed again and the gate returns', async () => {
    const guest = await inHouse(t, k, DAY, 1, 1)
    const paid = await transfer(k.frontDesk, guest.stay.id, '77000')
    await statement(k.finance, [{ date: DAY, narration: `NIP ${paid.reference}`, credit: '77000' }])
    const [matched] = (
      await rpc<Page<MatchView>>(t, k.finance.cookie, 'matching/matched/list', {
        propertyId: k.vi.id,
        search: '77000',
      })
    ).data.items
    expect(matched?.paymentId).toBe(paid.id)
    const noReason = await rpc(t, k.finance.cookie, 'matching/unmatch', {
      idempotencyKey: newId(),
      matchId: matched?.id,
      reason: '',
    })
    expect(noReason.status).toBe(400)
    const done = await rpc(t, k.finance.cookie, 'matching/unmatch', {
      idempotencyKey: newId(),
      matchId: matched?.id,
      reason: 'Wrong account on the statement',
    })
    expect(done.status).toBe(200)
    const folio = await folioOf(t, k.frontDesk, guest.stay.id)
    expect(folio.data.folios[0]?.unconfirmed.map((u) => u.paymentId)).toEqual([paid.id])
    const [event] = await auditFor(t, k.orgId, 'payment.match_undone', matched?.id)
    expect(event?.after).toMatchObject({
      exception: 'match_undone',
      liveProperty: true,
      how: 'auto',
    })
    expect(event?.reason).toBe('Wrong account on the statement')
  })

  it('lets one of two people racing for a line have it', async () => {
    for (let run = 0; run < 8; run++) {
      const one = await booking()
      const two = await booking()
      const a = await transfer(k.frontDesk, one.stay.id, '9100')
      const b = await transfer(k.frontDesk, two.stay.id, '9100')
      const narration = `CASH DEPOSIT RACE ${run} ${newId().slice(-6)}`
      await statement(k.finance, [{ date: DAY, narration, credit: '9100' }])
      const line = await lineNamed(narration)
      const results = await Promise.all([
        match(k.gm, a.id, [line.id]),
        match(k.finance, b.id, [line.id]),
      ])
      expect(results.map((r) => r.status).sort()).toEqual([200, 409])
      expect(results.find((r) => r.status === 409)?.data.data?.code).toBe('LINE_ALREADY_MATCHED')
    }
  })

  it('sets a line aside with a reason and brings it back', async () => {
    await statement(k.finance, [{ date: DAY, narration: 'TRF FROM EKO CATERING', credit: '45000' }])
    const line = await lineNamed('TRF FROM EKO CATERING')
    const base = {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      lineId: line.id,
      category: 'other_income',
    }
    const bare = await rpc(t, k.gm.cookie, 'matching/setAsideLine', base)
    expect(bare.data.data?.code).toBe('REASON_REQUIRED')
    const done = await rpc<SetAsideView>(t, k.gm.cookie, 'matching/setAsideLine', {
      ...base,
      idempotencyKey: newId(),
      reason: 'Caterer pays rent for the kitchen',
    })
    expect(done.data).toMatchObject({
      categoryWords: 'Other income',
      byName: 'Tunde Bello',
      auto: false,
    })
    const [event] = await auditFor(t, k.orgId, 'statement_line.set_aside', line.id)
    expect(event?.after).toMatchObject({ exception: 'line_set_aside', liveProperty: true })
    expect((await lines()).data.items.find((l) => l.id === line.id)).toBeUndefined()
    const back = await rpc(t, k.gm.cookie, 'matching/bringBack', {
      idempotencyKey: newId(),
      setAsideId: done.data.id,
      reason: 'It was a guest after all',
    })
    expect(back.status).toBe(200)
    expect((await lines()).data.items.find((l) => l.id === line.id)).toBeDefined()
  })

  it('matches a card payment by terminal and RRN, and sets the settlement aside', async () => {
    const b = await booking()
    const rrn = nextRrn()
    const taken = await take(t, k.frontDesk, b.stay.id, [
      { method: 'pos_terminal', amount: '183750', posTerminalId: k.terminal.id, reference: rrn },
    ])
    const paymentId = taken.data.payments[0]?.id
    const report = await importFile(t, k.finance, {
      propertyId: k.vi.id,
      kind: 'terminal_report',
      provider: 'Moniepoint',
      csv: reportCsv([
        {
          at: `${DAY}T09:48`,
          terminalId: k.terminal.terminalId,
          rrn,
          amount: '183,750.00',
          fee: '100',
          settled: '183,650.00',
        },
        {
          at: `${DAY}T10:01`,
          terminalId: k.terminal.terminalId,
          rrn: '412000000001',
          amount: '5000',
          status: 'Declined',
        },
        { at: `${DAY}T10:05`, terminalId: '2KMN0042', rrn: '412000000002', amount: '5000' },
      ]),
      skipProblems: true,
    })
    expect(report.previewed.data.counts).toMatchObject({ credits: 1, declined: 1, problems: 1 })
    expect(report.previewed.data.errors[0]?.message).toBe(
      "Row 4: terminal 2KMN0042 isn't registered at any of your hotels. Add it on Settings › Payments or skip the row.",
    )
    expect(report.applied.data.result).toMatchObject({ matched: 1 })
    const [event] = await auditFor(t, k.orgId, 'payment.matched')
    expect(event?.after).toMatchObject({ paymentId, rule: 'rrn' })
    const settled = await statement(k.finance, [
      {
        date: addDays(DAY, 1),
        narration: `MONIEPOINT SETTLEMENT ${k.terminal.terminalId}`,
        credit: '183,650.00',
      },
    ])
    expect(settled.applied.data.result).toMatchObject({ settlements: 1, left: 0 })
    const aside = await rpc<Page<SetAsideView>>(t, k.finance.cookie, 'matching/setAside/list', {
      propertyId: k.vi.id,
    })
    expect(aside.data.items[0]).toMatchObject({ category: 'terminal_settlement', auto: true })
  })

  it('skips duplicates by fingerprint and undoes an import unless a person matched its lines', async () => {
    const rows = [
      {
        date: DAY,
        narration: 'TRF FROM GREENFIELD EVENTS',
        credit: '33000',
        balance: '1,000,000.00',
      },
    ]
    const first = await statement(k.finance, rows)
    expect(first.applied.status).toBe(200)
    const again = await statement(k.finance, rows)
    expect(again.previewed.data.counts.duplicates).toBe(1)
    expect(again.previewed.data.duplicateOf?.byName).toBe('Kunle Ade')
    expect(again.applied.data.data?.code).toBe('IMPORT_NOTHING_NEW')
    // Two genuine identical credits in one file stay two; the same file again adds none.
    const twins = [
      { date: DAY, narration: 'POS TRANSFER TWINS', credit: '1000' },
      { date: DAY, narration: 'POS TRANSFER TWINS', credit: '1000' },
    ]
    expect((await statement(k.finance, twins)).applied.data.result?.imported).toBe(2)
    // Undo: blocked by a person's match, allowed after it's unmatched.
    const b = await booking()
    const paid = await transfer(k.frontDesk, b.stay.id, '61000')
    const job = await statement(k.finance, [
      { date: DAY, narration: 'DEPOSIT FROM AGENT', credit: '61000' },
    ])
    const line = await lineNamed('DEPOSIT FROM AGENT')
    const made = await match(k.gm, paid.id, [line.id])
    const undo = (reason: string) =>
      rpc<ImportJobView>(t, k.finance.cookie, 'imports/undo', {
        idempotencyKey: newId(),
        jobId: job.created.data.id,
        reason,
      })
    const blocked = await undo('Wrong statement imported')
    expect(blocked.data.data?.code).toBe('IMPORT_UNDO_BLOCKED')
    expect(blocked.data.message).toMatch(
      /^1 line can't be undone: .+ match was made by Tunde Bello\. Unmatch it first\.$/,
    )
    await rpc(t, k.gm.cookie, 'matching/unmatch', {
      idempotencyKey: newId(),
      matchId: made.data.id,
      reason: 'Undo the import',
    })
    const undone = await undo('Wrong statement imported')
    expect(undone.data.status).toBe('undone')
    expect((await lines()).data.items.find((l) => l.id === line.id)).toBeUndefined()
  })

  it('keeps the uploaded file in the private bucket, then purges it and the raw cells after 24 hours', async () => {
    const job = await statement(k.finance, [
      { date: DAY, narration: 'TRF FROM PURGE TEST', credit: '2500' },
    ])
    const [row] = await t.db.select().from(importJobs).where(eq(importJobs.id, job.created.data.id))
    expect(row?.fileKey).toBe(`imports/${k.orgId}/${row?.id}`)
    expect(t.privateStorage.files.has(row?.fileKey ?? '')).toBe(true)
    await t.db
      .update(importJobs)
      .set({ createdAt: new Date(Date.now() - 25 * 3600_000) })
      .where(eq(importJobs.id, job.created.data.id))
    expect(await purgeImportFiles(t.db, t.privateStorage)).toBeGreaterThanOrEqual(1)
    expect(t.privateStorage.files.has(row?.fileKey ?? '')).toBe(false)
    const raws = await t.db
      .select({ raw: importRows.raw })
      .from(importRows)
      .where(eq(importRows.jobId, job.created.data.id))
    expect(raws.every((r) => r.raw === null)).toBe(true)
  })

  it('keeps the queue to GMs, finance and the owner; importing needs a personal sign-in', async () => {
    const summary = (who: Person, propertyId = k.vi.id, cookie = who.cookie) =>
      rpc<MatchingSummary>(t, cookie, 'matching/summary', { propertyId })
    expect((await summary(k.frontDesk)).status).toBe(403)
    expect((await summary(k.cashier)).status).toBe(403)
    expect((await summary(k.gm)).data.can).toEqual({ match: true, import: true })
    // The GM limited to Victoria Island; another group's owner.
    expect((await summary(k.gm, k.ikeja.id)).data.data?.code).toBe('PROPERTY_NOT_FOUND')
    expect((await summary(k.other, k.vi.id)).status).toBe(404)
    const denied = await importFile(t, k.frontDesk, {
      propertyId: k.vi.id,
      kind: 'bank_statement',
      bankAccountId: k.zenith.id,
      csv: statementCsv([{ date: DAY, narration: 'X', credit: '1' }]),
    })
    expect(denied.created.data.message).toBe(
      'Only a GM, finance or the owner can import statements. Ask your GM.',
    )
    // Tunde at the desk in a PIN session: matching works, importing doesn't.
    const signIn = await t.call('/api/auth/device/pin-sign-in', {
      cookie: k.deviceCookie,
      body: { memberId: k.gm.memberId, pin: PINS.tunde },
    })
    const session = signIn.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ')
    const pin: Person = { ...k.gm, cookie: `${session}; ${k.deviceCookie}` }
    expect((await summary(pin)).data.can).toEqual({ match: true, import: false })
    const atDesk = await importFile(t, pin, {
      propertyId: k.vi.id,
      kind: 'bank_statement',
      bankAccountId: k.zenith.id,
      csv: statementCsv([{ date: DAY, narration: 'X', credit: '1' }]),
    })
    expect(atDesk.created.data.data?.code).toBe('PIN_SESSION_NOT_ALLOWED')
    // Another group can't see or match our payments.
    const b = await booking()
    const paid = await transfer(k.frontDesk, b.stay.id, '15500')
    const theirs = await rpc(t, k.other.cookie, 'matching/match', {
      idempotencyKey: newId(),
      propertyId: k.otherHotel.id,
      paymentId: paid.id,
      lineIds: [newId()],
      how: 'manual',
    })
    expect(theirs.status).toBe(404)
  })

  it('changes the Matching card with finance.setup; a live hotel’s change is an exception', async () => {
    const get = await rpc<MatchingSettings>(t, k.gm.cookie, 'matchingSettings/get', {
      propertyId: k.vi.id,
    })
    expect(get.data).toMatchObject({
      dateWindowDays: 2,
      posFeeMaxPercent: '0.50',
      flagAfterDays: 2,
      canEdit: false,
    })
    const values = {
      propertyId: k.vi.id,
      dateWindowDays: 3,
      posFeeMaxPercent: '0.75',
      flagAfterDays: 2,
    }
    expect((await rpc(t, k.gm.cookie, 'matchingSettings/update', values)).status).toBe(403)
    const saved = await rpc<MatchingSettings>(
      t,
      k.finance.cookie,
      'matchingSettings/update',
      values,
    )
    expect(saved.data).toMatchObject({ dateWindowDays: 3, posFeeMaxPercent: '0.75' })
    const [event] = await auditFor(t, k.orgId, 'matching_settings.changed', k.vi.id)
    expect(event?.after).toMatchObject({ exception: 'setup_changed', dateWindowDays: 3 })
    await rpc(t, k.finance.cookie, 'matchingSettings/update', {
      ...values,
      dateWindowDays: 2,
      posFeeMaxPercent: '0.50',
    })
  })

  it('ages unmatched items past the flag for the owner’s report, and switches off with the module', async () => {
    await statement(k.finance, [
      { date: addDays(DAY, -3), narration: 'TRF FROM A.B. TRADING', credit: '92000' },
    ])
    const aged = await rpc<{ items: { words: string }[] }>(t, k.gm.cookie, 'matching/aged', {
      propertyId: k.vi.id,
    })
    expect(aged.data.items.map((item) => item.words)).toContain(
      'Bank line not matched · Zenith ••••4471 · ₦92,000.00 from A.B. TRADING · 22 Nov · 3 days',
    )
    const ab = await lineNamed('TRF FROM A.B. TRADING')
    expect(ab).toMatchObject({ ageDays: 3, ageWords: '3 days · over 2 days', over: true })
    await switchFeature(t.db, k.orgId, { feature: 'front_desk', to: 'off', reason: 'Test' })
    const off = await rpc(t, k.gm.cookie, 'matching/summary', { propertyId: k.vi.id })
    expect(off.data.data?.code).toBe('FEATURE_OFF')
    await switchFeature(t.db, k.orgId, { feature: 'front_desk', to: 'on', reason: 'Test' })
    const folio = await rpc<FolioPage>(t, k.gm.cookie, 'folios/get', {
      stayId: (await booking()).stay.id,
    })
    expect(folio.status).toBe(200)
  })
})
