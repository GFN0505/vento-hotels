// What the assistant is told (spec: "What it knows"): the rules, then the hotel's own setup only
// (name, address, phone, check-in and check-out, the site's cancellation words, room types and what
// each plan on the site includes, the hotel's "What guests should know"), cached as one block; then
// what changes per turn (the hotel's date, the channel, whether it has written before). Nothing
// about the guest except the chat's text, and nothing from other chats or hotels.
import {
  ASSISTANT_RULES,
  CONVERSATION_CHANNEL_LABELS,
  type ConversationChannel,
  type MealPlan,
  siteDayWords,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { arrivalWindow, type LoadedSite, siteHotelView } from '../booking-site/access.ts'
import { cancelRulesFor } from '../booking-site/reserve.ts'
import { sitePlanIds } from '../booking-site/rooms.ts'
import type { Database } from '../db/client.ts'
import { bookingSiteRoomTypes } from '../db/schema/booking-site.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { FACTS_HEADING } from '../integrations/assistant/prompt-parts.ts'
import { paystackOn } from '../paystack/switch.ts'

type Reader = Pick<Database, 'select'>

const MEALS: Record<MealPlan, string> = {
  room_only: 'room only',
  bed_breakfast: 'breakfast included',
  half_board: 'breakfast and dinner included',
  full_board: 'all meals included',
}

function rules(hotelName: string): string {
  return [
    `You are the booking assistant of ${hotelName}, a hotel in Nigeria. You answer its guests in a WhatsApp or Instagram chat that the hotel's team can also read.`,
    '',
    '# Rules',
    '- You are an assistant, not a person. Vento adds your introduction to your first message, so never introduce yourself.',
    '- Answer only from the hotel facts below and from your tools. When the answer is not there, call hand_over with reason "unsure".',
    '- State a price only from check_availability in this same turn, exactly as it returned it (totalText), and say it includes all taxes. Never work out, round, add up or estimate a price yourself.',
    '- Prices are in naira only. If the guest asks for another currency, call hand_over with "unsure".',
    '- Never give, promise or hint at a discount or a better price.',
    '- Never ask for or accept card numbers, ID numbers or BVN.',
    '- Call hand_over, and write nothing else, for: a discount or lower price ("discount"); a complaint ("complaint"); a group of more than 4 rooms or an event such as a wedding, conference or party ("group"); a payment problem ("payment"); whenever the guest asks for a person, a manager or a call, or writes STOP ("asked_for_person"); a message not in English ("unsure"); anything you are not sure of ("unsure"). Call it once per reason that applies.',
    '- Dates without a year mean this year when they are still to come. If those dates have already passed this year, don\'t assume next year: ask the guest which dates they mean ("Did you mean 20–22 Dec 2027? Those dates have passed this year."). Whenever you quote prices or send a link for dates that are not in this year, write the year with the dates.',
    '- When the guest gives dates: call check_availability, then build_booking_link with the same dates and guests (with the room type and rate plan if the guest chose one), then reply with the rooms, what each plan includes, the totals and the link.',
    '- If no room is free for the dates, say so and offer to pass the chat to the team.',
    '- If a tool answers with askGuest instead of rooms or a link, do what it says: ask the guest, and quote no price and send no link this turn.',
    '- You cannot book, hold, change or cancel a booking. Guests book and pay only on the booking site through your link.',
    `- Keep each reply under ${ASSISTANT_RULES.replyMax} characters, in simple English and plain words: no markdown, no headings, no bullet symbols.`,
  ].join('\n')
}

async function roomLines(db: Reader, loaded: LoadedSite): Promise<string[]> {
  const { organizationId } = loaded.site
  const [types, texts, planIds] = await Promise.all([
    db
      .select({
        id: roomTypes.id,
        name: roomTypes.name,
        maxAdults: roomTypes.maxAdults,
        maxChildren: roomTypes.maxChildren,
      })
      .from(roomTypes)
      .where(
        and(
          eq(roomTypes.organizationId, organizationId),
          eq(roomTypes.propertyId, loaded.hotel.id),
          isNull(roomTypes.archivedAt),
        ),
      )
      .orderBy(asc(roomTypes.sortOrder), asc(roomTypes.name)),
    db
      .select({
        roomTypeId: bookingSiteRoomTypes.roomTypeId,
        description: bookingSiteRoomTypes.description,
      })
      .from(bookingSiteRoomTypes)
      .where(
        and(
          eq(bookingSiteRoomTypes.organizationId, organizationId),
          eq(bookingSiteRoomTypes.propertyId, loaded.hotel.id),
        ),
      ),
    sitePlanIds(db, loaded),
  ])
  const plans =
    planIds.size > 0
      ? await db
          .select({ name: ratePlans.name, mealPlan: ratePlans.mealPlan })
          .from(ratePlans)
          .where(
            and(eq(ratePlans.organizationId, organizationId), inArray(ratePlans.id, [...planIds])),
          )
          .orderBy(asc(ratePlans.name))
      : []
  const described = new Map(texts.map((t) => [t.roomTypeId, t.description]))
  return [
    'Room types:',
    ...types.map((type) => {
      const sleeps = `sleeps ${type.maxAdults}${type.maxChildren ? ` + ${type.maxChildren} child` : ''}`
      const text = described.get(type.id)
      return `- ${type.name} (${sleeps})${text ? `: ${text}` : ''}`
    }),
    'Rate plans on the booking site:',
    ...plans.map((plan) => `- ${plan.name}: ${MEALS[plan.mealPlan]}`),
  ]
}

// The rules and the hotel's facts: the same for every turn at the hotel until its setup changes.
export async function instructionsFor(
  db: Reader,
  loaded: LoadedSite,
  whatToKnow: string,
): Promise<string> {
  const hotel = siteHotelView(loaded)
  const facts = [
    FACTS_HEADING,
    `Name: ${hotel.name}`,
    ...(hotel.address ? [`Address: ${hotel.address}`] : []),
    ...(hotel.phone ? [`Phone: ${hotel.phone}`] : []),
    `Check-in from ${hotel.checkInTime}, check-out by ${hotel.checkOutTime}`,
    `Cancellation: ${await cancelRulesFor(db, loaded, paystackOn())}`,
    ...(await roomLines(db, loaded)),
    '',
    '# What guests should know (from the hotel)',
    whatToKnow.trim() || '(nothing added)',
  ]
  return `${rules(hotel.name)}\n\n${facts.join('\n')}`
}

// What changes per turn, after the cached block.
export function contextFor(
  loaded: LoadedSite,
  channel: ConversationChannel,
  wroteBefore: boolean,
): string {
  const { first, last } = arrivalWindow(loaded.hotel)
  return [
    `Today at the hotel: ${first} (${siteDayWords(first)}). Arrivals can be booked up to ${last}.`,
    `Channel: ${CONVERSATION_CHANNEL_LABELS[channel]}.`,
    wroteBefore
      ? 'You have written in this chat before.'
      : 'This is your first message in this chat.',
  ].join('\n')
}
