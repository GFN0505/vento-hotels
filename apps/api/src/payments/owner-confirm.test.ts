// Decision 0041 at the front desk (docs/specs/stage-5-owner-skips-approval.md): the owner confirms a
// transfer they took themselves, self-approved, once even when retried, and the hotel's owner's
// report lists it on that business date; the GM still can't confirm their own.
import { newId } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import {
  folioOf,
  inHouse,
  type KoraFolios,
  koraFolios,
  openShift,
  take,
} from '../folios/testing.ts'
import { exceptionsOf } from '../owner-report/exceptions.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { loadAccess } from '../tenancy/access.ts'
import type { Person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('the owner skips approval: transfers', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios

  // A guest in house who pays ₦50,000.00 by transfer to `who`.
  async function transferTo(who: Person, room: number) {
    const g = await inHouse(t, k, DAY, room, 1)
    const paid = await take(t, who, g.stay.id, [
      {
        method: 'bank_transfer',
        amount: '50000',
        reference: `100004${newId().slice(-8).replace(/-/g, '0')}`,
      },
    ])
    if (paid.status !== 200) throw new Error(`transfer failed: ${JSON.stringify(paid.data)}`)
    return { stayId: g.stay.id, paymentId: paid.data.payments[0]?.id ?? '' }
  }

  beforeAll(async () => {
    k = await koraFolios(t)
    await openShift(t, k, k.owner, k.desk1.id)
    await openShift(t, k, k.gm, k.desk2.id)
  })

  it('lets the owner confirm a transfer they took, self-approved, once', async () => {
    const { stayId, paymentId } = await transferTo(k.owner, 0)
    const folio = await folioOf(t, k.owner, stayId)
    const row = folio.data.postings.items.find((p) => p.kind === 'payment')
    expect(row?.actions.confirm).toBe('confirm')
    const body = { idempotencyKey: newId(), paymentId }
    expect((await rpc(t, k.owner.cookie, 'payments/confirmTransfer', body)).status).toBe(200)
    expect((await rpc(t, k.owner.cookie, 'payments/confirmTransfer', body)).status).toBe(200)
    const confirmed = await auditFor(t, k.orgId, 'payment.transfer_confirmed')
    const mine = confirmed.filter((e) => (e.after as { paymentId: string }).paymentId === paymentId)
    expect(mine).toHaveLength(1)
    expect(mine[0]?.after).toMatchObject({
      selfApproved: true,
      approval: 'self-approved by the owner',
      takenBy: 'Adaeze Okafor',
      confirmedBy: 'Adaeze Okafor',
    })
    const listed = await auditFor(t, k.orgId, 'approval.self_approved', paymentId)
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({ propertyId: k.vi.id, businessDate: DAY })
    expect(listed[0]?.after).toMatchObject({ kind: 'transfer_confirmation', amount: '50000.00' })
  })

  it("lists the owner's self-approvals on the hotel's report for that business date", async () => {
    const access = await loadAccess(t.db, k.orgId, { id: k.owner.userId, name: 'Adaeze Okafor' })
    if (!access) throw new Error('no access')
    const hotel = { id: k.vi.id, timeZone: 'Africa/Lagos', live: true }
    const groups = await exceptionsOf(t.db, access, hotel, DAY)
    const self = groups.find((g) => g.type === 'owner_self_approved')
    expect(self?.label).toBe('Self-approved by the owner')
    expect(self?.items).toHaveLength(1)
    expect(self?.items[0]).toMatchObject({ by: 'Adaeze Okafor', amount: '50000.00' })
    expect(self?.items[0]?.title).toMatch(/^Transfer confirmed · .+ · Kora Victoria Island$/)
    // Another date at the hotel has none: no line at all.
    const before = await exceptionsOf(t.db, access, hotel, '2026-11-20')
    expect(before.find((g) => g.type === 'owner_self_approved')).toBeUndefined()
  })

  it("still refuses the GM's own transfer, before and after someone else confirms it", async () => {
    const { paymentId } = await transferTo(k.gm, 1)
    const own = await rpc<{ data?: { code?: string } }>(
      t,
      k.gm.cookie,
      'payments/confirmTransfer',
      { idempotencyKey: newId(), paymentId },
    )
    expect(own.status).toBe(403)
    expect(own.data.data?.code).toBe('SELF_CONFIRM')
    expect(await auditFor(t, k.orgId, 'approval.self_approved', paymentId)).toHaveLength(0)
    // Nor can the taker be named the approver of someone's request for it.
    const asked = await rpc<{ data?: { code?: string } }>(
      t,
      k.frontDesk.cookie,
      'approvals/request',
      {
        kind: 'transfer_confirmation',
        transfer: { paymentId },
        idempotencyKey: newId(),
        approverMemberId: k.gm.memberId,
      },
    )
    expect(asked.status).toBe(403)
    expect(asked.data.data?.code).toBe('SELF_CONFIRM')
    // Once the owner (not the taker) confirms it, a request says who did, and the GM's own try
    // answers with her confirmation rather than writing one of his.
    const byOwner = await rpc(t, k.owner.cookie, 'payments/confirmTransfer', {
      idempotencyKey: newId(),
      paymentId,
    })
    expect(byOwner.status).toBe(200)
    const late = await rpc<{ data?: { code?: string } }>(
      t,
      k.frontDesk.cookie,
      'approvals/request',
      {
        kind: 'transfer_confirmation',
        transfer: { paymentId },
        idempotencyKey: newId(),
        approverMemberId: k.gm.memberId,
      },
    )
    expect(late.status).toBe(409)
    expect(late.data.data?.code).toBe('ALREADY_CONFIRMED')
    await rpc(t, k.gm.cookie, 'payments/confirmTransfer', { idempotencyKey: newId(), paymentId })
    const confirmed = (await auditFor(t, k.orgId, 'payment.transfer_confirmed')).filter(
      (e) => (e.after as { paymentId: string }).paymentId === paymentId,
    )
    expect(confirmed).toHaveLength(1)
    expect(confirmed[0]?.after).toMatchObject({
      confirmedBy: 'Adaeze Okafor',
      takenBy: 'Tunde Bello',
    })
  })
})
