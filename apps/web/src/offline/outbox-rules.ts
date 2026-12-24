// The outbox's rules, kept apart so they're tested without a browser (outbox.ts).

import type {
  AddLinesInput,
  BillInput,
  CheckInInput,
  CompInput,
  InspectInput,
  LogLostItemInput,
  MergeInput,
  OpenCheckInput,
  PayInput,
  PosCheckLine,
  PostMinibarInput,
  PostToRoomInput,
  PrintTicketInput,
  ProgressInput,
  ReportWorkOrderInput,
  SavePowerLogInput,
  SendInput,
  SetCoversInput,
  SetRoomStatusInput,
  SplitInput,
  SubmitRoomCheckInput,
  TakePaymentInput,
  VoidSentInput,
  VoidUnsentInput,
} from '@vento/shared'
import { type PosCheck, type PosCheckTaxes, sameTaxes } from '@vento/shared'

export type RoomStatusCommand = {
  kind: 'rooms.setStatus'
  input: SetRoomStatusInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  // For the sync queue: "502 marked dirty".
  label: string
}

// An offline check-in of an arrival already in a room (brick 8, decision 0009's allow-list). The
// registrations, the ID photo and the ID choice travel sealed (sealed.ts); the rest is plain.
export type CheckInCommand = {
  kind: 'stays.checkIn'
  input: Omit<CheckInInput, 'registrations' | 'idDocument'> & {
    idempotencyKey: string
    occurredAt: string
    propertyId: string
  }
  sealed: string
  memberId: string
  // "Daniel Mensah checked in to 502"
  label: string
  guestName: string
  roomNumber: string
}

// A payment taken offline (brick 10, decision 0009's allow-list): cash, POS (RRN) or transfer on a
// cached folio, on the person's cached open shift. The server re-checks everything when it syncs.
export type PaymentCommand = {
  kind: 'payments.take'
  input: TakePaymentInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  shiftId: string
  propertyId: string
  // "₦14,500.00 · POS · Room 405"
  label: string
}

// Start, Done or Do not disturb on one of the attendant's rooms (Stage 2 brick 3, decision 0009's
// allow-list). My rooms shows the change at once from the queue (my-rooms-model.ts).
export type ShiftCommand = {
  kind: 'housekeeping.progress'
  input: ProgressInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  // "502 started"
  label: string
}

// Pass or send back from Inspections (Stage 2 brick 4, decision 0009's allow-list). The list shows
// the result at once from the queue (inspections-model.ts).
export type InspectCommand = {
  kind: 'housekeeping.inspect'
  input: InspectInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  // The inspector's name, for the list's "by" while it waits.
  byName: string
  // "502 passed", "404 sent back"
  label: string
}

// A fault reported from the phone (Stage 2 brick 7, plan ⚑ 7), with its downscaled photo. Always
// through the outbox, online too; the server finds the first work order on a resend.
export type FaultCommand = {
  kind: 'workOrders.report'
  input: ReportWorkOrderInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  // "Fault in 503 · AC not cooling"
  label: string
}

// One floor's room check (Stage 2 brick 8, plan ⚑ 7): always through the outbox, online too, with
// the phone's check time; the server compares at that time and finds the first answer on a resend.
export type RoomCheckCommand = {
  kind: 'roomChecks.submit'
  input: SubmitRoomCheckInput & { idempotencyKey: string }
  memberId: string
  // "Room check · floor 4 · 10:00"
  label: string
}

// What a guest used from the minibar (Stage 2 brick 10, decision 0009's allow-list): always through
// the outbox, online too; the server prices it and finds the first answer on a resend.
export type MinibarCommand = {
  kind: 'minibar.post'
  input: PostMinibarInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  // "Minibar · 502 · ₦7,500.00"
  label: string
}

// A found item logged from the phone (Stage 2 brick 11, plan ⚑ 7), with its downscaled photo. Always
// through the outbox, online too; the server finds the first item on a resend.
export type LostItemCommand = {
  kind: 'lostItems.log'
  input: LogLostItemInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  // For the room page while it waits.
  roomId: string | null
  // "Found in 403 · Silver wristwatch"
  label: string
}

