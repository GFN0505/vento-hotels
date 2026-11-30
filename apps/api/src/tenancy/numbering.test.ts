// Invoice numbering per company on Settings › Companies (spec: stage-1-city-ledger.md, "Settings ›
// Companies", "Invoices"): a prefix suggested from the name and unique in the group, a first number
// that continues the old system, both fixed once the first invoice is issued, and every change
// audited.
import type { Entity } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { invoiceCounters } from '../db/schema/city-ledger.ts'
import { type KoraFinance, koraFinance } from '../finance/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('invoice numbering', { timeout: 60_000 }, () => {
  const t = createTestApp(url ?? '', { max: 4 })
  afterAll(() => t.close())
  let k: KoraFinance

  beforeAll(async () => {
    k = await koraFinance(t)
  })

  const company = async (id: string) =>
    (await rpc<Entity>(t, k.owner.cookie, 'entities/get', { id })).data
  const update = async (id: string, fields: Record<string, unknown>) =>
    rpc<Entity>(t, k.owner.cookie, 'entities/update', {
      id,
      version: (await company(id)).version,
      ...fields,
    })

  it("suggests each new company's prefix from its initials, unique in the group", async () => {
    expect((await company(k.hospitality.id)).invoiceNumbering).toEqual({
      prefix: 'KHL',
      firstNumber: 1,
      next: 'KHL-000001',
      first: null,
      fixed: false,
    })
    expect((await company(k.phLtd.id)).invoiceNumbering?.prefix).toBe('KPH')
    const twin = await rpc<Entity>(t, k.owner.cookie, 'entities/create', {
      name: 'Kora Hotels Ltd',
    })
    expect(twin.data.invoiceNumbering?.prefix).toBe('KHLA')
  })

  it('continues the old numbering, audited, and refuses a prefix another company uses', async () => {
    const set = await update(k.hospitality.id, { invoiceFirstNumber: 118 })
    expect(set.status, JSON.stringify(set.data)).toBe(200)
    expect(set.data.invoiceNumbering).toMatchObject({ next: 'KHL-000118', fixed: false })
    const [event] = await auditFor(t, k.orgId, 'company.invoice_numbering_set', k.hospitality.id)
    expect(event).toMatchObject({
      actorName: 'Adaeze Okafor',
      before: { prefix: 'KHL', firstNumber: 1 },
      after: { prefix: 'KHL', firstNumber: 118, next: 'KHL-000118' },
    })
    const taken = await update(k.phLtd.id, { invoicePrefix: 'khl' })
    expect(taken.data.data?.code).toBe('INVOICE_PREFIX_TAKEN')
    expect(taken.data.message).toBe('Kora Hospitality Ltd already uses KHL. Pick another prefix.')
    const fine = await update(k.phLtd.id, { invoicePrefix: 'KPR' })
    expect(fine.data.invoiceNumbering?.next).toBe('KPR-000001')
  })

  it('fixes the numbering once the first invoice is issued', async () => {
    // A settlement takes the first number (city-ledger/invoices.ts takeNumber) and stamps this.
    await t.db
      .update(invoiceCounters)
      .set({ firstIssuedAt: new Date(), nextNumber: 119 })
      .where(eq(invoiceCounters.entityId, k.hospitality.id))
    expect((await company(k.hospitality.id)).invoiceNumbering).toMatchObject({
      first: 'KHL-000118',
      next: 'KHL-000119',
      fixed: true,
    })
    const refused = await update(k.hospitality.id, { invoicePrefix: 'KOR' })
    expect(refused.data.data?.code).toBe('INVOICE_NUMBER_FIXED')
    expect(refused.data.message).toBe('Numbering is fixed: KHL-000118 was the first invoice.')
    // Nothing else in the same save was kept.
    expect((await company(k.hospitality.id)).invoiceNumbering?.prefix).toBe('KHL')
  })

  it("keeps another group's companies out of reach", async () => {
    const theirs = await rpc(t, k.other.cookie, 'entities/get', { id: k.hospitality.id })
    expect(theirs.status).toBe(404)
  })
})
