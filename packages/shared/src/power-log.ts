// Power and diesel log (Stage 2 brick 12, spec: docs/specs/stage-2-power-log.md). One reading per
// hotel per business date: grid hours, generator hours, solar kWh, diesel used and added (with the
// price per litre when added), the tank dip. A day's cost is diesel used × the price of the latest
// delivery on or before that date; per occupied room divides it by night audit's occupied rooms.
// Quantities are decimal strings with one decimal place; money goes through `dec` and rounds once.
import { z } from 'zod'
import { addDays, type CalendarDate, calendarDateSchema } from './dates.ts'
import { idSchema } from './ids.ts'
import { amountSchema, type Decimal, dec, toAmount } from './money.ts'

// The business date and the 6 before it can be logged or changed; never a future date.
export const POWER_LOG_DAYS_BACK = 6
export const POWER_LOG_GRID_DAYS = 7
export const HOURS_PER_DAY = 24
export const GENERATOR_NAME_MIN = 2
export const GENERATOR_NAME_MAX = 60
export const GENERATOR_TANK_MAX = 1_000_000
export const POWER_SUPPLIER_MAX = 80
export const POWER_NOTE_MAX = 200
export const POWER_PRICE_MAX = '100000'
export const POWER_TARGET_MAX = '10000000'
export const POWER_REASON_MIN = 3

// The fields whose change on a closed day needs a reason (they move its cost per occupied room).
export const POWER_CLOSED_FIELDS = ['dieselUsed', 'dieselAdded', 'pricePerLitre', 'dip'] as const

export const POWER_SAVED_OFFLINE =
  'Saved on this device. It will be sent when the connection is back.'

// The first and last dates the log takes at a hotel on its business date.
export const powerLogWindow = (businessDate: CalendarDate) => ({
  from: addDays(businessDate, -POWER_LOG_DAYS_BACK),
  to: businessDate,
})

export const inPowerLogWindow = (date: CalendarDate, businessDate: CalendarDate) => {
  const { from, to } = powerLogWindow(businessDate)
  return date >= from && date <= to
}

// "9.5", "14", "840": 0 or more, one decimal place at most.
const QUANTITY = /^\d{1,7}(\.\d)?$/
const quantity = (max: number, message: string) =>
  z
    .string()
    .trim()
    .regex(QUANTITY, message)
    // Checks run on after a failed one: only a number is compared.
    .refine((value) => !QUANTITY.test(value) || dec(value).lessThanOrEqualTo(max), message)
    .transform((value) => dec(value).toFixed(1))

const hours = quantity(HOURS_PER_DAY, 'Enter hours from 0 to 24.')
const litres = quantity(9_999_999, 'Enter litres, 0 or more.')

const pricePerLitreSchema = amountSchema.refine(
  (value) => dec(value).greaterThan(0) && dec(value).lessThanOrEqualTo(POWER_PRICE_MAX),
  'Enter the price per litre.',
)

export const savePowerLogInputSchema = z
  .object({
    idempotencyKey: z.uuidv7(),
    propertyId: idSchema,
    businessDate: calendarDateSchema,
    gridHours: hours,
    // Total across the generators: at most 24 × the active ones (checked by the server).
    generatorHours: quantity(HOURS_PER_DAY * 100, 'Enter generator hours, 0 or more.'),
    solarKwh: quantity(9_999_999, 'Enter kWh, 0 or more.'),
    dieselUsed: litres,
    dieselAdded: litres,
    // Only with diesel added.
    pricePerLitre: pricePerLitreSchema.optional(),
    supplier: z.string().trim().max(POWER_SUPPLIER_MAX).optional(),
    // The tank level measured at the end of the day (litres), optional.
    dip: litres.optional(),
    note: z.string().trim().max(POWER_NOTE_MAX).optional(),
    // Changing diesel used, added, its price or the dip of a day night audit has closed.
    reason: z
      .string()
      .trim()
      .min(POWER_REASON_MIN, 'Say why the closed day changes.')
      .max(POWER_NOTE_MAX, `Use ${POWER_NOTE_MAX} characters or fewer.`)
      .optional(),
    // Only from the phone's outbox: when it was saved there (kept to at most the arrival time). An
    // online save is timed by the server when it arrives. The latest write per date wins.
    occurredAt: z.iso.datetime().optional(),
  })
  .superRefine((input, ctx) => {
    const added = String(input.dieselAdded)
    if (QUANTITY.test(added) && dec(added).greaterThan(0) && !input.pricePerLitre) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter the price per litre of the delivery.',
        path: ['pricePerLitre'],
      })
    }
  })
