// Past figures (spec: docs/specs/stage-6-past-figures.md): one row per business date before the
// hotel's go-live, with rooms available and occupied and net room, food and drink and other
// revenue. Refused: a date on or after go-live (the first closed date; before go-live, the hotel's
// business date, which becomes it), occupied over available, a negative amount, a date twice in
// the file. A date that already has past figures is "already in Vento" and left as it is: to
// replace a day, undo the import that brought it and import again (no silent overwrite).
import { ORPCError } from '@orpc/server'
import {
  dec,
  formatMoney,
  longDay,
  type PastFiguresRow,
  pastFiguresRowSchema,
  toAmount,
} from '@vento/shared'
import { and, eq, lt } from 'drizzle-orm'
import { pastFigures } from '../../../db/schema/analytics.ts'
import { properties } from '../../../db/schema/tenancy.ts'
import type { Reader } from '../../../folios/context.ts'
import { parseAmount } from '../../parse.ts'
import { dateCell, headerOf, type Problem, wholeNumber } from '../cells.ts'
import { checked, type Kind, plural } from './types.ts'

const h = (key: string) => headerOf('past_figures', key)
const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// The first date Vento's own closes cover: its go-live, or tonight's business date before it.
async function goLiveOf(db: Reader, organizationId: string, propertyId: string): Promise<string> {
  const [row] = await db
    .select({ liveSince: properties.liveSince, businessDate: properties.businessDate })
    .from(properties)
    .where(and(eq(properties.organizationId, organizationId), eq(properties.id, propertyId)))
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Hotel not found' })
  return row.liveSince ?? row.businessDate
}

const already = (date: string) =>
  `${longDay(date)} already has past figures. To replace them, undo that import first.`

// Empty is ₦0.00 where the column is optional; a minus or brackets is refused, not dropped.
function amountCell(text: string, required: boolean): { value: string } | { message: string } {
  const parsed = parseAmount(text)
  if (!parsed.ok) {
    return { message: parsed.reason === 'decimals' ? 'Use at most 2 decimals' : 'Not an amount' }
  }
  if (parsed.value === null) return required ? { message: 'Enter an amount' } : { value: '0.00' }
  if (parsed.value.startsWith('-')) return { message: 'Enter ₦0.00 or more' }
  return { value: parsed.value }
}

export const pastFiguresKind: Kind<PastFiguresRow> = {
  async check({ db, access, hotel }, rows) {
    const goLive = await goLiveOf(db, access.organizationId, hotel.id)
    const existing = new Set(
      (
        await db
          .select({ date: pastFigures.businessDate })
          .from(pastFigures)
          .where(
            and(
              eq(pastFigures.organizationId, access.organizationId),
              eq(pastFigures.propertyId, hotel.id),
              lt(pastFigures.businessDate, goLive),
            ),
          )
      ).map((r) => r.date),
    )
    const seen = new Map<string, number>()
    return rows.map((row) => {
      const errors: Problem[] = []
      const date = dateCell(row.cells.date ?? '')
      if (!date) errors.push({ field: h('date'), message: 'Enter the date as 30/11/2025' })
      else if (date >= goLive) {
        errors.push({
          field: h('date'),
          message: `Past figures are for dates before ${longDay(goLive)}, when ${hotel.name} ${hotel.live ? 'went' : 'goes'} live`,
        })
      }
      const earlier = date ? seen.get(date) : undefined
      if (date && earlier) {
        errors.push({
          field: h('date'),
          message: `${longDay(date)} appears twice (row ${earlier})`,
        })
      }
      if (date && !earlier) seen.set(date, row.rowNumber)
      const count = (key: string) => {
        const cell = wholeNumber(row.cells[key] ?? '', Number.NaN, 0, 10_000)
        if (!cell.ok || Number.isNaN(cell.value)) {
          errors.push({ field: h(key), message: 'Enter a whole number, 0 or more' })
          return null
        }
        return cell.value
      }
      const available = count('available')
      const occupied = count('occupied')
      const money = (key: string, required: boolean) => {
        const cell = amountCell(row.cells[key] ?? '', required)
        if ('message' in cell) {
          errors.push({ field: h(key), message: cell.message })
          return null
        }
        return cell.value
      }
      const roomRevenue = money('roomRevenue', true)
      const foodDrinkRevenue = money('foodDrink', false)
      const otherRevenue = money('other', false)
      if (errors.length) return checked(row, errors, null)
      const parsed = pastFiguresRowSchema.safeParse({
        date,
        available,
        occupied,
        roomRevenue,
        foodDrinkRevenue,
        otherRevenue,
      })
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        const key = String(issue?.path[0] ?? '')
        const field = key === 'occupied' ? h('occupied') : key === 'date' ? h('date') : null
        return checked(row, [{ field, message: issue?.message ?? 'Check this row' }], null)
      }
      const day = parsed.data
      return checked(row, [], day, existing.has(day.date) ? already(day.date) : undefined)
    })
  },

  async apply({ tx, access, hotel, jobId }, row) {
    // Go-live may have come since the preview: a date it now covers is refused, never stored.
    const goLive = await goLiveOf(tx, access.organizationId, hotel.id)
    if (row.date >= goLive) {
      throw new ORPCError('CONFLICT', {
        message: `${hotel.name} went live on ${longDay(goLive)}: Vento's own closes cover this date`,
      })
    }
    const [made] = await tx
      .insert(pastFigures)
      .values({
        organizationId: access.organizationId,
        propertyId: hotel.id,
        businessDate: row.date,
        roomsAvailable: row.available,
        roomsOccupied: row.occupied,
        roomRevenue: row.roomRevenue,
        foodDrinkRevenue: row.foodDrinkRevenue,
        otherRevenue: row.otherRevenue,
        importJobId: jobId,
      })
      .onConflictDoNothing({ target: [pastFigures.propertyId, pastFigures.businessDate] })
      .returning({ id: pastFigures.id })
    if (!made) return { duplicate: already(row.date) }
    return { created: [{ kind: 'past_day', id: made.id }] }
  },

  previewHeaders: ['Date', 'Occupied', 'Room revenue', 'Food and drink', 'Other'],
  previewCells: (row) => [
    longDay(row.date),
    `${row.occupied} of ${row.available}`,
    naira(row.roomRevenue),
    naira(row.foodDrinkRevenue),
    naira(row.otherRevenue),
  ],
  summary(list) {
    if (list.length === 0) return [{ label: 'Days added', value: plural(0, 'day', 'days') }]
    const dates = list.map((row) => row.date).sort()
    const total = list.reduce(
      (sum, row) => sum.plus(row.roomRevenue).plus(row.foodDrinkRevenue).plus(row.otherRevenue),
      dec('0'),
    )
    return [
      { label: 'Days added', value: plural(list.length, 'day', 'days') },
      { label: 'Dates', value: `${longDay(dates[0] ?? '')} – ${longDay(dates.at(-1) ?? '')}` },
      { label: 'Revenue, net', value: naira(toAmount(total)) },
    ]
  },
}
