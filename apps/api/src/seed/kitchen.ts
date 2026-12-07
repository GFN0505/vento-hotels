// The kitchen display in the demo (Stage 3 brick 3, stage-3-plan.md "Demo-world items", spec
// stage-3-kitchen-display.md "Demo seed"): KDS-VI-01 at the pass shows KITCHEN-1 and GRILL-1 (BAR-2
// prints at the Pool bar), and three Calabash tables Emeka sent on POS-VI-03 earlier this evening,
// through the real services, so the display has tickets: table 7 (sent 18 minutes ago), table 8 (12
// minutes, Grilled tilapia with its choices and a note) and table 14 (4 minutes, printed by the
// tablet while offline, so it shows "Printed offline").
import { newId } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { kitchenDisplayStations, posOutlets, posStations } from '../db/schema/pos.ts'
import { devices } from '../db/schema/tenancy.ts'
import { addLines, openCheck, send } from '../pos/checks.ts'
import { printTicket } from '../pos/kitchen.ts'
import { getPosMenu } from '../pos/read.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

export const KITCHEN_TRY_IT = [
  'Kitchen display: in a private window, sign in as Adaeze and register it in Settings › Devices as a Kitchen display at Kora Victoria Island showing KITCHEN-1 and GRILL-1 (the seed\'s KDS-VI-01 is on the list), then open http://localhost:5180/kitchen. Calabash tables 7, 8 and 14 are waiting with their timers; table 14 says "Printed offline". Send an order from the POS in your normal window and it appears within 2 seconds; Bump clears a ticket (in the audit log under the display\'s name). Turn on "Print tickets as they arrive" to print each new ticket at 80mm with no prices. On the POS, go offline (DevTools › Network) and Send: the tablet prints the ticket itself, and the display shows it as "Printed offline" once you\'re back online',
]

type Order = {
  table: string
  covers: number
  minutesAgo: number
  lines: { item: string; quantity?: number; seat?: number; options?: string[]; note?: string }[]
  printedOffline?: boolean
}

const ORDERS: Order[] = [
  {
    table: '7',
    covers: 2,
    minutesAgo: 18,
    lines: [
      { item: 'Jollof rice with chicken', quantity: 2 },
      { item: 'Goat meat pepper soup', seat: 1 },
      { item: 'Chapman', quantity: 2 },
    ],
  },
  {
    table: '8',
    covers: 3,
    minutesAgo: 12,
    lines: [
      {
        item: 'Grilled tilapia',
        seat: 1,
        options: ['Fried plantain', 'Extra pepper'],
        note: 'No bones for the child',
      },
      { item: 'Suya platter', seat: 2 },
    ],
  },
  {
    table: '14',
    covers: 2,
    minutesAgo: 4,
    lines: [{ item: 'Suya platter' }, { item: 'Star lager', quantity: 2 }],
    printedOffline: true,
  },
]

export async function seedKitchen(
  tx: Tx,
  context: { organizationId: string; vi: string; emeka: Access },
): Promise<string[]> {
  const { organizationId, vi: propertyId } = context
  const [display] = await tx
    .select({ id: devices.id })
    .from(devices)
    .where(and(eq(devices.organizationId, organizationId), eq(devices.name, 'KDS-VI-01')))
  const [tablet] = await tx
    .select({ id: devices.id })
    .from(devices)
    .where(and(eq(devices.organizationId, organizationId), eq(devices.name, 'POS-VI-03')))
  const stations = await tx
    .select({ id: posStations.id })
    .from(posStations)
    .where(
      and(
        eq(posStations.propertyId, propertyId),
        inArray(posStations.name, ['KITCHEN-1', 'GRILL-1']),
      ),
    )
  const [calabash] = await tx
    .select({ id: posOutlets.id })
    .from(posOutlets)
    .where(and(eq(posOutlets.propertyId, propertyId), eq(posOutlets.name, 'Calabash restaurant')))
  if (!display || !tablet || !calabash || stations.length !== 2) return KITCHEN_TRY_IT
  await tx
    .insert(kitchenDisplayStations)
    .values(
      stations.map((station) => ({
        organizationId,
        propertyId,
        deviceId: display.id,
        stationId: station.id,
      })),
    )
    .onConflictDoNothing()

  // Emeka on the Calabash tablet.
  const emeka: Access = { ...context.emeka, deviceId: tablet.id }
  const menu = await getPosMenu(tx, emeka, { propertyId })
  const tables = menu.outlets.find((outlet) => outlet.id === calabash.id)?.tables ?? []
  for (const order of ORDERS) {
    const table = tables.find((row) => row.name === order.table)
    if (!table) continue
    const at = new Date(Date.now() - order.minutesAgo * 60_000).toISOString()
    const stamp = () => ({ propertyId, idempotencyKey: newId(), occurredAt: at })
    const checkId = newId()
    await openCheck(tx, emeka, {
      ...stamp(),
      id: checkId,
      outletId: calabash.id,
      tableId: table.id,
      covers: order.covers,
    })
    await addLines(tx, emeka, {
      ...stamp(),
      checkId,
      lines: order.lines.map((line) => {
        const item = menu.items.find((row) => row.name === line.item)
        if (!item) throw new Error(`no ${line.item} on the demo menu`)
        const options = item.groups.flatMap((group) => group.options)
        return {
          id: newId(),
          itemId: item.id,
          seat: line.seat ?? null,
          quantity: line.quantity ?? 1,
          optionIds: (line.options ?? []).map(
            (name) => options.find((option) => option.name === name)?.id ?? '',
          ),
          note: line.note ?? null,
        }
      }),
    })
    const sendKey = newId()
    await send(tx, emeka, { propertyId, idempotencyKey: sendKey, occurredAt: at, checkId })
    if (order.printedOffline) {
      await printTicket(tx, emeka, { ...stamp(), checkId, sendKey })
    }
  }
  return KITCHEN_TRY_IT
}
