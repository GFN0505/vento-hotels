// payments.receipt (bug report P3-9; printing skill): what the 80mm payment receipt prints, from the
// server's records (references masked as the folio shows them), and the payment.receipt_printed
// event with its copy number, so the first print is the original and every later one a reprint.
// A folio reader may print; the payments must be in the member's organization and hotels, on one
// folio. Never a void's own row: the payment it cancels prints with "Voided".
import {
  dec,
  type FolioLetter,
  type PaymentReceipt,
  paymentReceiptInputSchema,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { folios, payments } from '../db/schema/folios.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { devices, entities, properties } from '../db/schema/tenancy.ts'
import { type MoneyDb, requireFolioRead } from '../folios/context.ts'
import { paymentNotFound } from '../folios/errors.ts'
import { stayView } from '../folios/read.ts'
import { paymentViews } from '../folios/views.ts'
import { readBookingHotel } from '../reservations/context.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'

export async function paymentReceipt(
  db: MoneyDb,
  access: Access,
  raw: { paymentIds: string[] },
): Promise<PaymentReceipt> {
  requireFolioRead(access)
  const input = paymentReceiptInputSchema.parse(raw)
  const ids = [...new Set(input.paymentIds)]
  const rows = await db
    .select({
      id: payments.id,
      folioId: payments.folioId,
      propertyId: payments.propertyId,
      reversesId: payments.reversesId,
      stayId: folios.stayId,
      letter: folios.letter,
    })
    .from(payments)
    .innerJoin(folios, eq(folios.id, payments.folioId))
    .where(
      and(
        inArray(payments.id, ids),
        eq(payments.organizationId, access.organizationId),
        scopeToProperties(access, payments.propertyId),
      ),
    )
  const [first] = rows
  // Another organization's or hotel's payment, a void's row, or payments on different folios.
  if (
    !first ||
    rows.length !== ids.length ||
    rows.some((r) => r.reversesId || r.folioId !== first.folioId)
  ) {
    throw paymentNotFound()
  }
  const folioId = first.folioId as string
  const hotel = await readBookingHotel(db, access, first.propertyId)
  const stay = await stayView(db, first.stayId)
  const [owner] = await db
    .select({
      addressLine1: properties.addressLine1,
      area: properties.area,
      state: properties.state,
      entityName: entities.name,
      tin: entities.tin,
    })
    .from(properties)
    .innerJoin(entities, eq(entities.id, properties.entityId))
    .where(eq(properties.id, hotel.id))
  const device = access.deviceId
    ? (
        await db.select({ name: devices.name }).from(devices).where(eq(devices.id, access.deviceId))
      )[0]
    : undefined
  const views = await paymentViews(db, ids)
  const list = ids.flatMap((id) => {
    const view = views.get(id)
    return view ? [view] : []
  })
  const total = list
    .filter((p) => !p.voided)
    .reduce(
      (sum, p) => (p.direction === 'in' ? sum.plus(p.amountNgn) : sum.minus(p.amountNgn)),
      dec('0'),
    )
  const copy = await db.transaction(async (tx) => {
    // Held while counting, so two prints at once get copies 1 and 2, never 1 and 1. A row lock
    // isn't an update, so the folio's own rules are untouched.
    await tx
      .select({ id: folios.id })
      .from(folios)
      .where(eq(folios.id, folioId))
      .for('no key update')
    const [printed] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, access.organizationId),
          eq(auditEvents.action, 'payment.receipt_printed'),
          eq(auditEvents.entityId, folioId),
          // Any earlier print that carried one of these payments makes this one a reprint.
          sql`(${auditEvents.after}->'paymentIds') ?| array[${sql.join(
            ids.map((id) => sql`${id}`),
            sql`, `,
          )}]::text[]`,
        ),
      )
    const next = (printed?.n ?? 0) + 1
    await recordAudit(tx, access, {
      action: 'payment.receipt_printed',
      entityType: 'folio',
      entityId: folioId,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      after: {
        paymentIds: ids,
        letter: first.letter,
        reservationNumber: stay.number,
        amountNgn: toAmount(total),
        copy: next,
        print: next === 1 ? 'original' : 'reprint',
      },
    })
    return next
  })
  return {
    hotel: {
      name: hotel.name,
      address: [owner?.addressLine1, owner?.area, owner?.state].filter(Boolean).join(', ') || null,
      entityName: owner?.entityName ?? hotel.entityName,
      tin: owner?.tin ?? null,
    },
    guestName: stay.guestName,
    roomNumber: stay.roomNumber,
    reservationNumber: stay.number,
    folioLetter: first.letter as FolioLetter,
    payments: list,
    total: toAmount(total),
    copy,
    businessDate: hotel.businessDate,
    printedAt: new Date().toISOString(),
    printedBy: access.userName,
    deviceName: device?.name ?? null,
    timeZone: hotel.timeZone,
  }
}
