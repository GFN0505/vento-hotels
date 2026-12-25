// A booking made from a chat, sent back into it (Stage 6, spec: docs/specs/stage-6-book-from-chat.md):
// one message with the confirmation summary, a Paystack link for the deposit or the whole stay (or
// none), and the hotel's transfer account when it takes transfers. The booking itself was made by
// the existing booking service (New reservation from the chat, its locks and prices); this only
// reads it. The message goes through the inbox's own send path: the idempotency key, the window
// rules, statuses and Try again. The link is made first, so Paystack not answering sends nothing.
// Needs Answer guest chats and the reservation permission; audited conversation.booking_sent.
import { ORPCError } from '@orpc/server'
import {
  type Conversation,
  chatBookingMessage,
  dec,
  PAYSTACK_RULES,
  type SendBookingInput,
  sendBookingSchema,
} from '@vento/shared'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { conversationMessages } from '../db/schema/inbox.ts'
import { paymentRequests } from '../db/schema/paystack.ts'
import { guests } from '../db/schema/reservations.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { methodSettings } from '../finance/payment-methods.ts'
import { holdStay } from '../folios/context.ts'
import type { PaystackDeps } from '../paystack/context.ts'
import { tooSmall } from '../paystack/errors.ts'
import { askProvider } from '../paystack/requests.ts'
import { loadForChange } from '../reservations/change/load.ts'
import { readBookingHotel, requireReservationManage } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { type ConversationRowDb, conversationOf, type InboxDeps, requireInbox } from './context.ts'
import { type ChatLink, chatLinkInTx, payAmounts } from './pay-link.ts'
import {
  checkText,
  connectedSettings,
  deliver,
  firstNameFor,
  replayed,
  writeOutgoing,
} from './send.ts'
import { conversationView } from './view.ts'

export type BookingSentDeps = InboxDeps & { pay: PaystackDeps }

const notInChat = () =>
  new ORPCError('NOT_FOUND', {
    message: "We couldn't find that booking in this chat.",
    data: { code: 'BOOKING_NOT_IN_CHAT' },
  })

const ended = () =>
  new ORPCError('BAD_REQUEST', {
    message: "This booking isn't confirmed any more. Nothing was sent.",
    data: { code: 'BOOKING_ENDED' },
  })

// The reservation was booked from this chat: its "Booked" line is in it.
async function requireBookedHere(deps: InboxDeps, row: ConversationRowDb, reservationId: string) {
  const [line] = await deps.db
    .select({ id: conversationMessages.id })
    .from(conversationMessages)
    .where(
      and(
        eq(conversationMessages.conversationId, row.id),
        eq(conversationMessages.reservationId, reservationId),
        eq(conversationMessages.direction, 'system'),
      ),
    )
    .limit(1)
  if (!line) throw notInChat()
}

// The seam for transfer payments: the hotel's transfer account, when it takes transfers (bank
// transfer on and a guest transfer account set, NGN, not archived), with the booking number as the
// reference. This brick holds nothing and confirms nothing: a transfer to this account is matched
// by the bank statement import. Once the booking site's "Awaiting transfer" service lands, wire it
// in here (its hold and its instructions), and nowhere else in this file.
export async function chatTransferDetails(
  deps: InboxDeps,
  access: Access,
  hotel: { id: string; entityId: string },
) {
  const settings = await methodSettings(deps.db, hotel.id)
  const accountId = settings.bank_transfer.guestTransferAccountId
  if (!settings.bank_transfer.enabled || !accountId) return null
  const [account] = await deps.db
    .select({
      bankName: bankAccounts.bankName,
      accountNumber: bankAccounts.accountNumber,
      accountName: bankAccounts.accountName,
    })
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.id, accountId),
        eq(bankAccounts.organizationId, access.organizationId),
        eq(bankAccounts.entityId, hotel.entityId),
        eq(bankAccounts.currency, 'NGN'),
        isNull(bankAccounts.archivedAt),
      ),
    )
  return account ?? null
}

