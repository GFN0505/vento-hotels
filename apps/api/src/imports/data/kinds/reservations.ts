// Future reservations with deposits (spec: "Future reservations, row by row"). Each row books
// through bookInTx in its own savepoint, under the inventory lock per room type and night, priced
// by its plan; a lower agreed rate is a rate override within the importer's limit. The preview
// counts the file's rooms per type and night on top of what is booked, so rows that don't fit are
// problems before anything is applied; a row the desk sold meanwhile is a conflict at import. A
// deposit is a payment of method brought_forward on Folio A (no shift, no matching), on the
// hotel's business date, with the old system's date, method and reference kept.

import { ORPCError } from '@orpc/server'
import {
  addDays,
  DEPOSIT_METHOD_LABELS,
  type DepositMethod,
  type DiscountInput,
  dec,
  formatMoney,
  guestName,
  maskReference,
  newId,
  nightsBetween,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { recordAudit } from '../../../audit/record.ts'
import { payments } from '../../../db/schema/folios.ts'
import { ratePlans } from '../../../db/schema/rates.ts'
import { reservations, stays } from '../../../db/schema/reservations.ts'
import { roomTypes } from '../../../db/schema/rooms.ts'
import { dateLabel } from '../../../finance/context.ts'
import { holdStay } from '../../../folios/context.ts'
import { folioFor } from '../../../folios/post.ts'
import { writePaymentPosting } from '../../../folios/write.ts'
import { quoteStay } from '../../../rates/quote.ts'
import { bookInTx } from '../../../reservations/book.ts'
import { bookedFor, capacityOf, keyOf, leftOn } from '../../../reservations/locks.ts'
import { can } from '../../../tenancy/access.ts'
import { closest, dateCell, headerOf, moneyCell, type Problem, wholeNumber } from '../cells.ts'
import { accountsOf, findAccount } from './companies.ts'
import { type GuestFields, guestFields, knownGuests, sameContact } from './guests.ts'
import { type CheckContext, checked, type Kind, plural } from './types.ts'

export type ReservationRow = {
  reference: string
  guest: GuestFields
  guestId: string | null
  arrival: string
  departure: string
  roomTypeId: string
  roomTypeName: string
  ratePlanId: string
  planCode: string
  adults: number
  children: number
  rate: string | null
  corporateAccountId: string | null
  deposit: {
    amount: string
    date: string
    method: DepositMethod | null
    reference: string | null
  } | null
  notes: string | null
}

const h = (key: string) => headerOf('reservations', key)
const RESTRICTION_REASON = 'Booked on the old system'
const RATE_REASON = 'Rate from the old system'
const MAX_NIGHTS = 60

const METHOD_WORDS: Record<string, DepositMethod> = {
  cash: 'cash',
  transfer: 'transfer',
  banktransfer: 'transfer',
  bank: 'transfer',
  pos: 'pos',
  posterminal: 'pos',
  card: 'card',
  paystack: 'card',
}

const nightsOf = (row: { roomTypeId: string; arrival: string; departure: string }) =>
  Array.from({ length: nightsBetween(row.arrival, row.departure) }, (_, i) => ({
    roomTypeId: row.roomTypeId,
    date: addDays(row.arrival, i),
  }))

async function lookups({ db, access, hotel }: CheckContext) {
  const types = await db
    .select({ id: roomTypes.id, code: roomTypes.code, name: roomTypes.name })
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, hotel.id), isNull(roomTypes.archivedAt)))
  const plans = await db
    .select({ id: ratePlans.id, code: ratePlans.code, archivedAt: ratePlans.archivedAt })
    .from(ratePlans)
    .where(
      and(eq(ratePlans.organizationId, access.organizationId), eq(ratePlans.propertyId, hotel.id)),
    )
  return {
    types: new Map(types.map((t) => [t.code, t])),
    plans: new Map(plans.map((p) => [p.code, p])),
    accounts: await accountsOf(db, access),
  }
}

