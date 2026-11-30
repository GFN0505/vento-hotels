// Book a group (spec: stage-1-group-reservations.md): one reservation with 2–50 rooms, every room
// "Name to come", through the booking service in one transaction with its locks (non-negotiable 4).
// Each room type line is expanded into its rooms, each carrying the quote the sheet showed for one
// room of that type, so a price change refuses the whole group as it would a single booking.
import { type CreateGroupInput, createGroupSchema } from '@vento/shared'
import type { Database } from '../../db/client.ts'
import type { Access } from '../../tenancy/access.ts'
import { type BookOptions, bookWith, type CreateInput } from '../book.ts'
import { requireReservationManage } from '../context.ts'

export async function createGroup(
  db: Database,
  access: Access,
  raw: CreateGroupInput,
  options: Omit<BookOptions, 'group'> = {},
): Promise<{ id: string; number: string; rooms: number }> {
  requireReservationManage(access)
  const input = createGroupSchema.parse(raw)
  const stays: CreateInput['stays'] = input.rooms.flatMap((line) =>
    Array.from({ length: line.count }, () => ({
      roomTypeId: line.roomTypeId,
      ratePlanId: input.ratePlanId,
      arrival: input.arrival,
      departure: input.departure,
      adults: input.adults,
      children: input.children,
      quoteHash: line.quoteHash,
      restrictionReason: line.restrictionReason,
    })),
  )
  const booked = await bookWith(
    db,
    access,
    {
      idempotencyKey: input.idempotencyKey,
      propertyId: input.propertyId,
      guest: input.guest,
      source: input.source,
      notes: input.notes,
      corporateAccountId: input.corporateAccountId,
      stays,
    },
    { ...options, group: { name: input.groupName, masterFolio: input.masterFolio } },
  )
  return { ...booked, rooms: stays.length }
}