// A business date's power and diesel readings (Stage 2 brick 12): on a phone always through the
// outbox, online too, since the plant room often has no signal; the latest write per date wins and
// a resend of the same key is a no-op.
export type PowerLogCommand = {
  kind: 'powerLog.save'
  input: SavePowerLogInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  // "Power log · 25 Nov"
  label: string
}

// Take orders and send (Stage 3 brick 2, decision 0009's allow-list): always through the outbox,
// online too, in the order they were taken; the table map and the check show them at once from the
// queue (components/pos/orders/order-model.ts). The server prices the lines and re-checks
// everything; `preview` is the tablet's own pricing from its saved menu, shown until then.
type PosBase = {
  memberId: string
  // "Table 4 · 3 covers"
  label: string
  // The outlet whose table map shows it.
  outletId: string
}
export type PosCommand = PosBase &
  (
    | {
        kind: 'pos.check.open'
        input: OpenCheckInput
        serverName: string
        // Room service (brick 6b): the room and guest the tablet saw, shown until the server answers.
        room?: { number: string; guestName: string }
      }
    | {
        kind: 'pos.check.addLines'
        input: AddLinesInput & { idempotencyKey: string; occurredAt: string }
        preview: PosCheckLine[]
      }
    | { kind: 'pos.check.setCovers'; input: SetCoversInput }
    | { kind: 'pos.check.send'; input: SendInput }
    | { kind: 'pos.check.voidUnsent'; input: VoidUnsentInput }
    // Brick 4: a void after send or a comp, with a manager's approval when the person needs one.
    | { kind: 'pos.check.voidSent'; input: VoidSentInput }
    | { kind: 'pos.check.comp'; input: CompInput; compedBy: string }
    // Brick 5: the bill (and each reprint), a split or merge, and a payment on the cashier's shift.
    // The tax lines the tablet printed on the first print (D10), to compare with the server's.
    | { kind: 'pos.check.bill'; input: BillInput; printedTaxes?: PosCheckTaxes | null }
    | { kind: 'pos.check.split'; input: SplitInput }
    | { kind: 'pos.check.merge'; input: MergeInput }
    | { kind: 'pos.check.pay'; input: PayInput; byName: string }
    // Brick 6: a billed check charged to an in-house guest's room; the room is what the tablet saw.
    | {
        kind: 'pos.check.postToRoom'
        input: PostToRoomInput
        roomNumber: string
        guestName: string
      }
  )

// A kitchen ticket printed on the sending tablet while offline (Stage 3 brick 3, `print.ticket`):
// queued after its Send, so the server marks that Send's tickets "Printed offline".
export type PrintTicketCommand = {
  kind: 'print.ticket'
  input: PrintTicketInput
  memberId: string
  // "Table 4 · kitchen ticket"
  label: string
}

export type Command =
  | PosCommand
  | PrintTicketCommand
  | RoomStatusCommand
  | CheckInCommand
  | PaymentCommand
  | ShiftCommand
  | InspectCommand
  | FaultCommand
  | RoomCheckCommand
  | MinibarCommand
  | LostItemCommand
  | PowerLogCommand

// Payments still on this device for a shift: its count waits for them.
export const waitingPayments = (list: readonly Queued[], shiftId: string) =>
  list.filter(
    (item) => item.kind === 'payments.take' && item.state === 'waiting' && item.shiftId === shiftId,
  ).length

// A bill printed from the tablet's saved rules that the server, when it synced, worked out with
// other rules (night audit changed the day's rates in between): the paper is wrong, so the sync
// queue asks for a reprint (D10). Kept, not refused: the bill is billed with the server's lines.
export function billReprintMessage(
  command: { label: string; printedTaxes?: PosCheckTaxes | null | undefined },
  check: Pick<PosCheck, 'taxes'>,
): string | null {
  if (command.printedTaxes === undefined || sameTaxes(command.printedTaxes, check.taxes)) {
    return null
  }
  return `${command.label}: the printed bill's taxes differ from Vento's, as the tax rates changed. Open the check and tap Print again so the guest has the right bill.`
}

// Why a change needs a person (the sync queue reads it): Vento kept a later change instead (it is
// in the history, nothing is lost), Vento refused it, or it was never sent (a check-in whose sealed
// details went at sign-out). Items saved before brick 5 have none and read as refused.
export type Problem = 'kept' | 'refused' | 'unsent'

