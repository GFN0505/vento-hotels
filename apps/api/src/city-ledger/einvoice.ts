// The e-invoicing hook, called after an invoice's transaction commits (never inside it: a provider is
// an outside call and must not hold the settlement's locks). With the no-op provider nothing happens.
// A provider's answer is written once into the e-invoice columns, the only ones the invoice trigger
// lets change (besides its void), and only while they are still empty.
import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { logger } from '../observability/log.ts'
import { eInvoiceProvider } from '../providers/einvoice.ts'

type Db = Pick<Database, 'select' | 'transaction'>

export async function afterIssue(
  db: Db,
  organizationId: string,
  invoiceIds: readonly string[],
): Promise<void> {
  if (invoiceIds.length === 0) return
  const rows = await db
    .select()
    .from(cityLedgerInvoices)
    .where(
      and(
        eq(cityLedgerInvoices.organizationId, organizationId),
        inArray(cityLedgerInvoices.id, [...invoiceIds]),
        eq(cityLedgerInvoices.kind, 'stay'),
        isNull(cityLedgerInvoices.einvoiceStatus),
      ),
    )
  for (const row of rows) {
    try {
      const result = await eInvoiceProvider().submit({
        invoiceId: row.id,
        organizationId: row.organizationId,
        entityId: row.entityId,
        number: row.numberText,
        snapshot: row.snapshot,
        contentHash: row.contentHash ?? '',
      })
      if (!result) continue
      await db.transaction((tx) =>
        tx
          .update(cityLedgerInvoices)
          .set({
            einvoiceStatus: result.status,
            einvoiceReference: result.reference,
            einvoiceQr: result.qr,
            einvoiceSubmittedAt: result.submittedAt,
          })
          .where(and(eq(cityLedgerInvoices.id, row.id), isNull(cityLedgerInvoices.einvoiceStatus))),
      )
    } catch (error) {
      // The invoice stands; a failed submission is retried by a later brick's job. Ids only.
      logger.warn({ invoiceId: row.id, err: error }, 'E-invoice submission failed')
    }
  }
}