// "Rate per night": equal to the plan, dropped; lower, a rate override within the limit; higher, a
// problem. Asked of the plan only for rows that give a rate.
async function rateProblem(ctx: CheckContext, row: ReservationRow): Promise<string | null> {
  if (!row.rate) return null
  let quote: Awaited<ReturnType<typeof quoteStay>>
  try {
    quote = await quoteStay(ctx.db, ctx.access, {
      propertyId: ctx.hotel.id,
      roomTypeId: row.roomTypeId,
      ratePlanId: row.ratePlanId,
      arrival: row.arrival,
      departure: row.departure,
      adults: row.adults,
      children: row.children,
    })
  } catch (error) {
    if (error instanceof ORPCError) return error.message
    throw error
  }
  const prices = quote.nights.map((night) => dec(night.price))
  const rate = dec(row.rate)
  const above = prices.find((price) => rate.greaterThan(price))
  if (above) {
    return `${formatMoney({ amount: row.rate, currency: 'NGN' })} is above ${quote.planCode}'s ${formatMoney({ amount: toAmount(above), currency: 'NGN' })} for ${quote.roomTypeName}. Use a plan at that price.`
  }
  // The plan's own price: nothing to override.
  if (prices.every((price) => price.equals(rate))) {
    row.rate = null
    return null
  }
  const rule = ctx.access.rules['stay.rate_override']
  if (!can(ctx.access, 'stay.rate_override')) {
    return 'A rate below the plan needs the right to give discounts. Leave Rate per night empty.'
  }
  const percent = prices.reduce((max, price) => {
    if (price.isZero()) return max
    const off = price.minus(rate).div(price).times(100)
    return off.greaterThan(max) ? off : max
  }, dec('0'))
  if (rule.limit !== null && percent.greaterThan(rule.limit)) {
    return `${formatMoney({ amount: row.rate, currency: 'NGN' })} is ${percent.toFixed(1)}% below ${quote.planCode}. Your limit is ${rule.limit}%.`
  }
  return null
}

