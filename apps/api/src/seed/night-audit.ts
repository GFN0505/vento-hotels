// Night audit (spec: docs/specs/stage-1-night-audit.md, "Demo seed"): last night (D − 1) closed at
// every hotel, through the audit's own posting pass and day close: the in-house stays' nights up to
// D − 1 are posted on D − 1 (the catch-up rule), and the day close for D − 1 is frozen, so its summary
// prints real figures. Kora Victoria Island was closed by Ibrahim Musa at 01:12, the others by the
// owner. The business date is already D (the rest of the seed works on it), so the date isn't moved.
// Tonight at Kora Victoria Island the checks show what the rest of the seed leaves: guests due out
// still in house, Chiamaka's Desk 1 shift open, arrivals not checked in. Rooms occupied last night
// were set dirty at the close (the roll's stayover step), unless the desk changed them that morning.
// Each close sends its "Night audit finished" alert (Stage 2 brick 6) at its close time: Tunde has
// Victoria Island's, Adaeze every hotel's, unread.
import { addDays, instantAt, newId } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { nightAuditRuns } from '../db/schema/night-audit.ts'
import { notifications } from '../db/schema/notifications.ts'
import { postPass } from '../night-audit/post.ts'
import { rollInTx, stayoversDirty } from '../night-audit/roll.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type LastNightContext = {
  organizationId: string
  businessDate: string
  // When seeding began: anything the seed changed after it was "this morning".
  seedStartedAt: Date
  // Each hotel and who closed it.
  hotels: { id: string; closer: Access; at: string }[]
  // Close every date since go-live, not only dates with activity (Analytics' history is seeded).
  everyDate?: boolean
}

export async function seedLastNight(tx: Tx, context: LastNightContext): Promise<string[]> {
  const D1 = addDays(context.businessDate, -1)
  await seedEarlierCloses(tx, {
    organizationId: context.organizationId,
    before: D1,
    hotels: context.hotels,
    everyDate: context.everyDate ?? false,
  })
  for (const hotel of context.hotels) {
    const startedAt = instantAt(context.businessDate, hotel.at, 'Africa/Lagos')
    const [run] = await tx
      .insert(nightAuditRuns)
      .values({
        organizationId: context.organizationId,
        propertyId: hotel.id,
        businessDate: D1,
        startedByMemberId: hotel.closer.memberId,
        startedByUserId: hotel.closer.userId,
        startedByName: hotel.closer.userName,
        startedAt,
        idempotencyKey: newId(),
      })
      .returning()
    if (!run) throw new Error('run not written')
    await postPass(tx, hotel.closer, run, { past: true })
    const closedAt = new Date(startedAt.getTime() + 2 * 60_000)
    // The roll's stayover step (Stage 2 brick 1): rooms occupied last night turned dirty at the
    // close, except those the desk changed that morning (the seed made those changes earlier, at
    // their morning times, or at the real time when it runs before them).
    // Never stamped in the future (a seed run before 01:12 would make every later mark "older").
    const at = new Date(Math.min(closedAt.getTime(), context.seedStartedAt.getTime()))
    await stayoversDirty(tx, hotel.closer, hotel.id, D1, at, at)
    await rollInTx(tx, hotel.closer, run.id, hotel.id, { rollDate: false, now: closedAt })
  }
  return [
    'Notifications: Tunde and Adaeze have last night’s "Night audit finished" in the bell (Adaeze one per hotel); See all opens Notifications',
    'Night audit: last night is closed at every hotel (Kora Victoria Island by Ibrahim Musa at 01:12); sign in as Ibrahim and open Night audit to run tonight’s at Kora Victoria Island (fix its checks first), or as Adaeze at Kora Abuja, a clean night',
  ]
}

// Earlier days (spec: stage-5-finance-home.md, "As built: accounting check"; stage-6-analytics.md,
// "Demo seed"): every business date since go-live and before `before` with no day close (with
// `everyDate`; otherwise only those carrying activity: folio postings, payments, a stay invoice) is closed,
// oldest first, through the same pass and roll at its closer's time the next morning, so the ledger
// backfill posts it (Mr Okonkwo's check-out on D−6 at Kora Victoria Island, with Acme's KHL-000118)
// and Analytics has every night. Its "Night audit finished" alert was read that morning. Returns the
// dates closed, as "{hotel id} {date}". The once script runs it on a database seeded before it.
export async function seedEarlierCloses(
  tx: Tx,
  context: {
    organizationId: string
    before: string
    hotels: { id: string; closer: Access; at: string }[]
    // Every date since go-live (the demo with Analytics' history), or only dates with activity.
    everyDate?: boolean
  },
): Promise<string[]> {
  const closed: string[] = []
  for (const hotel of context.hotels) {
    const dates = await tx.execute<{ d: string }>(
      context.everyDate
        ? sql`
      select d::date::text as d from properties p
      cross join generate_series(p.live_since, ${context.before}::date - 1, interval '1 day') d
      where p.id = ${hotel.id}::uuid and p.live_since is not null
        and not exists (select 1 from day_closes c
          where c.property_id = ${hotel.id}::uuid and c.business_date = d::date)
      order by 1`
        : sql`
      select distinct a.business_date::text as d from (
        select business_date from folio_postings where property_id = ${hotel.id}::uuid
        union select business_date from payments where property_id = ${hotel.id}::uuid
        union select business_date from city_ledger_invoices where property_id = ${hotel.id}::uuid and kind = 'stay'
      ) a
      join properties p on p.id = ${hotel.id}::uuid
      where a.business_date < ${context.before}::date
        and p.live_since is not null and a.business_date >= p.live_since
        and not exists (select 1 from day_closes c
          where c.property_id = ${hotel.id}::uuid and c.business_date = a.business_date)
      order by 1`,
    )
    for (const { d } of dates.rows) {
      const startedAt = instantAt(addDays(d, 1), hotel.at, 'Africa/Lagos')
      const [run] = await tx
        .insert(nightAuditRuns)
        .values({
          organizationId: context.organizationId,
          propertyId: hotel.id,
          businessDate: d,
          startedByMemberId: hotel.closer.memberId,
          startedByUserId: hotel.closer.userId,
          startedByName: hotel.closer.userName,
          startedAt,
          idempotencyKey: newId(),
        })
        .returning()
      if (!run) throw new Error('run not written')
      await postPass(tx, hotel.closer, run, { past: true })
      const closedAt = new Date(startedAt.getTime() + 2 * 60_000)
      await rollInTx(tx, hotel.closer, run.id, hotel.id, { rollDate: false, now: closedAt })
      await tx
        .update(notifications)
        .set({ readAt: closedAt })
        .where(
          and(
            eq(notifications.organizationId, context.organizationId),
            eq(notifications.kind, 'night_audit_finished'),
            eq(notifications.eventKey, run.id),
          ),
        )
      closed.push(`${hotel.id} ${d}`)
    }
  }
  return closed
}
