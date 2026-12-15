// Decision 0041 for manual journals (docs/specs/stage-5-owner-skips-approval.md): the owner's journal
// and reversal post at once, self-approved, with no approval request; a replay posts nothing twice;
// finance and a group admin still need a second person; the company section of the owner's report
// lists the self-approval.
import { type JournalDetail, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { approvals } from '../db/schema/approvals.ts'
import { companyExceptionsOf } from '../owner-report/exceptions.ts'
import { type Person, person } from '../tenancy/testing.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'
import { DAY, draft, type KoraLedger, koraLedger, submit } from './testing.ts'

const url = process.env.TEST_DATABASE_URL

type Coded = { message?: string; data?: { code?: string } }
type Journal = JournalDetail & Coded

describe.skipIf(!url)('the owner skips approval: journals', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraLedger
  let admin: Person

  const requestsFor = (journalId: string) =>
    t.db
      .select({ id: approvals.id, status: approvals.status })
      .from(approvals)
      .where(and(eq(approvals.organizationId, k.orgId), eq(approvals.actionKey, journalId)))

  const accrual = (who: Person, memo: string, amount: string) =>
    draft(t, who, k.hospitality.id, DAY, memo, [
      { account: '6110', debit: amount },
      { account: '2020', credit: amount },
    ])

  beforeAll(async () => {
    k = await koraLedger(t)
    admin = await person(t, k.orgId, 'Ngozi Obi', 'group_admin')
    const pin = await t.rpc(admin.cookie, 'pins/set', { pin: '3719', password: PASSWORD })
    if (pin.status !== 200) throw new Error(`pin failed: ${pin.data.message}`)
  })

  it("posts the owner's journal at once, self-approved, with no request", async () => {
    const made = await accrual(k.owner, 'Owner accrual', '80000')
    expect(made.status).toBe(200)
    const key = newId()
    const body = { id: made.data.id, idempotencyKey: key }
    const posted = await t.rpc<Journal>(k.owner.cookie, 'ledger/submitJournal', body)
    expect(posted.status).toBe(200)
    expect(posted.data).toMatchObject({ status: 'posted', approverName: 'Adaeze Okafor' })
    expect(posted.data.number).toMatch(/^JE-/)
    expect(await requestsFor(made.data.id)).toHaveLength(0)
    const [event] = await auditFor(t, k.orgId, 'journal.posted', made.data.id)
    expect(event?.after).toMatchObject({
      exception: 'manual_journal',
      selfApproved: true,
      approval: 'self-approved by the owner',
      amount: '80000.00',
    })
    // A double tap with the same key: the same journal, posted once, listed once.
    const again = await t.rpc<Journal>(k.owner.cookie, 'ledger/submitJournal', body)
    expect(again.data).toMatchObject({ status: 'posted', number: posted.data.number })
    const listed = await auditFor(t, k.orgId, 'approval.self_approved', made.data.id)
    expect(listed).toHaveLength(1)
    expect(listed[0]?.after).toMatchObject({
      exception: 'owner_self_approved',
      kind: 'manual_journal',
      reference: posted.data.number,
      amount: '80000.00',
      entityId: k.hospitality.id,
    })
    expect(await auditFor(t, k.orgId, 'journal.posted', made.data.id)).toHaveLength(1)
  })

  it("posts the owner's reversal at once", async () => {
    const made = await accrual(k.owner, 'Owner accrual to reverse', '25000')
    const posted = await t.rpc<Journal>(k.owner.cookie, 'ledger/submitJournal', {
      id: made.data.id,
      idempotencyKey: newId(),
    })
    const reversal = await t.rpc<Journal>(k.owner.cookie, 'ledger/reverseJournal', {
      id: posted.data.id,
      date: DAY,
      reason: 'Accrued twice',
      idempotencyKey: newId(),
    })
    expect(reversal.status).toBe(200)
    expect(reversal.data.status).toBe('posted')
    expect(await requestsFor(reversal.data.id)).toHaveLength(0)
    const [listed] = await auditFor(t, k.orgId, 'approval.self_approved', reversal.data.id)
    expect(listed?.after).toMatchObject({ kindLabel: 'Journal reversal' })
    expect(listed?.reason).toBe('Accrued twice')
  })

  it('still needs a second person for finance and a group admin', async () => {
    const kunles = await accrual(k.finance, 'Kunle accrual', '90000')
    const noApprover = await t.rpc<Coded>(k.finance.cookie, 'ledger/submitJournal', {
      id: kunles.data.id,
      idempotencyKey: newId(),
    })
    expect(noApprover.data.data?.code).toBe('APPROVER_REQUIRED')
    const asked = await submit(t, k.finance, kunles.data.id, k.owner)
    expect(asked.data.status).toBe('pending_approval')
    const admins = await accrual(admin, 'Admin accrual', '70000')
    const own = await submit(t, admin, admins.data.id, admin)
    expect(own.data.data?.code).toBe('SELF_APPROVAL')
    const waiting = await submit(t, admin, admins.data.id, k.owner)
    expect(waiting.data.status).toBe('pending_approval')
    expect(await auditFor(t, k.orgId, 'approval.self_approved', admins.data.id)).toHaveLength(0)
  })

  it("lists each self-approval in the company section of the owner's report", async () => {
    const groups = await companyExceptionsOf(t.db, k.orgId, k.hospitality.id, {
      after: null,
      upTo: new Date(),
    })
    const self = groups.find((g) => g.type === 'owner_self_approved')
    expect(self?.label).toBe('Self-approved by the owner')
    expect(self?.items).toHaveLength(3)
    expect(self?.items[0]).toMatchObject({ by: 'Adaeze Okafor', amount: '80000.00' })
    expect(self?.items[0]?.title).toMatch(/^Manual journal · JE-.* · Kora Hospitality Ltd$/)
    const other = await companyExceptionsOf(t.db, k.orgId, k.phLtd.id, {
      after: null,
      upTo: new Date(),
    })
    expect(other.find((g) => g.type === 'owner_self_approved')).toBeUndefined()
  })
})
