// Power and diesel log in the demo (Stage 2 brick 12, stage-2-power-log.md "Seed"): Kora Victoria
// Island's two 500 kVA generators with 15,000 L tanks, the design's week of readings ending the
// business date (saved by Sani Bello through the real service, so each is audited), a 4,000 L
// delivery at ₦1,150.00 from Total Energies depot, Apapa three days ago, an earlier delivery at the
// same price so every day has a cost, a dip of 18,600 L today, and Tunde's target of ₦11,000.00 per
// occupied room. Occupied rooms come from the day closes the seed already has. Runs once per group:
// a hotel that has generators is left as it is (the one-off script for an already-seeded database
// calls it too).
import { addDays, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { powerGenerators, powerLogDays } from '../db/schema/power-log.ts'
import { savePowerLog } from '../power-log/save.ts'
import { saveGenerator, setPowerTarget } from '../power-log/setup.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

const SUPPLIER = 'Total Energies depot, Apapa'

// Grid h, generator h, solar kWh, diesel used L, diesel added L: the design's week, oldest first.
const WEEK: readonly [string, string, string, string, string][] = [
  ['9.5', '14.5', '182', '840', '0'],
  ['11', '13', '175', '760', '0'],
  ['6.5', '17.5', '190', '1010', '0'],
  ['8', '16', '168', '920', '4000'],
  ['12.5', '11.5', '186', '670', '0'],
  ['10', '14', '179', '810', '0'],
  ['7', '11', '150', '590', '0'],
]

export const POWER_LOG_TRY_IT = [
  "Power and diesel: as Sani Bello (password), Maintenance › Assets & power shows Victoria Island's week: diesel at ₦1,150.00 per litre, 5,600 L used over 7 days, the tank at 62% (about 23 days), the 4,000 L delivery from Total Energies depot, Apapa, and yesterday's cost per occupied room from last night's audit. Log today's readings opens with today's figures: change Diesel used and Save; on a phone with no connection it says \"Saved on this device\" and syncs when you're back",
  "Power target: as Tunde Bello (password), Maintenance › Assets & power, Change target on the first tile (₦11,000.00 per occupied room): days above it show in amber. Edit yesterday's row (night audit closed it) and change Diesel used: it asks for a reason, and the change shows on the owner's report and Leakage as Power log changed after night audit. Generators at the bottom: add, rename, change the tank or archive",
]

export async function seedPowerLog(
  tx: Tx,
  context: {
    organizationId: string
    vi: string
    businessDate: string
    sani: Access
    tunde: Access
  },
): Promise<string[]> {
  const [existing] = await tx
    .select({ id: powerGenerators.id })
    .from(powerGenerators)
    .where(
      and(
        eq(powerGenerators.organizationId, context.organizationId),
        eq(powerGenerators.propertyId, context.vi),
      ),
    )
    .limit(1)
  if (existing) return POWER_LOG_TRY_IT

  for (const name of ['Generator 1 · 500 kVA diesel', 'Generator 2 · 500 kVA diesel']) {
    await saveGenerator(tx, context.sani, { propertyId: context.vi, name, tankLitres: 15000 })
  }

  // The earlier delivery, before the week the log still takes: written as it was then.
  await tx.insert(powerLogDays).values({
    organizationId: context.organizationId,
    propertyId: context.vi,
    businessDate: addDays(context.businessDate, -10),
    gridHours: '9.0',
    generatorHours: '15.0',
    solarKwh: '170.0',
    dieselUsed: '850.0',
    dieselAdded: '12000.0',
    pricePerLitre: '1150.00',
    supplier: SUPPLIER,
    savedByMemberId: context.sani.memberId,
    savedByName: context.sani.userName,
    savedAt: new Date(),
    idempotencyKey: newId(),
  })

  for (const [i, [grid, generator, solar, used, added]] of WEEK.entries()) {
    const delivery = added !== '0'
    await savePowerLog(tx, context.sani, {
      idempotencyKey: newId(),
      propertyId: context.vi,
      businessDate: addDays(context.businessDate, i - (WEEK.length - 1)),
      gridHours: grid,
      generatorHours: generator,
      solarKwh: solar,
      dieselUsed: used,
      dieselAdded: added,
      ...(delivery ? { pricePerLitre: '1150', supplier: SUPPLIER } : {}),
      ...(i === WEEK.length - 1 ? { dip: '18600' } : {}),
      occurredAt: new Date().toISOString(),
    })
  }

  await setPowerTarget(tx, context.tunde, { propertyId: context.vi, target: '11000' })
  return POWER_LOG_TRY_IT
}