export type SavePowerLogInput = z.input<typeof savePowerLogInputSchema>

// Applied; the same key again (nothing changed); or a later reading for that date was kept.
export const savedPowerLogSchema = z.object({
  outcome: z.enum(['applied', 'unchanged', 'superseded']),
  businessDate: calendarDateSchema,
  message: z.string().nullable(),
})
export type SavedPowerLog = z.infer<typeof savedPowerLogSchema>

export const generatorNameSchema = z
  .string()
  .trim()
  .min(GENERATOR_NAME_MIN, 'Give the generator a name.')
  .max(GENERATOR_NAME_MAX, `Keep the name under ${GENERATOR_NAME_MAX} characters.`)

export const saveGeneratorInputSchema = z.object({
  propertyId: idSchema,
  // Absent: a new generator.
  id: idSchema.optional(),
  name: generatorNameSchema,
  tankLitres: z
    .number()
    .int('Enter whole litres.')
    .min(1, 'Enter the tank size in litres.')
    .max(GENERATOR_TANK_MAX, 'Enter the tank size in litres.'),
})
export type SaveGeneratorInput = z.input<typeof saveGeneratorInputSchema>

export const archiveGeneratorInputSchema = z.object({ id: idSchema })

export const setPowerTargetInputSchema = z.object({
  propertyId: idSchema,
  // Per occupied room; null clears it.
  target: amountSchema
    .refine(
      (value) => dec(value).greaterThan(0) && dec(value).lessThanOrEqualTo(POWER_TARGET_MAX),
      'Enter a target above ₦0.',
    )
    .nullable(),
})
export type SetPowerTargetInput = z.input<typeof setPowerTargetInputSchema>

export const powerLogInputSchema = z.object({ propertyId: idSchema })

export const generatorSchema = z.object({
  id: idSchema,
  name: z.string(),
  tankLitres: z.number().int(),
})
export type Generator = z.infer<typeof generatorSchema>

// One business date of the grid. Readings are null until saved.
export const powerLogDaySchema = z.object({
  businessDate: calendarDateSchema,
  saved: z.boolean(),
  gridHours: z.string().nullable(),
  generatorHours: z.string().nullable(),
  solarKwh: z.string().nullable(),
  dieselUsed: z.string().nullable(),
  dieselAdded: z.string().nullable(),
  pricePerLitre: z.string().nullable(),
  supplier: z.string().nullable(),
  dip: z.string().nullable(),
  note: z.string().nullable(),
  // Diesel used × the price in force; null with no delivery yet.
  cost: z.string().nullable(),
  // Night audit has closed the date: changing its diesel needs a reason.
  closed: z.boolean(),
  // From night audit's day close; null before it.
  occupied: z.number().int().nullable(),
  perRoom: z.string().nullable(),
  savedAt: z.iso.datetime().nullable(),
  savedByName: z.string().nullable(),
})
export type PowerLogDay = z.infer<typeof powerLogDaySchema>

export const powerDeliverySchema = z.object({
  businessDate: calendarDateSchema,
  litres: z.string(),
  pricePerLitre: z.string(),
  total: z.string(),
  supplier: z.string().nullable(),
  byName: z.string(),
})
export type PowerDelivery = z.infer<typeof powerDeliverySchema>

