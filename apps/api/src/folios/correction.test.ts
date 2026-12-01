// A mistake found after night audit (walkthrough night-audit.md step 15; spec stage-1-night-audit.md
// "Post-audit corrections"): the posting of a closed date is corrected by a linked reversal on the
// new business date, its tax lines copied at the rates stored on it, the closed day's figures never
// touched. Only finance corrects alone; front desk needs finance's approval. Kora Victoria Island,
// live since 16 Nov 2026, business date 25 Nov 2026 closed by the real night audit.
import {
  addDays,
  type DayClose,
  dec,
  type NightAuditRun,
  newId,
  type PostingView,
  type TaxBreakdown,
  type TaxSetup,
  toAmount,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, PINS } from '../approvals/testing.ts'
import { folioPostings, postingTaxLines } from '../db/schema/folios.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { setHotel } from '../finance/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { charge, folioOf, inHouse, type KoraFolios, koraFolios } from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('correcting a posting after night audit', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  const D = DAY
  const NEXT = addDays(D, 1)
  let k: KoraFolios
  let stayId: string
  let closeBefore: DayClose
  let originalLines: { name: string; ratePercent: string; amount: string }[]
  // Three duplicate laundry charges posted on D, one per way of correcting.
  const posted: Record<'byApproval' | 'byFinance' | 'unapproved', string> = {
    byApproval: '',
    byFinance: '',
    unapproved: '',
  }

  const linesOf = (postingId: string) =>
    t.db
      .select()
      .from(postingTaxLines)
      .where(eq(postingTaxLines.postingId, postingId))
      .orderBy(postingTaxLines.position)
  const rowOf = async (id: string) =>
    (await t.db.select().from(folioPostings).where(eq(folioPostings.id, id)))[0]
  const reversalOf = async (id: string) =>
    (await t.db.select().from(folioPostings).where(eq(folioPostings.reversesId, id)))[0]
  const correct = (cookie: string, postingId: string, reason: string, approvalId?: string) =>
    rpc<PostingView>(t, cookie, 'postings/void', {
      idempotencyKey: newId(),
      postingId,
      reason,
      ...(approvalId ? { approvalId } : {}),
    })
  const closeOf = async () => {
    const [row] = await t.db.select().from(dayCloses).where(eq(dayCloses.propertyId, k.vi.id))
    if (!row) throw new Error('no day close')
    return (await rpc<DayClose>(t, k.gm.cookie, 'nightAudit/closes/get', { id: row.id })).data
  }

  beforeAll(async () => {
    k = await koraFolios(t)
    for (const [who, pin] of [[k.finance, PINS.owner]] as const) {
      const set = await t.rpc(who.cookie, 'pins/set', { pin, password: 'Correct-horse-42!' })
      if (set.status !== 200) throw new Error('finance PIN failed')
    }
    await setHotel(t, k.vi.id, { businessDate: D })
    const guest = await inHouse(t, k, D, 0, 3)
    stayId = guest.stay.id
    for (const key of Object.keys(posted) as (keyof typeof posted)[]) {
      const made = await charge(t, k.frontDesk, stayId, { unitGross: '18000' })
      expect(made.status).toBe(200)
      posted[key] = made.data.id
    }
    originalLines = (await linesOf(posted.byApproval)).map((l) => ({
      name: l.name,
      ratePercent: l.ratePercent,
      amount: l.amount,
    }))
    const run = await rpc<NightAuditRun>(t, k.gm.cookie, 'nightAudit/start', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      businessDate: D,
    })
    if (run.data.status !== 'completed') throw new Error(`audit did not close: ${run.data.message}`)
    closeBefore = await closeOf()
  }, 120_000)

  it('closes the day with the three duplicate charges still dated on it', async () => {
    const page = await folioOf(t, k.frontDesk, stayId)
    expect(page.status).toBe(200)
    for (const id of Object.values(posted)) expect((await rowOf(id))?.businessDate).toBe(D)
    expect(originalLines.length).toBeGreaterThan(0)
  })

  it('refuses front desk a correction of a closed day without approval, writing nothing', async () => {
    const refused = await correct(
      k.frontDesk.cookie,
      posted.unapproved,
      'Duplicate laundry posting',
    )
    expect(refused.status).toBe(403)
    expect(refused.data.data).toMatchObject({ code: 'VOID_NEEDS_APPROVAL', correction: true })
    expect(await reversalOf(posted.unapproved)).toBeUndefined()
  })

  it('refuses a correction without a reason, even from finance', async () => {
    const refused = await correct(k.finance.cookie, posted.unapproved, '')
    expect(refused.status).toBe(400)
    expect(await reversalOf(posted.unapproved)).toBeUndefined()
  })

  it('refuses a GM, who may void same-day postings but not correct a closed day, without approval', async () => {
    const refused = await correct(k.gm.cookie, posted.unapproved, 'Duplicate laundry posting')
    expect(refused.data.data).toMatchObject({ code: 'VOID_NEEDS_APPROVAL', correction: true })
    expect(await reversalOf(posted.unapproved)).toBeUndefined()
  })

  it('posts finance’s correction on the next business date, linked, with the tax lines reversed', async () => {
    const done = await correct(k.finance.cookie, posted.byFinance, 'Duplicate laundry posting')
    expect(done.status).toBe(200)
    const original = await rowOf(posted.byFinance)
    const reversal = await reversalOf(posted.byFinance)
    expect(original).toMatchObject({ kind: 'charge', gross: '18000.00', businessDate: D })
    expect(reversal).toMatchObject({
      kind: 'reversal',
      reversalKind: 'correction',
      gross: '-18000.00',
      net: `-${original?.net}`,
      businessDate: NEXT,
      reason: 'Duplicate laundry posting',
      reversesId: posted.byFinance,
    })
    const reversed = await linesOf(reversal?.id ?? '')
    expect(reversed.map((l) => [l.name, l.ratePercent, l.amount])).toEqual(
      originalLines.map((l) => [l.name, l.ratePercent, `-${l.amount}`]),
    )
  })

  it('reverses the tax lines at the rates stored on the posting, not the rates in force when corrected', async () => {
    // Every tax on the posting changes from the day after tomorrow; night audit then closes NEXT.
    const setup = (await t.rpc<TaxSetup>(k.finance.cookie, 'taxes/get', { propertyId: k.vi.id }))
      .data
    const onPosting = (await linesOf(posted.byApproval)).map((l) => l.taxId)
    for (const tax of setup.taxes.filter((x) => onPosting.includes(x.id))) {
      const current = tax.rates.find((r) => r.status === 'current')
      if (!current?.ratePercent) throw new Error('no current rate')
      const changed = await t.rpc(k.finance.cookie, 'taxes/schedule', {
        propertyId: k.vi.id,
        taxId: tax.id,
        version: tax.version,
        stop: false,
        ratePercent: String(Number(current.ratePercent) + 1),
        categories: current.categories,
        startsOn: addDays(NEXT, 1),
        source: 'Test change',
        reason: 'A new rate from the day after the next audit',
      })
      expect(changed.status, JSON.stringify(changed.data)).toBe(200)
    }
    const run = await rpc<NightAuditRun>(t, k.gm.cookie, 'nightAudit/start', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      businessDate: NEXT,
    })
    expect(run.data.status).toBe('completed')
    const quoted = await t.rpc<TaxBreakdown>(k.finance.cookie, 'taxes/quote', {
      propertyId: k.vi.id,
      category: 'laundry',
      amount: '18000',
      pricing: 'inclusive',
    })
    expect(quoted.data.lines.map((l) => l.ratePercent)).not.toEqual(
      originalLines.map((l) => l.ratePercent),
    )

    const asked = await rpc<{ id: string }>(t, k.frontDesk.cookie, 'approvals/request', {
      kind: 'posting_void',
      void: { postingId: posted.byApproval, reason: 'Duplicate laundry posting' },
      idempotencyKey: newId(),
      approverMemberId: k.finance.memberId,
    })
    expect(asked.status).toBe(200)
    const approved = await rpc(t, k.finance.cookie, 'approvals/approve', {
      id: asked.data.id,
      pin: PINS.owner,
    })
    expect(approved.status).toBe(200)
    const done = await correct(
      k.frontDesk.cookie,
      posted.byApproval,
      'Duplicate laundry posting',
      asked.data.id,
    )
    expect(done.status).toBe(200)
    const reversal = await reversalOf(posted.byApproval)
    expect(reversal?.businessDate).toBe(addDays(NEXT, 1))
    const reversed = await linesOf(reversal?.id ?? '')
    expect(reversed.map((l) => [l.name, l.ratePercent, l.amount])).toEqual(
      originalLines.map((l) => [l.name, l.ratePercent, `-${l.amount}`]),
    )
  })

  it('records who approved the correction, who asked, why, and flags it as a correction exception', async () => {
    const [event] = (await auditFor(t, k.orgId, 'posting.reversed')).filter(
      (e) => (e.after as { postingId: string }).postingId === posted.byApproval,
    )
    expect(event).toMatchObject({
      reason: 'Duplicate laundry posting',
      approverMemberId: k.finance.memberId,
      actorName: 'Chiamaka Eze',
      before: { postingId: posted.byApproval, gross: '18000.00', businessDate: D },
      after: { kind: 'correction', exception: 'correction', postedOn: D },
    })
  })

  it('writes exactly one audit event per correction, and none for the refused ones', async () => {
    const events = (await auditFor(t, k.orgId, 'posting.reversed')).filter((e) =>
      Object.values(posted).includes((e.after as { postingId: string }).postingId),
    )
    expect(events.map((e) => (e.after as { postingId: string }).postingId).sort()).toEqual(
      [posted.byApproval, posted.byFinance].sort(),
    )
    expect(await reversalOf(posted.unapproved)).toBeUndefined()
  })

  it('corrects a posting once only', async () => {
    const again = await correct(k.finance.cookie, posted.byFinance, 'Duplicate laundry posting')
    expect(again.data.data?.code).toBe('ALREADY_REVERSED')
  })

  it('never changes the closed day: its figures are identical before and after the corrections', async () => {
    expect(await closeOf()).toEqual(closeBefore)
    expect(closeBefore.figures.balanced).toBe(true)
  })

  it('derives the folio balance from its postings, the two corrections netting two of the duplicates off', async () => {
    const page = await folioOf(t, k.frontDesk, stayId)
    const folio = page.data.folios[0]
    const rows = await t.db
      .select({ gross: folioPostings.gross })
      .from(folioPostings)
      .where(eq(folioPostings.folioId, folio?.id ?? ''))
    const sum = rows.reduce((total, r) => total.plus(r.gross), dec('0'))
    expect(folio?.balance).toBe(toAmount(sum))
    const [pending] = await t.db
      .select()
      .from(folioPostings)
      .where(eq(folioPostings.reversesId, posted.unapproved))
    expect(pending).toBeUndefined()
  })
})
