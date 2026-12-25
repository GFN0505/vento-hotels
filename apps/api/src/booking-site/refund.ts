// What is owed back after a guest's booking ended (decision 0056): the money received on its folios
// less what was charged (a kept deposit) or already refunded, read from the postings. The desk pays
// it through the refund path; the guest's page says where it stands.
import {
  dec,
  formatNaira,
  normalizePhone,
  refundRequestText,
  type SiteRefund,
  toAmount,
} from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { folios } from '../db/schema/folios.ts'
import { folioSummaries } from '../folios/views.ts'

type Db = Pick<Database, 'select' | 'execute'>

export async function refundView(
  db: Db,
  booking: { reservationId: string; number: string; whatsapp: string | null },
): Promise<SiteRefund | null> {
  const rows = await db.select().from(folios).where(eq(folios.reservationId, booking.reservationId))
  if (rows.length === 0) return null
  const summaries = [...(await folioSummaries(db as Database, rows)).values()]
  const credit = summaries.reduce((sum, s) => sum.plus(s.payments).minus(s.charges), dec('0'))
  if (credit.greaterThan(0)) {
    const amount = toAmount(credit)
    const phone = booking.whatsapp ? normalizePhone(booking.whatsapp) : null
    return {
      status: 'due',
      amountText: formatNaira(amount),
      whatsAppUrl: phone
        ? `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(refundRequestText(booking.number, amount))}`
        : null,
    }
  }
  const { rows: sent } = await db.execute<{ total: string }>(sql`
    select coalesce(sum(p.amount_ngn), 0)::numeric(14,2)::text as total
    from payments p join folios f on f.id = p.folio_id
    where f.reservation_id = ${booking.reservationId}::uuid and p.direction::text = 'out'`)
  const total = sent[0]?.total ?? '0'
  return dec(total).greaterThan(0)
    ? { status: 'sent', amountText: formatNaira(total), whatsAppUrl: null }
    : null
}
