// A hotel's generators (name and tank size; add, rename, resize, archive) and its diesel target per
// occupied room (spec: docs/specs/stage-2-power-log.md, ⚑ 2: a minimal asset, nothing else). Every
// change is audited with before and after; an archived generator never comes back.
import {
  type Generator,
  type SaveGeneratorInput,
  type SetPowerTargetInput,
  saveGeneratorInputSchema,
  setPowerTargetInputSchema,
} from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { powerGenerators, powerTargets } from '../db/schema/power-log.ts'
import { holdBookingHotel, type Tx } from '../reservations/context.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import { generatorNotFound, requireManage, requireTarget } from './context.ts'

type Writer = Pick<Database, 'transaction'>

const view = (row: typeof powerGenerators.$inferSelect): Generator => ({
  id: row.id,
  name: row.name,
  tankLitres: row.tankLitres,
})

// An active generator in the caller's group and hotels, held for the change.
async function lockGenerator(tx: Tx, access: Access, id: string) {
  const [row] = await tx
    .select()
    .from(powerGenerators)
    .where(
      and(
        eq(powerGenerators.id, id),
        eq(powerGenerators.organizationId, access.organizationId),
        scopeToProperties(access, powerGenerators.propertyId),
        isNull(powerGenerators.archivedAt),
      ),
    )
    .for('update')
  if (!row) throw generatorNotFound()
  return row
}

export async function saveGenerator(
  db: Writer,
  access: Access,
  input: SaveGeneratorInput,
): Promise<Generator> {
  requireManage(access)
  const ask = saveGeneratorInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    if (ask.id) {
      const before = await lockGenerator(tx, access, ask.id)
      if (before.propertyId !== hotel.id) throw generatorNotFound()
      const [row] = await tx
        .update(powerGenerators)
        .set({ name: ask.name, tankLitres: ask.tankLitres })
        .where(eq(powerGenerators.id, before.id))
        .returning()
      if (!row) throw generatorNotFound()
      await recordAudit(tx, access, {
        action: 'power_generator.changed',
        entityType: 'power_generator',
        entityId: row.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        before: { name: before.name, tankLitres: before.tankLitres },
        after: { name: row.name, tankLitres: row.tankLitres },
      })
      return view(row)
    }
    const [row] = await tx
      .insert(powerGenerators)
      .values({
        organizationId: access.organizationId,
        propertyId: hotel.id,
        name: ask.name,
        tankLitres: ask.tankLitres,
      })
      .returning()
    if (!row) throw new Error('generator not saved')
    await recordAudit(tx, access, {
      action: 'power_generator.added',
      entityType: 'power_generator',
      entityId: row.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      after: { name: row.name, tankLitres: row.tankLitres },
    })
    return view(row)
  })
}

export async function archiveGenerator(
  db: Writer,
  access: Access,
  input: { id: string },
): Promise<Generator> {
  requireManage(access)
  return db.transaction(async (tx) => {
    const before = await lockGenerator(tx, access, input.id)
    const hotel = await holdBookingHotel(tx, access, before.propertyId)
    const [row] = await tx
      .update(powerGenerators)
      .set({ archivedAt: new Date() })
      .where(eq(powerGenerators.id, before.id))
      .returning()
    if (!row) throw generatorNotFound()
    await recordAudit(tx, access, {
      action: 'power_generator.archived',
      entityType: 'power_generator',
      entityId: row.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: { name: before.name, tankLitres: before.tankLitres },
    })
    return view(row)
  })
}

export async function setPowerTarget(
  db: Writer,
  access: Access,
  input: SetPowerTargetInput,
): Promise<string | null> {
  requireTarget(access)
  const ask = setPowerTargetInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const [before] = await tx
      .select({ perOccupiedRoom: powerTargets.perOccupiedRoom })
      .from(powerTargets)
      .where(
        and(
          eq(powerTargets.organizationId, access.organizationId),
          eq(powerTargets.propertyId, hotel.id),
        ),
      )
      .for('update')
    await tx
      .insert(powerTargets)
      .values({
        organizationId: access.organizationId,
        propertyId: hotel.id,
        perOccupiedRoom: ask.target,
      })
      .onConflictDoUpdate({
        target: powerTargets.propertyId,
        set: { perOccupiedRoom: ask.target, updatedAt: new Date() },
      })
    await recordAudit(tx, access, {
      action: 'power_target.changed',
      entityType: 'power_target',
      entityId: hotel.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: { perOccupiedRoom: before?.perOccupiedRoom ?? null, currency: 'NGN' },
      after: { perOccupiedRoom: ask.target, currency: 'NGN' },
    })
    return ask.target
  })
}
