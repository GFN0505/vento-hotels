// folios.print (spec: "Print folio", owner's answer to question 4): what the A4 "Guest folio"
// browser print layout shows (hotel, owning company with RC and TIN, guest, room, stay, folio and
// payer, every posting with its tax breakdown, payments with masked references, totals per tax and
// the balance), and the folio.printed event. Titled Guest folio, never an invoice; no number
// sequence (invoices are brick 12).
import { type FolioLetter, type FolioPrint, nightsBetween } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { folios } from '../db/schema/folios.ts'
import { devices, entities, properties } from '../db/schema/tenancy.ts'
import type { Access } from '../tenancy/access.ts'
import type { MoneyDb } from './context.ts'
import { folioNotFound } from './errors.ts'
import { getFolio } from './read.ts'

export async function printFolio(
  db: MoneyDb,
  access: Access,
  input: { stayId: string; letter: FolioLetter },
): Promise<FolioPrint> {
  const page = await getFolio(db, access, {
    stayId: input.stayId,
    letter: input.letter,
    pageSize: 100,
  })
  // Every posting, however many pages the screen would take.
  const postings = [...page.postings.items]
  for (let next = 2; postings.length < page.postings.total; next++) {
    const more = await getFolio(db, access, {
      stayId: input.stayId,
      letter: input.letter,
      pageSize: 100,
      page: next,
    })
    if (more.postings.items.length === 0) break
    postings.push(...more.postings.items)
  }
  const summary = page.folios.find((f) => f.letter === input.letter)
  if (!summary?.id) throw folioNotFound()
  const [hotel] = await db
    .select({
      addressLine1: properties.addressLine1,
      area: properties.area,
      state: properties.state,
      entityName: entities.name,
      rcNumber: entities.rcNumber,
      tin: entities.tin,
    })
    .from(properties)
    .innerJoin(entities, eq(entities.id, properties.entityId))
    .where(eq(properties.id, page.hotel.id))
  const device = access.deviceId
    ? (
        await db.select({ name: devices.name }).from(devices).where(eq(devices.id, access.deviceId))
      )[0]
    : undefined
  const now = new Date()
  await db.transaction(async (tx) => {
    const [folio] = await tx
      .select({ id: folios.id })
      .from(folios)
      .where(
        and(eq(folios.id, summary.id as string), eq(folios.organizationId, access.organizationId)),
      )
    if (!folio) throw folioNotFound()
    await recordAudit(tx, access, {
      action: 'folio.printed',
      entityType: 'folio',
      entityId: folio.id,
      propertyId: page.hotel.id,
      businessDate: page.hotel.businessDate,
      after: {
        letter: input.letter,
        reservationNumber: page.stay.number,
        balance: summary.balance,
      },
    })
  })
  return {
    hotel: {
      name: page.hotel.name,
      address: [hotel?.addressLine1, hotel?.area, hotel?.state].filter(Boolean).join(', ') || null,
      entityName: hotel?.entityName ?? page.hotel.entityName,
      rcNumber: hotel?.rcNumber ?? null,
      tin: hotel?.tin ?? null,
    },
    guestName: page.stay.guestName,
    number: summary.number,
    roomNumber: page.stay.roomNumber,
    roomTypeName: page.stay.roomTypeName,
    arrival: page.stay.arrival,
    departure: page.stay.departure,
    nights: nightsBetween(page.stay.arrival, page.stay.departure),
    folioLabel: summary.label,
    postings,
    charges: summary.charges,
    payments: summary.payments,
    taxes: summary.taxes,
    balance: summary.balance,
    printedAt: now.toISOString(),
    printedBy: access.userName,
    deviceName: device?.name ?? null,
    timeZone: page.hotel.timeZone,
  }
}