export const reservationsKind: Kind<ReservationRow> = {
  async check(ctx, rows) {
    const { db, access, hotel } = ctx
    const { types, plans, accounts } = await lookups(ctx)
    const parsed = rows.map((row) => {
      const c = row.cells
      const errors: Problem[] = []
      const reference = (c.reference ?? '').trim()
      if (!reference || reference.length > 40) {
        errors.push({
          field: h('reference'),
          message: "Enter the old system's booking reference (up to 40 characters)",
        })
      }
      const guest = guestFields('reservations', c)
      errors.push(...guest.errors)
      const arrival = dateCell(c.arrival ?? '')
      const departure = dateCell(c.departure ?? '')
      if (!arrival) errors.push({ field: h('arrival'), message: 'Not a real date' })
      else if (arrival < hotel.businessDate) {
        errors.push({
          field: h('arrival'),
          message: `Arrival is before the business date, ${dateLabel(hotel.businessDate)}`,
        })
      }
      if (!departure) errors.push({ field: h('departure'), message: 'Not a real date' })
      else if (arrival && departure <= arrival) {
        errors.push({ field: h('departure'), message: 'Departure is on or before arrival' })
      } else if (arrival && nightsBetween(arrival, departure) > MAX_NIGHTS) {
        errors.push({
          field: h('departure'),
          message: `Imports take stays of up to ${MAX_NIGHTS} nights`,
        })
      }
      const code = (c.roomType ?? '').toUpperCase()
      const type = types.get(code)
      if (!type) {
        const near = closest(code, [...types.keys()])
        errors.push({
          field: h('roomType'),
          message: `Room type ${code || '(empty)'} doesn't exist at ${hotel.name}.${near ? ` Did you mean ${near}?` : ''}`,
        })
      }
      const planCode = (c.ratePlan ?? '').toUpperCase()
      const plan = plans.get(planCode)
      if (!plan) {
        const near = closest(planCode, [...plans.keys()])
        errors.push({
          field: h('ratePlan'),
          message: `Rate plan ${planCode || '(empty)'} doesn't exist at ${hotel.name}.${near ? ` Did you mean ${near}?` : ''}`,
        })
      } else if (plan.archivedAt) {
        errors.push({ field: h('ratePlan'), message: `Rate plan ${planCode} is archived` })
      }
      const adults = wholeNumber(c.adults ?? '', 1, 1, 20)
      if (!adults.ok) errors.push({ field: h('adults'), message: 'Use 1 to 20 adults' })
      const children = wholeNumber(c.children ?? '', 0, 0, 20)
      if (!children.ok) errors.push({ field: h('children'), message: 'Use 0 to 20 children' })
      const rate = moneyCell(c.rate ?? '')
      if (!rate.ok) errors.push({ field: h('rate'), message: rate.message })
      let corporateAccountId: string | null = null
      if (c.company) {
        const account = findAccount(accounts, c.company)
        if (!account)
          errors.push({
            field: h('company'),
            message: 'No company with that account number or name',
          })
        else if (account.archived)
          errors.push({ field: h('company'), message: `${account.name} is archived` })
        else corporateAccountId = account.id
      }
      const deposit = moneyCell(c.deposit ?? '')
      if (!deposit.ok) errors.push({ field: h('deposit'), message: deposit.message })
      const depositDate = dateCell(c.depositDate ?? '')
      const method = c.depositMethod
        ? METHOD_WORDS[c.depositMethod.toLowerCase().replace(/[^a-z]/g, '')]
        : null
      if (c.depositMethod && !method) {
        errors.push({ field: h('depositMethod'), message: 'Enter Cash, Transfer, POS or Card' })
      }
      const hasDeposit = deposit.ok && deposit.value !== null
      if (hasDeposit && !depositDate) {
        errors.push({ field: h('depositDate'), message: 'Enter the date the deposit was paid' })
      } else if (hasDeposit && depositDate && depositDate > hotel.businessDate) {
        errors.push({
          field: h('depositDate'),
          message: 'A deposit already paid is dated on or before the business date',
        })
      }
      if (hasDeposit && hotel.live) {
        errors.push({
          field: h('deposit'),
          message: `${hotel.name} is live. Take deposits at the desk.`,
        })
      }
      const notes = (c.notes ?? '').trim()
      if (notes.length > 500)
        errors.push({ field: h('notes'), message: 'Use 500 characters or fewer' })
      if (
        errors.length ||
        !guest.fields ||
        !arrival ||
        !departure ||
        !type ||
        !plan ||
        !adults.ok ||
        !children.ok ||
        !rate.ok ||
        !deposit.ok
      ) {
        return { row, errors, normalized: null }
      }
      const normalized: ReservationRow = {
        reference,
        guest: guest.fields,
        guestId: null,
        arrival,
        departure,
        roomTypeId: type.id,
        roomTypeName: type.name,
        ratePlanId: plan.id,
        planCode: plan.code,
        adults: adults.value,
        children: children.value,
        rate: rate.value,
        corporateAccountId,
        deposit:
          deposit.value && depositDate
            ? {
                amount: deposit.value,
                date: depositDate,
                method: method ?? null,
                reference: (c.depositReference ?? '').trim().slice(0, 60) || null,
              }
            : null,
        notes: notes || null,
      }
      return { row, errors, normalized }
    })

    const valid = parsed.flatMap((p) => (p.normalized ? [p.normalized] : []))
    const known = await knownGuests(
      db,
      access,
      valid.map((v) => v.guest),
    )
    for (const row of valid) row.guestId = sameContact(known, row.guest)?.guest.id ?? null
    const references = [...new Set(valid.map((v) => v.reference))]
    const imported = references.length
      ? await db
          .select({ ref: reservations.sourceReference, number: reservations.number })
          .from(reservations)
          .where(
            and(
              eq(reservations.propertyId, hotel.id),
              inArray(reservations.sourceReference, references),
            ),
          )
      : []
    const already = new Map(imported.map((r) => [r.ref ?? '', r.number]))

    // Availability: the file's rooms per type and night on top of what is booked, in file order.
    const scope = { organizationId: access.organizationId, propertyId: hotel.id }
    const typeIds = [...new Set(valid.map((v) => v.roomTypeId))]
    const from = valid.map((v) => v.arrival).sort()[0]
    const to = valid
      .map((v) => addDays(v.departure, -1))
      .sort()
      .at(-1)
    const capacity = typeIds.length ? await capacityOf(db, scope, typeIds) : new Map()
    const booked =
      typeIds.length && from && to
        ? await bookedFor(db, scope, typeIds, from, to)
        : new Map<string, number>()
    const taken = new Map<string, number>()

    const seen = new Map<string, number>()
    const results = []
    for (const { row, errors, normalized } of parsed) {
      if (!normalized) {
        results.push(checked(row, errors, null))
        continue
      }
      const twin = seen.get(normalized.reference)
      if (twin) {
        results.push(
          checked(
            row,
            [{ field: h('reference'), message: `Same booking reference as row ${twin}` }],
            null,
          ),
        )
        continue
      }
      seen.set(normalized.reference, row.rowNumber)
      const number = already.get(normalized.reference)
      if (number) {
        results.push(
          checked(
            row,
            [],
            normalized as unknown as Record<string, unknown>,
            `Already imported as ${number}`,
          ),
        )
        continue
      }
      const full = nightsOf(normalized).find((night) => {
        const key = keyOf(night)
        const type = capacity.get(night.roomTypeId)
        return leftOn(type, (booked.get(key) ?? 0) + (taken.get(key) ?? 0), night.date).bookable < 1
      })
      if (full) {
        const rooms = capacity.get(full.roomTypeId)?.rooms ?? 0
        results.push(
          checked(
            row,
            [
              {
                field: h('roomType'),
                message: `${normalized.roomTypeName} is full on ${dateLabel(full.date)} (${rooms} of ${rooms})`,
              },
            ],
            null,
          ),
        )
        continue
      }
      const problem = await rateProblem(ctx, normalized)
      if (problem) {
        results.push(checked(row, [{ field: h('rate'), message: problem }], null))
        continue
      }
      for (const night of nightsOf(normalized))
        taken.set(keyOf(night), (taken.get(keyOf(night)) ?? 0) + 1)
      results.push(checked(row, [], normalized as unknown as Record<string, unknown>))
    }
    return results
  },

  async apply({ tx, access, hotel, jobId }, row) {
    const [exists] = await tx
      .select({ number: reservations.number })
      .from(reservations)
      .where(
        and(eq(reservations.propertyId, hotel.id), eq(reservations.sourceReference, row.reference)),
      )
    if (exists) return { duplicate: `Already imported as ${exists.number}` }
    if (row.deposit && hotel.live) {
      throw new ORPCError('CONFLICT', {
        message: `${hotel.name} is live. Take deposits at the desk.`,
      })
    }
    const existing =
      row.guestId ??
      sameContact(await knownGuests(tx, access, [row.guest]), row.guest)?.guest.id ??
      null
    const discount: DiscountInput | undefined = row.rate
      ? { kind: 'rate', value: row.rate, reason: 'other', reasonText: RATE_REASON }
      : undefined
    const booked = await bookInTx(
      tx,
      access,
      {
        idempotencyKey: newId(),
        propertyId: hotel.id,
        guest: existing ? { kind: 'existing', id: existing } : { kind: 'new', fields: row.guest },
        source: 'imported',
        notes: row.notes ?? undefined,
        ...(row.corporateAccountId ? { corporateAccountId: row.corporateAccountId } : {}),
        stays: [
          {
            roomTypeId: row.roomTypeId,
            ratePlanId: row.ratePlanId,
            arrival: row.arrival,
            departure: row.departure,
            adults: row.adults,
            children: row.children,
            quoteHash: 'import',
            restrictionReason: RESTRICTION_REASON,
            ...(discount ? { discount } : {}),
          },
        ],
      },
      { trustQuote: true },
    )
    const [made] = await tx
      .update(reservations)
      .set({ sourceReference: row.reference })
      .where(eq(reservations.id, booked.id))
      .returning({ guestId: reservations.guestId, quotedTotal: reservations.quotedTotal })
    // A deposit above what the stay costs is a typo, not a deposit (it would become cover and a
    // refund owed): the row is refused and its booking rolled back with its savepoint.
    if (row.deposit && made && dec(row.deposit.amount).greaterThan(made.quotedTotal)) {
      throw new ORPCError('BAD_REQUEST', {
        message: `Deposit ${formatMoney({ amount: row.deposit.amount, currency: 'NGN' })} is more than the stay's ${formatMoney({ amount: made.quotedTotal, currency: 'NGN' })}. Check the amount.`,
      })
    }
    const created: { kind: string; id: string }[] = [{ kind: 'reservation', id: booked.id }]
    if (!existing && made) created.push({ kind: 'guest', id: made.guestId })
    if (row.deposit) {
      created.push({
        kind: 'deposit',
        id: await bringDeposit(tx, access, hotel, jobId, booked, row),
      })
    }
    return { created }
  },

  previewHeaders: ['Booking', 'Guest', 'Stay', 'Room', 'Deposit'],
  previewCells: (row) => [
    row.reference,
    guestName(row.guest),
    `${dateLabel(row.arrival)} – ${dateLabel(row.departure)}`,
    `${row.roomTypeName} · ${row.planCode}${row.rate ? ` at ${formatMoney({ amount: row.rate, currency: 'NGN' })}` : ''}`,
    row.deposit ? formatMoney({ amount: row.deposit.amount, currency: 'NGN' }) : '',
  ],
  summary(list) {
    const nights = list.reduce((sum, row) => sum + nightsBetween(row.arrival, row.departure), 0)
    const arrivals = list.map((row) => row.arrival).sort()
    const deposits = list.flatMap((row) => (row.deposit ? [row.deposit.amount] : []))
    const total = deposits.reduce((sum, amount) => sum.plus(amount), dec('0'))
    const first = arrivals[0]
    const last = arrivals.at(-1)
    return [
      { label: 'Reservations created', value: plural(list.length, 'reservation', 'reservations') },
      {
        label: 'Room nights added',
        value: `${plural(nights, 'night', 'nights')}${first && last ? ` · arrivals ${dateLabel(first)} – ${dateLabel(last)}` : ''}`,
      },
      {
        label: 'Deposits brought forward',
        value: `${formatMoney({ amount: toAmount(total), currency: 'NGN' })} · ${plural(deposits.length, 'reservation', 'reservations')}`,
      },
    ]
  },
}

