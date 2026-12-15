// Decision 0041 for credit notes (docs/specs/stage-5-owner-skips-approval.md): the owner's credit note
// is numbered and approved at once, self-approved, with no request, and a replay of the same key
// issues it once; a GM still picks someone else to approve.
import { addDays, type CreditNoteRow, newId } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { approvals } from '../db/schema/approvals.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { setHotel } from '../finance/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { createTestApp } from '../test/harness.ts'
import {
  type Account,
  addAccount,
  checkOutWith,
  companyRow,
  corporateGuest,
  type KoraCityLedger,
  koraCityLedger,
  prepare,
} from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('the owner skips approval: credit notes', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraCityLedger
  let invoiceId: string
  const checkedOut = addDays(DAY, 6)

  // A guest at Victoria Island billed to the account for 2 nights, checked out to the city ledger.
  async function stayInvoice(account: Account) {
    const g = await corporateGuest(t, k, account, { arrival: addDays(DAY, 4), nights: 2, room: 0 })
    await setHotel(t, g.hotelId, { businessDate: checkedOut })
    const prep = await prepare(t, k.frontDesk, g.stay.id)
    const done = await checkOutWith(t, k.frontDesk, g.stay.id, {
      folioId: companyRow(prep.data)?.id,
    })
    if (done.out.status !== 200) throw new Error(`check-out failed: ${done.out.data.message}`)
    const [invoice] = await t.db
      .select({ id: cityLedgerInvoices.id })
      .from(cityLedgerInvoices)
      .where(
        and(
          eq(cityLedgerInvoices.organizationId, k.orgId),
          eq(cityLedgerInvoices.accountId, account.id),
          eq(cityLedgerInvoices.kind, 'stay'),
        ),
      )
      .orderBy(sql`${cityLedgerInvoices.createdAt} desc`)
      .limit(1)
    if (!invoice) throw new Error('no invoice')
    return invoice.id
  }

  const draftNote = (cookie: string, body: Record<string, unknown>) =>
    rpc<CreditNoteRow>(t, cookie, 'cityLedger/draftCreditNote', {
      invoiceId,
      amount: '1000.00',
      reason: 'Rate correction',
      ...body,
    })

  beforeAll(async () => {
    k = await koraCityLedger(t)
    invoiceId = await stayInvoice(await addAccount(t, k.orgId, { name: 'Acme Energy Ltd' }))
  })

  it("approves the owner's credit note at once, self-approved, once per key", async () => {
    const body = { idempotencyKey: newId(), amount: '73500.00' }
    const note = await draftNote(k.owner.cookie, body)
    expect(note.status).toBe(200)
    expect(note.data).toMatchObject({ status: 'approved', approverName: 'Adaeze Okafor' })
    expect(note.data.number).toBeTruthy()
    const requests = await t.db
      .select({ id: approvals.id })
      .from(approvals)
      .where(and(eq(approvals.organizationId, k.orgId), eq(approvals.actionKey, note.data.id)))
    expect(requests).toHaveLength(0)
    const [event] = await auditFor(t, k.orgId, 'city_ledger.credit_note_approved', note.data.id)
    expect(event?.approverMemberId).toBeNull()
    expect(event?.after).toMatchObject({
      exception: 'credit_note',
      selfApproved: true,
      approval: 'self-approved by the owner',
    })
    const again = await draftNote(k.owner.cookie, body)
    expect(again.data.id).toBe(note.data.id)
    const listed = await auditFor(t, k.orgId, 'approval.self_approved', note.data.id)
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({
      propertyId: k.vi.id,
      businessDate: checkedOut,
      reason: 'Rate correction',
    })
    expect(listed[0]?.after).toMatchObject({
      kind: 'credit_note',
      reference: note.data.number,
      amount: '73500.00',
      hotelName: 'Kora Victoria Island',
    })
  })

  it('still needs a second person for the GM', async () => {
    const none = await draftNote(k.gm.cookie, { idempotencyKey: newId() })
    expect(none.data.data?.code).toBe('APPROVER_REQUIRED')
    const own = await draftNote(k.gm.cookie, {
      idempotencyKey: newId(),
      approverMemberId: k.gm.memberId,
    })
    expect(own.data.data?.code).toBe('SELF_APPROVAL')
    const sent = await draftNote(k.gm.cookie, {
      idempotencyKey: newId(),
      approverMemberId: k.owner.memberId,
    })
    expect(sent.data.status).toBe('pending')
  })
})
