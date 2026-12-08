// Last night's Pool bar void after send (Stage 3 brick 4, stage-3-plan.md "Demo-world items",
// owner-morning step 5, plan ⚑ 6): on D−1 Femi rang table 3 at the Pool bar (Hennessy VS and 2 ×
// Asun, ₦38,000.00) at 21:40, sent it, then voided both lines after send on his own permission with
// "entered on the wrong table, re-rung on table 6", and rang the same items on table 6. Through the
// real services, on the hotel's business date set back to D−1, so the two exceptions land in last
// night's report as "Rung and voided by Femi · no second person". Nothing links the two checks.
import { addDays, instantAt, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { posOutlets } from '../db/schema/pos.ts'
import { properties } from '../db/schema/tenancy.ts'
import { addLines, openCheck, send } from '../pos/checks.ts'
import { voidSent } from '../pos/corrections.ts'
import { getPosMenu } from '../pos/read.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

export const VOIDS_TRY_IT = [
  'Voids after send and comps: on the POS tablet, signed in as Emeka Nwosu (PIN 1586), open a sent item, tap Void: pick a reason, then Femi Adeyemi enters his PIN on the same tablet (Approve void). The kitchen display shows a VOID ticket. Comp works the same way and leaves the item at ₦0.00. Signed in as Femi, he voids or comps on his own permission with no PIN. Offline (DevTools › Network), Femi\'s PIN is checked on the tablet and the server checks him again when it syncs. In Leakage for last night: the Pool bar\'s two voids after send on table 3 (₦38,000.00), "Rung and voided by Femi · no second person"',
]

const ITEMS = [
  { name: 'Hennessy VS', quantity: 1 },
  { name: 'Asun', quantity: 2 },
]

export async function seedVoids(
  tx: Tx,
  context: { organizationId: string; vi: string; businessDate: string; femi: Access },
): Promise<string[]> {
  const { vi: propertyId } = context
  const D1 = addDays(context.businessDate, -1)
  const [pool] = await tx
    .select({ id: posOutlets.id })
    .from(posOutlets)
    .where(and(eq(posOutlets.propertyId, propertyId), eq(posOutlets.name, 'Pool bar')))
  if (!pool) return VOIDS_TRY_IT
  const menu = await getPosMenu(tx, context.femi, { propertyId })
  const tables = menu.outlets.find((outlet) => outlet.id === pool.id)?.tables ?? []
  const itemId = (name: string) => menu.items.find((item) => item.name === name)?.id ?? ''
  await tx.update(properties).set({ businessDate: D1 }).where(eq(properties.id, propertyId))
  const ring = async (tableName: string, time: string) => {
    const table = tables.find((row) => row.name === tableName)
    if (!table) throw new Error(`no Pool bar table ${tableName}`)
    const occurredAt = instantAt(D1, time, 'Africa/Lagos').toISOString()
    const stamp = () => ({ propertyId, idempotencyKey: newId(), occurredAt })
    const checkId = newId()
    await openCheck(tx, context.femi, {
      ...stamp(),
      id: checkId,
      outletId: pool.id,
      tableId: table.id,
      covers: 2,
    })
    const lineIds = ITEMS.map(() => newId())
    await addLines(tx, context.femi, {
      ...stamp(),
      checkId,
      lines: ITEMS.map((item, index) => ({
        id: lineIds[index] ?? newId(),
        itemId: itemId(item.name),
        seat: null,
        quantity: item.quantity,
      })),
    })
    await send(tx, context.femi, { ...stamp(), checkId })
    return { checkId, lineIds, stamp }
  }
  const wrong = await ring('3', '21:40')
  for (const lineId of wrong.lineIds) {
    await voidSent(tx, context.femi, {
      ...wrong.stamp(),
      occurredAt: instantAt(D1, '21:42', 'Africa/Lagos').toISOString(),
      checkId: wrong.checkId,
      lineId,
      reason: 'wrong_table',
      note: 're-rung on table 6',
    })
  }
  await ring('6', '21:42')
  await tx
    .update(properties)
    .set({ businessDate: context.businessDate })
    .where(eq(properties.id, propertyId))
  return VOIDS_TRY_IT
}
