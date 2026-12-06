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
import type { Database } from '../db/client.ts'
import { nightAuditRuns } from '../db/schema/night-audit.ts'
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
}

export async function seedLastNight(tx: Tx, context: LastNightContext): Promise<string[]> {
  const D1 = addDays(context.businessDate, -1)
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
