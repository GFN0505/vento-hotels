// One `channels.push` job for a hotel, and what it asks for next. Changes committed while the push
// was running (or while another worker held the hotel) must still go out within a minute, so the
// follow-up is a plain delayed job, never the debounced send a running job's slot could swallow.
import { CHANNEL_DEBOUNCE_SECONDS } from '@vento/shared'
import type { ChannelDeps } from './context.ts'
import { hasPending, type PushOutcome, pushHotel } from './push.ts'

// Another worker holds the hotel: look again after this long (its push may take a while).
export const BUSY_RETRY_SECONDS = 30

export type FollowUp = (propertyId: string, afterSeconds: number) => Promise<void>

export async function runPushJob(
  deps: ChannelDeps,
  propertyId: string,
  followUp: FollowUp,
  now: Date = new Date(),
): Promise<PushOutcome> {
  const outcome = await pushHotel(deps, propertyId, now)
  if (outcome === 'busy') {
    await followUp(propertyId, BUSY_RETRY_SECONDS)
  } else if (outcome === 'sent' && (await hasPending(deps, propertyId))) {
    // Failed, off and idle (nothing to do, or waiting for a retry) ask for nothing: the retry
    // schedule and the minute tick carry those.
    await followUp(propertyId, CHANNEL_DEBOUNCE_SECONDS)
  }
  return outcome
}