export const powerLogSchema = z.object({
  hotel: z.object({
    id: idSchema,
    name: z.string(),
    businessDate: calendarDateSchema,
    timeZone: z.string(),
  }),
  canManage: z.boolean(),
  canSetTarget: z.boolean(),
  // The dates the sheet may save.
  window: z.object({ from: calendarDateSchema, to: calendarDateSchema }),
  // The latest delivery's price on or before the business date.
  price: z.string().nullable(),
  generators: z.array(generatorSchema),
  target: z.string().nullable(),
  // The last 7 business dates, oldest first.
  days: z.array(powerLogDaySchema),
  deliveries: z.array(powerDeliverySchema),
  tiles: z.object({
    // Closed days of the month with a cost: their cost ÷ their occupied rooms.
    mtd: z.object({ perRoom: z.string().nullable(), days: z.number().int() }),
    used: z.object({ litres: z.string(), cost: z.string().nullable() }),
    grid: z.object({ average: z.string().nullable(), previous: z.string().nullable() }),
    tank: z.object({
      dip: z.string().nullable(),
      dipDate: calendarDateSchema.nullable(),
      capacity: z.number().int(),
      percent: z.number().int().nullable(),
      daysLeft: z.number().int().nullable(),
    }),
  }),
})
export type PowerLog = z.infer<typeof powerLogSchema>

// --- Maths (the server's and the tests'; the screen only formats) ---

// Diesel used × the price per litre in force, rounded once.
export function dayCost(used: string, price: string | null): string | null {
  if (price === null) return null
  return toAmount(dec(used).mul(price))
}

// A cost ÷ occupied rooms, rounded once; null with no rooms (no day close yet).
export function perOccupiedRoom(cost: string | Decimal | null, occupied: number | null) {
  if (cost === null || occupied === null || occupied <= 0) return null
  return toAmount(dec(cost).div(occupied))
}

// The price in force on a date: the latest delivery on or before it.
export function priceOn(
  deliveries: readonly { businessDate: CalendarDate; pricePerLitre: string }[],
  date: CalendarDate,
): string | null {
  let price: string | null = null
  let at = ''
  for (const d of deliveries) {
    if (d.businessDate <= date && d.businessDate >= at) {
      price = d.pricePerLitre
      at = d.businessDate
    }
  }
  return price
}

// The average of some hours, one decimal place; null with none.
export function averageHours(values: readonly string[]): string | null {
  if (values.length === 0) return null
  const total = values.reduce((sum, v) => sum.add(v), dec('0'))
  return total.div(values.length).toDecimalPlaces(1).toFixed(1)
}

// Tank level: the dip as a whole percentage of the active tanks, and about how many days of diesel
// it holds at the average daily use (whole days, rounded down).
export function tankLevel(dip: string | null, capacity: number, averageUse: string | null) {
  if (dip === null || capacity <= 0) return { percent: null, daysLeft: null }
  // A dip logged before a generator was archived can read above what is left: never over 100%.
  const percent = Math.min(100, dec(dip).div(capacity).mul(100).toDecimalPlaces(0).toNumber())
  const daysLeft =
    averageUse !== null && dec(averageUse).greaterThan(0)
      ? dec(dip).div(averageUse).floor().toNumber()
      : null
  return { percent, daysLeft }
}

// --- Words ---

// "840", "4,000", "9.5": litres, hours and kWh without a trailing ".0".
export function formatQuantity(value: string): string {
  const d = dec(value)
  return new Intl.NumberFormat('en-NG', { maximumFractionDigits: 1 }).format(
    d.toFixed(d.isInteger() ? 0 : 1) as unknown as number,
  )
}

// "Saved the power log for 24 Nov"
export const powerSavedWords = (dateWords: string) => `Saved the power log for ${dateWords}`