async function bringDeposit(
  tx: Parameters<Kind<ReservationRow>['apply']>[0]['tx'],
  access: Parameters<Kind<ReservationRow>['apply']>[0]['access'],
  hotel: Parameters<Kind<ReservationRow>['apply']>[0]['hotel'],
  jobId: string,
  booked: { id: string; number: string },
  row: ReservationRow,
): Promise<string> {
  const deposit = row.deposit
  if (!deposit) throw new Error('no deposit')
  const [stay] = await tx
    .select({ id: stays.id })
    .from(stays)
    .where(eq(stays.reservationId, booked.id))
  if (!stay) throw new Error('imported stay missing')
  const money = await holdStay(tx, access, stay.id)
  const folio = await folioFor(tx, access, money, 'A')
  const id = newId()
  const method = deposit.method ? DEPOSIT_METHOD_LABELS[deposit.method] : null
  const reference = deposit.reference ?? `Old system ${row.reference}`
  await tx.insert(payments).values({
    id,
    organizationId: access.organizationId,
    propertyId: hotel.id,
    folioId: folio.id,
    shiftId: null,
    direction: 'in',
    method: 'brought_forward',
    currency: 'NGN',
    amount: deposit.amount,
    amountNgn: deposit.amount,
    reference,
    deposit: true,
    importJobId: jobId,
    receivedOn: deposit.date,
    byMemberId: access.memberId,
    byName: access.userName,
    deviceId: access.deviceId,
    businessDate: hotel.businessDate,
    occurredAt: new Date(),
  })
  await writePaymentPosting(
    tx,
    access,
    { propertyId: hotel.id, businessDate: hotel.businessDate },
    {
      folioId: folio.id,
      paymentId: id,
      kind: 'payment',
      gross: toAmount(dec(deposit.amount).negated()),
      description: ['Deposit brought forward', method].filter(Boolean).join(' · '),
      reference,
    },
  )
  await recordAudit(tx, access, {
    action: 'payment.taken',
    entityType: 'folio',
    entityId: folio.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: {
      paymentId: id,
      folio: folio.letter,
      reservationNumber: booked.number,
      guestName: guestName(row.guest),
      method: 'brought_forward',
      originalMethod: deposit.method,
      receivedOn: deposit.date,
      currency: 'NGN',
      amount: deposit.amount,
      amountNgn: deposit.amount,
      reference: maskReference(reference),
      deposit: true,
      importJobId: jobId,
    },
  })
  return id
}
