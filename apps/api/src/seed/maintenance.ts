// Faults and work orders in the demo (Stage 2 brick 7, stage-2-work-orders.md): this morning at Kora
// Victoria Island, through the real services so every step is audited. Chiamaka reported 702's AC
// (urgent, its guest still in); Blessing reported no hot water in 905, which Tunde gave to Sani;
// Sani is working on the kitchen's extractor fan, and fixed the lobby lift's door sensor (₦15,000).
// None of these rooms are Blessing's or the ones the tape chart and desk walkthroughs use.
import { instantAt, newId, type ReportWorkOrderInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { rooms } from '../db/schema/rooms.ts'
import { assignWorkOrder, resolveWorkOrder, startWorkOrder } from '../maintenance/actions.ts'
import { reportWorkOrder } from '../maintenance/report.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

export async function seedMaintenance(
  tx: Tx,
  context: {
    organizationId: string
    businessDate: string
    vi: string
    seedStartedAt: Date
    chiamaka: Access
    blessing: Access
    tunde: Access
    sani: Access
  },
): Promise<string[]> {
  const roomId = async (number: string) => {
    const [room] = await tx
      .select({ id: rooms.id })
      .from(rooms)
      .where(and(eq(rooms.propertyId, context.vi), eq(rooms.number, number)))
    if (!room) throw new Error(`The demo needs room ${number}`)
    return room.id
  }
  // This morning, or now when the seed runs earlier in the day.
  const at = (time: string) =>
    new Date(
      Math.min(
        instantAt(context.businessDate, time, 'Africa/Lagos').getTime(),
        context.seedStartedAt.getTime(),
      ),
    ).toISOString()
  const report = (who: Access, ask: Omit<ReportWorkOrderInput, 'idempotencyKey' | 'propertyId'>) =>
    reportWorkOrder({ db: tx }, who, { idempotencyKey: newId(), propertyId: context.vi, ...ask })

  await report(context.chiamaka, {
    area: 'room',
    roomId: await roomId('702'),
    category: 'ac',
    title: 'AC not cooling, guest says the room is warm',
    urgent: true,
    occurredAt: at('07:40'),
  })
  const water = await report(context.blessing, {
    area: 'room',
    roomId: await roomId('905'),
    category: 'plumbing',
    title: 'No hot water',
    occurredAt: at('08:05'),
  })
  await assignWorkOrder(tx, context.tunde, { id: water.id, assigneeId: context.sani.memberId })
  const fan = await report(context.tunde, {
    area: 'kitchen',
    location: 'Main kitchen',
    category: 'electrical',
    title: 'Extractor fan noisy',
    occurredAt: at('06:50'),
  })
  await startWorkOrder(tx, context.sani, { id: fan.id })
  const lift = await report(context.chiamaka, {
    area: 'public',
    location: 'Lobby lift',
    category: 'other',
    title: 'Door sensor sticking',
    occurredAt: at('06:30'),
  })
  await startWorkOrder(tx, context.sani, { id: lift.id })
  await resolveWorkOrder(tx, context.sani, {
    id: lift.id,
    note: 'Cleaned and realigned the door sensor',
    cost: '15000',
  })
  return [
    'Maintenance: sign in as Sani Bello (PIN on HK-VI-07) for the work orders board: 702 AC not cooling (urgent, guest in), 905 No hot water (assigned to Sani), the kitchen fan in progress, the lobby lift resolved today',
    "Home: as Sani, Urgent work orders (702, how long open), Done today and Diesel; as Tunde Bello, Discrepancies open (406's skipper) and Urgent work orders, both under Needs attention",
  ]
}
