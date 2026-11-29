// Room nights post once per stay night (decision 0033). Until night audit exists (brick 13) the
// check-out posts every night not yet posted, on its business date with `serviceDate` = the night;
// the audit will then post each night on its own business date through `postRoomNight`. The partial
// unique index on room_night_charges (one unreversed charge per night) makes a second charge for a
// night impossible, whoever tries. Prices come from the stay's sold nights, taxes from the rules in
// force on each night, on the plan's basis (inclusive by default, decision 0032): the room part as
// accommodation, the meals included as food, as brick 2 defines them.
import { dec, type NightTaxes, nightTaxes, toAmount } from '@vento/shared'
import { and, asc, eq, getTableColumns, isNull, sql } from 'drizzle-orm'
import { roomNightCharges } from '../db/schema/folios.ts'
import { stayNights } from '../db/schema/reservations.ts'
import type { Hotel } from '../finance/context.ts'
import { rulesByNight } from '../finance/taxes.ts'
import type { StoredTerms } from '../reservations/change/load.ts'
import type { Access } from '../tenancy/access.ts'
import type { Reader, Tx } from './context.ts'
import { writeCharge } from './write.ts'

type NightRow = typeof stayNights.$inferSelect
export type PricedNight = { night: NightRow; taxes: NightTaxes }

// The stay's nights before `until` (its departure, or the business date at an early check-out) that
// have no unreversed charge yet.
export async function unpostedNights(
  db: Reader,
  stayId: string,
  until: string,
): Promise<NightRow[]> {
  return db
    .select(getTableColumns(stayNights))
    .from(stayNights)
    .leftJoin(
      roomNightCharges,
      and(
        eq(roomNightCharges.stayNightId, stayNights.id),
        isNull(roomNightCharges.reversalPostingId),
      ),
    )
    .where(
      and(
        eq(stayNights.stayId, stayId),
        isNull(roomNightCharges.id),
        sql`${stayNights.date} < ${until}`,
      ),
    )
    .orderBy(asc(stayNights.date))
}

export async function priceNights(
  db: Reader,
  access: Pick<Access, 'organizationId'>,
  hotel: Hotel,
  terms: Pick<StoredTerms, 'pricesIncludeTaxes'>,
  nights: readonly NightRow[],
): Promise<PricedNight[]> {
  if (nights.length === 0) return []
  const rules = await rulesByNight(
    db,
    access,
    hotel,
    nights.map((night) => night.date),
  )
  return nights.map((night) => ({
    night,
    taxes: nightTaxes(night, rules.get(night.date) ?? [], terms.pricesIncludeTaxes),
  }))
}

export const totalOf = (priced: readonly PricedNight[]) =>
  toAmount(priced.reduce((sum, item) => sum.plus(item.taxes.gross), dec('0')))

// Posts one night: the room part and, when the plan includes meals, the meals part, and the night's
// charge row. A night already charged fails on the unique index (the caller's transaction rolls
// back): that is the guarantee, not a check made beforehand.
export async function postRoomNight(
  tx: Tx,
  who: Pick<Access, 'organizationId' | 'memberId' | 'userName' | 'deviceId'>,
  where: { propertyId: string; businessDate: string; folioId: string; stayId: string },
  priced: PricedNight,
) {
  const at = { propertyId: where.propertyId, businessDate: where.businessDate }
  const room = await writeCharge(tx, who, at, {
    folioId: where.folioId,
    code: 'room_night',
    breakdown: priced.taxes.room,
    qty: 1,
    unitGross: priced.taxes.room.gross,
    source: 'room_night',
    serviceDate: priced.night.date,
    stayNightId: priced.night.id,
  })
  const meal = priced.taxes.meal
    ? await writeCharge(tx, who, at, {
        folioId: where.folioId,
        code: 'meal_allocation',
        breakdown: priced.taxes.meal,
        qty: 1,
        unitGross: priced.taxes.meal.gross,
        source: 'room_night',
        serviceDate: priced.night.date,
        stayNightId: priced.night.id,
      })
    : null
  const [{ generation } = { generation: 0 }] = await tx
    .select({ generation: sql<number>`coalesce(max(${roomNightCharges.generation}), 0)::int` })
    .from(roomNightCharges)
    .where(eq(roomNightCharges.stayNightId, priced.night.id))
  await tx.insert(roomNightCharges).values({
    organizationId: who.organizationId,
    propertyId: where.propertyId,
    stayId: where.stayId,
    stayNightId: priced.night.id,
    generation: generation + 1,
    postingId: room.id,
    mealPostingId: meal?.id ?? null,
  })
  return { room, meal }
}
