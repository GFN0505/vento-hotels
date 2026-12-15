// Every opening city ledger invoice names a hotel (owner, 15 Dec 2026). Migration 0081 gave those of
// a company with one hotel theirs; this gives the demo's others theirs: Kora Hospitality Ltd's (Acme
// Energy's ₦5,880,000.00 brought in by Kunle) go to Kora Victoria Island, where Acme's rates are and
// its old invoice numbers (VI/…) come from. Only opening invoices the seed added (no import job): an
// imported one is in its import hotel's day close, which a new hotel would change. Each is audited.
// The invoice is otherwise frozen; property_id is set once (the guard trigger).
import { and, eq, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import type { Access } from '../tenancy/access.ts'
import type { Tx } from './once.ts'

const REASON = 'Every opening invoice names a hotel (owner, 15 Dec 2026)'

export async function assignOpeningInvoiceHotels(
  tx: Tx,
  context: { organizationId: string; vi: string; owner: Access },
): Promise<{ assigned: { legacy: string; hotel: string }[]; skipped: string[] }> {
  const hotels = await tx
    .select({ id: properties.id, name: properties.name, entityId: properties.entityId })
    .from(properties)
    .where(
      and(eq(properties.organizationId, context.organizationId), isNull(properties.archivedAt)),
    )
  const vi = hotels.find((h) => h.id === context.vi)
  const open = await tx
    .select({
      id: cityLedgerInvoices.id,
      entityId: cityLedgerInvoices.entityId,
      legacy: cityLedgerInvoices.legacyNumber,
      numberText: cityLedgerInvoices.numberText,
      amount: cityLedgerInvoices.amount,
      importJobId: cityLedgerInvoices.importJobId,
      company: entities.name,
    })
    .from(cityLedgerInvoices)
    .innerJoin(entities, eq(entities.id, cityLedgerInvoices.entityId))
    .where(
      and(
        eq(cityLedgerInvoices.organizationId, context.organizationId),
        eq(cityLedgerInvoices.kind, 'opening'),
        isNull(cityLedgerInvoices.propertyId),
      ),
    )
    .orderBy(cityLedgerInvoices.issueDate)
    .for('update')
  const assigned: { legacy: string; hotel: string }[] = []
  const skipped: string[] = []
  for (const invoice of open) {
    const legacy = invoice.legacy ?? invoice.numberText
    const own = hotels.filter((h) => h.entityId === invoice.entityId)
    const hotel =
      vi && vi.entityId === invoice.entityId ? vi : own.length === 1 ? own[0] : undefined
    if (invoice.importJobId || !hotel) {
      skipped.push(
        `${legacy} (${invoice.company}): ${invoice.importJobId ? 'imported' : 'no single hotel'}`,
      )
      continue
    }
    const updated = await tx
      .update(cityLedgerInvoices)
      .set({ propertyId: hotel.id, updatedAt: new Date() })
      .where(and(eq(cityLedgerInvoices.id, invoice.id), isNull(cityLedgerInvoices.propertyId)))
      .returning({ id: cityLedgerInvoices.id })
    if (updated.length === 0) continue
    await recordAudit(tx, context.owner, {
      action: 'city_ledger.opening_balance_hotel_set',
      entityType: 'city_ledger_invoice',
      entityId: invoice.id,
      propertyId: hotel.id,
      reason: REASON,
      before: { propertyId: null },
      after: {
        invoiceId: invoice.id,
        legacyNumber: legacy,
        entityId: invoice.entityId,
        propertyId: hotel.id,
        hotelName: hotel.name,
        amount: invoice.amount,
      },
    })
    assigned.push({ legacy, hotel: hotel.name })
  }
  return { assigned, skipped }
}
