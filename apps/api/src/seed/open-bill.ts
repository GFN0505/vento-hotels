// Tonight's open bill at the Pool bar (Stage 3 brick 8, stage-3-plan.md "Demo-world items"): Femi
// rang table 2 (Hennessy VS, Asun, Star lager, ₦31,500.00 at the bar's all-in prices; the plan's
// ₦31,200.00 can't be made from them) at 23:15 and it is still open, so night audit's checks at Kora
// Victoria Island list it with the seed's other open orders. Through the real services.
import { instantAt, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { posOutlets } from '../db/schema/pos.ts'
import { addLines, openCheck, send } from '../pos/checks.ts'
import { getPosMenu } from '../pos/read.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

export const OPEN_BILL_TRY_IT = [
  'Open bills at night audit: sign in as Ibrahim Musa (night auditor) and open Night audit at Kora Victoria Island. Checks list each POS bill still open (outlet, table, total, open since, server): the Pool bar\'s table 2 (₦31,500.00, Femi) and the Calabash and Pool bar orders above, with "Ask the server or the F&B manager to close it". Continue is blocked until each is paid or posted to a room (as Femi or Halima on the POS); the row clears on its own within seconds. A bill closed after its outlet\'s closing time shows in Leakage for that night as "Bill open past closing"',
]

export async function seedOpenBill(
  tx: Tx,
  context: { vi: string; businessDate: string; femi: Access },
): Promise<string[]> {
  const propertyId = context.vi
  const [pool] = await tx
    .select({ id: posOutlets.id })
    .from(posOutlets)
    .where(and(eq(posOutlets.propertyId, propertyId), eq(posOutlets.name, 'Pool bar')))
  if (!pool) return OPEN_BILL_TRY_IT
  const menu = await getPosMenu(tx, context.femi, { propertyId })
  const table = menu.outlets.find((o) => o.id === pool.id)?.tables.find((t) => t.name === '2')
  if (!table) return OPEN_BILL_TRY_IT
  const itemId = (name: string) => menu.items.find((item) => item.name === name)?.id ?? ''
  const occurredAt = instantAt(context.businessDate, '23:15', 'Africa/Lagos').toISOString()
  const stamp = () => ({ propertyId, idempotencyKey: newId(), occurredAt })
  const checkId = newId()
  await openCheck(tx, context.femi, {
    ...stamp(),
    id: checkId,
    outletId: pool.id,
    tableId: table.id,
    covers: 2,
  })
  await addLines(tx, context.femi, {
    ...stamp(),
    checkId,
    lines: ['Hennessy VS', 'Asun', 'Star lager'].map((name) => ({
      id: newId(),
      itemId: itemId(name),
      seat: null,
      quantity: 1,
    })),
  })
  await send(tx, context.femi, { ...stamp(), checkId })
  return OPEN_BILL_TRY_IT
}
