// Guests (spec: "Kinds", "Duplicates"): group-wide profiles. A row with the phone or email of a
// guest already in Vento (or of an earlier row) is that guest: not created, never changed. A row
// with only the same name is created and listed to check; merging is #41's guest list (Stage 4).
import { guestFieldsSchema, guestName, maskEmail, maskPhone } from '@vento/shared'
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { recordAudit } from '../../../audit/record.ts'
import { guests } from '../../../db/schema/reservations.ts'
import type { Reader } from '../../../folios/context.ts'
import type { Access } from '../../../tenancy/access.ts'
import { headerOf, type Problem, type SheetRow } from '../cells.ts'
import { checked, type Kind, plural, type Tx } from './types.ts'

export type GuestFields = {
  title?: string | undefined
  firstName: string
  lastName: string
  phone?: string | undefined
  email?: string | undefined
  nationality: string | null
}
export type GuestRow = { fields: GuestFields; check: string | null }

type Known = { id: string; name: string; phone: string | null; email: string | null }

const FIELD_COLUMN: Record<string, string> = {
  title: 'title',
  firstName: 'firstName',
  lastName: 'lastName',
  phone: 'phone',
  email: 'email',
  nationality: 'nationality',
}

// The screens' guest fields, with each problem on its column.
export function guestFields(
  kind: 'guests' | 'reservations',
  cells: Record<string, string>,
): { fields: GuestFields | null; errors: Problem[] } {
  const parsed = guestFieldsSchema.safeParse({
    title: cells.title ?? '',
    firstName: cells.firstName ?? '',
    lastName: cells.lastName ?? '',
    phone: cells.phone ?? '',
    email: cells.email ?? '',
    nationality: (cells.nationality ?? '').toUpperCase() || null,
  })
  if (parsed.success) return { fields: parsed.data, errors: [] }
  return {
    fields: null,
    errors: parsed.error.issues.map((issue) => ({
      field: headerOf(kind, FIELD_COLUMN[String(issue.path[0])] ?? 'phone'),
      message: issue.message,
    })),
  }
}

// Guests already in Vento with any of these phones or emails (archived ones aside).
export async function knownGuests(db: Reader, access: Access, fields: readonly GuestFields[]) {
  const phones = [...new Set(fields.flatMap((f) => (f.phone ? [f.phone] : [])))]
  const emails = [...new Set(fields.flatMap((f) => (f.email ? [f.email.toLowerCase()] : [])))]
  if (!phones.length && !emails.length) return [] as Known[]
  const rows = await db
    .select({
      id: guests.id,
      title: guests.title,
      firstName: guests.firstName,
      lastName: guests.lastName,
      phone: guests.phone,
      email: guests.email,
    })
    .from(guests)
    .where(
      and(
        eq(guests.organizationId, access.organizationId),
        isNull(guests.archivedAt),
        or(
          phones.length ? inArray(guests.phone, phones) : undefined,
          emails.length ? inArray(sql`lower(${guests.email})`, emails) : undefined,
        ),
      ),
    )
  return rows.map((row) => ({
    id: row.id,
    name: guestName(row),
    phone: row.phone,
    email: row.email,
  }))
}

export function sameContact(known: readonly Known[], fields: GuestFields) {
  const byPhone = fields.phone ? known.find((k) => k.phone === fields.phone) : undefined
  if (byPhone) return { guest: byPhone, why: 'same phone' }
  const email = fields.email?.toLowerCase()
  const byEmail = email ? known.find((k) => k.email?.toLowerCase() === email) : undefined
  return byEmail ? { guest: byEmail, why: 'same email' } : null
}

