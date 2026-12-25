// registrations.finish (paper-first check-in): a stay checked in with Finish details later gets its
// paper card typed in. The registrations and the ID photo are checked as a full check-in checks
// them, against the rule set in force today; the rows of the check-in are updated in place (the
// card number stays), any more guests are added, and the stay's flag is cleared, all in one
// transaction under the hotel (FOR SHARE) and the stay (FOR UPDATE) locks, so two desks finishing
// the same card can't both write. Audited as guest.registration_finished, with who and when.
import { ORPCError } from '@orpc/server'
import {
  finishRegistrationInputSchema,
  isForeign,
  MISSING_FIELD_MESSAGES,
  type RegistrationField,
  type RegistrationValues,
  requiredFields,
  type StayRegistrations,
} from '@vento/shared'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { type AuditEvent, recordAuditMany } from '../../audit/record.ts'
import type { Database } from '../../db/client.ts'
import { guestRegistrations } from '../../db/schema/front-desk.ts'
import { auditEvents } from '../../db/schema/governance.ts'
import { guests, reservations, stays } from '../../db/schema/reservations.ts'
import { stayHotel } from '../../reservations/assign/assign.ts'
import { correctionsOf } from '../../reservations/check-in/check-in.ts'
import { holdBookingHotel, type Reader } from '../../reservations/context.ts'
import { noPermission } from '../../reservations/errors.ts'
import { type GuestChoice, resolveGuest } from '../../reservations/guests.ts'
import { type Access, can, requireFeature } from '../../tenancy/access.ts'
import {
  checkRegistration,
  expiredPassports,
  givenFields,
  type RegistrationRow,
  registrationFields,
} from './capture.ts'
import { attachDocument } from './documents.ts'
import { CHECK_IN_ONLY, SKIP_ONLY } from './messages.ts'
import { ruleSetFor } from './rules.ts'
import { stayRegistrations } from './service.ts'

type FinishInput = z.output<typeof finishRegistrationInputSchema>

export const alreadyFinished = () =>
  new ORPCError('CONFLICT', {
    message: 'This registration is finished already.',
    data: { code: 'REGISTRATION_ALREADY_FINISHED' },
  })

const notFinishable = (message: string) =>
  new ORPCError('BAD_REQUEST', { message, data: { code: 'NOT_CHECKED_IN' } })

// A stay still to finish: since when, by whom, and what its quick check-in left out (from the
// event it recorded), or null.
export async function unfinishedOf(
  db: Reader,
  access: Access,
  stay: {
    id: string
    propertyId: string
    reservationId: string
    registrationUnfinishedAt: Date | null
  },
): Promise<StayRegistrations['unfinished']> {
  if (!stay.registrationUnfinishedAt) return null
  const [event] = await db
    .select({ actorName: auditEvents.actorName, after: auditEvents.after })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, access.organizationId),
        eq(auditEvents.propertyId, stay.propertyId),
        eq(auditEvents.entityType, 'reservation'),
        eq(auditEvents.entityId, stay.reservationId),
        eq(auditEvents.action, 'stay.registration_deferred'),
        sql`${auditEvents.after}->>'stayId' = ${stay.id}`,
      ),
    )
    .orderBy(desc(auditEvents.createdAt))
    .limit(1)
  const after = (event?.after ?? {}) as { missing?: RegistrationField[] }
  return {
    since: stay.registrationUnfinishedAt.toISOString(),
    byName: event?.actorName ?? '',
    missing: Array.isArray(after.missing) ? after.missing : [],
  }
}

// The rows of the stay's latest check-in: its lead guest, then the others in the order captured.
async function currentRows(tx: Reader, access: Access, stayId: string) {
  const rows = await tx
    .select()
    .from(guestRegistrations)
    .where(
      and(
        eq(guestRegistrations.organizationId, access.organizationId),
        eq(guestRegistrations.stayId, stayId),
      ),
    )
    .orderBy(asc(guestRegistrations.createdAt), asc(guestRegistrations.id))
  const lead = rows.filter((r) => r.lead).at(-1)
  if (!lead) return null
  return {
    lead,
    others: rows.filter((r) => !r.lead && r.createdAt >= lead.createdAt),
  }
}

