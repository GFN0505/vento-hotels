// The guest register (spec: "Guest register"; design #35 RepRegister): every registered guest of the
// stays in house on a night, with nationality, the ID and visa as masked at check-in (decision
// 0031: no plain number exists anywhere), arrived from and next destination. A stay in house with
// no registration shows as "Not registered". Printing or downloading it goes through
// `exportRegister`, which records who, the device, the night, the filter, the rows and why before
// anything leaves Vento.
import {
  type ExportRegisterInput,
  exportRegisterSchema,
  ID_TYPE_LABELS,
  type IdType,
  isEcowas,
  MAX_REPORT_ROWS,
  type ReportView,
  VISA_TYPE_LABELS,
  type VisaType,
} from '@vento/shared'
import { demonymOf } from '@vento/shared/countries'
import { sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import type { BookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  type Body,
  col,
  type Dates,
  datesOf,
  LIVE_SOURCE,
  longDate,
  type Reader,
  reportHotel,
  row,
  rows,
  shortDate,
  stayRange,
  table,
  viewOf,
} from './context.ts'

type RegisterRow = {
  stay_id: string
  reservation_id: string
  room: string | null
  stay_first: string
  stay_last: string
  name_to_come: boolean
  arrival: string
  departure: string
  registered: boolean
  first_name: string | null
  last_name: string | null
  nationality: string | null
  id_type: IdType | null
  id_masked: string | null
  visa_type: VisaType | null
  visa_text: string | null
  visa_until: string | null
  arriving_from: string | null
  next_destination: string | null
  address_city: string | null
  address_region: string | null
}

async function registerRows(db: Reader, access: Access, hotel: BookingHotel, date: string) {
  return rows<RegisterRow>(
    db,
    sql`select st.id as stay_id, st.reservation_id, rm.number as room, g.first_name as stay_first,
        g.last_name as stay_last, st.name_to_come, st.arrival::text as arrival,
        st.departure::text as departure, r.id is not null as registered,
        r.first_name, r.last_name, r.nationality, r.id_type, r.id_number_masked as id_masked,
        r.visa_type, r.visa_type_text as visa_text, r.visa_valid_until::text as visa_until,
        r.arriving_from, r.next_destination, r.address_city, r.address_region
      from stays st
      join guests g on g.id = st.guest_id
      left join rooms rm on rm.id = st.room_id
      left join guest_registrations r on r.stay_id = st.id and r.archived_at is null
      where st.organization_id = ${access.organizationId}::uuid
        and st.property_id = ${hotel.id}::uuid
        and st.checked_in_business_date <= ${date}::date
        and (st.checked_out_business_date is null or st.checked_out_business_date > ${date}::date)
        and st.status in ('checked_in', 'checked_out')
      order by rm.number nulls last, r.lead desc nulls last, r.last_name, r.first_name
      limit ${MAX_REPORT_ROWS}`,
  )
}

const foreign = (r: RegisterRow) => r.nationality !== null && r.nationality !== 'NG'

function visaOf(r: RegisterRow): string | null {
  if (!foreign(r)) return null
  if (r.visa_type === 'not_required') return 'ECOWAS · not required'
  if (!r.visa_type) return null
  const label = r.visa_type === 'other' ? (r.visa_text ?? 'Other') : VISA_TYPE_LABELS[r.visa_type]
  return r.visa_until ? `${label} · to ${longDate(r.visa_until)}` : label
}

// A foreign national's register line is missing what the authorities ask for.
const missingOf = (r: RegisterRow) =>
  foreign(r) && (!r.arriving_from || !r.next_destination || !r.visa_type || !r.id_masked)

export async function registerBody(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  dates: Dates,
  foreignOnly: boolean,
): Promise<Body> {
  const date = dates.date as string
  const all = await registerRows(db, access, hotel, date)
  const registered = all.filter((r) => r.registered)
  const foreigners = registered.filter(foreign)
  const list = foreignOnly ? all.filter((r) => r.registered && foreign(r)) : all
  const rooms = new Set(all.map((r) => r.stay_id)).size
  const nations = new Set(foreigners.map((r) => r.nationality)).size
  const ecowas = foreigners.filter((r) => r.nationality && isEcowas(r.nationality)).length
  const missing = foreigners.filter(missingOf).length
  const notRegistered = all.filter((r) => !r.registered).length
  const lines = list.map((r) => {
    if (!r.registered) {
      return row(
        {
          room: r.room ?? 'Not assigned',
          guest: r.name_to_come ? 'Name to come' : `${r.stay_first} ${r.stay_last}`,
          nationality: null,
          id: 'Not registered',
          visa: null,
          from: null,
          next: null,
          stay: stayRange(r.arrival, r.departure),
        },
        { tone: 'rose', reservationId: r.reservation_id },
      )
    }
    const where = [r.address_city, r.address_region].filter(Boolean).join(', ') || null
    return row(
      {
        room: r.room ?? 'Not assigned',
        guest: `${r.first_name} ${r.last_name}`,
        nationality: r.nationality ? demonymOf(r.nationality) : null,
        id: r.id_type ? `${ID_TYPE_LABELS[r.id_type]} ${r.id_masked ?? ''}`.trim() : null,
        visa: visaOf(r),
        from: r.arriving_from ?? (foreign(r) ? null : where),
        next: r.next_destination ?? (foreign(r) ? 'Missing' : null),
        stay: stayRange(r.arrival, r.departure),
      },
      { tone: missingOf(r) ? 'amber' : null, reservationId: r.reservation_id },
    )
  })
  return {
    figures: [
      {
        label: 'Guests registered',
        value: String(registered.length),
        kind: 'count',
        context: `${rooms} ${rooms === 1 ? 'room' : 'rooms'}`,
        tone: null,
      },
      {
        label: 'Foreign nationals',
        value: String(foreigners.length),
        kind: 'count',
        context: `${nations} ${nations === 1 ? 'nationality' : 'nationalities'}`,
        tone: null,
      },
      {
        label: 'ECOWAS',
        value: String(ecowas),
        kind: 'count',
        context: 'visa not required',
        tone: null,
      },
      {
        label: 'Missing details',
        value: String(missing + notRegistered),
        kind: 'count',
        context: notRegistered ? `${notRegistered} not registered` : 'foreign nationals',
        tone: missing + notRegistered ? 'amber' : null,
      },
    ],
    tables: [
      table(
        [
          col('room', 'Room'),
          col('guest', 'Guest'),
          col('nationality', 'Nationality'),
          col('id', 'ID'),
          col('visa', 'Visa or permit'),
          col('from', 'Arrived from'),
          col('next', 'Next destination'),
          col('stay', 'Stay'),
        ],
        lines,
        {
          empty: foreignOnly
            ? `No foreign nationals in house on the night of ${shortDate(date)}.`
            : `Nobody in house on the night of ${longDate(date)}.`,
        },
      ),
    ],
    notes: [
      'ID and visa numbers are masked in screens and exports (NDPA 2023).',
      'Arrived from: a Nigerian guest’s home town or state when no journey was recorded.',
    ],
    source: LIVE_SOURCE(hotel),
    empty: null,
  }
}

// Print or download: recorded first, with the reason, then returned to print. The same view as on
// screen, so what the authorities get is what the desk saw.
export async function exportRegister(
  db: Pick<Database, 'select' | 'execute' | 'insert'>,
  access: Access,
  raw: ExportRegisterInput,
): Promise<ReportView> {
  const input = exportRegisterSchema.parse(raw)
  const hotel = await reportHotel(db, access, { report: 'register', propertyId: input.propertyId })
  const dates = await datesOf(db, access.organizationId, hotel, {
    report: 'register',
    date: input.date,
  })
  const body = await registerBody(db, access, hotel, dates, input.foreignOnly)
  const table0 = body.tables[0]
  const rowsOut = table0?.rows.length ?? 0
  const foreignRows = Number(body.figures.find((f) => f.label === 'Foreign nationals')?.value ?? 0)
  await recordAudit(db, access, {
    action: 'guest_register.exported',
    entityType: 'property',
    entityId: hotel.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    reason: input.reason,
    after: {
      night: dates.date,
      foreignOnly: input.foreignOnly,
      format: input.format,
      rows: rowsOut,
      foreignRows,
      masked: true,
    },
  })
  return viewOf('register', hotel, dates, body, { foreignOnly: input.foreignOnly })
}
