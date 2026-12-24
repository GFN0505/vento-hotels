// The Show limit (privacy gaps): each member may reveal 120 whole values (a guest's or agent's
// phone and email, an employee's phone, account, tax, pension or NHF number, a supplier's phone or
// account, a company contact's phone) per clock hour, and 60 per 10 minutes so the end of one hour
// and the start of the next can't be used for a burst of 240. Show is a click, not a way to read
// the guest book or the payroll one by one. Called by each reveal after its permission check, so
// a refused permission doesn't use up a try; a refused try counts too, so hammering doesn't help.
import { ORPCError } from '@orpc/server'
import { bump, type Counted, type CounterDb, HOUR, recordLimited, TEN_MINUTES } from './counter.ts'

export const REVEALS_PER_HOUR = 120
export const REVEALS_PER_10_MINUTES = 60

export const TOO_MANY_REVEALS =
  "You've shown a lot of details this hour. Wait a while, then try again."

export async function takeReveal(
  db: CounterDb,
  access: Counted,
  now: Date = new Date(),
): Promise<void> {
  const hour = await bump(db, access, 'reveal_hour', HOUR, now)
  const recent = await bump(db, access, 'reveal_10m', TEN_MINUTES, now)
  const window = hour > REVEALS_PER_HOUR ? 'hour' : recent > REVEALS_PER_10_MINUTES ? '10m' : null
  if (!window) return
  await recordLimited(db, access, { action: 'privacy.reveal_limited', after: { window } }, now)
  throw new ORPCError('TOO_MANY_REQUESTS', { message: TOO_MANY_REVEALS })
}