// The link: its request under the stay's locks, then Paystack's checkout page for it.
async function makeLink(
  deps: BookingSentDeps,
  access: Access,
  input: { conversationId: string; reservationId: string; firstStayId: string; full: boolean },
): Promise<ChatLink & { kind: 'deposit' | 'full'; url: string }> {
  const link = await deps.db.transaction(async (tx) => {
    const money = await holdStay(tx, access, input.firstStayId)
    if (money.loaded.reservation.status !== 'confirmed') throw ended()
    const amounts = payAmounts(money)
    const applied = input.full ? amounts.total : amounts.deposit
    if (dec(applied).lessThan(PAYSTACK_RULES.minimum)) throw tooSmall(PAYSTACK_RULES.minimum)
    const made = await chatLinkInTx(tx, access, money, {
      conversationId: input.conversationId,
      applied,
    })
    return { ...made, kind: applied === amounts.total ? ('full' as const) : ('deposit' as const) }
  })
  await askProvider(deps.pay, link.id)
  const [row] = await deps.db
    .select({ url: paymentRequests.checkoutUrl })
    .from(paymentRequests)
    .where(eq(paymentRequests.id, link.id))
  if (!row?.url) throw new Error('chat link without a checkout url')
  return { ...link, url: row.url }
}

export async function sendBooking(
  deps: BookingSentDeps,
  access: Access,
  input: SendBookingInput,
): Promise<Conversation> {
  requireInbox(access)
  requireReservationManage(access)
  const ask = sendBookingSchema.parse(input)
  if (await replayed(deps, access, ask.idempotencyKey, ask.conversationId)) {
    return conversationView(deps.db, access, ask.conversationId)
  }
  const row = await conversationOf(deps.db, access, ask.conversationId)
  await requireBookedHere(deps, row, ask.reservationId)
  const loaded = await loadForChange(deps.db, access, ask.reservationId)
  if (loaded.reservation.propertyId !== row.propertyId) throw notInChat()
  if (loaded.reservation.status !== 'confirmed') throw ended()
  // The window and the connection first, so a closed chat makes no link.
  await connectedSettings(deps, row)
  await checkText(deps, row, '.')
  const hotel = await readBookingHotel(deps.db, access, row.propertyId)
  const live = loaded.stays
    .filter((s) => s.status === 'confirmed')
    .sort((a, b) => a.arrival.localeCompare(b.arrival) || a.id.localeCompare(b.id))
  const first = live[0]
  if (!first) throw ended()
  const link =
    ask.ask === 'none'
      ? null
      : await makeLink(deps, access, {
          conversationId: row.id,
          reservationId: ask.reservationId,
          firstStayId: first.id,
          full: ask.ask === 'full',
        })
  const [types, transfer, guest] = await Promise.all([
    deps.db
      .select({ id: roomTypes.id, name: roomTypes.name })
      .from(roomTypes)
      .where(inArray(roomTypes.id, [...new Set(live.map((s) => s.roomTypeId))])),
    chatTransferDetails(deps, access, hotel),
    deps.db
      .select({ firstName: guests.firstName })
      .from(guests)
      .where(
        and(
          eq(guests.organizationId, access.organizationId),
          eq(guests.id, loaded.reservation.guestId),
        ),
      )
      .then((rows) => rows[0] ?? null),
  ])
  const names = new Map(types.map((t) => [t.id, t.name]))
  const text = chatBookingMessage({
    hotelName: hotel.name,
    firstName: guest?.firstName ?? (await firstNameFor(deps, row)) ?? null,
    number: loaded.reservation.number,
    stays: live.map((s) => ({
      roomType: names.get(s.roomTypeId) ?? 'Room',
      arrival: s.arrival,
      departure: s.departure,
      adults: s.adults,
      children: s.children,
    })),
    total: loaded.reservation.quotedTotal,
    link,
    transfer,
  })
  const held: { settings?: Awaited<ReturnType<typeof connectedSettings>> } = {}
  const written = await writeOutgoing(
    deps,
    access,
    row.id,
    { kind: 'text', body: text, key: ask.idempotencyKey },
    async (locked) => {
      held.settings = await connectedSettings(deps, locked)
      await checkText(deps, locked, text)
    },
  )
  if (written && held.settings) {
    await recordAudit(deps.db, access, {
      action: 'conversation.booking_sent',
      entityType: 'conversation',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: hotel.businessDate,
      after: {
        reservationId: loaded.reservation.id,
        reservationNumber: loaded.reservation.number,
        channel: row.channel,
        ask: ask.ask,
        amount: link?.applied ?? null,
        paymentRequestId: link?.id ?? null,
        transfer: transfer !== null,
      },
    })
    await deliver(deps, held.settings, written.row, written.message, [])
  }
  return conversationView(deps.db, access, row.id)
}