export async function finishRegistration(
  db: Database,
  access: Access,
  input: FinishInput,
): Promise<StayRegistrations> {
  requireFeature(access, 'front_desk')
  if (!can(access, 'stay.check_in')) throw noPermission(CHECK_IN_ONLY)
  const parsed = finishRegistrationInputSchema.parse(input)
  const where = await stayHotel(db, access, parsed.stayId)
  const choice = parsed.idDocument
  if (choice.kind === 'skip' && !can(access, 'guest.id_skip')) {
    throw new ORPCError('FORBIDDEN', {
      message: SKIP_ONLY,
      data: { code: 'SKIP_ID_DOCUMENT_NOT_ALLOWED' },
    })
  }
  await db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, where.propertyId)
    const [stay] = await tx
      .select({
        id: stays.id,
        status: stays.status,
        arrival: stays.arrival,
        reservationId: stays.reservationId,
        guestId: stays.guestId,
        unfinishedAt: stays.registrationUnfinishedAt,
        number: reservations.number,
      })
      .from(stays)
      .innerJoin(reservations, eq(reservations.id, stays.reservationId))
      .where(and(eq(stays.organizationId, access.organizationId), eq(stays.id, parsed.stayId)))
      .for('update', { of: stays })
    if (!stay) throw notFinishable("We couldn't find that stay")
    if (!stay.unfinishedAt) throw alreadyFinished()
    if (stay.status !== 'checked_in' && stay.status !== 'checked_out') {
      throw notFinishable('Only a checked-in stay has a registration to finish.')
    }
    const current = await currentRows(tx, access, stay.id)
    if (!current) throw notFinishable('This guest has no registration yet. Check them in first.')
    const { lead, others } = current
    if (parsed.registrations.length - 1 < others.length) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'Keep every guest already registered for the room.',
        data: { code: 'REGISTRATION_INCOMPLETE', fields: ['name'], guest: others.length },
      })
    }
    const guestId = lead.guestId ?? stay.guestId
    const [profile] = await tx
      .select({
        firstName: guests.firstName,
        lastName: guests.lastName,
        nationality: guests.nationality,
        phone: guests.phone,
        email: guests.email,
      })
      .from(guests)
      .where(and(eq(guests.organizationId, access.organizationId), eq(guests.id, guestId)))
    if (!profile) throw notFinishable("We couldn't find that guest")
    const ruleSet = await ruleSetFor(
      tx,
      { organizationId: access.organizationId, propertyId: hotel.id, stateCode: hotel.stateCode },
      hotel.businessDate,
    )
    const leadInput = parsed.registrations[0] as RegistrationValues
    const photoRequired = requiredFields(ruleSet, {
      nationality: leadInput.nationality,
      lead: true,
    }).includes('id_document')
    // A photo taken at the quick check-in still counts.
    const hasDocument =
      choice.kind === 'uploaded' || choice.kind === 'reuse' || Boolean(lead.idDocumentId)
    if (choice.kind === 'none' && photoRequired && !lead.idDocumentId) {
      throw new ORPCError('BAD_REQUEST', {
        message: MISSING_FIELD_MESSAGES.id_document,
        data: { code: 'ID_DOCUMENT_REQUIRED', fields: ['id_document'], guest: 0 },
      })
    }
    const existing: (RegistrationRow | null)[] = [lead, ...others]
    const checked = []
    for (const [index, values] of parsed.registrations.entries()) {
      checked.push(
        await checkRegistration(tx, access, values as RegistrationValues, {
          index,
          ruleSet,
          leadGuestId: index === 0 ? guestId : null,
          hasContact: index === 0 ? Boolean(profile.phone || profile.email) : true,
          hasDocument,
          kept: existing[index] ?? null,
        }),
      )
    }
    const expired = expiredPassports(
      access,
      checked.map((item) => item.values),
      stay.arrival,
    )
    const at = {
      entityType: 'reservation',
      entityId: stay.reservationId,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
    }
    const events: AuditEvent[] = []
    // The passport's spelling and nationality win over the profile's, as at check-in.
    const corrections = correctionsOf(profile, leadInput)
    if (corrections) {
      const corrected = await resolveGuest(
        tx,
        access,
        { kind: 'existing', id: guestId, corrections } as GuestChoice,
        {
          reservationId: stay.reservationId,
          propertyId: hotel.id,
          businessDate: hotel.businessDate,
        },
      )
      events.push(...corrected.events)
    }
    let documentId = lead.idDocumentId
    const leadChecked = checked[0]
    if ((choice.kind === 'uploaded' || choice.kind === 'reuse') && leadChecked) {
      const attached = await attachDocument(tx, access, {
        documentId: choice.documentId,
        guestId,
        reuse: choice.kind === 'reuse',
        idType: leadChecked.idType,
        idExpiry: leadChecked.values.idExpiry ?? null,
        businessDate: hotel.businessDate,
      })
      documentId = attached.row.id
      events.push({
        action: 'guest.id_document_captured',
        ...at,
        after: {
          documentId,
          stayId: stay.id,
          reservationNumber: stay.number,
          contentType: attached.row.contentType,
          byteSize: attached.row.byteSize,
          source: attached.row.source,
          reused: !attached.captured,
          later: true,
        },
      })
    }
    if (choice.kind === 'skip') {
      events.push({
        action: 'guest.id_document_skipped',
        ...at,
        reason: choice.reason,
        after: { stayId: stay.id, reservationNumber: stay.number },
      })
    }
    for (const { index, values } of expired) {
      events.push({
        action: 'guest.expired_passport_accepted',
        ...at,
        reason: values.expiredPassportReason ?? null,
        after: {
          stayId: stay.id,
          reservationNumber: stay.number,
          guest: index,
          idExpiry: values.idExpiry ?? null,
          arrival: stay.arrival,
        },
      })
    }
    const now = new Date()
    const ids: string[] = []
    for (const [index, item] of checked.entries()) {
      const row = existing[index]
      const fields = {
        ...registrationFields(item),
        ruleSetVersion: ruleSet.version,
        updatedAt: now,
        ...(index === 0 ? { idDocumentId: documentId, idDocumentRequired: photoRequired } : {}),
      }
      if (row) {
        await tx.update(guestRegistrations).set(fields).where(eq(guestRegistrations.id, row.id))
        ids.push(row.id)
        continue
      }
      const [added] = await tx
        .insert(guestRegistrations)
        .values({
          ...fields,
          organizationId: access.organizationId,
          propertyId: hotel.id,
          stayId: stay.id,
          reservationId: stay.reservationId,
          guestId: null,
          lead: false,
          cardNumber: null,
          phone: null,
          email: null,
          idDocumentId: null,
          source: lead.source,
          businessDate: hotel.businessDate,
          byMemberId: access.memberId,
          byName: access.userName,
          deviceId: access.deviceId,
        })
        .returning({ id: guestRegistrations.id })
      if (added) ids.push(added.id)
    }
    await tx
      .update(stays)
      .set({ registrationUnfinishedAt: null, updatedAt: now })
      .where(eq(stays.id, stay.id))
    events.push({
      action: 'guest.registration_finished',
      ...at,
      before: { fields: existing.map((row) => (row ? givenRowFields(row) : [])) },
      after: {
        stayId: stay.id,
        reservationNumber: stay.number,
        guestName: `${leadInput.firstName} ${leadInput.lastName}`,
        cardNumber: lead.cardNumber,
        registrationIds: ids,
        fields: checked.map((item) => givenFields(item.values)),
        foreign: checked.map((item) => isForeign(item.values.nationality)),
        idNumberMasked: checked.map((item) => item.id?.masked ?? null),
        idDocumentId: documentId,
        ruleSetVersion: ruleSet.version,
        unfinishedSince: stay.unfinishedAt.toISOString(),
        liveProperty: hotel.liveSince !== null,
      },
    })
    await recordAuditMany(tx, access, events)
  })
  return stayRegistrations(db, access, { stayId: parsed.stayId })
}

// The field names a stored row holds (masked numbers and names only, for the audit's before).
function givenRowFields(row: RegistrationRow): string[] {
  return givenFields({
    title: row.title ?? undefined,
    dateOfBirth: row.dateOfBirth ?? undefined,
    addressLine: row.addressLine ?? undefined,
    addressCity: row.addressCity ?? undefined,
    addressRegion: row.addressRegion ?? undefined,
    addressCountry: row.addressCountry ?? undefined,
    purpose: row.purpose ?? undefined,
    vehiclePlate: row.vehiclePlate ?? undefined,
    occupation: row.occupation ?? undefined,
    idType: row.idType ?? undefined,
    idCountry: row.idCountry ?? undefined,
    idExpiry: row.idExpiry ?? undefined,
    visaType: row.visaType ?? undefined,
    visaTypeText: row.visaTypeText ?? undefined,
    visaValidUntil: row.visaValidUntil ?? undefined,
    entryDate: row.entryDate ?? undefined,
    portOfEntry: row.portOfEntry ?? undefined,
    portOfEntryText: row.portOfEntryText ?? undefined,
    arrivingFrom: row.arrivingFrom ?? undefined,
    nextDestination: row.nextDestination ?? undefined,
  })
}