// Waiting to send, or sent and answered with something a person should read.
export type Queued = Command & {
  state: 'waiting' | 'attention'
  message?: string
  problem?: Problem
}

// The next command this person can send: the oldest of theirs still waiting.
export function nextToSend(list: readonly Queued[], memberId: string | undefined) {
  return list.find((item) => item.state === 'waiting' && item.memberId === memberId)
}

// What a server answer does to the queue: applied ones leave it; superseded or refused ones stay
// for a person to read, never silently dropped.
export function afterAnswer(
  list: readonly Queued[],
  key: string,
  answer:
    | { outcome: 'applied' }
    | { outcome: 'attention'; message: string; problem: 'kept' | 'refused' },
): Queued[] {
  if (answer.outcome === 'applied') return list.filter((item) => item.input.idempotencyKey !== key)
  return list.map((item) =>
    item.input.idempotencyKey === key
      ? // A check-in that won't be sent again keeps no ID numbers or photo on the device.
        {
          ...withoutSecrets(item),
          state: 'attention' as const,
          message: answer.message,
          problem: answer.problem,
        }
      : item,
  )
}

// Retry from the sync queue: a refused change goes back to waiting in its place, with the same
// key, so the server still applies it at most once. A check-in can't: its sealed details are gone.
export const canRetry = (item: Queued) =>
  item.state === 'attention' &&
  (item.problem ?? 'refused') === 'refused' &&
  item.kind !== 'stays.checkIn'

export function retryItem(list: readonly Queued[], key: string): Queued[] {
  return list.map((item): Queued => {
    if (item.input.idempotencyKey !== key || !canRetry(item)) return item
    const waiting: Queued = { ...item, state: 'waiting' }
    delete waiting.message
    delete waiting.problem
    return waiting
  })
}

// A payment stays until Vento has it or it is retried: with no record of a discard on the server
// yet, the money taken must stay accounted for on the device (leakage).
export const canDiscard = (item: Queued) =>
  item.state === 'attention' && item.kind !== 'payments.take'

// Discard from the sync queue, or OK on a page's list: only the person's own change that needs
// them. A waiting one always sends, and a payment can't go (canDiscard).
export function discardItem(
  list: readonly Queued[],
  key: string,
  memberId: string | undefined,
): Queued[] {
  return list.filter(
    (item) => item.input.idempotencyKey !== key || item.memberId !== memberId || !canDiscard(item),
  )
}

// A refused fault or found item keeps its words but not its photo, which would only fill the device.
const withoutSecrets = (item: Queued): Queued => {
  if (item.kind === 'stays.checkIn') return { ...item, sealed: '' }
  if (item.kind === 'workOrders.report' && item.input.photo) {
    const { photo: _photo, ...input } = item.input
    return { ...item, input }
  }
  if (item.kind === 'lostItems.log' && item.input.photo) {
    const { photo: _photo, ...input } = item.input
    return { ...item, input }
  }
  return item
}

// When the device is removed or the person fully signs out (decision 0029), the sealed ID numbers
// and photos go with the key that opens them: a check-in still waiting can't be sent any more, so it
// stays for a person to read and do again, never silently dropped. Room status changes are kept.
export function forgetSealed(list: readonly Queued[]): Queued[] {
  return list.map((item) =>
    item.kind !== 'stays.checkIn'
      ? item
      : {
          ...withoutSecrets(item),
          state: 'attention' as const,
          problem: item.state === 'waiting' ? ('unsent' as const) : (item.problem ?? 'refused'),
          message:
            item.state === 'waiting' || !item.message
              ? `${item.guestName}'s check-in to ${item.roomNumber} didn't sync before signing out. Check them in again.`
              : item.message,
        },
  )
}

// What a failed send means for the queue: the connection dropped (wait for it), the session ended
// (a device locked, a sign-in expired: wait for the person to sign in again), or the server refused
// the command (a person reads why). Only the last leaves the waiting list.
export function failureOf(
  error: unknown,
  connectionProblem: boolean,
): 'offline' | 'signed_out' | 'refused' {
  if (connectionProblem) return 'offline'
  const failure = error as { status?: number; code?: string } | null
  if (failure?.status === 401 || failure?.code === 'UNAUTHORIZED') return 'signed_out'
  return 'refused'
}