// A new profile, as the booking sheet's "new guest" makes it, audited with contact details masked.
export async function insertGuest(
  tx: Tx,
  access: Access,
  fields: GuestFields,
  at: { propertyId: string; businessDate: string; importJobId: string },
): Promise<string> {
  const values = {
    title: fields.title ?? null,
    firstName: fields.firstName,
    lastName: fields.lastName,
    phone: fields.phone ?? null,
    email: fields.email ?? null,
    nationality: fields.nationality,
  }
  const [row] = await tx
    .insert(guests)
    .values({ organizationId: access.organizationId, ...values })
    .returning({ id: guests.id })
  if (!row) throw new Error('guest insert returned nothing')
  await recordAudit(tx, access, {
    action: 'guest.created',
    entityType: 'guest',
    entityId: row.id,
    propertyId: at.propertyId,
    businessDate: at.businessDate,
    after: {
      fields: Object.keys(values).filter((key) => values[key as keyof typeof values] !== null),
      ...values,
      phone: values.phone ? maskPhone(values.phone) : null,
      email: values.email ? maskEmail(values.email) : null,
      importJobId: at.importJobId,
    },
  })
  return row.id
}

async function sameNames(db: Reader, access: Access, rows: readonly GuestFields[]) {
  const names = [...new Set(rows.map((f) => `${f.firstName} ${f.lastName}`.toLowerCase()))]
  if (!names.length) return new Map<string, string>()
  const found = await db
    .select({ title: guests.title, firstName: guests.firstName, lastName: guests.lastName })
    .from(guests)
    .where(
      and(
        eq(guests.organizationId, access.organizationId),
        isNull(guests.archivedAt),
        inArray(sql`lower(${guests.firstName} || ' ' || ${guests.lastName})`, names),
      ),
    )
  return new Map(found.map((g) => [`${g.firstName} ${g.lastName}`.toLowerCase(), guestName(g)]))
}

export const guestsKind: Kind<GuestRow> = {
  async check({ db, access }, rows) {
    const parsed = rows.map((row: SheetRow) => ({ row, ...guestFields('guests', row.cells) }))
    const valid = parsed.flatMap((p) => (p.fields ? [p.fields] : []))
    const known = await knownGuests(db, access, valid)
    const names = await sameNames(db, access, valid)
    const earlier: (Known & { row: number })[] = []
    return parsed.map(({ row, fields, errors }) => {
      if (!fields) return checked(row, errors, null)
      const inVento = sameContact(known, fields)
      if (inVento) {
        return checked(
          row,
          [],
          { fields, check: null },
          `Already in Vento: ${inVento.guest.name} (${inVento.why})`,
        )
      }
      const twin = sameContact(earlier, fields)
      if (twin) {
        const first = earlier.find((e) => e.id === twin.guest.id)
        return checked(
          row,
          [],
          { fields, check: null },
          `Same person as row ${first?.row} (${twin.why})`,
        )
      }
      earlier.push({
        id: String(row.rowNumber),
        name: '',
        phone: fields.phone ?? null,
        email: fields.email ?? null,
        row: row.rowNumber,
      })
      const name = names.get(`${fields.firstName} ${fields.lastName}`.toLowerCase())
      const normalized: GuestRow = {
        fields,
        check: name ? `Check: same name as ${name}, already in Vento` : null,
      }
      return checked(row, [], normalized)
    })
  },

  async apply({ tx, access, hotel, jobId }, row) {
    if (sameContact(await knownGuests(tx, access, [row.fields]), row.fields))
      return { duplicate: 'Already in Vento (added since the preview)' }
    const id = await insertGuest(tx, access, row.fields, {
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      importJobId: jobId,
    })
    return { created: [{ kind: 'guest', id }] }
  },

  previewHeaders: ['Guest', 'Phone', 'Email', 'Nationality'],
  previewCells: ({ fields }) => [
    [fields.title, guestName(fields)].filter(Boolean).join(' '),
    fields.phone ? maskPhone(fields.phone) : '',
    fields.email ? maskEmail(fields.email) : '',
    fields.nationality ?? 'Not given',
  ],
  summary(list) {
    const toCheck = list.filter((row) => row.check).length
    return [
      { label: 'Guests added', value: plural(list.length, 'guest', 'guests') },
      ...(toCheck
        ? [{ label: 'Same name as a guest in Vento', value: plural(toCheck, 'guest', 'guests') }]
        : []),
    ]
  },
}
